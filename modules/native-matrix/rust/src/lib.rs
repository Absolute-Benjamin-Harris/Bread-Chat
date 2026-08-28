// Native Matrix core — Phase 0 walking skeleton.
//
// UniFFI-only right now (no matrix-rust-sdk yet): the point is to prove the full
// Rust -> UniFFI -> Swift/Kotlin -> Expo module -> RN chain end to end before the
// heavy SDK dependency is added. See src/crypto/NATIVE_CRYPTO_PLAN.md.

uniffi::setup_scaffolding!();

// The single cross-platform RPC dispatcher (`call`). Moves method→handler routing
// out of each platform's glue into the shared core. See dispatch.rs.
mod dispatch;

/// Proof that Rust is reachable through the whole binding chain. Returns JSON so it
/// round-trips through the same NativeMatrixBridge path as every real handler will.
#[uniffi::export]
pub fn sdk_ping() -> String {
    r#"{"pong":true,"from":"rust"}"#.to_string()
}

/// Version of this native core crate — a sanity signal that the *current* binary is
/// linked (not a stale cached lib) once we start iterating on real functionality.
#[uniffi::export]
pub fn core_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// Proof that matrix-sdk itself compiled and linked into the iOS binary. Builds a
/// (network-free) client builder so the dependency can't be optimised away — the
/// first real slice of the SDK integration. No sync, no login yet.
#[uniffi::export]
pub fn matrix_sdk_linked() -> String {
    // Touching a real matrix-sdk API forces the whole SDK to be built + linked.
    let _builder = matrix_sdk::Client::builder();
    r#"{"matrixSdk":"linked"}"#.to_string()
}

// ---------------------------------------------------------------------------
// First real SDK slice: restore the app's existing device session, open a
// native SQLite store, sync once, and return the room list. See
// src/crypto/NATIVE_CRYPTO_PLAN.md. No crypto unlock yet — encrypted room
// *contents* won't decrypt until the PIN/SSSS path lands; room list comes from
// synced state and works regardless.
// ---------------------------------------------------------------------------

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

#[derive(Debug, uniffi::Error)]
pub enum CoreError {
    // NB: the field is `reason`, not `message` — UniFFI's Kotlin codegen makes an error
    // field named `message` collide with `Throwable.message` (Swift's Error has no such
    // member, so iOS is unaffected). The wire format is positional, so the name is free.
    Failed { reason: String },
}
impl std::fmt::Display for CoreError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CoreError::Failed { reason } => write!(f, "{reason}"),
        }
    }
}
impl std::error::Error for CoreError {}

fn fail(e: impl std::fmt::Display) -> CoreError {
    CoreError::Failed { reason: e.to_string() }
}

/// Treat an empty string (the wire representation for "absent" across the FFI/JSON boundary)
/// as `None`. Used for the optional refresh token threaded through the session entry points.
fn opt(s: &str) -> Option<&str> {
    if s.is_empty() {
        None
    } else {
        Some(s)
    }
}

// ---------------------------------------------------------------------------
// At-rest store encryption (security hardening). The SQLite crypto+state store is
// opened with a high-entropy passphrase (matrix-sdk-store-encryption) instead of
// plaintext, so private device keys / cross-signing secrets / Megolm sessions are
// not readable from the raw DB file. The key is generated once and kept in the iOS
// Keychain (device-only, App-Group-shared so the NSE opens the same store); the
// Swift module pushes it here via set_store_key before any client is built. It is
// NOT derived from the recovery PIN and is NEVER logged. Unset/empty ⇒ no passphrase
// (legacy plaintext store — only hit by installs created before this rollout).
// ---------------------------------------------------------------------------
fn store_key_slot() -> &'static Mutex<Option<String>> {
    static K: OnceLock<Mutex<Option<String>>> = OnceLock::new();
    K.get_or_init(|| Mutex::new(None))
}

/// Set the SQLite store-encryption passphrase (called once by the Swift module on
/// load, and by the NSE before it decrypts). Process-global; never persisted or
/// logged here. Empty string clears it.
#[uniffi::export]
pub fn set_store_key(key: String) {
    *store_key_slot().lock().unwrap() = if key.is_empty() { None } else { Some(key) };
}

/// The current store passphrase, if one has been set.
fn store_key() -> Option<String> {
    store_key_slot().lock().unwrap().clone()
}

/// Marker file written inside an encrypted store dir, so a later launch can tell an
/// encrypted store from a legacy plaintext one WITHOUT trying (and failing) to open it.
fn enc_marker(store_dir: &str) -> std::path::PathBuf {
    std::path::Path::new(store_dir).join(".enc-v1")
}

/// Record that `store_dir` holds an encrypted store (only meaningful when a key is set).
fn mark_encrypted(store_dir: &str) {
    if store_key().is_some() {
        let _ = std::fs::write(enc_marker(store_dir), b"1");
    }
}

/// Global multi-thread tokio runtime that all async SDK work runs on. Every native
/// entry point passes through here, so it doubles as the per-process chokepoint that
/// installs the crypto tracing capture before any SDK work can log.
fn runtime() -> &'static tokio::runtime::Runtime {
    init_crypto_tracing();
    static RT: OnceLock<tokio::runtime::Runtime> = OnceLock::new();
    RT.get_or_init(|| {
        tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .expect("failed to build tokio runtime")
    })
}

// ---------------------------------------------------------------------------
// Crypto log: an in-memory ring of matrix-sdk tracing lines, surfaced through the
// getCryptoLog RPC into the Diagnostics report. This is the discriminator the UTD
// investigation lacked (internal notes): a room key that was DELIVERED but
// failed olm decryption (poisoned one-time key / wedged session — client side) logs
// loudly in matrix-sdk-crypto, while a key that NEVER ARRIVED logs nothing. Metadata
// only — event/session/device ids, no message content, no tokens — matching the
// existing debug-report privacy contract. The ring is per-process and dies with it
// (fine: after the extension-sync fix, all to-device processing happens in the app).
// ---------------------------------------------------------------------------

/// Max lines kept (a ring: oldest dropped first) and max chars per line.
///
/// Both values were raised after the first real capture (2026-08-16) proved them
/// wrong in a way that cost us the answer:
/// - The old 400-char clip cut every `decrypt_room_event` line *before* its message.
///   That span's fields (room/event/session/sender ids) alone run ~380 chars, so the
///   report kept the context and threw away `Failed to decrypt a room event: {e}` —
///   the one token distinguishing `MissingRoomKey` (never arrived) from an Olm
///   failure (arrived, undecryptable). 2000 keeps the whole line.
/// - The old 1200-line ring sounded generous but held only ~34 seconds of a busy
///   device (the noise below dominated), so the capture window missed the actual
///   send. 4000 lines with the noise silenced spans many minutes.
const CRYPTO_LOG_CAP: usize = 4000;
const CRYPTO_LOG_LINE_MAX: usize = 2000;

fn crypto_log_buf() -> &'static Mutex<std::collections::VecDeque<String>> {
    static B: OnceLock<Mutex<std::collections::VecDeque<String>>> = OnceLock::new();
    B.get_or_init(|| Mutex::new(std::collections::VecDeque::new()))
}

/// Push one line into a capped ring, trimming to CRYPTO_LOG_LINE_MAX on a char
/// boundary (a mid-codepoint byte slice would panic). Pure — unit-tested directly.
fn push_capped(buf: &mut std::collections::VecDeque<String>, line: &str) {
    let line = line.trim_end();
    if line.is_empty() {
        return;
    }
    let clipped = match line.char_indices().nth(CRYPTO_LOG_LINE_MAX) {
        Some((byte_idx, _)) => format!("{}…", &line[..byte_idx]),
        None => line.to_owned(),
    };
    while buf.len() >= CRYPTO_LOG_CAP {
        buf.pop_front();
    }
    buf.push_back(clipped);
}

/// io::Write sink the fmt layer writes formatted events into (one event ≈ one line).
struct CryptoLogWriter;
impl std::io::Write for CryptoLogWriter {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        if let Ok(s) = std::str::from_utf8(bytes) {
            let mut buf = crypto_log_buf().lock().unwrap();
            for line in s.lines() {
                push_capped(&mut buf, line);
            }
        }
        Ok(bytes.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// Install the process-global tracing subscriber that feeds the crypto log ring.
/// matrix_sdk_crypto at DEBUG (decrypt failures, key shares, unwedging, OTK counts),
/// everything else at WARN so unrelated chatter doesn't wash the ring out. Idempotent;
/// `try_init` quietly loses to any subscriber a test harness may have installed first.
fn init_crypto_tracing() {
    static INIT: OnceLock<()> = OnceLock::new();
    INIT.get_or_init(|| {
        use tracing_subscriber::{filter::Targets, layer::SubscriberExt, util::SubscriberInitExt};
        let filter = Targets::new()
            .with_default(tracing::level_filters::LevelFilter::WARN)
            .with_target("matrix_sdk_crypto", tracing::level_filters::LevelFilter::DEBUG)
            .with_target("matrix_sdk::encryption", tracing::level_filters::LevelFilter::DEBUG)
            // Our own to-device telemetry (log_to_device) — the first-party
            // "did the key actually arrive?" record, independent of SDK log levels.
            .with_target(TO_DEVICE_TARGET, tracing::level_filters::LevelFilter::INFO)
            // Silenced: `matrix_sdk::room` emits an ERROR ("Could not compute power
            // levels for push conditions") per timeline item whenever the local state
            // cache lacks power levels — harmless, and in the first real capture it was
            // the single largest consumer of the ring, evicting the crypto lines we
            // built this for. The decrypt_room_event WARNs we care about come from
            // `matrix_sdk_crypto::machine`, so they are unaffected by this.
            .with_target("matrix_sdk::room", tracing::level_filters::LevelFilter::OFF);
        let layer = tracing_subscriber::fmt::layer()
            .with_ansi(false)
            .with_target(true)
            .with_writer(|| CryptoLogWriter);
        let _ = tracing_subscriber::registry().with(filter).with(layer).try_init();
    });
}

/// Tracing target for our own to-device telemetry (see `log_to_device`).
const TO_DEVICE_TARGET: &str = "bread_chat::todevice";

/// Summarise one to-device event for the crypto log. Returns the line body, or None
/// for the high-volume boring ones we don't want filling the ring.
///
/// This is the record the whole UTD investigation turned on: a Megolm room key is
/// delivered as a to-device event, so this line existing (or not) at the moment a
/// message was sent is the difference between "the homeserver never delivered the
/// key" and "it arrived and we failed to decrypt it" — a distinction no amount of
/// server-side or receiver-health inspection could settle (internal notes).
///
/// Privacy: ids and types only. The `session_key` inside an `m.room_key` is the
/// actual secret — it is never read here, never logged, and must stay that way.
fn to_device_line(ev: &matrix_sdk::deserialized_responses::ProcessedToDeviceEvent) -> Option<String> {
    use matrix_sdk::deserialized_responses::ProcessedToDeviceEvent as P;

    let v: serde_json::Value = serde_json::from_str(ev.as_raw().json().get()).ok()?;
    let ty = v.get("type").and_then(|t| t.as_str()).unwrap_or("(no type)");
    let sender = v.get("sender").and_then(|s| s.as_str()).unwrap_or("");
    // Room keys carry the room + session they unlock; that pairing is what lets us
    // line a delivery up against a specific undecryptable message.
    let key_ids = |v: &serde_json::Value| {
        let room = v.pointer("/content/room_id").and_then(|r| r.as_str()).unwrap_or("");
        let session = v.pointer("/content/session_id").and_then(|s| s.as_str()).unwrap_or("");
        format!(" room_id={room} session_id={session}")
    };

    match ev {
        P::Decrypted { .. } => {
            let is_key = ty == "m.room_key" || ty == "m.forwarded_room_key";
            // Decrypted non-key traffic (verification, secret gossip) is noise here.
            if !is_key {
                return None;
            }
            Some(format!("to-device DECRYPTED type={ty} sender={sender}{}", key_ids(&v)))
        }
        // The loud one: the message reached us but Olm could not open it — a wedged or
        // poisoned session. Always logged, whatever the type.
        P::UnableToDecrypt { utd_info, .. } => Some(format!(
            "to-device UNABLE_TO_DECRYPT type={ty} sender={sender} reason={:?}",
            utd_info.reason
        )),
        P::Invalid(_) => Some(format!("to-device INVALID type={ty} sender={sender}")),
        P::PlainText(_) => {
            // An unencrypted m.room_key would itself be a red flag worth seeing.
            if ty == "m.room_key" || ty == "m.forwarded_room_key" {
                Some(format!("to-device PLAINTEXT type={ty} sender={sender}{}", key_ids(&v)))
            } else {
                None
            }
        }
    }
}

/// Log the interesting to-device events one sync delivered (see `to_device_line`).
fn log_to_device(events: &[matrix_sdk::deserialized_responses::ProcessedToDeviceEvent]) {
    for ev in events {
        if let Some(line) = to_device_line(ev) {
            tracing::info!(target: TO_DEVICE_TARGET, "{line}");
        }
    }
}

// ---------------------------------------------------------------------------
// Rekey protocol (app-level room-key recovery).
//
// The confirmed cause of permanent `missing_megolm_session` (internal notes,
// 2026-08-16): a SENDER's outbound megolm session is recorded as `Shared` with a
// receiver's device that never actually got the key. Nothing in Matrix retries — the
// sender sees the session as shared, and matrix-rust-sdk only ever sends
// `m.room_key_request` to your OWN devices (`request_recipient = self.user_id()`), so a
// one-device user has no recovery path at all.
//
// We control both ends, so we add the cross-user step the SDK declines to provide: the
// receiver asks the sender to drop that outbound session. `Room::discard_room_key` makes
// the sender's NEXT message create a fresh session, which is then shared with everyone —
// including us. Deliberately plain-text to-device (the payload is a room id, no secrets),
// exactly as the spec's own `m.room_key_request` is.
//
// Scope, honestly: this repairs FUTURE messages. Messages already encrypted with the
// discarded session stay unreadable — their key is gone from the sender too. It also
// cannot fix a wedged Olm channel (a fresh megolm key would ride the same broken
// channel); that case still needs the receiving device to be re-registered.
// ---------------------------------------------------------------------------

const REKEY_REQUEST_TYPE: &str = "chat.bread.rekey_request";
/// How long before we'll re-ask about the SAME broken megolm session (see
/// `auto_request_rekey` for why the key includes the session). One request per session is
/// normally all that can help, so this is deliberately long — it exists only to eventually
/// retry a request that was lost in flight, not to nag. A newly-broken session has a new id
/// and is asked about immediately regardless. The manual chat-info button bypasses this
/// entirely: a user tapping "Fix missing messages" means now.
const REKEY_AUTO_COOLDOWN_MS: i64 = 24 * 60 * 60 * 1000;
/// Throttle on ACTING on inbound requests, so N peers asking at once can't make us rotate
/// N times (each rotation costs a key share to every device in the room).
const REKEY_HONOUR_COOLDOWN_MS: i64 = 60 * 1000;

fn rekey_clock() -> &'static Mutex<std::collections::HashMap<String, i64>> {
    static C: OnceLock<Mutex<std::collections::HashMap<String, i64>>> = OnceLock::new();
    C.get_or_init(|| Mutex::new(std::collections::HashMap::new()))
}

/// True if `key` is outside its cooldown, recording `now` when it is. Pure enough to test:
/// the caller supplies the clock.
fn cooldown_elapsed(key: &str, window_ms: i64, now: i64) -> bool {
    let mut map = rekey_clock().lock().unwrap();
    match map.get(key) {
        Some(&last) if now.saturating_sub(last) < window_ms => false,
        _ => {
            map.insert(key.to_owned(), now);
            true
        }
    }
}

/// Ask `targets` to drop their outbound megolm session for `room_id`, so their next
/// message re-shares a fresh key with us. Returns how many users were asked.
async fn send_rekey_request(
    client: &matrix_sdk::Client,
    room_id: &str,
    targets: &[matrix_sdk::ruma::OwnedUserId],
) -> Result<usize, CoreError> {
    use matrix_sdk::ruma::{
        api::client::to_device::send_event_to_device, to_device::DeviceIdOrAllDevices,
        TransactionId,
    };
    use std::collections::BTreeMap;

    if targets.is_empty() {
        return Ok(0);
    }
    let content = matrix_sdk::ruma::serde::Raw::new(&serde_json::json!({
        "room_id": room_id,
        "requesting_device_id": client.device_id().map(|d| d.to_string()).unwrap_or_default(),
    }))
    .map_err(fail)?
    .cast_unchecked();

    let mut messages: send_event_to_device::v3::Messages = BTreeMap::new();
    for user in targets {
        let mut per_device = BTreeMap::new();
        per_device.insert(DeviceIdOrAllDevices::AllDevices, content.clone());
        messages.insert(user.clone(), per_device);
    }
    let request = send_event_to_device::v3::Request::new_raw(
        REKEY_REQUEST_TYPE.into(),
        TransactionId::new(),
        messages,
    );
    client.send(request).await.map_err(fail)?;
    tracing::info!(
        target: TO_DEVICE_TARGET,
        "rekey SENT room_id={room_id} targets={}",
        targets.len()
    );
    Ok(targets.len())
}

/// Every joined member of `room` except me — the default targets when we don't know which
/// sender is broken (the manual button, which is used precisely when the user can't tell).
async fn other_members(room: &matrix_sdk::Room, me: &str) -> Vec<matrix_sdk::ruma::OwnedUserId> {
    room.members_no_sync(matrix_sdk::RoomMemberships::JOIN)
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|m| m.user_id().to_owned())
        .filter(|u| u.as_str() != me)
        .collect()
}

/// Act on an inbound rekey request: drop our outbound session for that room so the next
/// message we send re-shares to everyone. Ignores requests from anyone who isn't a joined
/// member of the room in question — the worst a stranger could otherwise do is force
/// pointless key rotations.
async fn honour_rekey_request(client: &matrix_sdk::Client, sender: &str, room_id: &str) {
    use matrix_sdk::ruma::{RoomId, UserId};

    let (Ok(rid), Ok(uid)) = (RoomId::parse(room_id), UserId::parse(sender)) else {
        return;
    };
    let Some(room) = client.get_room(&rid) else { return };
    let is_member = matches!(
        room.get_member_no_sync(&uid).await,
        Ok(Some(m)) if m.membership() == &matrix_sdk::ruma::events::room::member::MembershipState::Join
    );
    if !is_member {
        tracing::warn!(
            target: TO_DEVICE_TARGET,
            "rekey IGNORED (not a joined member) room_id={room_id} sender={sender}"
        );
        return;
    }
    if !cooldown_elapsed(&format!("honour:{room_id}"), REKEY_HONOUR_COOLDOWN_MS, now_ms()) {
        return;
    }
    match room.discard_room_key().await {
        Ok(()) => tracing::info!(
            target: TO_DEVICE_TARGET,
            "rekey HONOURED room_id={room_id} sender={sender} — outbound session discarded, \
             next message re-shares"
        ),
        Err(e) => tracing::warn!(
            target: TO_DEVICE_TARGET,
            "rekey FAILED room_id={room_id} sender={sender}: {e}"
        ),
    }
}

/// How often we'll bump our own device list to heal a broken Olm channel. Deliberately
/// rare: it makes every peer sharing a room with us re-run /keys/query.
const OLM_HEAL_COOLDOWN_MS: i64 = 60 * 60 * 1000;

/// Re-PUT our own device metadata, which bumps our device-list version on the homeserver.
/// Every user sharing an encrypted room with us then gets `device_lists.changed`, re-queries
/// our keys, and — finding an identity key they have no Olm session for — claims a fresh
/// one-time key and builds a NEW Olm channel to us.
///
/// This is the only lever we have for the Olm half of the problem. matrix-sdk 0.18 exposes
/// no way to unwedge a session or force a key re-query: `Client::base_client` and
/// `Client::olm_machine` are both crate-private, and `Encryption::get_user_devices` only
/// reads the local store. Bumping the device list goes through the ordinary public
/// `/devices/{id}` endpoint and gets the same result via the spec's own machinery.
async fn touch_device_list(client: &matrix_sdk::Client) -> Result<(), CoreError> {
    use matrix_sdk::ruma::api::client::device::update_device;
    let device_id = client.device_id().ok_or_else(|| fail("no device id"))?.to_owned();
    let mut request = update_device::v3::Request::new(device_id);
    // Same name it already has — the point is the version bump, not the value.
    request.display_name = Some("Bread Chat".to_owned());
    client.send(request).await.map_err(fail)?;
    Ok(())
}

/// The Olm half of room-key recovery.
///
/// A to-device message we cannot decrypt means the channel itself is broken, not just the
/// room key: either the sender's ratchet has diverged from ours, or (the case that forced a
/// reinstall on 2026-08-16) they are encrypting to a stale identity key for us, which
/// surfaces as `MissingCiphertext` / "Olm event doesn't contain a ciphertext for our key".
///
/// matrix-sdk auto-heals only ONE of those: `machine/mod.rs` calls `mark_device_as_wedged`
/// solely for `OlmError::SessionWedged`, so a `MissingCiphertext` is reported as
/// undecryptable and then nothing — no retry, no re-query, ever. That pair stays broken
/// until someone reinstalls. Sending a fresh megolm key does NOT help, because it would
/// travel down the same broken channel; the channel has to be rebuilt first.
async fn heal_olm_channel(
    client: &matrix_sdk::Client,
    events: &[matrix_sdk::deserialized_responses::ProcessedToDeviceEvent],
) {
    use matrix_sdk::deserialized_responses::ProcessedToDeviceEvent as P;
    if !events.iter().any(|e| matches!(e, P::UnableToDecrypt { .. })) {
        return;
    }
    if !cooldown_elapsed("olm-heal", OLM_HEAL_COOLDOWN_MS, now_ms()) {
        return;
    }
    match touch_device_list(client).await {
        Ok(()) => tracing::info!(
            target: TO_DEVICE_TARGET,
            "olm HEAL: bumped our device list after an undecryptable to-device event — \
             peers will re-query our keys and rebuild their Olm channel to us"
        ),
        Err(e) => {
            tracing::warn!(target: TO_DEVICE_TARGET, "olm HEAL FAILED: {e}")
        }
    }
}

/// Scan one sync's to-device events for rekey requests and act on them.
async fn handle_rekey_requests(
    client: &matrix_sdk::Client,
    events: &[matrix_sdk::deserialized_responses::ProcessedToDeviceEvent],
) {
    for ev in events {
        let Ok(v) = serde_json::from_str::<serde_json::Value>(ev.as_raw().json().get()) else {
            continue;
        };
        if v.get("type").and_then(|t| t.as_str()) != Some(REKEY_REQUEST_TYPE) {
            continue;
        }
        let (Some(sender), Some(room_id)) = (
            v.get("sender").and_then(|s| s.as_str()),
            v.pointer("/content/room_id").and_then(|r| r.as_str()),
        ) else {
            continue;
        };
        honour_rekey_request(client, sender, room_id).await;
    }
}

/// Automatic half: after building a timeline, ask the senders of anything we couldn't
/// decrypt to re-share. Best-effort and silent — the user just sees messages start
/// arriving again.
///
/// Throttled per (room, sender, **megolm session**) rather than per sender. That
/// distinction matters: a request makes the sender DISCARD the session, so the messages
/// already encrypted with it can never be recovered — asking a second time about the same
/// session accomplishes nothing and costs everyone in the room a key rotation. Keying on
/// the session means each broken session provokes exactly one request, and permanently
/// unreadable history stops generating traffic once it has been asked about. A genuinely
/// new breakage carries a new session id and is asked about immediately.
async fn auto_request_rekey(
    client: &matrix_sdk::Client,
    room_id: &str,
    items: &[serde_json::Value],
    me: &str,
) {
    use matrix_sdk::ruma::UserId;
    let mut pending: std::collections::BTreeSet<(String, String)> = Default::default();
    for item in items {
        if item.get("system").and_then(|s| s.as_str()) != Some("utd") {
            continue;
        }
        let Some(sender) = item.get("sender").and_then(|s| s.as_str()) else { continue };
        if sender.is_empty() || sender == me {
            continue;
        }
        // No session id (a malformed event) ⇒ fall back to the sender alone, so we still
        // ask once rather than not at all.
        let session = item.get("utdSessionId").and_then(|s| s.as_str()).unwrap_or("");
        pending.insert((sender.to_owned(), session.to_owned()));
    }
    let now = now_ms();
    let targets: Vec<_> = pending
        .into_iter()
        .filter(|(sender, session)| {
            cooldown_elapsed(
                &format!("auto:{room_id}:{sender}:{session}"),
                REKEY_AUTO_COOLDOWN_MS,
                now,
            )
        })
        .filter_map(|(sender, _)| UserId::parse(&sender).ok())
        .collect::<std::collections::BTreeSet<_>>() // one request per sender per pass
        .into_iter()
        .collect();
    if targets.is_empty() {
        return;
    }
    // Log a failure too: a silently-swallowed send made "no rekey line in the log"
    // ambiguous between "nothing to ask" and "the ask never left the device".
    if let Err(e) = send_rekey_request(client, room_id, &targets).await {
        tracing::warn!(target: TO_DEVICE_TARGET, "rekey SEND FAILED room_id={room_id}: {e}");
    }
}

/// Manual half: the chat-info "Fix missing messages" button. Asks every other member to
/// re-share this room's key, ignoring the automatic cooldown. Returns {asked}.
pub fn request_rekey(room_id: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    let me = client.user_id().map(|u| u.to_string()).unwrap_or_default();
    runtime().block_on(async move {
        use matrix_sdk::ruma::RoomId;
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let targets = other_members(&room, &me).await;
        let asked = send_rekey_request(&client, &room_id, &targets).await?;
        serde_json::to_string(&serde_json::json!({ "asked": asked })).map_err(fail)
    })
}

/// The captured crypto log as {lines, log} for the Diagnostics report. Routed through
/// rpc_call only (no uniffi export — avoids regenerating the bindings).
pub fn get_crypto_log() -> Result<String, CoreError> {
    init_crypto_tracing();
    let buf = crypto_log_buf().lock().unwrap();
    let joined = buf.iter().map(String::as_str).collect::<Vec<_>>().join("\n");
    serde_json::to_string(&serde_json::json!({ "lines": buf.len(), "log": joined })).map_err(fail)
}

/// Empty the ring (start a clean capture window before reproducing a bug).
pub fn clear_crypto_log() -> Result<String, CoreError> {
    crypto_log_buf().lock().unwrap().clear();
    Ok(r#"{"cleared":true}"#.to_string())
}

/// Build a client that restores an existing Matrix session (same device — no new
/// login) against a SQLite store at `store_path`. Shared by the slices below.
async fn build_restored_client(
    base_url: &str,
    user_id: &str,
    device_id: &str,
    access_token: &str,
    refresh_token: Option<&str>,
    store_path: &str,
) -> Result<matrix_sdk::Client, CoreError> {
    // A crypto store is bound to one (user, device). Namespace the store dir per
    // device so a session that rotates its device_id starts a fresh store instead
    // of colliding ("account in the store doesn't match") with a stale one.
    let store_dir = format!("{store_path}/{device_id}");
    build_client_in_dir(
        base_url,
        user_id,
        device_id,
        access_token,
        refresh_token,
        &store_dir,
        "bread-chat-app",
    )
    .await
}

/// Restore a Matrix session into an EXACT store dir (no per-device namespacing) with
/// a caller-chosen cross-process lock name. The persistent native device (native_login
/// + resume_session) uses a fixed dir so cold-launch resume finds the same store.
async fn build_client_in_dir(
    base_url: &str,
    user_id: &str,
    device_id: &str,
    access_token: &str,
    refresh_token: Option<&str>,
    store_dir: &str,
    lock_name: &str,
) -> Result<matrix_sdk::Client, CoreError> {
    use matrix_sdk::{
        authentication::{matrix::MatrixSession, SessionTokens},
        ruma::{OwnedDeviceId, OwnedUserId},
        SessionMeta,
    };

    std::fs::create_dir_all(store_dir).map_err(fail)?;
    let user: OwnedUserId = user_id.parse().map_err(fail)?;
    let device: OwnedDeviceId = OwnedDeviceId::from(device_id);

    // Open the store with the at-rest encryption passphrase (None ⇒ legacy plaintext).
    // handle_refresh_tokens: when the homeserver issues a refresh token, the SDK renews an
    // expired access token in-place (on THIS device) instead of erroring — preventing the
    // expiry→re-login→new-device sprawl. Inert if the server never issues one.
    let key = store_key();
    let client = matrix_sdk::Client::builder()
        .homeserver_url(base_url)
        .sqlite_store(store_dir, key.as_deref())
        .handle_refresh_tokens()
        .build()
        .await
        .map_err(fail)?;

    client
        .restore_session(MatrixSession {
            meta: SessionMeta { user_id: user, device_id: device },
            tokens: SessionTokens {
                access_token: access_token.to_owned(),
                refresh_token: refresh_token.map(|t| t.to_owned()),
            },
        })
        .await
        .map_err(fail)?;

    // Cross-process crypto-store lock: serialises OlmMachine access between the app
    // and the Notification Service Extension sharing this App-Group store. Safe to
    // enable with a single process today; required once the NSE lands.
    client
        .encryption()
        .enable_cross_process_store_lock(lock_name.to_owned())
        .await
        .map_err(fail)?;

    mark_encrypted(store_dir);
    Ok(client)
}

/// Fixed store dir for the persistent native device (created by native_login,
/// re-opened by resume_session). Not device-namespaced: one native device per install.
fn native_session_dir(store_path: &str) -> String {
    format!("{store_path}/native-login")
}
const NATIVE_LOCK: &str = "bread-chat-native";

// ---------------------------------------------------------------------------
// Phase 1 foundation: a long-lived client + running sync loop that pushes events
// back to RN via an EventSink callback (native -> RN channel). Replaces the
// build-a-client-per-call pattern. See src/crypto/NATIVE_CRYPTO_PLAN.md.
// ---------------------------------------------------------------------------

/// Native -> RN event channel. The Swift module implements this and forwards to
/// the Expo module's `sendEvent("onEvent", ...)`.
#[uniffi::export(callback_interface)]
pub trait EventSink: Send + Sync {
    fn emit(&self, name: String, data_json: String);
}

fn client_slot() -> &'static Mutex<Option<matrix_sdk::Client>> {
    static C: OnceLock<Mutex<Option<matrix_sdk::Client>>> = OnceLock::new();
    C.get_or_init(|| Mutex::new(None))
}
// The sync future is !Send (matrix-sdk-crypto's Olm path holds a non-Send type
// across an await), so it can't be tokio::spawn'd — it runs on a dedicated thread
// with a current-thread runtime instead, cancelled via this flag.
fn stop_flag() -> &'static AtomicBool {
    static F: OnceLock<AtomicBool> = OnceLock::new();
    F.get_or_init(|| AtomicBool::new(false))
}
/// Wall-clock ms of the last successful sync — surfaced in the debug panel as
/// "sync freshness" (a stale value points at a broken/stalled transport).
fn last_sync_at() -> &'static std::sync::atomic::AtomicI64 {
    static S: OnceLock<std::sync::atomic::AtomicI64> = OnceLock::new();
    S.get_or_init(|| std::sync::atomic::AtomicI64::new(0))
}
fn sink_slot() -> &'static Mutex<Option<Arc<dyn EventSink>>> {
    static K: OnceLock<Mutex<Option<Arc<dyn EventSink>>>> = OnceLock::new();
    K.get_or_init(|| Mutex::new(None))
}

fn emit_event(name: &str, data_json: &str) {
    let sink = sink_slot().lock().unwrap().clone();
    if let Some(sink) = sink {
        sink.emit(name.to_owned(), data_json.to_owned());
    }
}

/// Register the native -> RN event sink (called once by the Swift module on load).
#[uniffi::export]
pub fn set_event_sink(sink: Box<dyn EventSink>) {
    *sink_slot().lock().unwrap() = Some(Arc::from(sink));
}

/// Start (or restart) the live session: restore the client, then run a background
/// sync loop that emits `sync` + `rooms-changed` events. Returns once the client
/// is built; the loop keeps running until `stop_session`.
#[uniffi::export]
pub fn start_session(
    base_url: String,
    user_id: String,
    device_id: String,
    access_token: String,
    refresh_token: String,
    store_path: String,
) -> Result<(), CoreError> {
    // Cancel any prior sync loop, then build the new client.
    stop_flag().store(true, Ordering::SeqCst);
    let refresh = opt(&refresh_token);
    let client = runtime().block_on(build_restored_client(
        &base_url, &user_id, &device_id, &access_token, refresh, &store_path,
    ))?;
    *client_slot().lock().unwrap() = Some(client.clone());
    spawn_session_token_watcher(client.clone());
    spawn_sync_loop(client);
    Ok(())
}

/// The MXID localpart (display-name fallback for a notification).
fn localpart(mxid: &str) -> String {
    mxid.trim_start_matches('@').split(':').next().unwrap_or(mxid).to_owned()
}

/// A friendly name for a member: the room nickname (app.breadchat.nicknames), else the
/// MXID localpart. Deliberately does NOT use the server profile display name — that matches
/// the app's on-screen convention (directMessages.displayNameForUser shows the localpart
/// only, ignoring m.room.member displaynames). Otherwise a sender whose profile name differs
/// from their localpart (e.g. it contains emoji or a flag) shows one name in-app and a
/// different one in notifications.
async fn display_name_for(room: &matrix_sdk::Room, mxid: &str) -> String {
    if let Some(nicks) =
        state_content(room, NICKNAME_TYPE).await.and_then(|c| c.get("nicknames").cloned())
    {
        if let Some(n) = nicks.get(mxid).and_then(|n| n.as_str()) {
            if !n.trim().is_empty() {
                return n.trim().to_owned();
            }
        }
    }
    localpart(mxid)
}

/// Resolve a board's title from its announcement event id, for "X posted on <title>"
/// notifications on a board comment (`app.breadchat.board_message` carries only the board's
/// event id, not its title). Best-effort: fetches + decrypts the `BOARD_TYPE` event from the
/// store; `None` if it can't be found/decrypted, so the caller falls back to a generic name.
async fn board_title_for(room: &matrix_sdk::Room, board_id: &str) -> Option<String> {
    if board_id.is_empty() {
        return None;
    }
    let eid = matrix_sdk::ruma::EventId::parse(board_id).ok()?;
    let ev = room.event(&eid, None).await.ok()?;
    let v: serde_json::Value = serde_json::from_str(ev.raw().json().get()).ok()?;
    if v.get("type").and_then(|t| t.as_str()) != Some(BOARD_TYPE) {
        return None;
    }
    v.pointer("/content/title").and_then(|t| t.as_str()).map(str::to_owned)
}

/// Emit a `notify` event (NotifyPayload shape) for one incoming, decrypted message
/// event — the RN side turns it into a rich local notification. Mirrors the webhost's
/// 'notify' emit so useMessageNotifications is unchanged. Skips my own messages, edits,
/// and redactions.
async fn emit_notify_for(
    room: &matrix_sdk::Room,
    room_name: &str,
    is_dm: bool,
    me: &str,
    raw: &str,
) {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(raw) else { return };
    let ty = v.get("type").and_then(|t| t.as_str());
    // A message, a chat-event announcement (notified as "X invited you to <event>"), a board
    // announcement ("X posted a board: <title>"), or a board comment ("X posted on <title>").
    let is_event = ty == Some(EVENT_TYPE);
    let is_board = ty == Some(BOARD_TYPE);
    let is_board_post = ty == Some(BOARD_MESSAGE_TYPE);
    if ty != Some("m.room.message") && !is_event && !is_board && !is_board_post {
        return;
    }
    if v.pointer("/unsigned/redacted_because").is_some() {
        return;
    }
    // An m.replace edit shouldn't re-notify (message edit or event edit).
    if v.pointer("/content/m.relates_to/rel_type").and_then(|r| r.as_str()) == Some("m.replace") {
        return;
    }
    let sender = v.get("sender").and_then(|s| s.as_str()).unwrap_or("");
    if sender.is_empty() || sender == me {
        return;
    }
    let sender_name = display_name_for(room, sender).await;
    // Am I intentionally @-mentioned? Directly (m.mentions.user_ids contains me) or via
    // @room. Drives a distinct "mentioned you" notification + sound on the RN side.
    let mentioned = v
        .pointer("/content/m.mentions/user_ids")
        .and_then(|u| u.as_array())
        .map(|a| a.iter().any(|x| x.as_str() == Some(me)))
        .unwrap_or(false)
        || v.pointer("/content/m.mentions/room").and_then(|r| r.as_bool()).unwrap_or(false);
    // Avatar mxc for the notification icon (sender's for a DM, room's for a group). Just the
    // URL — RN resolves + caches the pixels via resolveAvatar and hands them to the native
    // communication-notification presenter. Cheap: reads cached state, no media fetch here.
    let avatar_url = if is_dm {
        match matrix_sdk::ruma::UserId::parse(sender) {
            Ok(uid) => match room.get_member(&uid).await {
                Ok(Some(m)) => m.avatar_url().map(|u| u.to_string()),
                _ => None,
            },
            Err(_) => None,
        }
    } else {
        room.avatar_url().map(|u| u.to_string())
    };
    let mut payload = serde_json::json!({
        "roomId": room.room_id().as_str(),
        "eventId": v.get("event_id").and_then(|e| e.as_str()).unwrap_or(""),
        "roomName": room_name,
        "senderId": sender,
        "senderName": sender_name,
        "msgtype": v.pointer("/content/msgtype").and_then(|m| m.as_str()).unwrap_or("m.text"),
        "mimetype": v.pointer("/content/info/mimetype").and_then(|m| m.as_str()),
        "body": v.pointer("/content/body").and_then(|b| b.as_str()).unwrap_or(""),
        "isDm": is_dm,
        "mine": false,
        "mentioned": mentioned,
        "avatarUrl": avatar_url,
    });
    // Event announcement: carry the event name so RN titles it by sender/group and bodies it
    // "<sender> invited you to <event>".
    if is_event {
        let name = v.pointer("/content/name").and_then(|n| n.as_str()).unwrap_or("");
        payload["event"] = serde_json::json!({ "name": name });
        payload["body"] = serde_json::json!(name);
    }
    // Board announcement: carry the title so RN titles it by sender/group and bodies it
    // "<sender> posted a board: <title>".
    if is_board {
        let title = v.pointer("/content/title").and_then(|t| t.as_str()).unwrap_or("");
        payload["board"] = serde_json::json!({ "title": title });
        payload["body"] = serde_json::json!(title);
    }
    // Board comment: resolve the board's title so RN bodies it "<sender> posted on <title>".
    if is_board_post {
        let board_id = v.pointer("/content/boardId").and_then(|b| b.as_str()).unwrap_or("");
        let title = board_title_for(room, board_id).await.unwrap_or_default();
        payload["boardPost"] = serde_json::json!({ "title": title });
        payload["body"] = serde_json::json!(title);
    }
    emit_event("notify", &payload.to_string());
}

/// Run `client.sync` on a dedicated thread (the sync future is !Send) emitting
/// `sync` + `rooms-changed` each iteration; cancelled via `stop_flag`.
fn spawn_sync_loop(client: matrix_sdk::Client) {
    stop_flag().store(false, Ordering::SeqCst);
    // Backfill undecryptable messages the moment their key lands (self-heal forward,
    // initial share, or backup). Fire-and-forget, like spawn_backup_download.
    spawn_room_key_watcher(client.clone());
    std::thread::Builder::new()
        .name("matrix-sync".into())
        .spawn(move || {
            let rt = match tokio::runtime::Builder::new_current_thread().enable_all().build() {
                Ok(rt) => rt,
                Err(_) => return,
            };
            let first = Arc::new(AtomicBool::new(true));
            let cb_client = client.clone();
            rt.block_on(async move {
                let _ = client
                    .sync_with_result_callback(
                        matrix_sdk::config::SyncSettings::default(),
                        move |res| {
                            let first = first.clone();
                            let client = cb_client.clone();
                            async move {
                                if stop_flag().load(Ordering::SeqCst) {
                                    return Ok(matrix_sdk::LoopCtrl::Break);
                                }
                                if let Ok(response) = &res {
                                    last_sync_at().store(now_ms(), Ordering::SeqCst);
                                    // Record every room key this sync delivered (and every
                                    // to-device event we couldn't open) before anything else
                                    // touches the response — the UTD discriminator.
                                    log_to_device(&response.to_device);
                                    // A peer can't decrypt us: drop that room's outbound
                                    // session so our next message re-shares its key.
                                    handle_rekey_requests(&client, &response.to_device).await;
                                    // We can't decrypt a peer: the Olm channel itself is
                                    // broken, so rebuild it (megolm rekeying alone would
                                    // ride the same broken channel).
                                    heal_olm_channel(&client, &response.to_device).await;
                                    let is_first = first.swap(false, Ordering::Relaxed);
                                    let state = if is_first { "PREPARED" } else { "SYNCING" };
                                    let me =
                                        client.user_id().map(|u| u.to_string()).unwrap_or_default();
                                    emit_event("sync", &format!("{{\"state\":\"{state}\"}}"));
                                    // After the first sync, account data (SSSS/backup) is
                                    // loaded → the crypto gate status is knowable. Nudge
                                    // useCrypto to (re-)fetch getCryptoStatus.
                                    if is_first {
                                        emit_event("crypto-changed", "");
                                    }
                                    // Only re-pull the room list when something actually
                                    // changed (getRooms decrypts each room's last message,
                                    // so avoid running it on empty long-poll returns).
                                    let rooms = &response.rooms;
                                    if !rooms.joined.is_empty()
                                        || !rooms.invited.is_empty()
                                        || !rooms.left.is_empty()
                                    {
                                        emit_event("rooms-changed", "");
                                    }
                                    // Per-room timeline-changed so useRoom refreshes live +
                                    // typing-changed from the room's ephemeral m.typing.
                                    for (room_id, update) in &response.rooms.joined {
                                        if !update.timeline.events.is_empty() {
                                            emit_event(
                                                "timeline-changed",
                                                &format!("{{\"roomId\":\"{}\"}}", room_id.as_str()),
                                            );
                                        }
                                        for eph in &update.ephemeral {
                                            let Ok(v) = serde_json::from_str::<serde_json::Value>(
                                                eph.json().get(),
                                            ) else {
                                                continue;
                                            };
                                            // A read receipt changed → refresh the open chat
                                            // so its "read up to here" avatars move.
                                            if v.get("type").and_then(|t| t.as_str())
                                                == Some("m.receipt")
                                            {
                                                emit_event(
                                                    "timeline-changed",
                                                    &format!(
                                                        "{{\"roomId\":\"{}\"}}",
                                                        room_id.as_str()
                                                    ),
                                                );
                                                continue;
                                            }
                                            if v.get("type").and_then(|t| t.as_str())
                                                != Some("m.typing")
                                            {
                                                continue;
                                            }
                                            let users: Vec<&str> = v
                                                .pointer("/content/user_ids")
                                                .and_then(|u| u.as_array())
                                                .map(|a| {
                                                    a.iter()
                                                        .filter_map(|x| x.as_str())
                                                        .filter(|u| *u != me)
                                                        .collect()
                                                })
                                                .unwrap_or_default();
                                            emit_event(
                                                "typing-changed",
                                                &serde_json::json!({
                                                    "roomId": room_id.as_str(),
                                                    "userIds": users,
                                                })
                                                .to_string(),
                                            );
                                        }
                                    }
                                    // Rich local notifications for genuinely-new incoming
                                    // messages (skip the initial backlog on the first sync).
                                    if !is_first {
                                        for (room_id, update) in &response.rooms.joined {
                                            if update.timeline.events.is_empty() {
                                                continue;
                                            }
                                            let Some(room) = client.get_room(room_id) else {
                                                continue;
                                            };
                                            let room_name = notif_room_title(&room, &me).await;
                                            let is_dm = room.is_direct().await.unwrap_or(false);
                                            for ev in &update.timeline.events {
                                                emit_notify_for(
                                                    &room,
                                                    &room_name,
                                                    is_dm,
                                                    &me,
                                                    ev.raw().json().get(),
                                                )
                                                .await;
                                            }
                                        }
                                    }
                                }
                                Ok(matrix_sdk::LoopCtrl::Continue)
                            }
                        },
                    )
                    .await;
            });
        })
        .ok();
}

/// After a fresh unlock the megolm backup key is imported but room keys are still
/// only in server-side backup — so getRooms can't decrypt any room's last message
/// ("No messages" until you open a chat, which downloads that room's keys). Download
/// every joined room's keys in the background, emitting rooms-changed as each lands so
/// previews fill in. On a dedicated thread since the crypto future is !Send.
fn spawn_backup_download(client: matrix_sdk::Client) {
    std::thread::Builder::new()
        .name("backup-download".into())
        .spawn(move || {
            let rt = match tokio::runtime::Builder::new_current_thread().enable_all().build() {
                Ok(rt) => rt,
                Err(_) => return,
            };
            rt.block_on(async move {
                for room in client.joined_rooms() {
                    let _ = client
                        .encryption()
                        .backups()
                        .download_room_keys_for_room(room.room_id())
                        .await;
                    emit_event("rooms-changed", "");
                    emit_event(
                        "timeline-changed",
                        &format!("{{\"roomId\":\"{}\"}}", room.room_id().as_str()),
                    );
                }
            });
        })
        .ok();
}

/// Watch for room keys arriving (an initial share, a forwarded key from an
/// `m.room_key_request` self-heal, or a backup download) and nudge the affected
/// room's timeline to re-decrypt. A message that was undecryptable — shown as a 🔒
/// placeholder (see `utd_item`) instead of being dropped — then backfills into the
/// real message the instant its key lands, without the user reopening the chat.
/// Runs on its own thread since the crypto stream future is !Send.
fn spawn_room_key_watcher(client: matrix_sdk::Client) {
    std::thread::Builder::new()
        .name("room-key-watch".into())
        .spawn(move || {
            let rt = match tokio::runtime::Builder::new_current_thread().enable_all().build() {
                Ok(rt) => rt,
                Err(_) => return,
            };
            rt.block_on(async move {
                use futures_util::StreamExt;
                let Some(mut stream) = client.encryption().room_keys_received_stream().await else {
                    return;
                };
                while let Some(update) = stream.next().await {
                    if stop_flag().load(Ordering::SeqCst) {
                        break;
                    }
                    let Ok(infos) = update else { continue };
                    // Dedupe rooms so a burst of keys refreshes each chat once.
                    let mut rooms = std::collections::BTreeSet::new();
                    for info in infos {
                        rooms.insert(info.room_id.to_string());
                    }
                    if rooms.is_empty() {
                        continue;
                    }
                    for room_id in &rooms {
                        emit_event(
                            "timeline-changed",
                            &format!("{{\"roomId\":\"{}\"}}", room_id),
                        );
                    }
                    // Refresh the room list too (a decrypted last message → preview fills in).
                    emit_event("rooms-changed", "");
                }
            });
        })
        .ok();
}

/// Watch the SDK's session-change broadcast so token lifecycle events reach RN.
/// - `TokensRefreshed`: the access token was renewed in place (handle_refresh_tokens) — emit the
///   rotated pair so RN re-persists it (else the next cold launch reuses a stale token).
/// - `UnknownToken`: the token is invalid and could NOT be refreshed — emit `auth-invalid` so RN
///   does a clean sign-out. This is the ONLY legitimate forced sign-out (a plain sync/store error
///   never gets here, so it can't mint a new device).
/// A periodic recv timeout lets the loop observe `stop_flag` and exit on session teardown.
fn spawn_session_token_watcher(client: matrix_sdk::Client) {
    std::thread::Builder::new()
        .name("session-token-watch".into())
        .spawn(move || {
            let rt = match tokio::runtime::Builder::new_current_thread().enable_all().build() {
                Ok(rt) => rt,
                Err(_) => return,
            };
            rt.block_on(async move {
                use matrix_sdk::SessionChange;
                use tokio::sync::broadcast::error::RecvError;
                let mut rx = client.subscribe_to_session_changes();
                loop {
                    if stop_flag().load(Ordering::SeqCst) {
                        break;
                    }
                    match tokio::time::timeout(std::time::Duration::from_secs(30), rx.recv()).await {
                        Ok(Ok(SessionChange::TokensRefreshed)) => {
                            if let Some(t) = client.session_tokens() {
                                let payload = serde_json::json!({
                                    "accessToken": t.access_token,
                                    "refreshToken": t.refresh_token,
                                });
                                emit_event("session-tokens-changed", &payload.to_string());
                            }
                        }
                        Ok(Ok(SessionChange::UnknownToken(_))) => {
                            emit_event("auth-invalid", "{}");
                        }
                        Ok(Err(RecvError::Lagged(_))) => continue,
                        Ok(Err(RecvError::Closed)) => break,
                        Err(_elapsed) => continue, // periodic wake to re-check stop_flag
                    }
                }
            });
        })
        .ok();
}

/// Stop the live sync loop (after the current poll) and drop the client.
#[uniffi::export]
pub fn stop_session() {
    stop_flag().store(true, Ordering::SeqCst);
    *client_slot().lock().unwrap() = None;
}

/// Reload crypto state a sibling process may have written to the shared store while the
/// app was backgrounded (the NSE and share extension open the same store; each client
/// build there bumps the store's generation counter). Acquiring the cross-process store
/// lock once makes the SDK compare generations and rebuild its in-memory OlmMachine from
/// the store if they moved — without this, the app's send path was the only place that
/// ever noticed, so receive-side state could stay stale for a whole foreground session.
/// Called by RN on app-foreground (see useForegroundCryptoRefresh). Never syncs; a purely
/// local, cheap no-op when nothing changed. `refreshed:false` = lock momentarily
/// contended (an extension mid-work) — the next foreground/send picks it up instead.
/// Routed through rpc_call only (no uniffi export: avoids regenerating the bindings).
pub fn refresh_crypto_state() -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        let refreshed = client.encryption().try_lock_store_once().await.map_err(fail)?.is_some();
        Ok(serde_json::json!({ "refreshed": refreshed }).to_string())
    })
}

// --- getRooms: full RoomSnapshot[] for the HomeScreen list (mirror of webhost's
// roomToSnapshot). The last message is DECRYPTED natively — the whole point of
// serving the room list from Rust (the WebView can't decrypt native-sent messages).

const AUTO_NAME_FLAG: &str = "app.breadchat.auto_name";
const NICKNAME_TYPE: &str = "app.breadchat.nicknames";
const QUICK_REACTION_TYPE: &str = "app.breadchat.quick_reaction";
const CHAT_THEME_TYPE: &str = "app.breadchat.theme";
const CHAT_BACKGROUND_TYPE: &str = "app.breadchat.background";
const SUBGROUPS_TYPE: &str = "app.breadchat.subgroups";
const METEOR_TYPE: &str = "app.breadchat.meteor";
const METEOR_PHOTO_TYPE: &str = "app.breadchat.meteor_photo";
// A chat event announcement (name + start time). A timeline event so it renders as a bubble
// and RSVPs ride on its m.reaction relations (keys "rsvp:going" | "rsvp:maybe" | "rsvp:declined").
const EVENT_TYPE: &str = "app.breadchat.event";
// A board announcement (title + optional description). A timeline event that renders as a board
// card; everyone can add messages to it, which are BOARD_MESSAGE_TYPE events (below) carrying the
// board's event id, aggregated under the card rather than shown as normal timeline messages.
const BOARD_TYPE: &str = "app.breadchat.board";
const BOARD_MESSAGE_TYPE: &str = "app.breadchat.board_message";

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// The full JSON of a raw state event (either sync or stripped variant).
fn raw_state_json(
    raw: &matrix_sdk::deserialized_responses::RawAnySyncOrStrippedState,
) -> Option<serde_json::Value> {
    use matrix_sdk::deserialized_responses::RawAnySyncOrStrippedState;
    let j = match raw {
        RawAnySyncOrStrippedState::Sync(r) => r.json(),
        RawAnySyncOrStrippedState::Stripped(r) => r.json(),
    };
    serde_json::from_str(j.get()).ok()
}

/// A custom/state event's `content` object from the room's current state (cleartext —
/// state events are never encrypted). None when the event is absent.
async fn state_content(room: &matrix_sdk::Room, ty: &str) -> Option<serde_json::Value> {
    use matrix_sdk::deserialized_responses::RawAnySyncOrStrippedState;
    use matrix_sdk::ruma::events::StateEventType;
    let raw = room.get_state_event(StateEventType::from(ty), "").await.ok().flatten()?;
    // RawAnySyncOrStrippedState wraps a Raw in either variant; both expose the JSON.
    let json = match &raw {
        RawAnySyncOrStrippedState::Sync(r) => r.json(),
        RawAnySyncOrStrippedState::Stripped(r) => r.json(),
    };
    let v: serde_json::Value = serde_json::from_str(json.get()).ok()?;
    v.get("content").cloned()
}

/// The m.room.name string ('' when unnamed) + whether it's our auto roster name.
/// Build an auto-name roster string (every join+invite member's friendly name, sorted,
/// comma-joined) for a group. `extra_ids` are people just invited who may not be in the
/// local store yet, so they're folded in explicitly. Used to keep a group's stored
/// `m.room.name` current so invitees — who only receive stripped invite state — see the
/// whole chat, not just the inviter.
async fn auto_group_name(room: &matrix_sdk::Room, extra_ids: &[String]) -> String {
    use matrix_sdk::RoomMemberships;
    let members =
        room.members_no_sync(RoomMemberships::JOIN | RoomMemberships::INVITE).await.unwrap_or_default();
    let mut names: Vec<String> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for m in &members {
        let uid = m.user_id().as_str().to_owned();
        if seen.insert(uid.clone()) {
            names.push(display_name_for(room, &uid).await);
        }
    }
    for id in extra_ids {
        if seen.insert(id.clone()) {
            names.push(display_name_for(room, id).await);
        }
    }
    names.sort_by(|a, b| a.to_lowercase().cmp(&b.to_lowercase()));
    names.join(", ")
}

/// A group's title for notifications, mirroring the room-list title: an explicit
/// user-set name, else a roster of the OTHER members (excluding me), so an unnamed group
/// still shows who's in it rather than falling back to the sender. For a DM this returns
/// the counterpart's name (callers use the sender's name for DMs instead).
async fn notif_room_title(room: &matrix_sdk::Room, me: &str) -> String {
    let (name, is_auto) = room_name_state(room).await;
    if !name.trim().is_empty() && !is_auto {
        return name; // explicit, user-chosen name
    }
    use matrix_sdk::RoomMemberships;
    let members =
        room.members_no_sync(RoomMemberships::JOIN | RoomMemberships::INVITE).await.unwrap_or_default();
    let mut names: Vec<String> = Vec::new();
    for m in &members {
        let uid = m.user_id().as_str();
        if uid != me {
            names.push(display_name_for(room, uid).await);
        }
    }
    names.sort_by(|a, b| a.to_lowercase().cmp(&b.to_lowercase()));
    names.join(", ")
}

async fn room_name_state(room: &matrix_sdk::Room) -> (String, bool) {
    match state_content(room, "m.room.name").await {
        Some(c) => (
            c.get("name").and_then(|n| n.as_str()).unwrap_or("").to_owned(),
            c.get(AUTO_NAME_FLAG).and_then(|f| f.as_bool()).unwrap_or(false),
        ),
        None => (String::new(), false),
    }
}

/// Parse one raw event into a room-list `lastMessage` (body/sender/ts/eventId), or
/// None if it isn't a renderable, non-redacted m.room.message.
fn last_from_raw(raw: &str) -> Option<serde_json::Value> {
    let v: serde_json::Value = serde_json::from_str(raw).ok()?;
    if v.get("type").and_then(|t| t.as_str()) != Some("m.room.message") {
        return None;
    }
    if v.pointer("/unsigned/redacted_because").is_some() {
        return None;
    }
    let body = match v.pointer("/content/msgtype").and_then(|m| m.as_str()) {
        Some("m.image") => "📷 Photo".to_owned(),
        Some("m.video") => "🎬 Video".to_owned(),
        Some("m.audio") => "🎤 Voice message".to_owned(),
        Some("m.file") => "📎 File".to_owned(),
        _ => v.pointer("/content/body").and_then(|b| b.as_str()).unwrap_or("").to_owned(),
    };
    Some(serde_json::json!({
        "eventId": v.get("event_id").and_then(|e| e.as_str()).unwrap_or(""),
        "body": body,
        "sender": v.get("sender").and_then(|s| s.as_str()).unwrap_or(""),
        "ts": v.get("origin_server_ts").and_then(|t| t.as_i64()).unwrap_or(0),
    }))
}

/// The room's latest renderable (decrypted) message for the list preview.
async fn last_message(room: &matrix_sdk::Room) -> Option<serde_json::Value> {
    use matrix_sdk::room::MessagesOptions;
    let mut opts = MessagesOptions::backward();
    opts.limit = 8u32.into();
    let messages = room.messages(opts).await.ok()?;
    messages.chunk.iter().find_map(|ev| last_from_raw(ev.raw().json().get()))
}

/// Unread = the last message is from someone else and my read receipt hasn't caught up
/// to it. "Caught up" = my receipt is on that message, OR on a newer event (by ts) —
/// the ts check is what makes it robust: a receipt on a later non-message event (a
/// reaction, etc.) still counts as read, and it clears once the receipt round-trips.
/// (num_unread_messages() is a sliding-sync signal and stays 0 under our manual sync.)
async fn compute_unread(room: &matrix_sdk::Room, me: &str, last: &Option<serde_json::Value>) -> bool {
    use matrix_sdk::ruma::{
        events::receipt::{ReceiptThread, ReceiptType},
        UserId,
    };
    let Some(last) = last else { return false };
    let last_sender = last.get("sender").and_then(|s| s.as_str()).unwrap_or("");
    if last_sender.is_empty() || last_sender == me {
        return false;
    }
    let last_id = last.get("eventId").and_then(|e| e.as_str()).unwrap_or("");
    let last_ts = last.get("ts").and_then(|t| t.as_i64()).unwrap_or(0);
    let Ok(uid) = UserId::parse(me) else { return false };
    match room.load_user_receipt(ReceiptType::Read, ReceiptThread::Unthreaded, &uid).await {
        Ok(Some((event_id, receipt))) => {
            if event_id.as_str() == last_id {
                return false; // receipt is on the last message
            }
            match receipt.ts {
                Some(ts) => i64::from(ts.0) < last_ts, // read iff my receipt is newer
                None => true,
            }
        }
        _ => true, // no receipt yet → unread
    }
}

/// Plain-data snapshot of one room for the RN list (RoomSnapshot shape).
async fn room_snapshot(room: &matrix_sdk::Room, me: &str, membership: &str) -> serde_json::Value {
    use matrix_sdk::ruma::{
        events::{
            receipt::{ReceiptThread, ReceiptType},
            tag::TagName,
        },
        UserId,
    };
    use matrix_sdk::RoomMemberships;

    let (name, name_is_auto) = room_name_state(room).await;
    let last = last_message(room).await;
    let unread = compute_unread(room, me, &last).await;

    // Other members (join+invite, not me) + their profile avatars.
    let members =
        room.members_no_sync(RoomMemberships::JOIN | RoomMemberships::INVITE).await.unwrap_or_default();
    let mut others: Vec<String> = Vec::new();
    let mut avatars = serde_json::Map::new();
    for m in &members {
        let uid = m.user_id().as_str();
        if uid == me {
            continue;
        }
        others.push(uid.to_owned());
        if let Some(mxc) = m.avatar_url() {
            avatars.insert(uid.to_owned(), serde_json::json!(mxc.to_string()));
        }
    }

    // Pinned = standard m.favourite room tag (syncs across devices).
    let pinned = room
        .tags()
        .await
        .ok()
        .flatten()
        .map(|t| t.contains_key(&TagName::Favorite))
        .unwrap_or(false);

    // Other members' last read-receipt ts — the Who's-Around recency signal.
    let mut receipts = serde_json::Map::new();
    for uid in &others {
        if let Ok(parsed) = UserId::parse(uid) {
            if let Ok(Some((_, r))) =
                room.load_user_receipt(ReceiptType::Read, ReceiptThread::Unthreaded, &parsed).await
            {
                if let Some(ts) = r.ts {
                    let ms: i64 = ts.0.into();
                    if ms > 0 {
                        receipts.insert(uid.clone(), serde_json::json!(ms));
                    }
                }
            }
        }
    }

    // Other members' room nicknames (custom state), so a DM can be titled by nickname.
    let mut nicknames = serde_json::Map::new();
    if let Some(map) = state_content(room, NICKNAME_TYPE).await.and_then(|c| c.get("nicknames").cloned())
    {
        if let Some(obj) = map.as_object() {
            for uid in &others {
                if let Some(n) = obj.get(uid).and_then(|n| n.as_str()) {
                    if !n.trim().is_empty() {
                        nicknames.insert(uid.clone(), serde_json::json!(n.trim()));
                    }
                }
            }
        }
    }

    serde_json::json!({
        "roomId": room.room_id().as_str(),
        "name": name,
        "nameIsAuto": name_is_auto,
        "encrypted": room.encryption_state().is_encrypted(),
        // Whether this is a 1:1 DM (vs a group). For an invite, is_direct reads the
        // invitee's stripped member event, so a group invite (which looks like a single
        // member in stripped state) is still distinguishable from a DM invite.
        "isDirect": room.is_direct().await.unwrap_or(false),
        "membership": membership,
        "lastMessage": last.map(|l| serde_json::json!({
            "body": l.get("body").cloned().unwrap_or_default(),
            "sender": l.get("sender").cloned().unwrap_or_default(),
            "ts": l.get("ts").cloned().unwrap_or_default(),
        })),
        "unread": unread,
        "pinned": pinned,
        "otherMembers": others,
        "avatars": avatars,
        "roomAvatar": room.avatar_url().map(|u| u.to_string()),
        "receipts": receipts,
        "nicknames": nicknames,
    })
}

/// Full room list for the HomeScreen (joined + invited), each a RoomSnapshot. RN
/// re-applies the authoritative order (invites → pinned → recent) via sortRooms.
#[uniffi::export]
pub fn get_rooms() -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no active session"))?;
    let me = client.user_id().map(|u| u.to_string()).unwrap_or_default();
    runtime().block_on(async move {
        let mut out: Vec<serde_json::Value> = Vec::new();
        for room in client.rooms() {
            let membership = match room.state() {
                matrix_sdk::RoomState::Joined => "join",
                matrix_sdk::RoomState::Invited => "invite",
                _ => continue,
            };
            out.push(room_snapshot(&room, &me, membership).await);
        }
        serde_json::to_string(&out).map_err(fail)
    })
}

/// Fresh device login (its OWN device_id — never collides with the app's WebView
/// device) into a dedicated store, then start the live sync loop. Used for
/// isolated on-device testing during the hybrid phase. Returns {userId, deviceId}.
#[uniffi::export]
pub fn native_login(
    base_url: String,
    username: String,
    password: String,
    store_path: String,
) -> Result<String, CoreError> {
    stop_flag().store(true, Ordering::SeqCst);
    let client = runtime().block_on(async move {
        // Each login creates a NEW device_id; a crypto store binds to one device, so
        // start from a clean dir. This is the persistent native device — resume_session
        // re-opens this exact dir on cold launch (no wipe). Re-login (logout→login)
        // wipes first so the fresh device_id doesn't collide with the stale account
        // ("account in the store doesn't match").
        let store_dir = native_session_dir(&store_path);
        let _ = std::fs::remove_dir_all(&store_dir);
        std::fs::create_dir_all(&store_dir).map_err(fail)?;
        let client = matrix_sdk::Client::builder()
            .homeserver_url(&base_url)
            .sqlite_store(&store_dir, store_key().as_deref())
            .handle_refresh_tokens()
            .build()
            .await
            .map_err(fail)?;
        client
            .matrix_auth()
            .login_username(&username, &password)
            .initial_device_display_name("Bread Chat (native)")
            .request_refresh_token()
            .send()
            .await
            .map_err(fail)?;
        client
            .encryption()
            .enable_cross_process_store_lock(NATIVE_LOCK.to_owned())
            .await
            .map_err(fail)?;
        mark_encrypted(&store_dir);
        Ok::<_, CoreError>(client)
    })?;

    let user_id = client.user_id().map(|u| u.to_string()).unwrap_or_default();
    let device_id = client.device_id().map(|d| d.to_string()).unwrap_or_default();
    // The access token identifies this native device on the server; RN persists it so
    // resume_session can restore this device on the next cold launch (no password).
    let access_token = client.access_token().unwrap_or_default();
    // Refresh token (if the homeserver issued one) so RN can persist it and cold-launch
    // resume can renew the access token in place instead of forcing a new-device re-login.
    let refresh_token = client.session_tokens().and_then(|t| t.refresh_token).unwrap_or_default();
    *client_slot().lock().unwrap() = Some(client.clone());
    spawn_session_token_watcher(client.clone());
    spawn_sync_loop(client);
    serde_json::to_string(&serde_json::json!({
        "userId": user_id, "deviceId": device_id,
        "accessToken": access_token, "refreshToken": refresh_token,
    }))
    .map_err(fail)
}

/// Resume the persistent native device from its saved token (no password) on cold
/// launch: restore into the fixed native store dir + start the live sync loop.
/// Mirror of start_session but for the dedicated native device that native_login created.
#[uniffi::export]
pub fn resume_session(
    base_url: String,
    user_id: String,
    device_id: String,
    access_token: String,
    refresh_token: String,
    store_path: String,
) -> Result<(), CoreError> {
    stop_flag().store(true, Ordering::SeqCst);
    let store_dir = native_session_dir(&store_path);
    // At-rest encryption migration guard: a store dir that exists WITHOUT the encryption
    // marker was created plaintext by a pre-rollout build. We can't open it with a
    // passphrase, and rebuilding it under this same device_id would upload changed device
    // identity keys (risking a broken device that can't decrypt). So refuse to resume and
    // let the RN layer do a one-time clean re-login — restoreStoredSession() clears the
    // stored session on this error and drops to the login screen; the next native_login
    // wipes this dir and creates a fresh ENCRYPTED store under a new device_id. We never
    // auto-wipe here (the RN session token is still valid until the user re-logs in).
    if store_key().is_some()
        && std::path::Path::new(&store_dir).exists()
        && !enc_marker(&store_dir).exists()
    {
        return Err(fail("legacy-plaintext-store: re-login required for at-rest encryption"));
    }
    let client = runtime().block_on(build_client_in_dir(
        &base_url, &user_id, &device_id, &access_token, opt(&refresh_token), &store_dir, NATIVE_LOCK,
    ))?;
    *client_slot().lock().unwrap() = Some(client.clone());
    spawn_session_token_watcher(client.clone());
    spawn_sync_loop(client);
    Ok(())
}

/// Lightweight restore for the SHARE EXTENSION process (separate from the app). Opens the
/// same App-Group store the app maintains and puts the client in the slot so the existing
/// `get_rooms` / `send_message` / `send_media` exports work in the extension — WITHOUT the
/// continuous sync loop resume_session starts (an extension is short-lived + memory-capped;
/// the room list is read from the persisted store, and sends push to the server directly).
/// Set the store key (set_store_key) before calling.
///
/// Deliberately does NOT sync — not even a `sync_once(timeout: 0)`. A sync here consumes
/// to-device room keys and mutates the pickled Olm account (one-time-key generation/
/// consumption) OUTSIDE the cross-process store lock — matrix-sdk only takes that lock on
/// the send path, never around sync processing — so a sync racing the app's own sync loop
/// forks the account and corrupts one-time keys (the `missing_megolm_session` bug; see
/// internal notes). Sending needs none of it: encrypting uses OUR outbound session,
/// and `preshare_room_key` (inside `room.send`) claims keys + shares under the proper lock.
/// The only trade-off: a room created after the app last synced isn't in the store yet, so
/// sharing into it fails — rare, and vastly better than corrupting the crypto store.
#[uniffi::export]
pub fn ext_restore(
    base_url: String,
    user_id: String,
    device_id: String,
    access_token: String,
    store_path: String,
) -> Result<(), CoreError> {
    // iOS reuses a share-extension process across invocations, so the client may already be
    // in the slot from a previous share. Opening the same SQLite crypto store a SECOND time
    // in one process crashes (kills the extension the instant it reopens — the "closes every
    // second time" bug), so reuse the existing client instead of rebuilding it.
    let existing = client_slot().lock().unwrap().clone();
    if existing.is_none() {
        // Match resume_session's fixed native store dir + lock, so we open the SAME store the
        // app's persistent device wrote (its room keys must be visible to encrypt/send here).
        let store_dir = native_session_dir(&store_path);
        let c = runtime().block_on(build_client_in_dir(
            &base_url, &user_id, &device_id, &access_token, None, &store_dir, NATIVE_LOCK,
        ))?;
        *client_slot().lock().unwrap() = Some(c);
    }
    Ok(())
}

/// Token-gated registration (fresh device). Walks the UIA flow (registration_token
/// [+ dummy]) then starts the live session. Returns {userId, deviceId, accessToken}.
#[uniffi::export]
pub fn native_register(
    base_url: String,
    username: String,
    password: String,
    token: String,
    store_path: String,
) -> Result<String, CoreError> {
    stop_flag().store(true, Ordering::SeqCst);
    let (client, resp) = runtime().block_on(async move {
        use matrix_sdk::ruma::api::client::account::register::v3::Request as RegReq;
        use matrix_sdk::ruma::api::client::uiaa::{AuthData, Dummy, RegistrationToken};
        let store_dir = native_session_dir(&store_path);
        let _ = std::fs::remove_dir_all(&store_dir);
        std::fs::create_dir_all(&store_dir).map_err(fail)?;
        let client = matrix_sdk::Client::builder()
            .homeserver_url(&base_url)
            .sqlite_store(&store_dir, store_key().as_deref())
            .handle_refresh_tokens()
            .build()
            .await
            .map_err(fail)?;
        mark_encrypted(&store_dir);

        let mut auth: Option<AuthData> = None;
        let mut token_submitted = false;
        for _ in 0..5 {
            let mut req = RegReq::new();
            req.username = Some(username.clone());
            req.password = Some(password.clone());
            req.initial_device_display_name = Some("Bread Chat".to_owned());
            // Ask for a refresh token so an expired access token renews in place (same device).
            req.refresh_token = true;
            req.auth = auth.clone();
            match client.matrix_auth().register(req).await {
                Ok(resp) => return Ok::<_, CoreError>((client, resp)),
                Err(e) => {
                    let uiaa = e.as_uiaa_response().ok_or_else(|| fail(e.to_string()))?;
                    let session = uiaa.session.clone();
                    if !token_submitted && !token.is_empty() {
                        let mut rt = RegistrationToken::new(token.clone());
                        rt.session = session;
                        auth = Some(AuthData::RegistrationToken(rt));
                        token_submitted = true;
                    } else {
                        let mut d = Dummy::new();
                        d.session = session;
                        auth = Some(AuthData::Dummy(d));
                    }
                }
            }
        }
        Err(fail("registration did not complete"))
    })?;

    // Pre-existing bug fixed alongside the at-rest hardening: this future was never
    // awaited, so the cross-process store lock was silently NOT enabled for a
    // freshly-registered device (app⇄NSE store coordination). Await it like every other
    // build path does.
    runtime()
        .block_on(client.encryption().enable_cross_process_store_lock(NATIVE_LOCK.to_owned()))
        .map_err(fail)?;
    let user_id = resp.user_id.to_string();
    let device_id = resp.device_id.map(|d| d.to_string()).unwrap_or_default();
    let access_token = resp.access_token.ok_or_else(|| fail("no access token from register"))?;
    let refresh_token = resp.refresh_token.unwrap_or_default();
    *client_slot().lock().unwrap() = Some(client.clone());
    spawn_session_token_watcher(client.clone());
    spawn_sync_loop(client);
    serde_json::to_string(&serde_json::json!({
        "userId": user_id, "deviceId": device_id,
        "accessToken": access_token, "refreshToken": refresh_token,
    }))
    .map_err(fail)
}

/// Change the account password (UIA: authorise with the current password). Revokes
/// every OTHER session/device: `logout_devices` is set EXPLICITLY true (not left to the
/// SDK default) so a leaked/rotated password can't keep an attacker signed in on another
/// device, and so this security property can't silently regress if the SDK default ever
/// changes. The current device keeps its session. Sent via `client.send` (rather than
/// `Account::change_password`, which hard-codes the default) to keep the flag explicit.
#[uniffi::export]
pub fn native_change_password(
    current_password: String,
    new_password: String,
) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::api::client::account::change_password;
        use matrix_sdk::ruma::api::client::uiaa::{AuthData, Password, UserIdentifier};
        let user_id = client.user_id().ok_or_else(|| fail("no user"))?.to_owned();
        let make_req = |auth: Option<AuthData>| {
            let mut r = change_password::v3::Request::new(new_password.clone());
            r.logout_devices = true; // sign out all OTHER devices on password change
            r.auth = auth;
            r
        };
        match client.send(make_req(None)).await.map_err(matrix_sdk::Error::from) {
            Ok(_) => Ok(r#"{"ok":true}"#.to_string()),
            Err(e) => {
                let uiaa = e.as_uiaa_response().ok_or_else(|| fail(e.to_string()))?;
                let mut pw = Password::new(UserIdentifier::from(user_id), current_password);
                pw.session = uiaa.session.clone();
                client
                    .send(make_req(Some(AuthData::Password(pw))))
                    .await
                    .map_err(fail)?;
                Ok(r#"{"ok":true}"#.to_string())
            }
        }
    })
}

/// Permanently deactivate (delete) this account on the server (UIA: authorise with the
/// account password). This is irreversible — the homeserver locks the user id forever and
/// invalidates every device/token. Mirrors `native_change_password`'s UIA dance: the first
/// request is unauthenticated, the server answers with a challenge, and we resubmit with
/// the password. Data erasure (`erase`) is left false: standard deactivation is supported
/// by every homeserver, whereas server-side content erasure is optional (MSC) and would
/// make deactivation fail where it isn't. The caller wipes the LOCAL store afterwards
/// (via `logout`); this only touches the server side.
#[uniffi::export]
pub fn native_deactivate_account(password: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::api::client::account::deactivate;
        use matrix_sdk::ruma::api::client::uiaa::{AuthData, Password, UserIdentifier};
        let user_id = client.user_id().ok_or_else(|| fail("no user"))?.to_owned();
        let make_req = |auth: Option<AuthData>| {
            let mut r = deactivate::v3::Request::new();
            r.auth = auth;
            r
        };
        match client.send(make_req(None)).await.map_err(matrix_sdk::Error::from) {
            Ok(_) => Ok(r#"{"ok":true}"#.to_string()),
            Err(e) => {
                let uiaa = e.as_uiaa_response().ok_or_else(|| fail(e.to_string()))?;
                let mut pw = Password::new(UserIdentifier::from(user_id), password);
                pw.session = uiaa.session.clone();
                client.send(make_req(Some(AuthData::Password(pw)))).await.map_err(fail)?;
                Ok(r#"{"ok":true}"#.to_string())
            }
        }
    })
}

/// Unlock Secret Storage on the LIVE client with the PIN (imports cross-signing +
/// backup key so history decrypts). Emits `crypto-changed`.
#[uniffi::export]
pub fn unlock_live(pin: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        // recover = open Secret Storage with the PIN passphrase + import cross-signing
        // and the megolm backup key + refresh recovery state (→ RecoveryState::Enabled),
        // so getCryptoStatus reports 'none' after unlock. Wrong PIN → clean error.
        client.encryption().recovery().recover(&pin).await.map_err(fail)?;
        emit_event("crypto-changed", "");
        // Pull every room's keys from backup so the room list decrypts its previews.
        spawn_backup_download(client.clone());
        Ok(r#"{"unlocked":true}"#.to_string())
    })
}

/// First device: bootstrap cross-signing (UIA password to upload device-signing keys)
/// + create Secret Storage from the PIN passphrase + enable key backup. Mirror of the
/// WebView bootstrapSecureBackup.
#[uniffi::export]
pub fn bootstrap_with_pin(pin: String, password: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::api::client::uiaa;
        let user_id = client.user_id().ok_or_else(|| fail("no user"))?.to_owned();
        let auth = uiaa::AuthData::Password(uiaa::Password::new(
            uiaa::UserIdentifier::from(user_id),
            password,
        ));
        client.encryption().bootstrap_cross_signing(Some(auth)).await.map_err(fail)?;
        // KDF iteration count (deliberate): the Secret Storage passphrase is the 6-digit
        // PIN. matrix-rust-sdk 0.18 derives the SSSS key with PBKDF2-HMAC-SHA512 at its
        // built-in DEFAULT_PBKDF_ITERATIONS (500_000) and exposes NO public API to override
        // it (new_from_passphrase hardcodes it; from_bytes/create_event_content are
        // pub(crate)). We accept the SDK default (also what Element X ships) rather than fork
        // the SDK or hand-roll the KDF — the real mitigation for a low-entropy PIN is the
        // closed-group, self-hosted threat model (see CRYPTO.md / the security notes), not the
        // iteration count. The READ path (unlock_live → recover) reads the iteration count from
        // account data, so pre-migration 800k backups still unlock unchanged.
        client.encryption().recovery().enable().with_passphrase(&pin).await.map_err(fail)?;
        emit_event("crypto-changed", "");
        Ok(r#"{"ok":true}"#.to_string())
    })
}

/// Sign out: revoke the token on the server (best-effort), stop the sync loop, drop the
/// client, and wipe the native crypto+state store so nothing decryptable is left behind.
#[uniffi::export]
pub fn native_logout(store_path: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone();
    stop_flag().store(true, Ordering::SeqCst);
    // Retry the server-side logout so the device is actually DELETED, not just the local
    // session wiped. Swallowing this (the old `let _ = …`) orphans the device on the
    // server; repeated login/logout cycles then pile up stale devices that exhaust
    // one-time keys and wedge Olm sessions — a key cause of missing_megolm_session UTDs.
    let server_logout_ok = if let Some(client) = client {
        runtime().block_on(async move {
            for attempt in 0..3 {
                if client.matrix_auth().logout().await.is_ok() {
                    return true;
                }
                if attempt < 2 {
                    tokio::time::sleep(std::time::Duration::from_millis(600)).await;
                }
            }
            false
        })
    } else {
        false
    };
    *client_slot().lock().unwrap() = None;
    let _ = std::fs::remove_dir_all(native_session_dir(&store_path));
    Ok(serde_json::json!({ "ok": true, "serverLogout": server_logout_ok }).to_string())
}

/// Delete all of this account's OTHER devices (keeping the current one) — the user-side
/// cleanup for device sprawl. Sprawl (from login/logout/reset cycles that orphan devices)
/// exhausts one-time keys and multiplies Olm sessions that wedge, causing intermittent
/// `missing_megolm_session` UTDs. Requires the account password (Matrix UIA gates device
/// deletion). Returns `{ deleted: N }`.
#[uniffi::export]
pub fn delete_other_devices(password: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    let my_device = client.device_id().map(|d| d.to_owned());
    runtime().block_on(async move {
        use matrix_sdk::ruma::api::client::device::delete_devices;
        use matrix_sdk::ruma::api::client::uiaa::{AuthData, Password, UserIdentifier};
        let user_id = client.user_id().ok_or_else(|| fail("no user"))?.to_owned();
        let my_device = my_device.ok_or_else(|| fail("no device"))?;

        // Every device except the one we're on.
        let resp = client.devices().await.map_err(fail)?;
        let others: Vec<matrix_sdk::ruma::OwnedDeviceId> = resp
            .devices
            .into_iter()
            .map(|d| d.device_id)
            .filter(|d| *d != my_device)
            .collect();
        if others.is_empty() {
            return Ok(serde_json::json!({ "deleted": 0 }).to_string());
        }
        let count = others.len();
        let make_req = |auth: Option<AuthData>| {
            let mut r = delete_devices::v3::Request::new(others.clone());
            r.auth = auth;
            r
        };
        // First call is unauthenticated → the server answers with a UIA challenge; retry
        // with the password (mirrors native_change_password).
        match client.send(make_req(None)).await.map_err(matrix_sdk::Error::from) {
            Ok(_) => {}
            Err(e) => {
                let uiaa = e.as_uiaa_response().ok_or_else(|| fail(e.to_string()))?;
                let mut pw = Password::new(UserIdentifier::from(user_id), password);
                pw.session = uiaa.session.clone();
                client.send(make_req(Some(AuthData::Password(pw)))).await.map_err(fail)?;
            }
        }
        Ok(serde_json::json!({ "deleted": count }).to_string())
    })
}

/// Crypto gate status (mirrors the WebView getCryptoStatus): `needs` drives the PIN
/// gate. Errors when there's no live client yet so useCrypto keeps "checking" and
/// re-fetches on the next crypto-changed (emitted once the session is up + unlocked).
#[uniffi::export]
pub fn get_crypto_status() -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        let enc = client.encryption();
        // secret_storage (account data) + cross-signing (crypto store) both PERSIST
        // across restarts, so this is stable — unlike recovery().state()/are_enabled(),
        // whose "backup enabled" runtime flag resets each launch and would re-prompt for
        // the PIN every time. recover() imports the backup key alongside cross-signing,
        // so cross-signing-complete ⇒ we can decrypt history too.
        let secret_storage_ready = enc.secret_storage().is_enabled().await.unwrap_or(false);
        let cross_signing_ready =
            enc.cross_signing_status().await.map(|c| c.is_complete()).unwrap_or(false);
        let needs = if !secret_storage_ready {
            "bootstrap"
        } else if !cross_signing_ready {
            "unlock"
        } else {
            "none"
        };
        let backup_active = enc.backups().are_enabled().await;
        let backup_on_server = enc.backups().exists_on_server().await.unwrap_or(false);
        let this_device_verified =
            matches!(enc.get_own_device().await, Ok(Some(ref d)) if d.is_cross_signed_by_owner());
        serde_json::to_string(&serde_json::json!({
            "needs": needs,
            "crossSigningReady": cross_signing_ready,
            "secretStorageReady": secret_storage_ready,
            "backupActive": backup_active,
            "backupOnServer": backup_on_server,
            "thisDeviceVerified": this_device_verified,
            "backupVersion": serde_json::Value::Null,
        }))
        .map_err(fail)
    })
}

/// Diagnostic snapshot for the in-app debug panel (Settings → Diagnostics): identity,
/// this account's devices + last-seen (device sprawl), crypto readiness, one-time-key
/// stock, and sync freshness. Metadata only — NO message content, NO access token — so an
/// affected user can screenshot/copy it to help us classify decryption failures remotely.
#[uniffi::export]
pub fn get_debug_info() -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    let user_id = client.user_id().map(|u| u.to_string()).unwrap_or_default();
    let device_id = client.device_id().map(|d| d.to_string()).unwrap_or_default();
    let homeserver = client.homeserver().to_string();
    runtime().block_on(async move {
        use matrix_sdk::ruma::api::client::keys::upload_keys;
        use matrix_sdk::ruma::OneTimeKeyAlgorithm;
        let enc = client.encryption();

        let cross_signing_ready =
            enc.cross_signing_status().await.map(|c| c.is_complete()).unwrap_or(false);
        let secret_storage_ready = enc.secret_storage().is_enabled().await.unwrap_or(false);
        let backup_active = enc.backups().are_enabled().await;
        let backup_on_server = enc.backups().exists_on_server().await.unwrap_or(false);
        let this_device_verified =
            matches!(enc.get_own_device().await, Ok(Some(ref d)) if d.is_cross_signed_by_owner());

        // This account's devices (/devices) → sprawl + activity (last-seen). Many stale
        // devices is a prime cause of key-delivery failure (OTK churn + Olm wedging).
        let (device_count, devices) = match client.devices().await {
            Ok(resp) => {
                let list: Vec<serde_json::Value> = resp
                    .devices
                    .iter()
                    .map(|d| {
                        serde_json::json!({
                            "deviceId": d.device_id.as_str(),
                            "displayName": d.display_name,
                            "lastSeenTs": d.last_seen_ts.map(|t| u64::from(t.get()) as i64),
                        })
                    })
                    .collect();
                (list.len() as i64, list)
            }
            Err(_) => (-1, Vec::new()),
        };

        // One-time-key stock for THIS device: an empty /keys/upload returns the current
        // counts without changing anything. Low stock ⇒ other users can't establish an Olm
        // session to share room keys ⇒ missing_megolm_session. -1 = couldn't read.
        let one_time_keys = match client.send(upload_keys::v3::Request::default()).await {
            Ok(resp) => resp
                .one_time_key_counts
                .get(&OneTimeKeyAlgorithm::SignedCurve25519)
                .map(|c| u64::from(*c) as i64)
                .unwrap_or(0),
            Err(_) => -1,
        };

        let last = last_sync_at().load(Ordering::SeqCst);
        let sync_ago_ms = if last > 0 { now_ms() - last } else { -1 };

        serde_json::to_string(&serde_json::json!({
            "userId": user_id,
            "deviceId": device_id,
            "homeserver": homeserver,
            "deviceCount": device_count,
            "devices": devices,
            "crossSigningReady": cross_signing_ready,
            "secretStorageReady": secret_storage_ready,
            "backupActive": backup_active,
            "backupOnServer": backup_on_server,
            "thisDeviceVerified": this_device_verified,
            "oneTimeKeys": one_time_keys,
            "syncAgoMs": sync_ago_ms,
        }))
        .map_err(fail)
    })
}


/// Strip a rich-reply fallback ("> quoted" lines + blank separator) from a body.
fn strip_reply_fallback(body: &str) -> String {
    let mut lines = body.lines().peekable();
    let mut quoted = false;
    while lines.peek().map(|l| l.starts_with('>')).unwrap_or(false) {
        quoted = true;
        lines.next();
    }
    if !quoted {
        return body.to_owned();
    }
    if lines.peek().map(|l| l.is_empty()).unwrap_or(false) {
        lines.next();
    }
    lines.collect::<Vec<_>>().join("\n")
}

/// Media fields (image/video/audio) for a message content, if any.
fn media_field(item: &mut serde_json::Value, v: &serde_json::Value) {
    let info = v.pointer("/content/info");
    let dim = |k: &str| info.and_then(|i| i.get(k)).and_then(|n| n.as_i64()).unwrap_or(0);
    let mimetype = |d: &str| {
        info.and_then(|i| i.get("mimetype")).and_then(|m| m.as_str()).unwrap_or(d).to_owned()
    };
    match v.pointer("/content/msgtype").and_then(|m| m.as_str()) {
        Some("m.image") => {
            item["image"] = serde_json::json!({ "width": dim("w"), "height": dim("h"), "mimetype": mimetype("image/jpeg") });
        }
        Some("m.video") => {
            let has_thumb = info
                .map(|i| i.get("thumbnail_file").is_some() || i.get("thumbnail_url").is_some())
                .unwrap_or(false);
            item["video"] = serde_json::json!({
                "width": dim("w"), "height": dim("h"), "mimetype": mimetype("video/mp4"),
                "durationMs": dim("duration"), "hasThumbnail": has_thumb,
            });
        }
        Some("m.audio") => {
            item["audio"] = serde_json::json!({ "durationMs": dim("duration"), "mimetype": mimetype("audio/mp4") });
        }
        Some("m.file") => {
            // A shared document/arbitrary file. `filename` (fallback body) is the display name;
            // info.size drives the "· 1.2 MB" label. RN resolves the bytes on tap (resolveFile).
            let name = v
                .pointer("/content/filename")
                .and_then(|f| f.as_str())
                .or_else(|| v.pointer("/content/body").and_then(|b| b.as_str()))
                .unwrap_or("file")
                .to_owned();
            let size = info.and_then(|i| i.get("size")).and_then(|n| n.as_i64()).unwrap_or(0);
            item["file"] = serde_json::json!({
                "name": name, "size": size, "mimetype": mimetype("application/octet-stream"),
            });
        }
        _ => {}
    }
}

/// A state event → a centered "system notice" item (rename / member / nickname /
/// quick-reaction / theme / background / meteor), diffing against unsigned.prev_content
/// like the WebView's toTimelineItem. None when it isn't a noticeable change.
fn system_item(v: &serde_json::Value, me: &str, is_dm: bool) -> Option<serde_json::Value> {
    let ty = v.get("type").and_then(|t| t.as_str())?;
    let sender = v.get("sender").and_then(|s| s.as_str()).unwrap_or("");
    let content = v.get("content");
    let prev = v.pointer("/unsigned/prev_content");
    let item = |system: &str, body: String, target: Option<String>| {
        let mut o = serde_json::json!({
            "eventId": v.get("event_id").and_then(|e| e.as_str()).unwrap_or(""),
            "sender": sender,
            "ts": v.get("origin_server_ts").and_then(|t| t.as_i64()).unwrap_or(0),
            "mine": sender == me,
            "status": "sent",
            "body": body,
            "system": system,
        });
        if let Some(t) = target {
            o["targetMine"] = serde_json::json!(t == me);
            o["target"] = serde_json::json!(t);
        }
        o
    };
    let cs = |c: Option<&serde_json::Value>, k: &str| {
        c.and_then(|c| c.get(k)).and_then(|s| s.as_str()).unwrap_or("").trim().to_owned()
    };
    match ty {
        NICKNAME_TYPE => {
            let empty = serde_json::Map::new();
            let next = content.and_then(|c| c.get("nicknames")).and_then(|n| n.as_object()).unwrap_or(&empty);
            let pmap = prev.and_then(|c| c.get("nicknames")).and_then(|n| n.as_object()).unwrap_or(&empty);
            let mut target = None;
            let mut name = String::new();
            for (k, val) in next {
                if pmap.get(k) != Some(val) {
                    target = Some(k.clone());
                    name = val.as_str().unwrap_or("").to_owned();
                    break;
                }
            }
            if target.is_none() {
                target = pmap.keys().find(|k| !next.contains_key(*k)).cloned();
            }
            Some(item("nickname", name, Some(target?)))
        }
        QUICK_REACTION_TYPE => {
            let emoji = cs(content, "emoji");
            if emoji.is_empty() || emoji == cs(prev, "emoji") {
                return None;
            }
            Some(item("quickReaction", emoji, None))
        }
        CHAT_THEME_TYPE => {
            let color = cs(content, "color");
            if color.is_empty() || color == cs(prev, "color") {
                return None;
            }
            Some(item("theme", color, None))
        }
        CHAT_BACKGROUND_TYPE => {
            let bg = cs(content, "background");
            if bg == cs(prev, "background") {
                return None;
            }
            Some(item("background", bg, None))
        }
        SUBGROUPS_TYPE => {
            // Notice a newly-created sub-group, or one that gained members, by diffing
            // the whole array against prev_content. `body` carries the sub-group name.
            let empty: Vec<serde_json::Value> = Vec::new();
            let next = content.and_then(|c| c.get("subgroups")).and_then(|s| s.as_array()).unwrap_or(&empty);
            let before = prev.and_then(|c| c.get("subgroups")).and_then(|s| s.as_array()).unwrap_or(&empty);
            let sg_id = |g: &serde_json::Value| g.get("id").and_then(|i| i.as_str()).unwrap_or("").to_owned();
            let sg_name = |g: &serde_json::Value| g.get("name").and_then(|n| n.as_str()).unwrap_or("").trim().to_owned();
            let sg_uids = |g: &serde_json::Value| {
                g.get("userIds")
                    .and_then(|u| u.as_array())
                    .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect::<Vec<_>>())
                    .unwrap_or_default()
            };
            // A newly-created sub-group (id present now, absent before).
            for g in next {
                let id = sg_id(g);
                if !id.is_empty() && !before.iter().any(|p| sg_id(p) == id) {
                    return Some(item("subgroup-created", sg_name(g), None));
                }
            }
            // An existing sub-group that gained one or more members.
            for g in next {
                let id = sg_id(g);
                if let Some(p) = before.iter().find(|p| sg_id(p) == id) {
                    let prev_uids = sg_uids(p);
                    let added: Vec<String> =
                        sg_uids(g).into_iter().filter(|u| !prev_uids.contains(u)).collect();
                    if added.len() == 1 {
                        return Some(item("subgroup-joined", sg_name(g), Some(added[0].clone())));
                    } else if added.len() > 1 {
                        let mut o = item("subgroup-joined", sg_name(g), None);
                        o["count"] = serde_json::json!(added.len());
                        return Some(o);
                    }
                }
            }
            None
        }
        METEOR_TYPE => {
            let has_event = content.and_then(|c| c.get("eventId")).and_then(|e| e.as_str()).is_some();
            let prev_has_event =
                prev.and_then(|c| c.get("eventId")).and_then(|e| e.as_str()).is_some();
            let ts = content.and_then(|c| c.get("ts")).and_then(|t| t.as_i64()).unwrap_or(0);
            let prev_ts = prev.and_then(|c| c.get("ts")).and_then(|t| t.as_i64()).unwrap_or(0);
            // Was the PREVIOUS meteor still active (unexpired) when this change landed? Only
            // then is it a genuine replace/remove; superseding an already-expired pointer (e.g.
            // posting a fresh meteor the next day) reads as a plain "posted", and clearing a
            // stale one is silent.
            let prev_expires =
                prev.and_then(|c| c.get("expiresAt")).and_then(|e| e.as_i64()).unwrap_or(0);
            if has_event {
                if ts == prev_ts {
                    return None; // no-change re-delivery
                }
                let replaced = prev_has_event && prev_expires > ts;
                return Some(item(
                    if replaced { "meteor-replaced" } else { "meteor" },
                    String::new(),
                    None,
                ));
            }
            // Pointer blanked → a removal, worth a notice only if an active meteor was there.
            let ev_ts = v.get("origin_server_ts").and_then(|t| t.as_i64()).unwrap_or(0);
            if prev_has_event && prev_expires > ev_ts {
                return Some(item("meteor-removed", String::new(), None));
            }
            None
        }
        "m.room.name" => {
            if content.and_then(|c| c.get(AUTO_NAME_FLAG)).and_then(|f| f.as_bool()) == Some(true) {
                return None; // auto roster name, not a user rename
            }
            let name = content.and_then(|c| c.get("name")).and_then(|n| n.as_str()).unwrap_or("").to_owned();
            Some(item("rename", name, None))
        }
        "m.room.avatar" if !is_dm => {
            // A group photo was set or changed (ignore removal + no-ops).
            let url = cs(content, "url");
            if url.is_empty() || url == cs(prev, "url") {
                return None;
            }
            Some(item("avatar", String::new(), None))
        }
        "m.room.member" if !is_dm => {
            let membership = content.and_then(|c| c.get("membership")).and_then(|m| m.as_str());
            let target = v.get("state_key").and_then(|s| s.as_str()).unwrap_or("").to_owned();
            if membership == Some("invite") && sender != target {
                return Some(item("member-added", String::new(), Some(target)));
            }
            let prev_membership = prev.and_then(|c| c.get("membership")).and_then(|m| m.as_str());
            if membership == Some("leave") && sender != target && prev_membership != Some("leave") {
                return Some(item("member-removed", String::new(), Some(target)));
            }
            // Voluntary leave: they left themselves (sender == target) from a joined state.
            // (A leave from `invite` is a declined invite — not worth a notice.)
            if membership == Some("leave") && sender == target && prev_membership == Some("join") {
                return Some(item("member-left", String::new(), None));
            }
            None
        }
        _ => None,
    }
}

/// A placeholder timeline item for an *undecryptable* incoming message (an
/// `m.room.encrypted` event we're missing the Megolm room key for). Without this the
/// event matches neither `m.room.message` nor any `system_item` arm and is silently
/// dropped — so the message vanishes with no trace even though a notification fired.
/// Surfacing it as a `system: "utd"` item lets the UI show a 🔒 placeholder, and the
/// item backfills into the real message once the key arrives (see spawn_room_key_watcher).
fn utd_item(v: &serde_json::Value, me: &str) -> Option<serde_json::Value> {
    if v.get("type").and_then(|t| t.as_str()) != Some("m.room.encrypted") {
        return None;
    }
    let sender = v.get("sender").and_then(|s| s.as_str()).unwrap_or("");
    // The structured decryption-failure reason captured in parse_chunk (why this couldn't
    // decrypt) + the megolm session id, surfaced so the placeholder can classify the failure.
    let utd = v.get("_bread_utd");
    let reason = utd.and_then(|u| u.get("reason")).and_then(|r| r.as_str()).unwrap_or("");
    let session_id = utd
        .and_then(|u| u.get("sessionId"))
        .and_then(|s| s.as_str())
        .filter(|s| !s.is_empty())
        .or_else(|| v.pointer("/content/session_id").and_then(|s| s.as_str()))
        .unwrap_or("");
    Some(serde_json::json!({
        "eventId": v.get("event_id").and_then(|e| e.as_str()).unwrap_or(""),
        "sender": sender,
        "ts": v.get("origin_server_ts").and_then(|t| t.as_i64()).unwrap_or(0),
        "mine": sender == me,
        "body": "",
        "status": "sent",
        "system": "utd",
        "utdReason": reason,
        "utdSessionId": session_id,
    }))
}

/// Map events to ChatScreen `Message[]` (chronological — oldest first), aggregating
/// m.reaction events + resolving reply previews from the window or `extra` targets
/// (events fetched because a reply pointed outside the loaded window).
fn map_messages(
    events: &[serde_json::Value],
    extra: &std::collections::HashMap<String, serde_json::Value>,
    me: &str,
    is_dm: bool,
) -> Vec<serde_json::Value> {
    use std::collections::{HashMap, HashSet};

    // Index events by id (for reply-target lookup) + aggregate reactions
    // (target event_id -> emoji key -> set of senders).
    let mut by_id: HashMap<&str, &serde_json::Value> = HashMap::new();
    let mut reactions: HashMap<String, HashMap<String, HashSet<String>>> = HashMap::new();
    let mut edits: HashMap<String, (String, i64)> = HashMap::new(); // target -> (new body, ts)
    // Event edits (m.replace on an app.breadchat.event): target -> (name, startsAt, ts).
    let mut event_edits: HashMap<String, (String, i64, i64)> = HashMap::new();
    // Board messages (app.breadchat.board_message): boardId -> the messages posted under it.
    // Rendered inside the board card, not as normal timeline bubbles.
    let mut board_messages: HashMap<String, Vec<serde_json::Value>> = HashMap::new();
    let mut redacts: HashMap<String, String> = HashMap::new(); // target -> redactor
    for (id, e) in extra {
        by_id.insert(id.as_str(), e);
    }

    // Pre-pass: event ids that a redaction targets. The window accumulates events and
    // never mutates them, so a redacted reaction/message keeps its original content —
    // we must drop it here (else a removed reaction keeps showing). Order-independent,
    // since a redaction can arrive after its target in the window.
    let mut redacted_ids: HashSet<&str> = HashSet::new();
    for e in events {
        if e.get("type").and_then(|t| t.as_str()) == Some("m.room.redaction") {
            if let Some(t) = e
                .get("redacts")
                .and_then(|r| r.as_str())
                .or_else(|| e.pointer("/content/redacts").and_then(|r| r.as_str()))
            {
                redacted_ids.insert(t);
            }
        }
    }

    for e in events {
        if let Some(id) = e.get("event_id").and_then(|i| i.as_str()) {
            by_id.insert(id, e);
        }
        let ty = e.get("type").and_then(|t| t.as_str());
        let rel = e.pointer("/content/m.relates_to");
        let self_id = e.get("event_id").and_then(|i| i.as_str());
        let self_redacted = self_id.map(|id| redacted_ids.contains(id)).unwrap_or(false);
        if ty == Some("m.reaction") && !self_redacted {
            let target = rel.and_then(|r| r.get("event_id")).and_then(|t| t.as_str());
            let key = rel.and_then(|r| r.get("key")).and_then(|k| k.as_str());
            let sender = e.get("sender").and_then(|s| s.as_str());
            if let (Some(target), Some(key), Some(sender)) = (target, key, sender) {
                reactions
                    .entry(target.to_owned())
                    .or_default()
                    .entry(key.to_owned())
                    .or_default()
                    .insert(sender.to_owned());
            }
        }
        // A board message → collect it under its board (dropped from the normal timeline below).
        if ty == Some(BOARD_MESSAGE_TYPE) && !self_redacted {
            if let Some(board_id) = e.pointer("/content/boardId").and_then(|b| b.as_str()) {
                let sender = e.get("sender").and_then(|s| s.as_str()).unwrap_or("");
                board_messages.entry(board_id.to_owned()).or_default().push(serde_json::json!({
                    "eventId": self_id.unwrap_or(""),
                    "sender": sender,
                    "mine": sender == me,
                    "body": e.pointer("/content/body").and_then(|b| b.as_str()).unwrap_or(""),
                    "ts": e.get("origin_server_ts").and_then(|t| t.as_i64()).unwrap_or(0),
                }));
            }
        }
        // Edits (m.replace): keep the latest new_content per target. An event edit carries a
        // `name` (+ startsAt) in new_content; a message edit carries a `body`.
        if rel.and_then(|r| r.get("rel_type")).and_then(|r| r.as_str()) == Some("m.replace") {
            if let Some(target) = rel.and_then(|r| r.get("event_id")).and_then(|t| t.as_str()) {
                let ts = e.get("origin_server_ts").and_then(|t| t.as_i64()).unwrap_or(0);
                let nc = e.pointer("/content/m.new_content");
                if let Some(name) = nc.and_then(|c| c.get("name")).and_then(|n| n.as_str()) {
                    let starts_at = nc.and_then(|c| c.get("startsAt")).and_then(|s| s.as_i64()).unwrap_or(0);
                    let entry = event_edits.entry(target.to_owned()).or_insert_with(|| (String::new(), 0, 0));
                    if ts >= entry.2 {
                        *entry = (name.to_owned(), starts_at, ts);
                    }
                } else {
                    let body = nc.and_then(|c| c.get("body")).and_then(|b| b.as_str()).unwrap_or("");
                    let entry = edits.entry(target.to_owned()).or_insert_with(|| (String::new(), 0));
                    if ts >= entry.1 {
                        *entry = (body.to_owned(), ts);
                    }
                }
            }
        }
        // Redactions: mark the target as removed by the redaction's sender.
        if ty == Some("m.room.redaction") {
            let target = e
                .get("redacts")
                .and_then(|r| r.as_str())
                .or_else(|| e.pointer("/content/redacts").and_then(|r| r.as_str()));
            let sender = e.get("sender").and_then(|s| s.as_str());
            if let (Some(target), Some(sender)) = (target, sender) {
                redacts.insert(target.to_owned(), sender.to_owned());
            }
        }
    }

    let mut items: Vec<serde_json::Value> = events
        .iter()
        .filter_map(|v| {
            let ty = v.get("type").and_then(|t| t.as_str());
            let event_id_top = v.get("event_id").and_then(|e| e.as_str()).unwrap_or("");
            // Undecryptable incoming message (missing room key), not redacted: show a 🔒
            // placeholder instead of dropping it silently; it backfills into the real
            // message when the key arrives (spawn_room_key_watcher re-pulls the timeline).
            if ty == Some("m.room.encrypted") && !redacts.contains_key(event_id_top) {
                if let Some(utd) = utd_item(v, me) {
                    return Some(utd);
                }
            }
            // A chat event announcement → an interactive event bubble (details + RSVP). RSVPs
            // are m.reaction relations on this event, aggregated below like any message's.
            if ty == Some(EVENT_TYPE) {
                // The edit event itself (m.replace) is aggregated onto the original, not rendered.
                if v.pointer("/content/m.relates_to/rel_type").and_then(|r| r.as_str()) == Some("m.replace") {
                    return None;
                }
                let sender = v.get("sender").and_then(|s| s.as_str()).unwrap_or("");
                // A cancelled (redacted) event becomes a "removed" notice, like a message.
                if let Some(redactor) = redacts.get(event_id_top) {
                    return Some(serde_json::json!({
                        "eventId": event_id_top, "sender": redactor, "mine": redactor == me,
                        "ts": v.get("origin_server_ts").and_then(|t| t.as_i64()).unwrap_or(0),
                        "body": "", "status": "sent", "system": "removed",
                    }));
                }
                let content = v.get("content");
                // Apply the latest edit (name/startsAt), else the original content.
                let (name, starts_at): (&str, i64) = match event_edits.get(event_id_top) {
                    Some((n, s, _)) => (n.as_str(), *s),
                    None => (
                        content.and_then(|c| c.get("name")).and_then(|n| n.as_str()).unwrap_or(""),
                        content.and_then(|c| c.get("startsAt")).and_then(|s| s.as_i64()).unwrap_or(0),
                    ),
                };
                let edited = event_edits.contains_key(event_id_top);
                let mut item = serde_json::json!({
                    "eventId": event_id_top, "sender": sender, "mine": sender == me,
                    "ts": v.get("origin_server_ts").and_then(|t| t.as_i64()).unwrap_or(0),
                    "body": name, "status": "sent", "edited": edited,
                    "event": { "name": name, "startsAt": starts_at },
                });
                if let Some(keys) = reactions.get(event_id_top) {
                    let mut rs: Vec<serde_json::Value> = keys
                        .iter()
                        .map(|(key, senders)| {
                            serde_json::json!({
                                "key": key, "count": senders.len(), "mine": senders.contains(me),
                                "senders": senders.iter().cloned().collect::<Vec<_>>(),
                                "image": key.starts_with("mxc://"),
                            })
                        })
                        .collect();
                    rs.sort_by(|a, b| b["count"].as_u64().cmp(&a["count"].as_u64()));
                    if !rs.is_empty() {
                        item["reactions"] = serde_json::Value::Array(rs);
                    }
                }
                return Some(item);
            }
            // A board message is aggregated onto its board card above — never a timeline bubble.
            if ty == Some(BOARD_MESSAGE_TYPE) {
                return None;
            }
            // A board announcement → a board card (title + description + the messages posted
            // under it). A redacted board becomes a "removed" notice, like an event.
            if ty == Some(BOARD_TYPE) {
                let sender = v.get("sender").and_then(|s| s.as_str()).unwrap_or("");
                if let Some(redactor) = redacts.get(event_id_top) {
                    return Some(serde_json::json!({
                        "eventId": event_id_top, "sender": redactor, "mine": redactor == me,
                        "ts": v.get("origin_server_ts").and_then(|t| t.as_i64()).unwrap_or(0),
                        "body": "", "status": "sent", "system": "removed",
                    }));
                }
                let content = v.get("content");
                let title =
                    content.and_then(|c| c.get("title")).and_then(|t| t.as_str()).unwrap_or("");
                let description = content
                    .and_then(|c| c.get("description"))
                    .and_then(|d| d.as_str())
                    .unwrap_or("");
                let mut msgs = board_messages.get(event_id_top).cloned().unwrap_or_default();
                msgs.sort_by(|a, b| a["ts"].as_i64().cmp(&b["ts"].as_i64())); // oldest first
                return Some(serde_json::json!({
                    "eventId": event_id_top, "sender": sender, "mine": sender == me,
                    "ts": v.get("origin_server_ts").and_then(|t| t.as_i64()).unwrap_or(0),
                    "body": title, "status": "sent",
                    "board": {
                        "title": title, "description": description, "messages": msgs,
                    },
                }));
            }
            // An RSVP (an rsvp:* reaction on an event) renders as a status notice, e.g.
            // "Alice is going to <event>". Only the live (non-redacted) going/declined ones —
            // clearing or switching an RSVP redacts the old reaction, so its notice disappears.
            if ty == Some("m.reaction") {
                let rel = v.pointer("/content/m.relates_to");
                let key = rel.and_then(|r| r.get("key")).and_then(|k| k.as_str()).unwrap_or("");
                let resp = key.strip_prefix("rsvp:").filter(|r| *r == "going" || *r == "declined");
                if let Some(resp) = resp {
                    if redacted_ids.contains(event_id_top) {
                        return None;
                    }
                    let target =
                        rel.and_then(|r| r.get("event_id")).and_then(|t| t.as_str()).unwrap_or("");
                    // The target event's (possibly edited) name, if it's in the window.
                    let ev_name = event_edits
                        .get(target)
                        .map(|(n, _, _)| n.as_str())
                        .or_else(|| {
                            by_id.get(target).and_then(|e| {
                                e.pointer("/content/name").and_then(|n| n.as_str())
                            })
                        })
                        .unwrap_or("");
                    let sender = v.get("sender").and_then(|s| s.as_str()).unwrap_or("");
                    return Some(serde_json::json!({
                        "eventId": event_id_top, "sender": sender, "mine": sender == me,
                        "ts": v.get("origin_server_ts").and_then(|t| t.as_i64()).unwrap_or(0),
                        "body": ev_name, "status": "sent", "system": "rsvp", "rsvp": resp,
                    }));
                }
                return None; // ordinary reactions are aggregated, not rendered
            }
            if ty != Some("m.room.message") {
                // Non-message events may still be a system notice (rename/member/etc.).
                return system_item(v, me, is_dm);
            }
            // An m.replace edit is aggregated onto its target, not rendered itself.
            if v.pointer("/content/m.relates_to/rel_type").and_then(|r| r.as_str()) == Some("m.replace") {
                return None;
            }
            let sender = v.get("sender").and_then(|s| s.as_str()).unwrap_or("");
            let event_id = v.get("event_id").and_then(|e| e.as_str()).unwrap_or("");
            // Redacted → a "removed" system notice (sender = who removed it).
            if let Some(redactor) = redacts.get(event_id) {
                return Some(serde_json::json!({
                    "eventId": event_id, "sender": redactor, "mine": redactor == me,
                    "ts": v.get("origin_server_ts").and_then(|t| t.as_i64()).unwrap_or(0),
                    "body": "", "status": "sent", "system": "removed",
                }));
            }
            let is_reply = v.pointer("/content/m.relates_to/m.in_reply_to/event_id").is_some();
            let raw_body = v.pointer("/content/body").and_then(|b| b.as_str()).unwrap_or("");
            let body = if is_reply { strip_reply_fallback(raw_body) } else { raw_body.to_owned() };

            let mut item = serde_json::json!({
                "eventId": event_id,
                "sender": sender,
                "body": body,
                "ts": v.get("origin_server_ts").and_then(|t| t.as_i64()).unwrap_or(0),
                "mine": sender == me,
                "status": "sent",
            });
            media_field(&mut item, v);
            // Held quick reaction: a "large" sticker (set on send in send_message).
            if v.pointer("/content/app.breadchat.emoji_size").and_then(|s| s.as_str())
                == Some("large")
            {
                item["emojiSize"] = serde_json::json!("large");
            }
            // Bump marker: caption "X bumped Y's message" (Y = the original author).
            if let Some(bump) = v.pointer("/content/app.breadchat.bump") {
                if let Some(orig) = bump.get("sender").and_then(|s| s.as_str()) {
                    item["bumped"] = serde_json::json!({ "sender": orig, "mine": orig == me });
                }
            }
            // Apply an aggregated edit (m.replace): new body + "edited" label.
            if let Some((edited_body, _)) = edits.get(event_id) {
                item["body"] = serde_json::json!(edited_body);
                item["edited"] = serde_json::json!(true);
            }

            // Aggregated reactions, sorted by count desc.
            if let Some(keys) = reactions.get(event_id) {
                let mut rs: Vec<serde_json::Value> = keys
                    .iter()
                    .map(|(key, senders)| {
                        serde_json::json!({
                            "key": key,
                            "count": senders.len(),
                            "mine": senders.contains(me),
                            "senders": senders.iter().cloned().collect::<Vec<_>>(),
                            "image": key.starts_with("mxc://"),
                        })
                    })
                    .collect();
                rs.sort_by(|a, b| b["count"].as_u64().cmp(&a["count"].as_u64()));
                if !rs.is_empty() {
                    item["reactions"] = serde_json::Value::Array(rs);
                }
            }

            // Reply preview, resolved from the window if the target is present.
            if let Some(target_id) =
                v.pointer("/content/m.relates_to/m.in_reply_to/event_id").and_then(|t| t.as_str())
            {
                if let Some(t) = by_id.get(target_id) {
                    let t_sender = t.get("sender").and_then(|s| s.as_str()).unwrap_or("");
                    let t_msgtype = t.pointer("/content/msgtype").and_then(|m| m.as_str());
                    item["replyTo"] = serde_json::json!({
                        "eventId": target_id,
                        "sender": t_sender,
                        "body": t.pointer("/content/body").and_then(|b| b.as_str()).unwrap_or(""),
                        "mine": t_sender == me,
                        "image": t_msgtype == Some("m.image"),
                        "video": t_msgtype == Some("m.video"),
                        "audio": t_msgtype == Some("m.audio"),
                    });
                }
            }

            Some(item)
        })
        .collect();
    items.reverse(); // room.messages(backward) is newest-first; ChatScreen wants oldest-first
    items
}

/// Per-room stateful timeline window (newest-first accumulated events + a back
/// pagination token), so scrollback grows like the WebView's TimelineWindow.
struct TimelineWin {
    events: Vec<serde_json::Value>,
    back_token: Option<String>,
}
fn windows() -> &'static Mutex<std::collections::HashMap<String, TimelineWin>> {
    static W: OnceLock<Mutex<std::collections::HashMap<String, TimelineWin>>> = OnceLock::new();
    W.get_or_init(|| Mutex::new(std::collections::HashMap::new()))
}

/// A short, stable code for the SDK's structured decryption-failure reason, so the 🔒
/// placeholder (and screenshots from affected users) classify *why* a message couldn't be
/// decrypted — the key signal for diagnosing intermittent UTDs (missing session vs
/// ratchet-too-far vs Olm/identity mismatch). Mirrors `UnableToDecryptReason`.
fn utd_reason_str(reason: &matrix_sdk::deserialized_responses::UnableToDecryptReason) -> &'static str {
    use matrix_sdk::deserialized_responses::UnableToDecryptReason as R;
    match reason {
        R::Unknown => "unknown",
        R::MalformedEncryptedEvent => "malformed_event",
        R::MissingMegolmSession { .. } => "missing_megolm_session",
        R::UnknownMegolmMessageIndex => "unknown_message_index",
        R::MegolmDecryptionFailure => "megolm_decryption_failure",
        R::PayloadDeserializationFailure => "payload_deserialization_failure",
        R::MismatchedIdentityKeys => "mismatched_identity_keys",
        R::SenderIdentityNotTrusted(_) => "sender_identity_not_trusted",
    }
}

fn parse_chunk(
    chunk: &[matrix_sdk::deserialized_responses::TimelineEvent],
) -> Vec<serde_json::Value> {
    use matrix_sdk::deserialized_responses::TimelineEventKind;
    chunk
        .iter()
        .filter_map(|ev| {
            let mut v: serde_json::Value = serde_json::from_str(ev.raw().json().get()).ok()?;
            // Carry the SDK's structured UTD classification onto the event so `utd_item` can
            // show *why* decryption failed. The plain raw→JSON path drops `ev.kind`'s utd_info.
            if let TimelineEventKind::UnableToDecrypt { utd_info, .. } = &ev.kind {
                if let Some(obj) = v.as_object_mut() {
                    obj.insert(
                        "_bread_utd".to_owned(),
                        serde_json::json!({
                            "reason": utd_reason_str(&utd_info.reason),
                            "sessionId": utd_info.session_id.as_deref().unwrap_or(""),
                        }),
                    );
                }
            }
            Some(v)
        })
        .collect()
}

/// Fetch reply-target events not already in `events`, so their preview renders
/// even when the target is outside the loaded window.
async fn fetch_reply_targets(
    room: &matrix_sdk::Room,
    events: &[serde_json::Value],
) -> std::collections::HashMap<String, serde_json::Value> {
    use matrix_sdk::ruma::EventId;
    use std::collections::{HashMap, HashSet};
    let present: HashSet<&str> =
        events.iter().filter_map(|e| e.get("event_id").and_then(|i| i.as_str())).collect();
    let mut wanted: HashSet<String> = HashSet::new();
    for e in events {
        if let Some(t) =
            e.pointer("/content/m.relates_to/m.in_reply_to/event_id").and_then(|x| x.as_str())
        {
            if !present.contains(t) {
                wanted.insert(t.to_owned());
            }
        }
    }
    let mut out = HashMap::new();
    for id in wanted {
        if let Ok(eid) = EventId::parse(&id) {
            if let Ok(ev) = room.event(&eid, None).await {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(ev.raw().json().get()) {
                    out.insert(id, v);
                }
            }
        }
    }
    out
}

fn window_result(
    items: Vec<serde_json::Value>,
    can_back: bool,
    custom: serde_json::Value,
) -> Result<String, CoreError> {
    serde_json::to_string(&serde_json::json!({
        "messages": items,
        "canBack": can_back,
        "canForward": false,
        "nicknames": custom.get("nicknames").cloned().unwrap_or_else(|| serde_json::json!({})),
        "quickReaction": custom.get("quickReaction").cloned().unwrap_or_else(|| serde_json::json!("")),
        "themeColor": custom.get("themeColor").cloned().unwrap_or_else(|| serde_json::json!("")),
        "background": custom.get("background").cloned().unwrap_or_else(|| serde_json::json!("")),
        "subgroups": custom.get("subgroups").cloned().unwrap_or_else(|| serde_json::json!([])),
    }))
    .map_err(fail)
}

/// The room's shared custom state (nicknames / quick-reaction / theme / background)
/// for the timeline window result, read straight from current state.
async fn room_custom_state(room: &matrix_sdk::Room) -> serde_json::Value {
    let nicknames = state_content(room, NICKNAME_TYPE)
        .await
        .and_then(|c| c.get("nicknames").cloned())
        .unwrap_or_else(|| serde_json::json!({}));
    let quick_reaction = state_content(room, QUICK_REACTION_TYPE)
        .await
        .and_then(|c| c.get("emoji").and_then(|e| e.as_str()).map(String::from))
        .unwrap_or_default();
    let theme_color = state_content(room, CHAT_THEME_TYPE)
        .await
        .and_then(|c| c.get("color").and_then(|e| e.as_str()).map(String::from))
        .unwrap_or_default();
    let background = state_content(room, CHAT_BACKGROUND_TYPE)
        .await
        .and_then(|c| c.get("background").and_then(|e| e.as_str()).map(String::from))
        .unwrap_or_default();
    // Shared sub-groups (named member clusters) — an array of { id, name, userIds }.
    let subgroups = state_content(room, SUBGROUPS_TYPE)
        .await
        .and_then(|c| c.get("subgroups").cloned())
        .unwrap_or_else(|| serde_json::json!([]));
    serde_json::json!({
        "nicknames": nicknames,
        "quickReaction": quick_reaction,
        "themeColor": theme_color,
        "background": background,
        "subgroups": subgroups,
    })
}

/// eventId -> [userId] for other members' latest read receipts, so ChatScreen can
/// render the "read up to here" avatars under a message.
async fn readers_by_event(
    room: &matrix_sdk::Room,
    me: &str,
) -> std::collections::HashMap<String, Vec<String>> {
    use matrix_sdk::ruma::events::receipt::{ReceiptThread, ReceiptType};
    use matrix_sdk::RoomMemberships;
    let mut out: std::collections::HashMap<String, Vec<String>> = std::collections::HashMap::new();
    let members = room.members_no_sync(RoomMemberships::JOIN).await.unwrap_or_default();
    for m in members {
        let uid = m.user_id();
        if uid.as_str() == me {
            continue;
        }
        if let Ok(Some((event_id, _))) =
            room.load_user_receipt(ReceiptType::Read, ReceiptThread::Unthreaded, uid).await
        {
            out.entry(event_id.to_string()).or_default().push(uid.to_string());
        }
    }
    out
}

/// map_messages + attach each message's `readers` (other members whose read receipt
/// sits on it). Used by every timeline window path so receipts render consistently.
async fn mapped_with_readers(
    room: &matrix_sdk::Room,
    events: &[serde_json::Value],
    extra: &std::collections::HashMap<String, serde_json::Value>,
    me: &str,
) -> Vec<serde_json::Value> {
    // Member-change notices are suppressed in DMs (2 or fewer active members).
    let is_dm = room.active_members_count() <= 2;
    let mut msgs = map_messages(events, extra, me, is_dm);
    let readers = readers_by_event(room, me).await;
    for item in &mut msgs {
        if let Some(id) = item.get("eventId").and_then(|e| e.as_str()) {
            if let Some(users) = readers.get(id) {
                item["readers"] = serde_json::json!(users);
            }
        }
    }
    msgs
}

/// Open a fresh window at the live edge (latest `limit` messages).
#[uniffi::export]
pub fn open_timeline(room_id: String, limit: u32) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    let me = client.user_id().map(|u| u.to_string()).unwrap_or_default();
    runtime().block_on(async move {
        use matrix_sdk::{room::MessagesOptions, ruma::RoomId};
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let _ = client.encryption().backups().download_room_keys_for_room(&rid).await;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let mut opts = MessagesOptions::backward();
        opts.limit = limit.into();
        let messages = room.messages(opts).await.map_err(fail)?;
        let events = parse_chunk(&messages.chunk);
        let back = messages.end;
        windows().lock().unwrap().insert(
            room_id.clone(),
            TimelineWin { events: events.clone(), back_token: back.clone() },
        );
        // Opening a chat is exactly when a missing message is noticed — ask its sender to
        // re-share (throttled per sender; see auto_request_rekey).
        auto_request_rekey(&client, &room_id, &events, &me).await;
        let extra = fetch_reply_targets(&room, &events).await;
        window_result(mapped_with_readers(&room, &events, &extra, &me).await, back.is_some(), room_custom_state(&room).await)
    })
}

/// Open a window CENTRED on a specific event (jump-to-message from search / a reply).
/// Loads the target + surrounding context so the UI can scroll to it.
#[uniffi::export]
pub fn open_timeline_at(
    room_id: String,
    event_id: String,
    limit: u32,
) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    let me = client.user_id().map(|u| u.to_string()).unwrap_or_default();
    runtime().block_on(async move {
        use matrix_sdk::ruma::{EventId, RoomId, UInt};
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let _ = client.encryption().backups().download_room_keys_for_room(&rid).await;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let eid = EventId::parse(&event_id).map_err(fail)?;
        let ctx_size = UInt::new(limit as u64).unwrap_or_else(|| UInt::from(40u32));
        let ctx = room.event_with_context(&eid, false, ctx_size, None).await.map_err(fail)?;
        // Assemble newest-first (how the window stores events): events_after is
        // chronological → reversed; the target; events_before is already newest-first.
        let mut chunk: Vec<matrix_sdk::deserialized_responses::TimelineEvent> = Vec::new();
        chunk.extend(ctx.events_after.into_iter().rev());
        if let Some(e) = ctx.event {
            chunk.push(e);
        }
        chunk.extend(ctx.events_before);
        let events = parse_chunk(&chunk);
        let back = ctx.prev_batch_token;
        windows()
            .lock()
            .unwrap()
            .insert(room_id.clone(), TimelineWin { events: events.clone(), back_token: back.clone() });
        let extra = fetch_reply_targets(&room, &events).await;
        window_result(
            mapped_with_readers(&room, &events, &extra, &me).await,
            back.is_some(),
            room_custom_state(&room).await,
        )
    })
}

/// Extend the window with older messages (dir 'b'); 'f' is a no-op (live edge).
#[uniffi::export]
pub fn paginate_timeline(room_id: String, dir: String, limit: u32) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    let me = client.user_id().map(|u| u.to_string()).unwrap_or_default();
    runtime().block_on(async move {
        use matrix_sdk::{room::MessagesOptions, ruma::RoomId};
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let (mut events, token) = {
            let g = windows().lock().unwrap();
            match g.get(&room_id) {
                Some(w) => (w.events.clone(), w.back_token.clone()),
                None => (Vec::new(), None),
            }
        };
        if dir == "b" {
            if let Some(token) = token.clone() {
                let mut opts = MessagesOptions::backward().from(Some(token.as_str()));
                opts.limit = limit.into();
                let messages = room.messages(opts).await.map_err(fail)?;
                events.extend(parse_chunk(&messages.chunk));
                let back = messages.end;
                windows().lock().unwrap().insert(
                    room_id.clone(),
                    TimelineWin { events: events.clone(), back_token: back.clone() },
                );
                let extra = fetch_reply_targets(&room, &events).await;
                return window_result(mapped_with_readers(&room, &events, &extra, &me).await, back.is_some(), room_custom_state(&room).await);
            }
        }
        let extra = fetch_reply_targets(&room, &events).await;
        window_result(mapped_with_readers(&room, &events, &extra, &me).await, token.is_some(), room_custom_state(&room).await)
    })
}

/// Merge new live events into the window without losing loaded scrollback.
#[uniffi::export]
pub fn refresh_timeline(room_id: String, limit: u32) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    let me = client.user_id().map(|u| u.to_string()).unwrap_or_default();
    runtime().block_on(async move {
        use matrix_sdk::{room::MessagesOptions, ruma::RoomId};
        use std::collections::HashSet;
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let (events, token) = {
            let g = windows().lock().unwrap();
            match g.get(&room_id) {
                Some(w) => (w.events.clone(), w.back_token.clone()),
                None => (Vec::new(), None),
            }
        };
        let was_empty = events.is_empty();
        let mut opts = MessagesOptions::backward();
        opts.limit = limit.into();
        let messages = room.messages(opts).await.map_err(fail)?;
        let latest = parse_chunk(&messages.chunk);
        let present: HashSet<String> = events
            .iter()
            .filter_map(|e| e.get("event_id").and_then(|i| i.as_str()).map(str::to_owned))
            .collect();
        let new_events: Vec<serde_json::Value> = latest
            .into_iter()
            .filter(|e| {
                e.get("event_id")
                    .and_then(|i| i.as_str())
                    .map(|id| !present.contains(id))
                    .unwrap_or(true)
            })
            .collect();
        let mut merged = new_events;
        merged.extend(events);
        // A message that arrived while the chat was open and couldn't be read: ask its
        // sender to re-share too (same per-sender throttle as the open path).
        auto_request_rekey(&client, &room_id, &merged, &me).await;
        // Keep the existing back token; if we had no window yet, adopt this fetch's.
        let back = if was_empty { messages.end } else { token };
        windows().lock().unwrap().insert(
            room_id.clone(),
            TimelineWin { events: merged.clone(), back_token: back.clone() },
        );
        let extra = fetch_reply_targets(&room, &merged).await;
        window_result(mapped_with_readers(&room, &merged, &extra, &me).await, back.is_some(), room_custom_state(&room).await)
    })
}

/// Send a plain-text message (optionally a reply) on the live client. Encryption
/// is applied automatically for encrypted rooms. Emits `timeline-changed`; {eventId}.
/// Uses send_raw so the reply relation matches the app's format (no body fallback).
#[uniffi::export]
pub fn send_message(
    room_id: String,
    body: String,
    reply_to: Option<String>,
    emoji_size: Option<String>,
    // JSON `{ "user_ids": [...], "room": bool }` for intentional @-mentions (drives the
    // homeserver's highlight push rules + the receiver's "mentioned you" notification).
    // None / empty when the message mentions nobody.
    mentions_json: Option<String>,
) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::RoomId;
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let mut content = serde_json::json!({ "msgtype": "m.text", "body": body });
        if let Some(reply_id) = reply_to.filter(|s| !s.is_empty()) {
            content["m.relates_to"] =
                serde_json::json!({ "m.in_reply_to": { "event_id": reply_id } });
        }
        // Attach m.mentions only when it actually targets someone (a user_id or @room),
        // so plain messages stay clean and don't trip highlight rules.
        if let Some(raw) = mentions_json.filter(|s| !s.is_empty()) {
            if let Ok(m) = serde_json::from_str::<serde_json::Value>(&raw) {
                let uids = m.get("user_ids").and_then(|u| u.as_array()).cloned().unwrap_or_default();
                let room_flag = m.get("room").and_then(|r| r.as_bool()).unwrap_or(false);
                if !uids.is_empty() || room_flag {
                    let mut mentions = serde_json::Map::new();
                    if !uids.is_empty() {
                        mentions.insert("user_ids".into(), serde_json::Value::Array(uids));
                    }
                    if room_flag {
                        mentions.insert("room".into(), serde_json::json!(true));
                    }
                    content["m.mentions"] = serde_json::Value::Object(mentions);
                }
            }
        }
        // Held quick reactions carry a size tier as a custom content field so the
        // "large" sticker round-trips E2EE and renders big on every device (read back
        // in map_messages). A plain tap sends no field and stays standard.
        if emoji_size.as_deref() == Some("large") {
            content["app.breadchat.emoji_size"] = serde_json::json!("large");
        }
        let resp = room.send_raw("m.room.message", content).await.map_err(fail)?;
        emit_event(
            "timeline-changed",
            &format!("{{\"roomId\":\"{}\"}}", rid.as_str()),
        );
        serde_json::to_string(&serde_json::json!({ "eventId": resp.response.event_id.to_string() }))
            .map_err(fail)
    })
}

/// Create a chat event: post an `app.breadchat.event` announcement (name + start time, epoch
/// ms) into the timeline. It renders as an interactive event bubble and RSVPs are reactions on
/// it. A plain timeline event (events_default power), so any member can create one. Returns
/// {eventId} — the announcement's event id, which RSVP reactions target.
#[uniffi::export]
pub fn create_event(room_id: String, name: String, starts_at: i64) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::RoomId;
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let content = serde_json::json!({ "name": name, "startsAt": starts_at });
        let resp = room.send_raw(EVENT_TYPE, content).await.map_err(fail)?;
        emit_event("timeline-changed", &format!("{{\"roomId\":\"{}\"}}", rid.as_str()));
        serde_json::to_string(&serde_json::json!({ "eventId": resp.response.event_id.to_string() }))
            .map_err(fail)
    })
}

/// Edit a chat event: an m.replace on the announcement carrying the new name + start time, so
/// the event card updates for everyone while its RSVP reactions (keyed to the original event
/// id) are preserved. Sent as an `app.breadchat.event` with `m.new_content`.
#[uniffi::export]
pub fn edit_event(
    room_id: String,
    event_id: String,
    name: String,
    starts_at: i64,
) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::RoomId;
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let content = serde_json::json!({
            "name": name,
            "startsAt": starts_at,
            "m.new_content": { "name": name, "startsAt": starts_at },
            "m.relates_to": { "rel_type": "m.replace", "event_id": event_id },
        });
        room.send_raw(EVENT_TYPE, content).await.map_err(fail)?;
        emit_event("timeline-changed", &format!("{{\"roomId\":\"{}\"}}", rid.as_str()));
        Ok(r#"{"ok":true}"#.to_string())
    })
}

/// Enumerate a room's chat events for the Events menu. Scans recent timeline history for
/// `app.breadchat.event` announcements and aggregates the RSVP reactions found in the same
/// scan (retracted reactions + cancelled events are honoured). Returns
/// `{ events: [{ eventId, name, startsAt, creator, rsvps: { "rsvp:going": [userId,...], ... } }] }`.
/// The in-chat bubble (live window) stays the authoritative RSVP view; the menu is best-effort
/// over the scanned window.
#[uniffi::export]
pub fn get_events(room_id: String) -> Result<String, CoreError> {
    use std::collections::{HashMap, HashSet};
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::{room::MessagesOptions, ruma::RoomId};
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let mut opts = MessagesOptions::backward();
        opts.limit = 200u32.into();
        let msgs = room.messages(opts).await.map_err(fail)?;

        let parsed: Vec<serde_json::Value> = msgs
            .chunk
            .iter()
            .filter_map(|te| serde_json::from_str(te.raw().json().get()).ok())
            .collect();

        // Pass 1: which events (reactions or announcements) were redacted.
        let mut redacted: HashSet<String> = HashSet::new();
        for v in &parsed {
            if v.get("type").and_then(|t| t.as_str()) == Some("m.room.redaction") {
                if let Some(t) = v
                    .get("redacts")
                    .and_then(|r| r.as_str())
                    .or_else(|| v.pointer("/content/redacts").and_then(|r| r.as_str()))
                {
                    redacted.insert(t.to_owned());
                }
            }
        }

        // Pass 2: collect announcements + aggregate their (non-retracted) RSVP reactions, and
        // fold in event edits (m.replace → latest name/startsAt per target).
        let mut events: Vec<serde_json::Value> = Vec::new();
        let mut rsvps: HashMap<String, HashMap<String, HashSet<String>>> = HashMap::new();
        let mut edits: HashMap<String, (String, i64, i64)> = HashMap::new(); // target -> (name, startsAt, ts)
        for v in &parsed {
            let id = v.get("event_id").and_then(|e| e.as_str()).unwrap_or("");
            // An event edit (m.replace on an announcement) updates the target, not a new event.
            if v.pointer("/content/m.relates_to/rel_type").and_then(|r| r.as_str()) == Some("m.replace") {
                if let (Some(target), Some(nc)) = (
                    v.pointer("/content/m.relates_to/event_id").and_then(|e| e.as_str()),
                    v.pointer("/content/m.new_content"),
                ) {
                    if let Some(name) = nc.get("name").and_then(|n| n.as_str()) {
                        let ts = v.get("origin_server_ts").and_then(|t| t.as_i64()).unwrap_or(0);
                        let starts_at = nc.get("startsAt").and_then(|s| s.as_i64()).unwrap_or(0);
                        let entry = edits.entry(target.to_owned()).or_insert_with(|| (String::new(), 0, 0));
                        if ts >= entry.2 {
                            *entry = (name.to_owned(), starts_at, ts);
                        }
                    }
                }
                continue;
            }
            match v.get("type").and_then(|t| t.as_str()) {
                Some(t) if t == EVENT_TYPE => {
                    if id.is_empty() || redacted.contains(id) {
                        continue;
                    }
                    let c = v.get("content");
                    events.push(serde_json::json!({
                        "eventId": id,
                        "name": c.and_then(|c| c.get("name")).and_then(|n| n.as_str()).unwrap_or(""),
                        "startsAt": c.and_then(|c| c.get("startsAt")).and_then(|s| s.as_i64()).unwrap_or(0),
                        "creator": v.get("sender").and_then(|s| s.as_str()).unwrap_or(""),
                    }));
                }
                Some("m.reaction") => {
                    if redacted.contains(id) {
                        continue; // a retracted RSVP
                    }
                    if let (Some(target), Some(key), Some(sender)) = (
                        v.pointer("/content/m.relates_to/event_id").and_then(|e| e.as_str()),
                        v.pointer("/content/m.relates_to/key").and_then(|k| k.as_str()),
                        v.get("sender").and_then(|s| s.as_str()),
                    ) {
                        rsvps
                            .entry(target.to_owned())
                            .or_default()
                            .entry(key.to_owned())
                            .or_default()
                            .insert(sender.to_owned());
                    }
                }
                _ => {}
            }
        }

        for e in &mut events {
            let id = e.get("eventId").and_then(|i| i.as_str()).unwrap_or("").to_owned();
            if let Some((name, starts_at, _)) = edits.get(&id) {
                e["name"] = serde_json::json!(name);
                e["startsAt"] = serde_json::json!(starts_at);
            }
            if let Some(keys) = rsvps.get(&id) {
                let mut m = serde_json::Map::new();
                for (k, senders) in keys {
                    m.insert(k.clone(), serde_json::json!(senders.iter().cloned().collect::<Vec<_>>()));
                }
                e["rsvps"] = serde_json::Value::Object(m);
            }
        }
        serde_json::to_string(&serde_json::json!({ "events": events })).map_err(fail)
    })
}

/// Post a board announcement (`app.breadchat.board`: title + optional description) into the
/// timeline. It renders as a board card everyone can add messages to (add_board_message). A
/// plain timeline event (any member can create one). Returns {eventId} — the board's event id,
/// which board messages target.
#[uniffi::export]
pub fn create_board(
    room_id: String,
    title: String,
    description: String,
) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::RoomId;
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let content = serde_json::json!({ "title": title, "description": description });
        let resp = room.send_raw(BOARD_TYPE, content).await.map_err(fail)?;
        emit_event("timeline-changed", &format!("{{\"roomId\":\"{}\"}}", rid.as_str()));
        serde_json::to_string(&serde_json::json!({ "eventId": resp.response.event_id.to_string() }))
            .map_err(fail)
    })
}

/// Add a message to a board (`app.breadchat.board_message`: body + the board's event id). It
/// renders under the board card, not as a normal timeline message. Returns {eventId}.
#[uniffi::export]
pub fn add_board_message(
    room_id: String,
    board_id: String,
    body: String,
) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::RoomId;
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let content = serde_json::json!({ "body": body, "boardId": board_id });
        let resp = room.send_raw(BOARD_MESSAGE_TYPE, content).await.map_err(fail)?;
        emit_event("timeline-changed", &format!("{{\"roomId\":\"{}\"}}", rid.as_str()));
        serde_json::to_string(&serde_json::json!({ "eventId": resp.response.event_id.to_string() }))
            .map_err(fail)
    })
}

/// Enumerate a room's boards for the Boards menu. Scans recent timeline history for
/// `app.breadchat.board` announcements + their `app.breadchat.board_message` messages, honouring
/// redactions. Returns `{ boards: [{ eventId, title, description, creator, ts, messages: [{
/// eventId, sender, body, ts }] }] }`, newest board first. The in-chat card (live window) stays
/// the authoritative view; the menu is best-effort over the scanned window.
#[uniffi::export]
pub fn get_boards(room_id: String) -> Result<String, CoreError> {
    use std::collections::{HashMap, HashSet};
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::{room::MessagesOptions, ruma::RoomId};
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let mut opts = MessagesOptions::backward();
        opts.limit = 200u32.into();
        let msgs = room.messages(opts).await.map_err(fail)?;
        let parsed: Vec<serde_json::Value> = msgs
            .chunk
            .iter()
            .filter_map(|te| serde_json::from_str(te.raw().json().get()).ok())
            .collect();

        // Pass 1: which boards/messages were redacted.
        let mut redacted: HashSet<String> = HashSet::new();
        for v in &parsed {
            if v.get("type").and_then(|t| t.as_str()) == Some("m.room.redaction") {
                if let Some(t) = v
                    .get("redacts")
                    .and_then(|r| r.as_str())
                    .or_else(|| v.pointer("/content/redacts").and_then(|r| r.as_str()))
                {
                    redacted.insert(t.to_owned());
                }
            }
        }

        // Pass 2: collect boards (newest first — the scan is backward) + their messages.
        let mut boards: Vec<serde_json::Value> = Vec::new();
        let mut by_board: HashMap<String, Vec<serde_json::Value>> = HashMap::new();
        for v in &parsed {
            let id = v.get("event_id").and_then(|e| e.as_str()).unwrap_or("");
            match v.get("type").and_then(|t| t.as_str()) {
                Some(t) if t == BOARD_TYPE => {
                    if id.is_empty() || redacted.contains(id) {
                        continue;
                    }
                    let c = v.get("content");
                    boards.push(serde_json::json!({
                        "eventId": id,
                        "title": c.and_then(|c| c.get("title")).and_then(|t| t.as_str()).unwrap_or(""),
                        "description": c.and_then(|c| c.get("description")).and_then(|d| d.as_str()).unwrap_or(""),
                        "creator": v.get("sender").and_then(|s| s.as_str()).unwrap_or(""),
                        "ts": v.get("origin_server_ts").and_then(|t| t.as_i64()).unwrap_or(0),
                    }));
                }
                Some(t) if t == BOARD_MESSAGE_TYPE => {
                    if redacted.contains(id) {
                        continue;
                    }
                    if let Some(board_id) = v.pointer("/content/boardId").and_then(|b| b.as_str()) {
                        let sender = v.get("sender").and_then(|s| s.as_str()).unwrap_or("");
                        by_board.entry(board_id.to_owned()).or_default().push(serde_json::json!({
                            "eventId": id,
                            "sender": sender,
                            "body": v.pointer("/content/body").and_then(|b| b.as_str()).unwrap_or(""),
                            "ts": v.get("origin_server_ts").and_then(|t| t.as_i64()).unwrap_or(0),
                        }));
                    }
                }
                _ => {}
            }
        }

        for b in &mut boards {
            let id = b.get("eventId").and_then(|i| i.as_str()).unwrap_or("").to_owned();
            let mut msgs = by_board.remove(&id).unwrap_or_default();
            msgs.sort_by(|a, b| a["ts"].as_i64().cmp(&b["ts"].as_i64())); // oldest first
            b["messages"] = serde_json::Value::Array(msgs);
        }
        serde_json::to_string(&serde_json::json!({ "boards": boards })).map_err(fail)
    })
}

/// Fetch a room event's `content` JSON (used by the media resolvers).
async fn event_content(
    client: &matrix_sdk::Client,
    room_id: &str,
    event_id: &str,
) -> Result<serde_json::Value, CoreError> {
    use matrix_sdk::ruma::{EventId, RoomId};
    let rid = RoomId::parse(room_id).map_err(fail)?;
    let eid = EventId::parse(event_id).map_err(fail)?;
    let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
    let ev = room.event(&eid, None).await.map_err(fail)?;
    let v: serde_json::Value = serde_json::from_str(ev.raw().json().get()).map_err(fail)?;
    v.get("content").cloned().ok_or_else(|| fail("event has no content"))
}

/// Download + decrypt the full bytes for a media source.
async fn media_bytes(
    client: &matrix_sdk::Client,
    source: matrix_sdk::ruma::events::room::MediaSource,
) -> Result<Vec<u8>, CoreError> {
    use matrix_sdk::media::{MediaFormat, MediaRequestParameters};
    client
        .media()
        .get_media_content(&MediaRequestParameters { source, format: MediaFormat::File }, true)
        .await
        .map_err(fail)
}

fn mimetype_of(content: &serde_json::Value, default: &str) -> String {
    content
        .pointer("/info/mimetype")
        .and_then(|m| m.as_str())
        .unwrap_or(default)
        .to_string()
}

/// Resolve an m.image event to a displayable data URI (download + decrypt the mxc
/// bytes). Returns { dataUri }, matching the WebView `resolveMedia` contract.
#[uniffi::export]
pub fn resolve_media(room_id: String, event_id: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use base64::Engine;
        use matrix_sdk::ruma::events::room::message::ImageMessageEventContent;
        let content = event_content(&client, &room_id, &event_id).await?;
        let mimetype = mimetype_of(&content, "image/jpeg");
        let img: ImageMessageEventContent = serde_json::from_value(content).map_err(fail)?;
        let bytes = media_bytes(&client, img.source).await?;
        let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
        serde_json::to_string(&serde_json::json!({
            "dataUri": format!("data:{mimetype};base64,{b64}"),
        }))
        .map_err(fail)
    })
}

/// Resolve an m.video event's poster (its encrypted thumbnail) to a data URI.
#[uniffi::export]
pub fn resolve_thumbnail(room_id: String, event_id: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use base64::Engine;
        use matrix_sdk::ruma::events::room::message::VideoMessageEventContent;
        let content = event_content(&client, &room_id, &event_id).await?;
        let vid: VideoMessageEventContent = serde_json::from_value(content).map_err(fail)?;
        let source = vid
            .info
            .and_then(|i| i.thumbnail_source)
            .ok_or_else(|| fail("no thumbnail"))?;
        let bytes = media_bytes(&client, source).await?;
        let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
        serde_json::to_string(&serde_json::json!({
            "dataUri": format!("data:image/jpeg;base64,{b64}"),
        }))
        .map_err(fail)
    })
}

/// Resolve an m.video event's full bytes as base64 (RN writes it to a temp file).
#[uniffi::export]
pub fn resolve_video(room_id: String, event_id: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use base64::Engine;
        use matrix_sdk::ruma::events::room::message::VideoMessageEventContent;
        let content = event_content(&client, &room_id, &event_id).await?;
        let mimetype = mimetype_of(&content, "video/mp4");
        let vid: VideoMessageEventContent = serde_json::from_value(content).map_err(fail)?;
        let bytes = media_bytes(&client, vid.source).await?;
        let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
        serde_json::to_string(&serde_json::json!({ "base64": b64, "mimetype": mimetype }))
            .map_err(fail)
    })
}

/// Resolve an m.audio event's full bytes as base64 (RN writes it to a temp file).
#[uniffi::export]
pub fn resolve_audio(room_id: String, event_id: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use base64::Engine;
        use matrix_sdk::ruma::events::room::message::AudioMessageEventContent;
        let content = event_content(&client, &room_id, &event_id).await?;
        let mimetype = mimetype_of(&content, "audio/mp4");
        let aud: AudioMessageEventContent = serde_json::from_value(content).map_err(fail)?;
        let bytes = media_bytes(&client, aud.source).await?;
        let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
        serde_json::to_string(&serde_json::json!({ "base64": b64, "mimetype": mimetype }))
            .map_err(fail)
    })
}

/// Resolve an m.file event's full bytes as base64 (RN writes it to a temp file to view/share).
/// Returns {base64, mimetype, filename}.
#[uniffi::export]
pub fn resolve_file(room_id: String, event_id: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use base64::Engine;
        use matrix_sdk::ruma::events::room::message::FileMessageEventContent;
        let content = event_content(&client, &room_id, &event_id).await?;
        let mimetype = mimetype_of(&content, "application/octet-stream");
        let filename = content
            .get("filename")
            .and_then(|f| f.as_str())
            .or_else(|| content.get("body").and_then(|b| b.as_str()))
            .unwrap_or("file")
            .to_owned();
        let file: FileMessageEventContent = serde_json::from_value(content).map_err(fail)?;
        let bytes = media_bytes(&client, file.source).await?;
        let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
        serde_json::to_string(
            &serde_json::json!({ "base64": b64, "mimetype": mimetype, "filename": filename }),
        )
        .map_err(fail)
    })
}

/// Send media (base64 bytes) to a room — matches the WebView sendImage/sendVideo
/// contract. matrix-sdk's attachment API encrypts + uploads and sends the right
/// m.image/m.video/etc by MIME. Emits `timeline-changed`; returns {eventId}.
#[uniffi::export]
pub fn send_media(
    room_id: String,
    base64_data: String,
    mime: String,
    filename: String,
    // The media's own pixel dimensions (0 ⇒ unknown). Written into the event's `info.w/h`
    // so receivers can lay the thumbnail out at the right aspect ratio instead of falling
    // back to a square.
    width: u32,
    height: u32,
    // Video length in milliseconds (0 for images/unknown). Written into `info.duration` so the
    // bubble/grid show the real duration instead of 0:00.
    duration_ms: i64,
    // Optional poster (empty base64 ⇒ none). Videos attach it as the encrypted thumbnail so
    // the bubble has a frame to show; images are their own thumbnail so they pass none.
    thumb_base64: String,
    thumb_mime: String,
    thumb_width: u32,
    thumb_height: u32,
    // Event id this media replies to (empty ⇒ not a reply), so a photo/gif/video sent
    // while replying carries the same `m.in_reply_to` relation as a text reply.
    reply_to: Option<String>,
) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use base64::Engine;
        use matrix_sdk::attachment::{
            AttachmentConfig, AttachmentInfo, BaseImageInfo, BaseVideoInfo, Thumbnail,
        };
        use matrix_sdk::ruma::RoomId;
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let data = base64::engine::general_purpose::STANDARD
            .decode(base64_data.as_bytes())
            .map_err(fail)?;
        let content_type: mime::Mime = mime.parse().map_err(fail)?;
        let mut config = AttachmentConfig::new();
        // Carry the media's own dimensions into the event's `info` (w/h). Without this the
        // SDK ships an m.image/m.video with no size and receivers render a 1:1 square.
        if width > 0 && height > 0 {
            if content_type.type_() == "image" {
                config = config.info(AttachmentInfo::Image(BaseImageInfo {
                    width: Some(width.into()),
                    height: Some(height.into()),
                    is_animated: Some(content_type.subtype() == "gif"),
                    ..Default::default()
                }));
            } else if content_type.type_() == "video" {
                config = config.info(AttachmentInfo::Video(BaseVideoInfo {
                    width: Some(width.into()),
                    height: Some(height.into()),
                    duration: (duration_ms > 0)
                        .then(|| std::time::Duration::from_millis(duration_ms as u64)),
                    ..Default::default()
                }));
            }
        }
        if !thumb_base64.is_empty() {
            let thumb_data = base64::engine::general_purpose::STANDARD
                .decode(thumb_base64.as_bytes())
                .map_err(fail)?;
            let thumb_ct: mime::Mime = thumb_mime.parse().map_err(fail)?;
            let thumb_size = thumb_data.len() as u32;
            config = config.thumbnail(Some(Thumbnail {
                data: thumb_data,
                content_type: thumb_ct,
                height: thumb_height.into(),
                width: thumb_width.into(),
                size: thumb_size.into(),
            }));
        }
        if let Some(reply_id) = reply_to.filter(|s| !s.is_empty()) {
            use matrix_sdk::room::reply::{EnforceThread, Reply};
            use matrix_sdk::ruma::{events::room::message::AddMentions, EventId};
            let event_id = EventId::parse(&reply_id).map_err(fail)?;
            config = config.reply(Some(Reply {
                event_id,
                enforce_thread: EnforceThread::MaybeThreaded,
                add_mentions: AddMentions::No,
            }));
        }
        let resp = room
            .send_attachment(filename, &content_type, data, config)
            .await
            .map_err(fail)?;
        emit_event("timeline-changed", &format!("{{\"roomId\":\"{}\"}}", rid.as_str()));
        serde_json::to_string(&serde_json::json!({ "eventId": resp.event_id.to_string() }))
            .map_err(fail)
    })
}

/// Send a read receipt on the room's latest event (clears the unread flag). Emits
/// rooms-changed so the list recomputes.
#[uniffi::export]
pub fn mark_room_read(room_id: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::{
            room::MessagesOptions,
            ruma::{
                api::client::receipt::create_receipt::v3::ReceiptType,
                events::receipt::ReceiptThread, EventId, RoomId,
            },
        };
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let mut opts = MessagesOptions::backward();
        opts.limit = 1u32.into();
        let msgs = room.messages(opts).await.map_err(fail)?;
        if let Some(ev) = msgs.chunk.first() {
            let v: serde_json::Value =
                serde_json::from_str(ev.raw().json().get()).map_err(fail)?;
            if let Some(id) = v.get("event_id").and_then(|e| e.as_str()) {
                let eid = EventId::parse(id).map_err(fail)?;
                room.send_single_receipt(ReceiptType::Read, ReceiptThread::Unthreaded, eid)
                    .await
                    .map_err(fail)?;
                emit_event("rooms-changed", "");
            }
        }
        Ok(r#"{"ok":true}"#.to_string())
    })
}

/// Set or clear the standard m.favourite room tag (pin). Emits rooms-changed.
#[uniffi::export]
pub fn set_room_pinned(room_id: String, pinned: bool) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::{
            events::tag::{TagInfo, TagName},
            RoomId,
        };
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        if pinned {
            room.set_tag(TagName::Favorite, TagInfo::new()).await.map_err(fail)?;
        } else {
            room.remove_tag(TagName::Favorite).await.map_err(fail)?;
        }
        emit_event("rooms-changed", "");
        Ok(r#"{"ok":true}"#.to_string())
    })
}

/// Mute or unmute a room's notifications server-side via a Matrix push rule, so the
/// homeserver stops handing pushes to the gateway even while the app is backgrounded
/// or killed (the local-notification gate only covers the app-alive case). Muting
/// inserts an Override "don't notify" rule for the room; unmuting deletes our custom
/// rules for it, restoring the account default. Idempotent — the SDK no-ops if the
/// target mode already matches. The timed part of a mute (1h/8h) is tracked on the
/// RN side, which calls this again to unmute when the window elapses.
#[uniffi::export]
pub fn set_room_muted(room_id: String, muted: bool) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::notification_settings::RoomNotificationMode;
        use matrix_sdk::ruma::RoomId;
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let settings = client.notification_settings().await;
        if muted {
            settings
                .set_room_notification_mode(&rid, RoomNotificationMode::Mute)
                .await
                .map_err(fail)?;
        } else {
            settings.delete_user_defined_room_rules(&rid).await.map_err(fail)?;
        }
        Ok(r#"{"ok":true}"#.to_string())
    })
}

/// File where a killed-app mute records its local expiry for the RN side to reconcile.
/// Lives in the shared store dir so the notification handler (which built a client there)
/// and the app (which drains it on next launch) agree on the path.
fn pending_mutes_path(store_path: &str) -> std::path::PathBuf {
    std::path::Path::new(&native_session_dir(store_path)).join("pending-mutes.json")
}

/// Record a mute applied from a killed-app notification action so the RN mute store can pick
/// up its local expiry on next launch (the server push rule is already set; this is what lets
/// a timed 1h/8h mute be lifted, and keeps the in-app "muted" state honest). `until_ms` is the
/// epoch-ms expiry, or 0 for "always" (no expiry). Best-effort; a write failure just means the
/// mute shows only once the server rule syncs.
#[uniffi::export]
pub fn record_pending_mute(store_path: String, room_id: String, until_ms: i64) -> Result<(), CoreError> {
    let path = pending_mutes_path(&store_path);
    let mut map: serde_json::Map<String, serde_json::Value> = std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    map.insert(
        room_id,
        if until_ms > 0 { serde_json::json!(until_ms) } else { serde_json::Value::Null },
    );
    if let Ok(json) = serde_json::to_string(&map) {
        let _ = std::fs::write(&path, json);
    }
    Ok(())
}

/// Read + clear the pending killed-app mutes recorded by `record_pending_mute`, as a JSON
/// object `{ roomId: untilMs | null }` (null = "always"). RN drains this on launch and merges
/// it into the local mute store.
#[uniffi::export]
pub fn drain_pending_mutes(store_path: String) -> Result<String, CoreError> {
    let path = pending_mutes_path(&store_path);
    let map: serde_json::Value = std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(|| serde_json::json!({}));
    let _ = std::fs::remove_file(&path);
    serde_json::to_string(&map).map_err(fail)
}

/// Whether a live client session is loaded in this process. The native notification-action
/// handlers use this to distinguish "app alive/backgrounded" (the RN listener handles the
/// Reply/Mute) from a cold background launch to service a notification response (slot empty
/// → the native handler acts). This keeps a single action from being processed twice.
#[uniffi::export]
pub fn has_active_session() -> bool {
    client_slot().lock().unwrap().is_some()
}

/// Resolve a client for a background notification-action handler: reuse the live in-process
/// client if one is loaded, otherwise build a transient one against the SAME shared store the
/// app writes (native_session_dir + NATIVE_LOCK), mirroring `decrypt_event`. Not stored in
/// the slot — a later `resume_session` from the booting app owns that. Like the NSE and the
/// share extension, a transient client must NEVER sync (see `decrypt_event`): an unlocked
/// sync racing the app (e.g. the user taps Reply, then opens the app seconds later) forks
/// the Olm account. Everything these handlers need is already in the shared store.
async fn ext_client(
    base_url: &str,
    user_id: &str,
    device_id: &str,
    access_token: &str,
    refresh_token: Option<&str>,
    store_path: &str,
) -> Result<matrix_sdk::Client, CoreError> {
    if let Some(c) = client_slot().lock().unwrap().clone() {
        return Ok(c);
    }
    let store_dir = native_session_dir(store_path);
    // Thread the refresh token so `handle_refresh_tokens` (enabled in build_client_in_dir) can
    // renew an access token that expired while the app was killed — otherwise a killed-app send
    // dies with M_UNKNOWN_TOKEN once the short-lived token ages out (decrypt still works because
    // it's a local, tokenless op, which is why the notification shows but the reply never sends).
    let c = build_client_in_dir(
        base_url, user_id, device_id, access_token, refresh_token, &store_dir, NATIVE_LOCK,
    )
    .await?;
    Ok(c)
}

/// Send a plain text message from a background notification-action handler ("Reply" on a
/// message notification), even when the app is killed. Builds/reuses a client against the
/// shared store and sends. Encrypting needs no sync: room membership + device lists come
/// from the persisted store, and `room.send_raw` claims/shares keys under the proper
/// cross-process lock. (A peer device added since the app last synced would miss this one
/// key — rare, and it heals when the app next opens; syncing here instead risked forking
/// the Olm account — see `ext_client`.) Returns {eventId}.
#[uniffi::export]
pub fn send_message_ext(
    base_url: String,
    user_id: String,
    device_id: String,
    access_token: String,
    store_path: String,
    room_id: String,
    body: String,
    refresh_token: String,
) -> Result<String, CoreError> {
    runtime().block_on(async move {
        use matrix_sdk::ruma::RoomId;
        let client = ext_client(
            &base_url, &user_id, &device_id, &access_token, opt(&refresh_token), &store_path,
        )
        .await?;
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let content = serde_json::json!({ "msgtype": "m.text", "body": body });
        let resp = room.send_raw("m.room.message", content).await.map_err(fail)?;
        emit_event("timeline-changed", &format!("{{\"roomId\":\"{}\"}}", rid.as_str()));
        serde_json::to_string(&serde_json::json!({ "eventId": resp.response.event_id.to_string() }))
            .map_err(fail)
    })
}

/// Mute/unmute a room server-side from a background notification-action handler ("Mute" on a
/// message notification), even when the app is killed. Same push-rule change as
/// `set_room_muted`, but resolves the client via `ext_client` so it works with no live
/// session. The timed part of a mute (1h/8h) is recorded on the RN side; a killed-app mute's
/// local expiry is reconciled by the native handler separately.
#[uniffi::export]
pub fn set_room_muted_ext(
    base_url: String,
    user_id: String,
    device_id: String,
    access_token: String,
    store_path: String,
    room_id: String,
    muted: bool,
    refresh_token: String,
) -> Result<String, CoreError> {
    runtime().block_on(async move {
        use matrix_sdk::notification_settings::RoomNotificationMode;
        use matrix_sdk::ruma::RoomId;
        let client = ext_client(
            &base_url, &user_id, &device_id, &access_token, opt(&refresh_token), &store_path,
        )
        .await?;
        // Push rules load from account data the app's own syncs already persisted to the
        // shared store — no sync here (see ext_client for why a transient client must not).
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let settings = client.notification_settings().await;
        if muted {
            settings.set_room_notification_mode(&rid, RoomNotificationMode::Mute).await.map_err(fail)?;
        } else {
            settings.delete_user_defined_room_rules(&rid).await.map_err(fail)?;
        }
        Ok(r#"{"ok":true}"#.to_string())
    })
}

/// Send a state event with raw content JSON (custom app.breadchat.* types or
/// m.room.name). Emits rooms-changed + timeline-changed so the list + open chat
/// re-read theme/background/quick-reaction/name.
#[uniffi::export]
pub fn send_state_event(
    room_id: String,
    event_type: String,
    state_key: String,
    content_json: String,
) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::RoomId;
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let content: serde_json::Value = serde_json::from_str(&content_json).map_err(fail)?;
        room.send_state_event_raw(&event_type, &state_key, content).await.map_err(fail)?;
        emit_event("rooms-changed", "");
        emit_event("timeline-changed", &format!("{{\"roomId\":\"{}\"}}", rid.as_str()));
        Ok(r#"{"ok":true}"#.to_string())
    })
}

/// Upload bytes as PLAIN (unencrypted) media and return the mxc URI. Used for avatars,
/// photo backgrounds and image reactions — all homeserver-visible by design.
async fn upload_plain(
    client: &matrix_sdk::Client,
    base64_data: &str,
    mime: &str,
) -> Result<String, CoreError> {
    use base64::Engine;
    let data = base64::engine::general_purpose::STANDARD
        .decode(base64_data.as_bytes())
        .map_err(fail)?;
    let content_type: mime::Mime = mime.parse().map_err(fail)?;
    let resp = client.media().upload(&content_type, data, None).await.map_err(fail)?;
    Ok(resp.content_uri.to_string())
}

/// Set (upload+point) or clear (empty base64) a group's m.room.avatar. Returns { mxc }.
#[uniffi::export]
pub fn set_room_avatar(
    room_id: String,
    base64_data: String,
    mime: String,
) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::RoomId;
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        if base64_data.is_empty() {
            room.send_state_event_raw("m.room.avatar", "", serde_json::json!({}))
                .await
                .map_err(fail)?;
            emit_event("rooms-changed", "");
            return Ok(r#"{"mxc":null}"#.to_string());
        }
        let mxc = upload_plain(&client, &base64_data, &mime).await?;
        room.send_state_event_raw("m.room.avatar", "", serde_json::json!({ "url": mxc }))
            .await
            .map_err(fail)?;
        emit_event("rooms-changed", "");
        serde_json::to_string(&serde_json::json!({ "mxc": mxc })).map_err(fail)
    })
}

/// Upload a photo and set it as the chat's shared background (background = "image:<mxc>").
#[uniffi::export]
pub fn set_chat_background_image(
    room_id: String,
    base64_data: String,
    mime: String,
) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::RoomId;
        if base64_data.is_empty() {
            return Err(fail("Pick a photo"));
        }
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let mxc = upload_plain(&client, &base64_data, &mime).await?;
        let background = format!("image:{mxc}");
        room.send_state_event_raw(CHAT_BACKGROUND_TYPE, "", serde_json::json!({ "background": background }))
            .await
            .map_err(fail)?;
        emit_event("rooms-changed", "");
        emit_event("timeline-changed", &format!("{{\"roomId\":\"{}\"}}", rid.as_str()));
        serde_json::to_string(&serde_json::json!({ "ok": true, "mxc": mxc })).map_err(fail)
    })
}

/// Collect the image/video messages (newest-first, dedup, skip redacted) from a set of
/// timeline events, for the chat-details media grid.
fn collect_media(events: &[serde_json::Value]) -> Vec<serde_json::Value> {
    use std::collections::HashSet;
    let mut redacted: HashSet<&str> = HashSet::new();
    for e in events {
        if e.get("type").and_then(|t| t.as_str()) == Some("m.room.redaction") {
            if let Some(t) = e
                .get("redacts")
                .and_then(|r| r.as_str())
                .or_else(|| e.pointer("/content/redacts").and_then(|r| r.as_str()))
            {
                redacted.insert(t);
            }
        }
    }
    let mut seen: HashSet<String> = HashSet::new();
    let mut out: Vec<serde_json::Value> = Vec::new();
    for e in events {
        if e.get("type").and_then(|t| t.as_str()) != Some("m.room.message") {
            continue;
        }
        let id = e.get("event_id").and_then(|i| i.as_str()).unwrap_or("");
        if id.is_empty() || seen.contains(id) || redacted.contains(id) {
            continue;
        }
        let kind = match e.pointer("/content/msgtype").and_then(|m| m.as_str()) {
            Some("m.image") => "image",
            Some("m.video") => "video",
            _ => continue,
        };
        seen.insert(id.to_owned());
        let info = e.pointer("/content/info");
        let dim = |k: &str| info.and_then(|i| i.get(k)).and_then(|n| n.as_i64()).unwrap_or(0);
        let has_thumb = if kind == "video" {
            info.map(|i| i.get("thumbnail_file").is_some() || i.get("thumbnail_url").is_some())
                .unwrap_or(false)
        } else {
            true
        };
        out.push(serde_json::json!({
            "eventId": id,
            "ts": e.get("origin_server_ts").and_then(|t| t.as_i64()).unwrap_or(0),
            "kind": kind,
            "width": dim("w"),
            "height": dim("h"),
            "durationMs": if kind == "video" { dim("duration") } else { 0 },
            "hasThumbnail": has_thumb,
        }));
    }
    out.sort_by(|a, b| b["ts"].as_i64().cmp(&a["ts"].as_i64()));
    out
}

/// Filter events for text messages whose body contains `q` (lowercased), newest-first.
fn search_in(events: &[serde_json::Value], q: &str) -> Vec<serde_json::Value> {
    use std::collections::HashSet;
    let mut redacted: HashSet<&str> = HashSet::new();
    for e in events {
        if e.get("type").and_then(|t| t.as_str()) == Some("m.room.redaction") {
            if let Some(t) = e
                .get("redacts")
                .and_then(|r| r.as_str())
                .or_else(|| e.pointer("/content/redacts").and_then(|r| r.as_str()))
            {
                redacted.insert(t);
            }
        }
    }
    let mut seen: HashSet<String> = HashSet::new();
    let mut out: Vec<serde_json::Value> = Vec::new();
    for e in events {
        if e.get("type").and_then(|t| t.as_str()) != Some("m.room.message") {
            continue;
        }
        if e.pointer("/content/msgtype").and_then(|m| m.as_str()) != Some("m.text") {
            continue;
        }
        if e.pointer("/content/m.relates_to/rel_type").and_then(|r| r.as_str()) == Some("m.replace") {
            continue;
        }
        let id = e.get("event_id").and_then(|i| i.as_str()).unwrap_or("");
        if id.is_empty() || seen.contains(id) || redacted.contains(id) {
            continue;
        }
        let body = e.pointer("/content/body").and_then(|b| b.as_str()).unwrap_or("");
        if !body.to_lowercase().contains(q) {
            continue;
        }
        seen.insert(id.to_owned());
        out.push(serde_json::json!({
            "eventId": id,
            "ts": e.get("origin_server_ts").and_then(|t| t.as_i64()).unwrap_or(0),
            "sender": e.get("sender").and_then(|s| s.as_str()).unwrap_or(""),
            "body": body,
        }));
    }
    out.sort_by(|a, b| b["ts"].as_i64().cmp(&a["ts"].as_i64()));
    out.truncate(200);
    out
}

/// In-chat message search: widen the loaded window by paging back, then return text
/// messages whose body contains the query. Cumulative — the window keeps the corpus.
#[uniffi::export]
pub fn search_messages(room_id: String, query: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return Ok(r#"{"results":[]}"#.to_string());
    }
    runtime().block_on(async move {
        use matrix_sdk::{room::MessagesOptions, ruma::RoomId};
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let (mut events, mut token) = {
            let g = windows().lock().unwrap();
            match g.get(&room_id) {
                Some(w) => (w.events.clone(), w.back_token.clone()),
                None => (Vec::new(), None),
            }
        };
        for _ in 0..15 {
            let Some(t) = token.clone() else { break };
            let mut opts = MessagesOptions::backward().from(Some(t.as_str()));
            opts.limit = 100u32.into();
            let msgs = room.messages(opts).await.map_err(fail)?;
            events.extend(parse_chunk(&msgs.chunk));
            token = msgs.end;
        }
        // Persist the widened corpus so scrollback + later searches reuse it.
        windows()
            .lock()
            .unwrap()
            .insert(room_id.clone(), TimelineWin { events: events.clone(), back_token: token });
        serde_json::to_string(&serde_json::json!({ "results": search_in(&events, &q) })).map_err(fail)
    })
}

/// The room's image/video media (from the loaded timeline window, else a fresh fetch).
#[uniffi::export]
pub fn list_room_media(room_id: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    let windowed = windows().lock().unwrap().get(&room_id).map(|w| w.events.clone());
    let events = match windowed {
        Some(ev) if !ev.is_empty() => ev,
        _ => runtime().block_on(async {
            use matrix_sdk::{room::MessagesOptions, ruma::RoomId};
            let rid = RoomId::parse(&room_id).map_err(fail)?;
            let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
            let mut opts = MessagesOptions::backward();
            opts.limit = 100u32.into();
            let msgs = room.messages(opts).await.map_err(fail)?;
            Ok::<_, CoreError>(parse_chunk(&msgs.chunk))
        })?,
    };
    serde_json::to_string(&serde_json::json!({ "media": collect_media(&events) })).map_err(fail)
}

/// Extend the room's loaded history one page older, then return all media so far +
/// whether the start of the room has been reached. RN loops this to fill the grid.
#[uniffi::export]
pub fn paginate_room_media(room_id: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::{room::MessagesOptions, ruma::RoomId};
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let (mut events, token) = {
            let g = windows().lock().unwrap();
            match g.get(&room_id) {
                Some(w) => (w.events.clone(), w.back_token.clone()),
                None => (Vec::new(), None),
            }
        };
        let mut done = true;
        if let Some(token) = token {
            let mut opts = MessagesOptions::backward().from(Some(token.as_str()));
            opts.limit = 100u32.into();
            let msgs = room.messages(opts).await.map_err(fail)?;
            events.extend(parse_chunk(&msgs.chunk));
            let back = msgs.end;
            done = back.is_none();
            windows()
                .lock()
                .unwrap()
                .insert(room_id.clone(), TimelineWin { events: events.clone(), back_token: back });
        }
        serde_json::to_string(&serde_json::json!({ "media": collect_media(&events), "done": done }))
            .map_err(fail)
    })
}

/// The homeserver's max upload size (bytes), for the media send-size guard.
#[uniffi::export]
pub fn upload_limit() -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        let limit = client.load_or_fetch_max_upload_size().await.map(u64::from).unwrap_or(0);
        serde_json::to_string(&serde_json::json!({ "limit": limit })).map_err(fail)
    })
}

/// Resolve a PLAIN mxc (image reaction key or profile avatar) to a data URI. Returns
/// { dataUri } (null when not an mxc). Shared by resolveReactionImage + resolveAvatar.
#[uniffi::export]
pub fn resolve_plain(mxc: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    if !mxc.starts_with("mxc://") {
        return Ok(r#"{"dataUri":null}"#.to_string());
    }
    runtime().block_on(async move {
        use base64::Engine;
        use matrix_sdk::ruma::{events::room::MediaSource, OwnedMxcUri};
        let bytes = media_bytes(&client, MediaSource::Plain(OwnedMxcUri::from(mxc))).await?;
        let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
        serde_json::to_string(&serde_json::json!({
            "dataUri": format!("data:image/jpeg;base64,{b64}"),
        }))
        .map_err(fail)
    })
}

/// React to a message with a photo: PLAIN-upload the image, then send an m.reaction
/// whose annotation key is the mxc (renders as a circular cutout sticker).
#[uniffi::export]
pub fn send_image_reaction(
    room_id: String,
    event_id: String,
    base64_data: String,
    mime: String,
) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::events::reaction::ReactionEventContent;
        use matrix_sdk::ruma::events::relation::Annotation;
        use matrix_sdk::ruma::{EventId, RoomId};
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let eid = EventId::parse(&event_id).map_err(fail)?;
        let mxc = upload_plain(&client, &base64_data, &mime).await?;
        room.send(ReactionEventContent::new(Annotation::new(eid, mxc))).await.map_err(fail)?;
        emit_event("timeline-changed", &format!("{{\"roomId\":\"{}\"}}", rid.as_str()));
        Ok(r#"{"ok":true}"#.to_string())
    })
}

/// This account's current profile-avatar mxc (or null).
#[uniffi::export]
pub fn get_my_avatar() -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        let mxc = client.account().get_avatar_url().await.ok().flatten().map(|u| u.to_string());
        serde_json::to_string(&serde_json::json!({ "mxc": mxc })).map_err(fail)
    })
}

/// Set (upload+point) or clear (empty base64) my profile avatar. Returns { mxc }.
#[uniffi::export]
pub fn set_avatar(base64_data: String, mime: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::OwnedMxcUri;
        if base64_data.is_empty() {
            client.account().set_avatar_url(None).await.map_err(fail)?;
            return Ok(r#"{"mxc":null}"#.to_string());
        }
        let mxc = upload_plain(&client, &base64_data, &mime).await?;
        client.account().set_avatar_url(Some(&OwnedMxcUri::from(mxc.clone()))).await.map_err(fail)?;
        serde_json::to_string(&serde_json::json!({ "mxc": mxc })).map_err(fail)
    })
}

/// Post an ephemeral meteor photo: encrypt+upload the file into a Megolm-encrypted
/// custom event (protects the media key), then a keyless per-user pointer state event
/// (state_key = me) with the expiry. Replaces my previous meteor.
#[uniffi::export]
pub fn set_meteor_message(
    room_id: String,
    base64_data: String,
    mime: String,
    width: i32,
    height: i32,
    expires_at: i64,
) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    let me = client.user_id().ok_or_else(|| fail("no user"))?.to_string();
    runtime().block_on(async move {
        use base64::Engine;
        use matrix_sdk::ruma::RoomId;
        use std::io::Cursor;
        if base64_data.is_empty() {
            return Err(fail("no meteor image"));
        }
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let data = base64::engine::general_purpose::STANDARD
            .decode(base64_data.as_bytes())
            .map_err(fail)?;
        let size = data.len();
        let mut cursor = Cursor::new(data);
        let file = client.upload_encrypted_file(&mut cursor).await.map_err(fail)?;
        let photo = serde_json::json!({
            "file": serde_json::to_value(&file).map_err(fail)?,
            "info": { "w": width, "h": height, "mimetype": mime, "size": size },
        });
        let resp = room.send_raw(METEOR_PHOTO_TYPE, photo).await.map_err(fail)?;
        let pointer = serde_json::json!({
            "eventId": resp.response.event_id.to_string(),
            "expiresAt": expires_at,
            "ts": now_ms(),
        });
        room.send_state_event_raw(METEOR_TYPE, &me, pointer).await.map_err(fail)?;
        emit_event("rooms-changed", "");
        Ok(r#"{"ok":true}"#.to_string())
    })
}

/// Currently-viewable meteors: each member's pointer state event whose expiry is
/// still in the future → [{userId, expiresAt}].
#[uniffi::export]
pub fn list_meteor_messages(room_id: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::events::StateEventType;
        use matrix_sdk::ruma::RoomId;
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let now = now_ms();
        let raws =
            room.get_state_events(StateEventType::from(METEOR_TYPE)).await.map_err(fail)?;
        let mut list: Vec<serde_json::Value> = Vec::new();
        for raw in &raws {
            let Some(v) = raw_state_json(raw) else { continue };
            let user_id = v.get("state_key").and_then(|s| s.as_str()).unwrap_or("");
            let has_event =
                v.pointer("/content/eventId").and_then(|e| e.as_str()).is_some();
            let expires = v.pointer("/content/expiresAt").and_then(|e| e.as_i64()).unwrap_or(0);
            if has_event && expires > now {
                list.push(serde_json::json!({ "userId": user_id, "expiresAt": expires }));
            }
        }
        serde_json::to_string(&serde_json::json!({ "meteors": list })).map_err(fail)
    })
}

/// Resolve a user's viewable meteor to a data URI: follow the pointer → decrypt the
/// meteor photo's encrypted file. Refuses an expired/missing meteor.
#[uniffi::export]
pub fn resolve_meteor_message(room_id: String, user_id: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use base64::Engine;
        use matrix_sdk::ruma::events::{room::EncryptedFile, room::MediaSource, StateEventType};
        use matrix_sdk::ruma::{EventId, RoomId};
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let raw = room
            .get_state_event(StateEventType::from(METEOR_TYPE), &user_id)
            .await
            .map_err(fail)?
            .ok_or_else(|| fail("No viewable meteor"))?;
        let ptr = raw_state_json(&raw).ok_or_else(|| fail("No viewable meteor"))?;
        let event_id = ptr.pointer("/content/eventId").and_then(|e| e.as_str()).unwrap_or("");
        let expires = ptr.pointer("/content/expiresAt").and_then(|e| e.as_i64()).unwrap_or(0);
        if event_id.is_empty() || expires <= now_ms() {
            return Err(fail("No viewable meteor"));
        }
        let eid = EventId::parse(event_id).map_err(fail)?;
        let ev = room.event(&eid, None).await.map_err(fail)?;
        let v: serde_json::Value = serde_json::from_str(ev.raw().json().get()).map_err(fail)?;
        let file_json =
            v.pointer("/content/file").cloned().ok_or_else(|| fail("Meteor photo unavailable"))?;
        let mimetype =
            v.pointer("/content/info/mimetype").and_then(|m| m.as_str()).unwrap_or("image/jpeg").to_owned();
        let enc_file: EncryptedFile = serde_json::from_value(file_json).map_err(fail)?;
        let bytes = media_bytes(&client, MediaSource::Encrypted(Box::new(enc_file))).await?;
        let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
        serde_json::to_string(&serde_json::json!({
            "dataUri": format!("data:{mimetype};base64,{b64}"),
        }))
        .map_err(fail)
    })
}

/// hex APNs token → base64 (Sygnal base64-decodes the pushkey). A non-hex token
/// (already base64 / an FCM token) is returned unchanged. Mirrors apnsPushkeyFromToken.
fn apns_pushkey(token: &str) -> String {
    use base64::Engine;
    if token.is_empty() || token.len() % 2 != 0 || !token.chars().all(|c| c.is_ascii_hexdigit()) {
        return token.to_owned();
    }
    match (0..token.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&token[i..i + 2], 16))
        .collect::<Result<Vec<u8>, _>>()
    {
        Ok(bytes) => base64::engine::general_purpose::STANDARD.encode(bytes),
        Err(_) => token.to_owned(),
    }
}

/// Register the Sygnal HTTP pusher for THIS (native) device, `event_id_only` so the
/// gateway sends just room_id/event_id and the event is decrypted on-device (iOS: the
/// NSE; Android: the FCM background service). Replaces any prior pusher for this pushkey.
///
/// `platform` selects the transport-specific pusher `data`: "ios" carries an APNs
/// `default_payload` (aps + mutable-content:1 so the NSE wakes); "android" carries no
/// aps blob — Sygnal's FCM pushkin builds a data-only message the service handles.
#[uniffi::export]
pub fn set_push_gateway(
    pushkey: String,
    app_id: String,
    url: String,
    sound: String,
    platform: String,
) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::api::client::push::{Pusher, PusherIds, PusherInit, PusherKind};
        use matrix_sdk::ruma::push::{HttpPusherData, PushFormat};
        let device = client.device_id().map(|d| d.to_string()).unwrap_or_else(|| "device".into());
        let mut data = serde_json::Map::new();
        if platform != "android" {
            // APNs: a mutable-content default payload so iOS wakes the NSE to decrypt.
            data.insert(
                "default_payload".to_owned(),
                serde_json::json!({
                    "aps": {
                        "alert": { "body": "New message" },
                        "sound": if sound.is_empty() { "message.wav".to_owned() } else { sound },
                        "mutable-content": 1,
                    }
                }),
            );
        }
        let mut http = HttpPusherData::new(url);
        http.format = Some(PushFormat::EventIdOnly);
        http.data = data;
        let pusher = Pusher::from(PusherInit {
            ids: PusherIds::new(apns_pushkey(&pushkey), app_id),
            kind: PusherKind::Http(http),
            app_display_name: "Bread Chat".to_owned(),
            device_display_name: device,
            profile_tag: None,
            lang: "en".to_owned(),
        });
        client.pusher().set(pusher, false).await.map_err(fail)?;
        Ok(r#"{"ok":true}"#.to_string())
    })
}

/// Clear my own meteor (blank my pointer state event).
#[uniffi::export]
pub fn clear_meteor_message(room_id: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    let me = client.user_id().ok_or_else(|| fail("no user"))?.to_string();
    runtime().block_on(async move {
        use matrix_sdk::ruma::RoomId;
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        room.send_state_event_raw(METEOR_TYPE, &me, serde_json::json!({})).await.map_err(fail)?;
        emit_event("rooms-changed", "");
        Ok(r#"{"ok":true}"#.to_string())
    })
}

/// Set or clear a member's nickname, merged into the shared nicknames state map
/// (keeps everyone else's). Empty name clears it.
#[uniffi::export]
pub fn set_nickname(room_id: String, user_id: String, name: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::RoomId;
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let mut map = state_content(&room, NICKNAME_TYPE)
            .await
            .and_then(|c| c.get("nicknames").cloned())
            .and_then(|n| n.as_object().cloned())
            .unwrap_or_default();
        let name = name.trim();
        if name.is_empty() {
            map.remove(&user_id);
        } else {
            map.insert(user_id, serde_json::json!(name));
        }
        room.send_state_event_raw(NICKNAME_TYPE, "", serde_json::json!({ "nicknames": map }))
            .await
            .map_err(fail)?;
        emit_event("rooms-changed", "");
        emit_event("timeline-changed", &format!("{{\"roomId\":\"{}\"}}", rid.as_str()));
        Ok(r#"{"ok":true}"#.to_string())
    })
}

/// Broadcast my typing state (m.typing) to the room.
#[uniffi::export]
pub fn send_typing(room_id: String, typing: bool) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::RoomId;
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        room.typing_notice(typing).await.map_err(fail)?;
        Ok(r#"{"ok":true}"#.to_string())
    })
}

/// Current typing users — rust-sdk doesn't persist ephemeral typing, so this seeds
/// empty and the `typing-changed` events (emitted from sync) fill it in.
#[uniffi::export]
pub fn get_typing(_room_id: String) -> Result<String, CoreError> {
    Ok(r#"{"userIds":[]}"#.to_string())
}

/// Members (joined + invited) for the chat-details screen, with canRemove reflecting
/// whether I'm allowed to kick each one.
#[uniffi::export]
pub fn get_room_members(room_id: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::events::room::member::MembershipState;
        use matrix_sdk::ruma::RoomId;
        use matrix_sdk::RoomMemberships;
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let me = client.user_id().map(|u| u.to_owned());
        let members =
            room.members(RoomMemberships::JOIN | RoomMemberships::INVITE).await.map_err(fail)?;
        let pls = room.power_levels().await.ok();
        let out: Vec<serde_json::Value> = members
            .iter()
            .map(|m| {
                let uid = m.user_id();
                let is_self = me.as_deref().map(|x| x == uid).unwrap_or(false);
                let can_remove = !is_self
                    && matches!((me.as_deref(), pls.as_ref()), (Some(me), Some(p)) if p.user_can_kick_user(me, uid));
                let membership = match m.membership() {
                    MembershipState::Join => "join",
                    MembershipState::Invite => "invite",
                    _ => "leave",
                };
                serde_json::json!({
                    "userId": uid.as_str(),
                    "membership": membership,
                    "isSelf": is_self,
                    "canRemove": can_remove,
                    "avatarUrl": m.avatar_url().map(|u| u.to_string()),
                })
            })
            .collect();
        serde_json::to_string(&out).map_err(fail)
    })
}

/// Force-resync a room's members from the homeserver, then rebuild its snapshot + open chat.
///
/// Backs the "Resync Chat Info" button. Lazy member loading (the default sync filter) leaves
/// members who haven't spoken absent from the local store, so a group's member icons and the
/// roster-derived title can be stale/missing — and `members()` no-ops once a room is marked
/// members-synced (which is why re-opening chat info never refreshed it). We clear that flag
/// (`mark_members_missing`, reachable on the base Room via Deref) to force a fresh `/members`
/// fetch, then emit `rooms-changed` + `timeline-changed` so every snapshot (title, group pic,
/// nicknames, member list) rebuilds from the now-current store. Names/pics set before a member
/// joined are already delivered by the live sync once joined; this surfaces them promptly.
#[uniffi::export]
pub fn refresh_room(room_id: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::config::SyncSettings;
        use matrix_sdk::ruma::RoomId;
        use matrix_sdk::RoomMemberships;
        use std::time::Duration;
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        // Clear the members-synced flag so members() actually re-requests /members instead of
        // returning the cached (lazy-loaded, possibly incomplete) set.
        room.mark_members_missing();
        let _ = room.members(RoomMemberships::JOIN | RoomMemberships::INVITE).await;
        // Force the server to resend FULL room state. Members-only isn't enough: a background,
        // nickname, theme, etc. (custom state events) set before we joined may never have
        // landed in the store — an incremental join-sync can omit pre-join state. A full_state
        // sync re-delivers every room's current state into the store so the snapshot can read
        // it. timeout(0) = return immediately, don't long-poll. Best-effort; the emits below
        // rebuild the snapshot from whatever's now present.
        let _ = client
            .sync_once(SyncSettings::default().full_state(true).timeout(Duration::from_secs(0)))
            .await;
        emit_event("rooms-changed", "");
        emit_event("timeline-changed", &format!("{{\"roomId\":\"{}\"}}", rid.as_str()));

        // Also read the room's state DIRECTLY from the server (GET /rooms/{id}/state) — a
        // different endpoint than /sync. This is the ground truth: if a background/nickname set
        // before we joined is here but not showing, the problem is /sync delivery (not the
        // write); if it's absent here too, the state was never on the server. We return the
        // resolved values so the app can apply what it finds + report what the server has.
        use matrix_sdk::ruma::api::client::state::get_state_events;
        let mut found = serde_json::Map::new();
        let mut types: Vec<String> = Vec::new();
        if let Ok(resp) = client.send(get_state_events::v3::Request::new(rid.clone())).await {
            for raw in &resp.room_state {
                let Ok(v) = serde_json::from_str::<serde_json::Value>(raw.json().get()) else {
                    continue;
                };
                let ty = v.get("type").and_then(|t| t.as_str()).unwrap_or("");
                let sk = v.get("state_key").and_then(|s| s.as_str()).unwrap_or("");
                types.push(if sk.is_empty() { ty.to_owned() } else { format!("{ty}/{sk}") });
                let c = v.get("content");
                let take = |key: &str| c.and_then(|c| c.get(key)).cloned();
                match ty {
                    t if t == CHAT_BACKGROUND_TYPE => {
                        if let Some(b) = take("background") {
                            found.insert("background".into(), b);
                        }
                    }
                    t if t == NICKNAME_TYPE => {
                        if let Some(n) = take("nicknames") {
                            found.insert("nicknames".into(), n);
                        }
                    }
                    t if t == CHAT_THEME_TYPE => {
                        if let Some(col) = take("color") {
                            found.insert("themeColor".into(), col);
                        }
                    }
                    t if t == QUICK_REACTION_TYPE => {
                        if let Some(e) = take("emoji") {
                            found.insert("quickReaction".into(), e);
                        }
                    }
                    t if t == SUBGROUPS_TYPE => {
                        if let Some(s) = take("subgroups") {
                            found.insert("subgroups".into(), s);
                        }
                    }
                    "m.room.name" => {
                        if let Some(n) = take("name") {
                            found.insert("name".into(), n);
                        }
                    }
                    "m.room.avatar" => {
                        if let Some(u) = take("url") {
                            found.insert("roomAvatar".into(), u);
                        }
                    }
                    _ => {}
                }
            }
        }
        serde_json::to_string(&serde_json::json!({ "state": found, "types": types })).map_err(fail)
    })
}

/// Invite users (JSON array of MXIDs) to a room. Best-effort per user; errors with a
/// partial-failure message like the WebView handler.
#[uniffi::export]
pub fn invite_to_room(room_id: String, user_ids_json: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::{RoomId, UserId};
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let ids: Vec<String> = serde_json::from_str(&user_ids_json).map_err(fail)?;
        if ids.is_empty() {
            return Err(fail("No one to add"));
        }
        let mut failed = 0usize;
        for id in &ids {
            match UserId::parse(id) {
                Ok(uid) if room.invite_user_by_id(&uid).await.is_ok() => {}
                _ => failed += 1,
            }
        }
        // Refresh the group's auto-name roster so the newly-invited members — who only
        // receive stripped invite state (usually just the inviter) — see everyone in the
        // chat. Only touch an auto-generated or absent name; never override a name a user
        // set explicitly. Carries the auto_name flag, so it renders as the roster for
        // invitees but joined members still derive the title from the live member list,
        // and it emits no "renamed the group" notice.
        if failed < ids.len() {
            let (cur_name, is_auto) = room_name_state(&room).await;
            if cur_name.is_empty() || is_auto {
                let roster = auto_group_name(&room, &ids).await;
                if !roster.is_empty() {
                    let mut content = serde_json::Map::new();
                    content.insert("name".into(), serde_json::json!(roster));
                    content.insert(AUTO_NAME_FLAG.into(), serde_json::json!(true));
                    let _ = room
                        .send_state_event_raw("m.room.name", "", serde_json::Value::Object(content))
                        .await;
                }
            }
        }
        emit_event("rooms-changed", "");
        if failed == ids.len() {
            return Err(fail("Could not add anyone. Please try again."));
        }
        if failed > 0 {
            return Err(fail(format!("Added some, but {failed} could not be added.")));
        }
        Ok(r#"{"ok":true}"#.to_string())
    })
}

/// Kick a member from a room.
#[uniffi::export]
pub fn kick_from_room(room_id: String, user_id: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::{RoomId, UserId};
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let uid = UserId::parse(&user_id).map_err(fail)?;
        room.kick_user(&uid, None).await.map_err(fail)?;
        emit_event("rooms-changed", "");
        Ok(r#"{"ok":true}"#.to_string())
    })
}

/// Join a room (accept an invite / otherwise join by id).
#[uniffi::export]
pub fn join_room(room_id: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::RoomId;
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        // Was this invite a DM? Read the invite's stripped is_direct BEFORE joining (an
        // invited room exposes it; once joined, is_direct reads our own m.direct, which we
        // haven't populated yet). We persist it after joining so a DM stays a DM for us —
        // the app distinguishes a DM from a small group by is_direct, not member count, so
        // a 2-person GROUP must never look direct.
        let was_direct = match client.get_room(&rid) {
            Some(room) => room.is_direct().await.unwrap_or(false),
            None => false,
        };
        let room = client.join_room_by_id(&rid).await.map_err(fail)?;
        if was_direct {
            let _ = room.set_is_direct(true).await; // best-effort; keeps our m.direct correct
        }
        emit_event("rooms-changed", "");
        Ok(r#"{"ok":true}"#.to_string())
    })
}

/// Leave a room (also declines a pending invite).
#[uniffi::export]
pub fn leave_room(room_id: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::RoomId;
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        room.leave().await.map_err(fail)?;
        emit_event("rooms-changed", "");
        Ok(r#"{"ok":true}"#.to_string())
    })
}

/// Leave AND forget a room (the chats-list swipe "delete"). Forget is best-effort.
#[uniffi::export]
pub fn delete_room(room_id: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::RoomId;
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        room.leave().await.map_err(fail)?;
        let _ = room.forget().await;
        emit_event("rooms-changed", "");
        Ok(r#"{"ok":true}"#.to_string())
    })
}

/// Open (or reuse) an encrypted 1:1 DM with a user. Dedups against a joined/invited
/// room whose only other active member is them; else creates one (create_dm =
/// is_direct + trusted_private_chat + megolm). Returns { roomId }.
#[uniffi::export]
pub fn start_direct_message(user_id: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::UserId;
        use matrix_sdk::{RoomMemberships, RoomState};
        let uid = UserId::parse(&user_id).map_err(fail)?;
        let me = client.user_id().ok_or_else(|| fail("no user"))?.to_owned();
        for room in client.rooms() {
            if !matches!(room.state(), RoomState::Joined | RoomState::Invited) {
                continue;
            }
            let others: Vec<_> = room
                .members_no_sync(RoomMemberships::JOIN | RoomMemberships::INVITE)
                .await
                .unwrap_or_default()
                .into_iter()
                .filter(|m| m.user_id() != me)
                .collect();
            if others.len() == 1 && others[0].user_id().as_str() == user_id {
                return Ok(serde_json::json!({ "roomId": room.room_id().as_str() }).to_string());
            }
        }
        // Create the DM ourselves (instead of client.create_dm) so we can attach a
        // power-level override. create_dm's TrustedPrivateChat preset leaves the invited
        // member at PL 0 on our homeserver, so only the creator could write the shared
        // app.breadchat.* custom state (nicknames / theme / background / …) — the invitee
        // got 403 M_FORBIDDEN. This mirrors start_group_chat: any member may set the
        // app.breadchat.* events + m.room.name/avatar, while destructive events stay locked
        // at PL 100. Everything else matches create_dm (invite + is_direct +
        // TrustedPrivateChat + megolm), so DM detection (is_direct) is unchanged.
        let room = {
            use matrix_sdk::ruma::api::client::room::create_room::v3::{Request as CreateRoom, RoomPreset};
            use matrix_sdk::ruma::events::AnyInitialStateEvent;
            use matrix_sdk::ruma::serde::Raw;
            let mut req = CreateRoom::new();
            req.invite = vec![uid];
            req.is_direct = true;
            req.preset = Some(RoomPreset::TrustedPrivateChat);
            let enc: Raw<AnyInitialStateEvent> =
                serde_json::from_value(megolm_encryption_init_event()).map_err(fail)?;
            req.initial_state = vec![enc];
            req.power_level_content_override = Some(
                serde_json::from_value(serde_json::json!({
                    "events": {
                        "m.room.power_levels": 100, "m.room.history_visibility": 100,
                        "m.room.tombstone": 100, "m.room.encryption": 100, "m.room.server_acl": 100,
                        "app.breadchat.nicknames": 0, "app.breadchat.quick_reaction": 0,
                        "app.breadchat.theme": 0, "app.breadchat.background": 0,
                        "app.breadchat.meteor": 0, "m.room.avatar": 0,
                        "m.room.name": 0,
                    },
                }))
                .map_err(fail)?,
            );
            client.create_room(req).await.map_err(fail)?
        };
        emit_event("rooms-changed", "");
        Ok(serde_json::json!({ "roomId": room.room_id().as_str() }).to_string())
    })
}

/// The `m.room.encryption` initial-state event (Megolm) that every group we create
/// carries, so group rooms are encrypted-by-default. DMs get the equivalent from the
/// SDK's `create_dm` (`RoomEncryptionEventContent::with_recommended_defaults`). Kept as
/// a named helper with a test guard (see `mod tests`) so a future refactor can't silently
/// drop encryption from room creation.
fn megolm_encryption_init_event() -> serde_json::Value {
    serde_json::json!({
        "type": "m.room.encryption", "state_key": "",
        "content": { "algorithm": "m.megolm.v1.aes-sha2" },
    })
}

/// Create an encrypted group chat (2+ invitees). Mirrors the WebView: private_chat
/// preset, megolm, an auto-name (with our auto_name flag) when provided, and a
/// power-level override letting any member set the custom app.breadchat.* state.
#[uniffi::export]
pub fn start_group_chat(user_ids_json: String, name: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::api::client::room::create_room::v3::{Request as CreateRoom, RoomPreset};
        use matrix_sdk::ruma::events::AnyInitialStateEvent;
        use matrix_sdk::ruma::serde::Raw;
        use matrix_sdk::ruma::{OwnedUserId, UserId};
        let ids: Vec<String> = serde_json::from_str(&user_ids_json).map_err(fail)?;
        let uids: Vec<OwnedUserId> = ids.iter().filter_map(|s| UserId::parse(s).ok()).collect();
        if uids.len() < 2 {
            return Err(fail("Pick at least two people for a group"));
        }
        let mut req = CreateRoom::new();
        req.preset = Some(RoomPreset::PrivateChat);
        req.invite = uids;
        req.power_level_content_override = Some(
            serde_json::from_value(serde_json::json!({
                "events": {
                    "m.room.power_levels": 100, "m.room.history_visibility": 100,
                    "m.room.tombstone": 100, "m.room.encryption": 100, "m.room.server_acl": 100,
                    "app.breadchat.nicknames": 0, "app.breadchat.quick_reaction": 0,
                    "app.breadchat.theme": 0, "app.breadchat.background": 0,
                    "app.breadchat.meteor": 0, "m.room.avatar": 0,
                    // Any member may (re)name the group — matches the open custom state
                    // above, and lets a member's "Add people" refresh the auto-name roster
                    // so newly-invited people see the whole chat.
                    "m.room.name": 0,
                },
            }))
            .map_err(fail)?,
        );
        let enc: Raw<AnyInitialStateEvent> =
            serde_json::from_value(megolm_encryption_init_event()).map_err(fail)?;
        let mut initial = vec![enc];
        let name = name.trim();
        if !name.is_empty() {
            let name_ev: Raw<AnyInitialStateEvent> = serde_json::from_value(serde_json::json!({
                "type": "m.room.name", "state_key": "",
                "content": { "name": name, "app.breadchat.auto_name": true },
            }))
            .map_err(fail)?;
            initial.push(name_ev);
        }
        req.initial_state = initial;
        let room = client.create_room(req).await.map_err(fail)?;
        emit_event("rooms-changed", "");
        Ok(serde_json::json!({ "roomId": room.room_id().as_str() }).to_string())
    })
}

fn push_user(
    out: &mut Vec<serde_json::Value>,
    seen: &mut std::collections::HashSet<String>,
    me: &str,
    uid: &str,
    display_name: Option<String>,
    avatar_url: Option<String>,
) {
    if uid.is_empty() || uid == me || seen.contains(uid) {
        return;
    }
    seen.insert(uid.to_owned());
    out.push(serde_json::json!({
        "userId": uid,
        "displayName": display_name,
        "avatarUrl": avatar_url,
    }));
}

/// Fetch a single user's public profile (display name + avatar) by MXID. Lets the
/// people picker show a real name + photo for someone you don't already share a room
/// with — the user directory can't surface strangers on Conduit, but a direct profile
/// lookup works. Errors (incl. M_NOT_FOUND for a user that doesn't exist) propagate so
/// the caller can fall back to the raw MXID. Returns {userId,displayName,avatarUrl}.
#[uniffi::export]
pub fn get_profile(user_id: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::UserId;
        let uid = UserId::parse(&user_id).map_err(fail)?;
        let resp = client.account().fetch_user_profile_of(&uid).await.map_err(fail)?;
        let display_name = resp.get("displayname").and_then(|v| v.as_str()).map(String::from);
        let avatar_url = resp.get("avatar_url").and_then(|v| v.as_str()).map(String::from);
        serde_json::to_string(&serde_json::json!({
            "userId": user_id,
            "displayName": display_name,
            "avatarUrl": avatar_url,
        }))
        .map_err(fail)
    })
}

/// People for the picker: everyone I share a room with (from membership), plus a
/// user-directory search when `term` is non-empty. Returns [{userId,displayName,avatarUrl}].
#[uniffi::export]
pub fn list_users(term: String, _roster_json: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::{RoomMemberships, RoomState};
        let me = client.user_id().map(|u| u.to_string()).unwrap_or_default();
        let mut seen = std::collections::HashSet::new();
        let mut out: Vec<serde_json::Value> = Vec::new();
        for room in client.rooms() {
            if !matches!(room.state(), RoomState::Joined | RoomState::Invited) {
                continue;
            }
            if let Ok(members) =
                room.members_no_sync(RoomMemberships::JOIN | RoomMemberships::INVITE).await
            {
                for m in members {
                    push_user(
                        &mut out,
                        &mut seen,
                        &me,
                        m.user_id().as_str(),
                        m.display_name().map(String::from),
                        m.avatar_url().map(|u| u.to_string()),
                    );
                }
            }
        }
        let term = term.trim();
        if !term.is_empty() {
            if let Ok(res) = client.search_users(term, 50).await {
                for u in res.results {
                    push_user(
                        &mut out,
                        &mut seen,
                        &me,
                        u.user_id.as_str(),
                        u.display_name,
                        u.avatar_url.map(|a| a.to_string()),
                    );
                }
            }
        }
        serde_json::to_string(&out).map_err(fail)
    })
}

/// Toggle my emoji reaction on a message: redact my existing reaction if present
/// (found in the loaded window), else send a new m.reaction annotation.
#[uniffi::export]
pub fn toggle_reaction(
    room_id: String,
    event_id: String,
    key: String,
) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    let me = client.user_id().map(|u| u.to_string()).unwrap_or_default();
    // Find my existing, NON-redacted reaction event for (event_id, key) in the window. A
    // redacted reaction is gone, so it mustn't count as "existing" — otherwise re-reacting
    // after un-reacting would redact the already-redacted event again (a no-op), which is why
    // an RSVP (or any reaction) couldn't be re-selected after being cleared.
    let existing: Option<String> = {
        let g = windows().lock().unwrap();
        g.get(&room_id).and_then(|w| {
            let redacted: std::collections::HashSet<&str> = w
                .events
                .iter()
                .filter(|e| e.get("type").and_then(|t| t.as_str()) == Some("m.room.redaction"))
                .filter_map(|e| {
                    e.get("redacts")
                        .and_then(|r| r.as_str())
                        .or_else(|| e.pointer("/content/redacts").and_then(|r| r.as_str()))
                })
                .collect();
            w.events.iter().find_map(|e| {
                let rel = e.pointer("/content/m.relates_to")?;
                let eid = e.get("event_id").and_then(|x| x.as_str())?;
                if e.get("type").and_then(|t| t.as_str()) == Some("m.reaction")
                    && !redacted.contains(eid)
                    && e.get("sender").and_then(|s| s.as_str()) == Some(me.as_str())
                    && rel.get("event_id").and_then(|x| x.as_str()) == Some(event_id.as_str())
                    && rel.get("key").and_then(|x| x.as_str()) == Some(key.as_str())
                {
                    Some(eid.to_owned())
                } else {
                    None
                }
            })
        })
    };
    runtime().block_on(async move {
        use matrix_sdk::ruma::{EventId, RoomId};
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        if let Some(reaction_id) = existing {
            let reid = EventId::parse(&reaction_id).map_err(fail)?;
            room.redact(&reid, None, None).await.map_err(fail)?;
        } else {
            let content = serde_json::json!({
                "m.relates_to": { "rel_type": "m.annotation", "event_id": event_id, "key": key }
            });
            room.send_raw("m.reaction", content).await.map_err(fail)?;
        }
        emit_event("timeline-changed", &format!("{{\"roomId\":\"{}\"}}", rid.as_str()));
        Ok(r#"{"ok":true}"#.to_string())
    })
}

/// Edit a previously-sent message (m.replace with m.new_content + a "* " fallback).
#[uniffi::export]
pub fn edit_message(
    room_id: String,
    event_id: String,
    text: String,
) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::RoomId;
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let content = serde_json::json!({
            "msgtype": "m.text",
            "body": format!("* {text}"),
            "m.new_content": { "msgtype": "m.text", "body": text },
            "m.relates_to": { "rel_type": "m.replace", "event_id": event_id },
        });
        room.send_raw("m.room.message", content).await.map_err(fail)?;
        emit_event("timeline-changed", &format!("{{\"roomId\":\"{}\"}}", rid.as_str()));
        Ok(r#"{"ok":true}"#.to_string())
    })
}

/// Bump: re-surface a message by sending a NEW m.room.message that copies the
/// original's content + an app.breadchat.bump marker ({event_id, sender}). For media
/// it carries the same info/file/url so the photo/video/voice-memo re-renders.
#[uniffi::export]
pub fn bump_message(room_id: String, event_id: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::{EventId, RoomId};
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        let eid = EventId::parse(&event_id).map_err(fail)?;
        let ev = room.event(&eid, None).await.map_err(fail)?;
        let v: serde_json::Value = serde_json::from_str(ev.raw().json().get()).map_err(fail)?;
        if v.get("type").and_then(|t| t.as_str()) != Some("m.room.message")
            || v.pointer("/unsigned/redacted_because").is_some()
        {
            return Err(fail("Cannot bump this message"));
        }
        let oc = v.get("content").cloned().unwrap_or_else(|| serde_json::json!({}));
        let msgtype = oc.get("msgtype").and_then(|m| m.as_str()).unwrap_or("m.text");
        let mut content = serde_json::json!({
            "msgtype": msgtype,
            "body": oc.get("body").cloned().unwrap_or_else(|| serde_json::json!("")),
            "app.breadchat.bump": {
                "event_id": event_id,
                "sender": v.get("sender").and_then(|s| s.as_str()).unwrap_or(""),
            },
        });
        if msgtype == "m.image" || msgtype == "m.video" || msgtype == "m.audio" {
            for k in ["info", "file", "url"] {
                if let Some(val) = oc.get(k) {
                    content[k] = val.clone();
                }
            }
        }
        room.send_raw("m.room.message", content).await.map_err(fail)?;
        emit_event("timeline-changed", &format!("{{\"roomId\":\"{}\"}}", rid.as_str()));
        Ok(r#"{"ok":true}"#.to_string())
    })
}

/// Redact (remove) a message.
#[uniffi::export]
pub fn remove_message(room_id: String, event_id: String) -> Result<String, CoreError> {
    let client = client_slot().lock().unwrap().clone().ok_or_else(|| fail("no session"))?;
    runtime().block_on(async move {
        use matrix_sdk::ruma::{EventId, RoomId};
        let rid = RoomId::parse(&room_id).map_err(fail)?;
        let eid = EventId::parse(&event_id).map_err(fail)?;
        let room = client.get_room(&rid).ok_or_else(|| fail("room not found"))?;
        room.redact(&eid, None, None).await.map_err(fail)?;
        emit_event("timeline-changed", &format!("{{\"roomId\":\"{}\"}}", rid.as_str()));
        Ok(r#"{"ok":true}"#.to_string())
    })
}

/// Restore the session, open a SQLite store, sync once, and return joined rooms.
#[uniffi::export]
pub fn restore_and_list_rooms(
    base_url: String,
    user_id: String,
    device_id: String,
    access_token: String,
    store_path: String,
) -> Result<String, CoreError> {
    runtime().block_on(async move {
        use matrix_sdk::config::SyncSettings;

        let client =
            build_restored_client(&base_url, &user_id, &device_id, &access_token, None, &store_path)
                .await?;
        client.sync_once(SyncSettings::default()).await.map_err(fail)?;

        let rooms: Vec<serde_json::Value> = client
            .joined_rooms()
            .iter()
            .map(|r| {
                serde_json::json!({
                    "roomId": r.room_id().as_str(),
                    "name": r.name(),
                    "encrypted": r.encryption_state().is_encrypted(),
                })
            })
            .collect();

        serde_json::to_string(&serde_json::json!({ "count": rooms.len(), "rooms": rooms }))
            .map_err(fail)
    })
}

/// The crypto proof: restore + sync, unlock Secret Storage with the PIN (imports
/// cross-signing + the megolm backup key), download the target room's keys from
/// server-side backup, then decrypt and return its latest message. If `room_id`
/// is empty, the first encrypted joined room is used. See SPIKE_SSSS_PIN.md.
#[uniffi::export]
pub fn unlock_and_decrypt_latest(
    base_url: String,
    user_id: String,
    device_id: String,
    access_token: String,
    store_path: String,
    pin: String,
    room_id: String,
) -> Result<String, CoreError> {
    runtime().block_on(async move {
        use matrix_sdk::{config::SyncSettings, room::MessagesOptions, ruma::RoomId};

        let client =
            build_restored_client(&base_url, &user_id, &device_id, &access_token, None, &store_path)
                .await?;
        client.sync_once(SyncSettings::default()).await.map_err(fail)?;

        // Unlock SSSS with the PIN → import cross-signing + the megolm backup key.
        // A wrong PIN fails here (MAC mismatch) with a clean error.
        let store = client
            .encryption()
            .secret_storage()
            .open_secret_store(&pin)
            .await
            .map_err(fail)?;
        store.import_secrets().await.map_err(fail)?;

        // Target room: explicit id, else the first encrypted joined room.
        let room = if room_id.trim().is_empty() {
            client
                .joined_rooms()
                .into_iter()
                .find(|r| r.encryption_state().is_encrypted())
                .ok_or_else(|| fail("no encrypted room found"))?
        } else {
            let rid = RoomId::parse(&room_id).map_err(fail)?;
            client.get_room(&rid).ok_or_else(|| fail("room not found"))?
        };

        // Pull this room's keys from server-side backup so history decrypts.
        let _ = client
            .encryption()
            .backups()
            .download_room_keys_for_room(room.room_id())
            .await;

        // Return the latest decryptable m.room.message in recent history.
        let mut opts = MessagesOptions::backward();
        opts.limit = 30u32.into();
        let messages = room.messages(opts).await.map_err(fail)?;
        for ev in messages.chunk {
            let was_encrypted = ev.encryption_info().is_some();
            let Ok(v) = serde_json::from_str::<serde_json::Value>(ev.raw().json().get()) else {
                continue;
            };
            if v.get("type").and_then(|t| t.as_str()) != Some("m.room.message") {
                continue;
            }
            let Some(body) = v.pointer("/content/body").and_then(|b| b.as_str()) else {
                continue;
            };
            return serde_json::to_string(&serde_json::json!({
                "decrypted": true,
                "wasEncrypted": was_encrypted,
                "roomId": room.room_id().as_str(),
                "sender": v.get("sender").and_then(|s| s.as_str()),
                "body": body,
            }))
            .map_err(fail);
        }

        serde_json::to_string(&serde_json::json!({
            "decrypted": false,
            "roomId": room.room_id().as_str(),
            "reason": "no decryptable m.room.message in the last 30 events",
        }))
        .map_err(fail)
    })
}

/// The NSE path: open the SHARED store with **no PIN**, fetch one event, and
/// Write a notification avatar image into the shared App-Group container (a sibling of the
/// crypto store) so the NSE can attach it as the communication-notification icon. Keyed by
/// room id (one avatar per room → stable + cache-friendly). Returns the path, or None on
/// any IO failure.
fn write_notif_avatar(store_path: &str, room_id: &str, bytes: &[u8]) -> Option<String> {
    let parent = std::path::Path::new(store_path).parent()?;
    let dir = parent.join("notif-avatars");
    std::fs::create_dir_all(&dir).ok()?;
    let safe: String = room_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect();
    let path = dir.join(format!("{safe}.img"));
    std::fs::write(&path, bytes).ok()?;
    Some(path.to_string_lossy().into_owned())
}

/// decrypt it using room keys the main app already wrote to that store after its
/// PIN unlock. No SSSS, no full sync — this is exactly what a Notification Service
/// Extension does with the {room_id, event_id} from an event_id_only push. If
/// `event_id` is empty, the latest message of the (first encrypted) room is used.
#[uniffi::export]
pub fn decrypt_event(
    base_url: String,
    user_id: String,
    device_id: String,
    access_token: String,
    store_path: String,
    room_id: String,
    event_id: String,
) -> Result<String, CoreError> {
    runtime().block_on(async move {
        use matrix_sdk::{
            room::MessagesOptions,
            ruma::{EventId, RoomId},
        };
        use matrix_sdk_ui::notification_client::{
            NotificationClient, NotificationProcessSetup, NotificationStatus, RawNotificationEvent,
        };

        // Resolve a client against the SAME store the live app session writes to, so the
        // room keys the app synced are visible here (build_restored_client's
        // device-namespaced dir would open an empty store).
        //
        // Crucially this REUSES the live client when one is loaded, rather than building a
        // second one. On iOS that never happens — the NSE is its own process with an empty
        // slot — but on ANDROID the notification task runs inside the app's own process, so
        // whenever the app is alive (foreground or merely backgrounded, i.e. most pushes)
        // building here would open the crypto store a second time in one process. That is
        // the same hazard that kills the iOS share extension (see ext_restore) and the same
        // two-OlmMachines-one-store shape behind the megolm key loss, and it left Android
        // falling back to the generic "New message" for every push.
        // No refresh token needed: decryption is a local, tokenless op (it never hits the
        // network), so an expired access token doesn't matter here.
        let client =
            ext_client(&base_url, &user_id, &device_id, &access_token, None, &store_path).await?;

        // Deliberately NO raw `sync_once` here. The NSE runs on EVERY push, so a full sync
        // in this process raced the app's long-poll loop: matrix-sdk only takes the
        // cross-process store lock on the send path, never around a classic-sync's
        // processing, so both processes mutated the pickled Olm account (one-time-key
        // generation/consumption) concurrently, last-writer-wins. That erased the private
        // halves of already-uploaded one-time keys — peers who claimed a poisoned key
        // could never deliver room keys to this device again (the directional, per-pair
        // `missing_megolm_session` bug; see internal notes).
        //
        // But dropping the sync entirely meant a just-sent message's freshly-shared megolm
        // key was never fetched, so a killed app fell back to the generic "New message" for
        // any event whose key it hadn't already synced. The fix (below, after we resolve the
        // room) is the SDK's NotificationClient: a limited sliding sync that drains ONLY this
        // event + its to-device keys UNDER the same `cross_process_lock` — coordinated with
        // the app, so no Olm-account fork. We then decrypt from the store as before.

        // Resolve the room from persisted state.
        let room = if room_id.trim().is_empty() {
            client
                .joined_rooms()
                .into_iter()
                .find(|r| r.encryption_state().is_encrypted())
                .ok_or_else(|| fail("no encrypted room found in store"))?
        } else {
            let rid = RoomId::parse(&room_id).map_err(fail)?;
            client.get_room(&rid).ok_or_else(|| fail("room not found in store"))?
        };

        // Drain this event's room key using the SDK's NotificationClient (a limited sliding
        // sync over the to-device + e2ee extensions), coordinated by the shared
        // `cross_process_lock`, so the app + NSE never fork the Olm account. Its decrypted
        // output is used directly when available; the drained key also lands in the shared
        // crypto store, so the local decrypt below succeeds too. Best-effort: any failure
        // (e.g. a server without simplified sliding sync) falls back to store-only decrypt.
        //
        // Gated to a fresh, separate-process client. When we reused the live app client
        // (`client_slot` populated — Android, app alive), its own sync loop already drains
        // keys and a second sync in-process would reintroduce the concurrency we avoid.
        let reused_live = client_slot().lock().unwrap().is_some();
        let nc_json: Option<String> = if !reused_live && !event_id.trim().is_empty() {
            match EventId::parse(&event_id) {
                Ok(eid) => match NotificationClient::new(
                    client.clone(),
                    NotificationProcessSetup::MultipleProcesses,
                )
                .await
                {
                    Ok(nc) => match nc.get_notification(room.room_id(), &eid).await {
                        // The SDK decrypted it: use its output directly.
                        Ok(NotificationStatus::Event(item)) => match item.raw_event {
                            RawNotificationEvent::Timeline(raw) => Some(raw.json().get().to_owned()),
                            RawNotificationEvent::Invite(_) => None,
                        },
                        // Filtered/redacted/not-found/error: fall through to a local decrypt
                        // below — the key may have landed in the store regardless.
                        _ => None,
                    },
                    Err(_) => None,
                },
                Err(_) => None,
            }
        } else {
            None
        };

        // Resolve the event JSON: prefer the NotificationClient's decrypted output, else
        // fetch + decrypt locally from the shared store (the key may have just been drained).
        let (was_encrypted, v): (bool, serde_json::Value) = if let Some(js) = nc_json {
            (true, serde_json::from_str(&js).map_err(fail)?)
        } else {
            let ev = if event_id.trim().is_empty() {
                let mut opts = MessagesOptions::backward();
                opts.limit = 20u32.into();
                let msgs = room.messages(opts).await.map_err(fail)?;
                msgs.chunk
                    .into_iter()
                    .find(|e| {
                        serde_json::from_str::<serde_json::Value>(e.raw().json().get())
                            .ok()
                            .and_then(|v| v.get("type").and_then(|t| t.as_str().map(str::to_owned)))
                            .as_deref()
                            == Some("m.room.message")
                    })
                    .ok_or_else(|| fail("no m.room.message in recent history"))?
            } else {
                let eid = EventId::parse(&event_id).map_err(fail)?;
                room.event(&eid, None).await.map_err(fail)?
            };
            (
                ev.encryption_info().is_some(),
                serde_json::from_str(ev.raw().json().get()).map_err(fail)?,
            )
        };
        let body = v.pointer("/content/body").and_then(|b| b.as_str());
        let msgtype = v.pointer("/content/msgtype").and_then(|m| m.as_str());
        let is_message = v.get("type").and_then(|t| t.as_str()) == Some("m.room.message");
        // A Meteor is our custom ephemeral-photo event (sent into an encrypted room, so it
        // arrives here decrypted): notify with "… sent a Meteor" rather than a generic message.
        let is_meteor = v.get("type").and_then(|t| t.as_str()) == Some(METEOR_PHOTO_TYPE);
        // A chat-event announcement (encrypted → arrives here decrypted): notify with
        // "… invited you to <event>". Skip its edits (m.replace).
        let is_replace =
            v.pointer("/content/m.relates_to/rel_type").and_then(|r| r.as_str()) == Some("m.replace");
        let is_event =
            v.get("type").and_then(|t| t.as_str()) == Some(EVENT_TYPE) && !is_replace;
        let event_name = if is_event {
            v.pointer("/content/name").and_then(|n| n.as_str()).unwrap_or("")
        } else {
            ""
        };
        // A board announcement (encrypted → arrives here decrypted): notify with
        // "… posted a board: <title>". Board MESSAGES aren't fetched as the notified event.
        let is_board =
            v.get("type").and_then(|t| t.as_str()) == Some(BOARD_TYPE) && !is_replace;
        let board_title = if is_board {
            v.pointer("/content/title").and_then(|t| t.as_str()).unwrap_or("")
        } else {
            ""
        };
        // A board comment (encrypted → arrives here decrypted): notify with "… posted on
        // <board title>", resolving the title from the referenced board announcement.
        let is_board_post =
            v.get("type").and_then(|t| t.as_str()) == Some(BOARD_MESSAGE_TYPE) && !is_replace;
        let board_post_title = if is_board_post {
            let board_id = v.pointer("/content/boardId").and_then(|b| b.as_str()).unwrap_or("");
            board_title_for(&room, board_id).await.unwrap_or_default()
        } else {
            String::new()
        };
        // A message counts as decrypted when its plaintext type is m.room.message — a failed
        // decrypt stays m.room.encrypted, so `is_message` alone is the signal. The old extra
        // `body.is_some()` gate misfired on media: in this SDK m.image/video/audio/file carry
        // their name in `filename`, not `body`, so a caption-less photo/gif/video/file had no
        // `body` and fell back to the generic "New message".
        let decrypted = is_message || is_meteor || is_event || is_board || is_board_post;

        // Summarise media as an emoji preview + resolve a friendly sender name (nickname
        // → display name → localpart), so the NSE notification never shows a raw MXID.
        let sender = v.get("sender").and_then(|s| s.as_str()).unwrap_or("");
        let preview = if is_meteor {
            "sent a Meteor".to_owned()
        } else if is_event {
            event_name.to_owned()
        } else if is_board {
            board_title.to_owned()
        } else if is_board_post {
            board_post_title.clone()
        } else {
            match msgtype {
                // Distinguish an animated GIF from a photo, matching the in-app preview.
                Some("m.image") => {
                    if v.pointer("/content/info/mimetype").and_then(|m| m.as_str()) == Some("image/gif") {
                        "GIF".to_owned()
                    } else {
                        "📷 Photo".to_owned()
                    }
                }
                Some("m.video") => "🎬 Video".to_owned(),
                Some("m.audio") => "🎤 Voice message".to_owned(),
                Some("m.file") => "📎 File".to_owned(),
                // Plain text (incl. an emoji-only message). Fall back to a titled "New message"
                // only if a message somehow has no body at all, so it still shows the sender/
                // group rather than dropping to the fully generic notification.
                _ => {
                    let t = body.map(str::trim).unwrap_or("");
                    if t.is_empty() { "New message".to_owned() } else { t.to_owned() }
                }
            }
        };
        let sender_name =
            if decrypted { display_name_for(&room, sender).await } else { String::new() };
        // Group vs DM + the group's title, so the NSE can title a group notification with
        // the chat name and prefix the body with the sender (matching the foreground path).
        let is_dm = room.is_direct().await.unwrap_or(false);
        let room_name = if decrypted && !is_dm {
            notif_room_title(&room, &user_id).await
        } else {
            String::new()
        };

        // Am I intentionally @-mentioned in this (now-decrypted) event? m.mentions lives
        // inside the encrypted content, so it's only visible post-decrypt. Lets the NSE
        // give a locked-phone mention its own title + sound (mirrors emit_notify_for).
        let mentioned = decrypted
            && (v
                .pointer("/content/m.mentions/user_ids")
                .and_then(|u| u.as_array())
                .map(|a| a.iter().any(|x| x.as_str() == Some(user_id.as_str())))
                .unwrap_or(false)
                || v.pointer("/content/m.mentions/room").and_then(|r| r.as_bool()).unwrap_or(false));

        // Resolve an avatar for the notification icon (communication notifications): the
        // sender's profile pic for a DM, the room's image for a group. Written to the shared
        // App-Group container so the NSE can load + attach it. Best-effort — None on any miss.
        let avatar_path = if decrypted {
            use matrix_sdk::media::MediaFormat;
            use matrix_sdk::ruma::UserId;
            let bytes = if is_dm {
                match UserId::parse(sender) {
                    Ok(uid) => match room.get_member(&uid).await {
                        Ok(Some(member)) => member.avatar(MediaFormat::File).await.ok().flatten(),
                        _ => None,
                    },
                    Err(_) => None,
                }
            } else {
                room.avatar(MediaFormat::File).await.ok().flatten()
            };
            bytes.and_then(|b| write_notif_avatar(&store_path, room.room_id().as_str(), &b))
        } else {
            None
        };

        serde_json::to_string(&serde_json::json!({
            "decrypted": decrypted,
            "wasEncrypted": was_encrypted,
            "roomId": room.room_id().as_str(),
            "eventId": v.get("event_id").and_then(|e| e.as_str()),
            "sender": sender,
            "senderName": sender_name,
            "isDm": is_dm,
            "roomName": room_name,
            "mentioned": mentioned,
            "isMeteor": is_meteor,
            "isEvent": is_event,
            "eventName": event_name,
            "isBoard": is_board,
            "boardTitle": board_title,
            "isBoardPost": is_board_post,
            "boardPostTitle": board_post_title,
            "avatarPath": avatar_path,
            "body": preview,
            "reason": if decrypted {
                serde_json::Value::Null
            } else {
                serde_json::json!("event not decryptable from store (room key missing, or not a message)")
            },
        }))
        .map_err(fail)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    // Regression guard (encrypted-by-default): every group room we create must carry the
    // Megolm m.room.encryption initial-state event. If a refactor drops it, this fails.
    #[test]
    fn group_creation_carries_megolm_encryption() {
        let ev = megolm_encryption_init_event();
        assert_eq!(ev["type"], "m.room.encryption");
        assert_eq!(ev["content"]["algorithm"], "m.megolm.v1.aes-sha2");
    }

    // The store passphrase must never leak into logs and must round-trip through the slot.
    #[test]
    fn store_key_roundtrips_and_clears() {
        set_store_key("abc123".to_owned());
        assert_eq!(store_key().as_deref(), Some("abc123"));
        set_store_key(String::new());
        assert_eq!(store_key(), None);
    }

    // The crypto-log ring must cap its length (oldest first) and clip long lines on a
    // char boundary — a mid-codepoint slice would panic and take the whole capture down.
    #[test]
    fn crypto_log_ring_caps_lines_and_length() {
        let mut buf = std::collections::VecDeque::new();
        for i in 0..(CRYPTO_LOG_CAP + 10) {
            push_capped(&mut buf, &format!("line {i}"));
        }
        assert_eq!(buf.len(), CRYPTO_LOG_CAP);
        assert_eq!(buf.front().unwrap(), "line 10"); // 0..=9 rotated out
        assert_eq!(buf.back().unwrap(), &format!("line {}", CRYPTO_LOG_CAP + 9));

        // Multi-byte-safe clipping: é is 2 bytes — a byte-index slice would panic here.
        let long = "é".repeat(CRYPTO_LOG_LINE_MAX + 50);
        push_capped(&mut buf, &long);
        let clipped = buf.back().unwrap();
        assert_eq!(clipped.chars().count(), CRYPTO_LOG_LINE_MAX + 1); // + the ellipsis
        assert!(clipped.ends_with('…'));

        // Blank lines are dropped, trailing whitespace trimmed.
        push_capped(&mut buf, "   ");
        assert_ne!(buf.back().unwrap(), "");
        push_capped(&mut buf, "keep\n");
        assert_eq!(buf.back().unwrap(), "keep");
    }

    // The automatic rekey path must not spam: a second request for the same key inside the
    // window is suppressed, distinct keys are independent, and the window eventually
    // reopens (so a request lost in flight is retried).
    #[test]
    fn rekey_cooldown_throttles_per_key_and_reopens() {
        let t0 = 1_000_000_000_000;
        assert!(cooldown_elapsed("auto:!r:@a", REKEY_AUTO_COOLDOWN_MS, t0));
        // Same key, immediately after → suppressed.
        assert!(!cooldown_elapsed("auto:!r:@a", REKEY_AUTO_COOLDOWN_MS, t0 + 1));
        // Still inside the window.
        assert!(!cooldown_elapsed("auto:!r:@a", REKEY_AUTO_COOLDOWN_MS, t0 + REKEY_AUTO_COOLDOWN_MS - 1));
        // A different sender in the same room is tracked separately.
        assert!(cooldown_elapsed("auto:!r:@b", REKEY_AUTO_COOLDOWN_MS, t0 + 1));
        // Past the window, the same key is allowed again.
        assert!(cooldown_elapsed("auto:!r:@a", REKEY_AUTO_COOLDOWN_MS, t0 + REKEY_AUTO_COOLDOWN_MS));
    }

    // The throttle key must include the megolm session, not just the sender. Asking twice
    // about one session is useless (the first request made the sender DISCARD it, so those
    // messages are gone for good) and costs the whole room a key rotation — while a
    // genuinely new breakage carries a new session id and must get through at once.
    #[test]
    fn rekey_throttle_is_per_session_not_per_sender() {
        let t0 = 2_000_000_000_000;
        let key = |session: &str| format!("auto:!room:@lachlan:{session}");
        assert!(cooldown_elapsed(&key("sessionA"), REKEY_AUTO_COOLDOWN_MS, t0));
        // Same sender, same dead session, later that day → still suppressed.
        assert!(!cooldown_elapsed(&key("sessionA"), REKEY_AUTO_COOLDOWN_MS, t0 + 60 * 60 * 1000));
        // Same sender, a NEW broken session → asked immediately.
        assert!(cooldown_elapsed(&key("sessionB"), REKEY_AUTO_COOLDOWN_MS, t0 + 1));
    }

    // The Olm heal is expensive for everyone in your rooms (each peer re-runs /keys/query),
    // so a burst of undecryptable to-device events must bump the device list ONCE, not once
    // per event — while still allowing a genuinely later breakage to heal.
    #[test]
    fn olm_heal_is_rate_limited_to_one_bump_per_window() {
        let t0 = 3_000_000_000_000;
        assert!(cooldown_elapsed("olm-heal-test", OLM_HEAL_COOLDOWN_MS, t0));
        assert!(!cooldown_elapsed("olm-heal-test", OLM_HEAL_COOLDOWN_MS, t0 + 1));
        assert!(!cooldown_elapsed("olm-heal-test", OLM_HEAL_COOLDOWN_MS, t0 + OLM_HEAL_COOLDOWN_MS - 1));
        assert!(cooldown_elapsed("olm-heal-test", OLM_HEAL_COOLDOWN_MS, t0 + OLM_HEAL_COOLDOWN_MS));
    }

    // The wire contract both halves of the protocol depend on. If the type string or the
    // content shape drifts, senders silently stop honouring requests — the exact silent
    // failure this feature exists to end.
    #[test]
    fn rekey_request_type_is_stable() {
        assert_eq!(REKEY_REQUEST_TYPE, "chat.bread.rekey_request");
    }

    // A room key's arrival must be recorded with the room + session it unlocks (that
    // pairing is what lets a delivery be matched to an undecryptable message) — and the
    // session_key secret must NEVER appear in the line.
    #[test]
    fn to_device_line_records_room_key_ids_but_never_the_secret() {
        use matrix_sdk::deserialized_responses::ProcessedToDeviceEvent as P;
        let raw = matrix_sdk::ruma::serde::Raw::from_json_string(
            serde_json::json!({
                "type": "m.room_key",
                "sender": "@lachlan:example.org",
                "content": {
                    "room_id": "!dm:example.org",
                    "session_id": "sess-abc",
                    "session_key": "SUPER_SECRET_KEY_MATERIAL",
                },
            })
            .to_string(),
        )
        .unwrap();
        let line = to_device_line(&P::PlainText(raw)).expect("room key must be logged");
        assert!(line.contains("room_id=!dm:example.org"), "{line}");
        assert!(line.contains("session_id=sess-abc"), "{line}");
        assert!(
            !line.contains("SUPER_SECRET_KEY_MATERIAL"),
            "session_key leaked into the crypto log: {line}"
        );
    }

    // An arrived-but-unopenable to-device event is the "delivered, undecryptable"
    // signal — it must always be logged, with its reason.
    #[test]
    fn to_device_line_always_reports_undecryptable_with_reason() {
        use matrix_sdk::deserialized_responses::{
            ProcessedToDeviceEvent as P, ToDeviceUnableToDecryptInfo, ToDeviceUnableToDecryptReason,
        };
        let raw = matrix_sdk::ruma::serde::Raw::from_json_string(
            serde_json::json!({ "type": "m.room.encrypted", "sender": "@lachlan:example.org" })
                .to_string(),
        )
        .unwrap();
        let line = to_device_line(&P::UnableToDecrypt {
            encrypted_event: raw,
            utd_info: ToDeviceUnableToDecryptInfo {
                reason: ToDeviceUnableToDecryptReason::DecryptionFailure,
            },
        })
        .expect("a UTD to-device event must always be logged");
        assert!(line.contains("UNABLE_TO_DECRYPT"), "{line}");
        assert!(line.contains("DecryptionFailure"), "{line}");
    }

    // High-volume boring traffic (decrypted non-key events) must stay out of the ring,
    // or it evicts the lines the report exists to carry.
    #[test]
    fn to_device_line_skips_routine_non_key_traffic() {
        use matrix_sdk::deserialized_responses::ProcessedToDeviceEvent as P;
        let raw = matrix_sdk::ruma::serde::Raw::from_json_string(
            serde_json::json!({ "type": "m.key.verification.request", "sender": "@a:b" })
                .to_string(),
        )
        .unwrap();
        assert!(to_device_line(&P::PlainText(raw)).is_none());
    }

    // End-to-end: a matrix_sdk_crypto-target event must land in the ring and surface
    // through get_crypto_log's JSON. (try_init may lose to a pre-installed subscriber
    // in exotic harnesses; in this test binary ours is the only one.)
    #[test]
    fn crypto_log_captures_matrix_sdk_crypto_tracing() {
        init_crypto_tracing();
        tracing::warn!(target: "matrix_sdk_crypto", "utd-probe-7f3a decryption failed");
        let out = get_crypto_log().unwrap();
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        let log = v["log"].as_str().unwrap();
        assert!(
            log.contains("utd-probe-7f3a"),
            "tracing event did not reach the crypto log: {log}"
        );
        assert!(v["lines"].as_u64().unwrap() >= 1);

        // And WARN-level default: an unrelated noisy DEBUG target stays out.
        tracing::debug!(target: "some_noisy_crate", "noise-probe-9c1d");
        let out = get_crypto_log().unwrap();
        assert!(!out.contains("noise-probe-9c1d"));
    }

    // The two blind spots the first real capture exposed, guarded so they can't return:
    // the power-levels ERROR spam must be dropped even though it outranks the default
    // filter, and a full-length decrypt line must keep its trailing message.
    #[test]
    fn crypto_log_drops_power_level_noise_and_keeps_long_decrypt_messages() {
        init_crypto_tracing();
        tracing::error!(target: "matrix_sdk::room", "powerlevel-probe-4b2e push conditions");
        assert!(!get_crypto_log().unwrap().contains("powerlevel-probe-4b2e"));

        // A real decrypt_room_event line is ~380 chars of span fields BEFORE the message;
        // the message must still survive the clip (the old 400-char cap ate it).
        let fields = "x".repeat(700);
        tracing::warn!(
            target: "matrix_sdk_crypto",
            "{fields} Failed to decrypt a room event: MissingRoomKey(tail-probe-1a9f)"
        );
        let out = get_crypto_log().unwrap();
        assert!(
            out.contains("tail-probe-1a9f"),
            "the decrypt reason was truncated away again — the whole point of the log"
        );
    }

    // An undecryptable incoming message must surface as a `utd` placeholder (so it's not
    // silently dropped), and a normal message must NOT be treated as one.
    #[test]
    fn undecryptable_event_maps_to_utd_placeholder() {
        let ev = serde_json::json!({
            "type": "m.room.encrypted",
            "event_id": "$abc",
            "sender": "@satpal:example.org",
            "origin_server_ts": 123,
            "content": { "algorithm": "m.megolm.v1.aes-sha2", "session_id": "sess", "ciphertext": "…" },
        });
        let item = utd_item(&ev, "@me:example.org").expect("utd placeholder");
        assert_eq!(item["system"], "utd");
        assert_eq!(item["eventId"], "$abc");
        assert_eq!(item["sender"], "@satpal:example.org");
        assert_eq!(item["mine"], false);
        assert_eq!(item["status"], "sent");
        // No captured reason ⇒ empty; session id falls back to the encrypted content.
        assert_eq!(item["utdReason"], "");
        assert_eq!(item["utdSessionId"], "sess");

        // With a captured `_bread_utd` (as parse_chunk injects), the reason passes through.
        let mut ev2 = ev.clone();
        ev2["_bread_utd"] =
            serde_json::json!({ "reason": "missing_megolm_session", "sessionId": "sess2" });
        let item2 = utd_item(&ev2, "@me:example.org").expect("utd placeholder");
        assert_eq!(item2["utdReason"], "missing_megolm_session");
        assert_eq!(item2["utdSessionId"], "sess2");

        // A plaintext/decrypted message is not a UTD placeholder.
        let msg = serde_json::json!({ "type": "m.room.message", "event_id": "$d", "sender": "@x:e" });
        assert!(utd_item(&msg, "@me:e").is_none());
    }
}
