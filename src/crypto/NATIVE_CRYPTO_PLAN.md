# Native Crypto Migration — Plan & Design (Option C)

**Branch:** `feat/native-crypto` (from `UI2`)
**Status:** DESIGN — review before any code.
**Goal:** move E2EE crypto + its persistent store off the off‑screen WKWebView into native
code, so (a) the key store is no longer in an OS‑reclaimable WebView (killing the
`InvalidStateError (11): the database connection is closing` class — see
`crypto-store-teardown-recovery` memory + `CRYPTO.md`), and (b) an iOS Notification Service
Extension / Android FCM worker can decrypt a single event to render a real message preview,
entirely client‑side, keeping `event_id_only` pushes (no plaintext leaves the homeserver).

---

## 0. Where we are today (the thing we are replacing)

- `src/bridge/BridgeHost.tsx` mounts a **1×1 off‑screen `WKWebView`** that never unmounts. It
  hosts `matrix-js-sdk` + `matrix-sdk-crypto-wasm`. The **crypto store is that WebView's
  IndexedDB** (`initRustCrypto({ useIndexedDB: true })`, `webhost/index.ts:723`).
- RN drives it over a JSON‑RPC bridge: `src/bridge/protocol.ts` (request/response/event),
  `src/bridge/MatrixBridge.ts` (RN‑side client), `webhost/index.ts` (~90 handlers in the
  `handlers` object at `webhost/index.ts:1283`; events via `emit()`).
- Push today: `setPushGateway` (`webhost/index.ts:1590`) registers a Sygnal pusher with
  **`format: 'event_id_only'`** and a **`default_payload` that hard‑codes `"New message"`** and
  **`mutable-content: 0`**. There is no NSE, so a killed app can only ever show the generic text.
- **Why it breaks:** iOS reclaims the off‑screen WebView's content process under memory pressure
  (photo‑editor flatten, big base64 image payloads over the bridge). That closes its IndexedDB;
  the next crypto write throws `the database connection is closing`. The reopen/rebuild recovery
  family was tried and **reverted (fc211fb)** — rebuilding Rust crypto on a half‑closed store
  orphaned Megolm sessions and corrupted decryption. The boundary itself is the bug.

### The load‑bearing constraint (verified in this repo)

For an NSE/FCM worker to decrypt, it must read **the same room keys the main app received**.
Those live in the main app's crypto store. An app extension **cannot** attach to a WebView's
IndexedDB, and two independent `OlmMachine`s on one `device_id` corrupt each other (the exact
lesson from the reverted recovery work). **Therefore the main app's crypto store must become a
native, App‑Group‑shared, cross‑process‑safe store.** This is not optional for the notification
goal — it forces Option C regardless of which SDK we land on.

---

## 1. Approaches evaluated

### A) Full `matrix-rust-sdk` adoption (sync + timeline + crypto) — **RECOMMENDED**

One native Rust `Client` owns sync, room list, timeline, sending, media, **and** crypto, with a
native SQLite state+crypto store in a shared App Group container. The WebView is deleted. RN
talks to a thin native module (Expo Modules API) that exposes the same RPC method names the app
already calls, so screens (`ChatScreen`, etc.) barely change — we swap the *transport*, not the
callers.

- **Pros**
  - Kills the WebView boundary entirely → the whole `database connection is closing` class
    disappears (aligns with `rebuilds-no-friction`: use the native tool).
  - Ships `NotificationClient` **purpose‑built for the NSE decrypt‑one‑event path**, sharing the
    exact same store with a documented cross‑process crypto‑store lock. This is the notification
    feature handed to us — Element X iOS/Android are exactly this.
  - **One** crypto‑store owner + one lock → structurally avoids the two‑`OlmMachine` corruption
    class that already bit this project.
  - SSSS / key‑backup / cross‑signing / SAS verification are all first‑class in rust‑sdk.
- **Cons / cost**
  - Large rewrite of the data layer (~90 handlers) with behaviour‑parity risk (reactions, custom
    `app.breadchat.*` events for themes/meteor, media send via `matrix-encrypt-attachment`).
  - **No first‑party React Native binding.** We build UniFFI bindings for the `matrix-rust-sdk-ffi`
    crate (the same one Element X uses) + a thin Expo native module, and maintain that glue across
    SDK bumps.
  - Sync transport: rust‑sdk's `RoomListService`/`SyncService` use **sliding sync**. **✅ Confirmed
    (2026‑07‑18):** our homeserver is **Continuwuity 26.6.2**, which advertises
    `org.matrix.simplified_msc3575: true` — the exact flag rust‑sdk's `VersionBuilder` checks (it
    activates the native sliding‑sync path). Endpoint
    `/_matrix/client/unstable/org.matrix.simplified_msc3575/sync`. No proxy needed. (Note: the
    homeserver is Continuwuity, not Synapse — see the `$ME/$LAZY` risk in §5.)

### B) Hybrid: native `matrix-sdk-crypto` for crypto, keep `matrix-js-sdk` for sync — **NOT VIABLE as a clean design**

Verified in this tree: `MatrixClient.initRustCrypto()` accepts only
`{ useIndexedDB, cryptoDatabasePrefix, storageKey, storagePassword }`
(`node_modules/matrix-js-sdk/lib/client.d.ts:1165`). **There is no seam to inject an external
`OlmMachine` or point js‑sdk at a native store.** js‑sdk owns its wasm crypto and its IndexedDB.

To "hybridise" you would run js‑sdk with encryption disabled and reimplement, by hand, the entire
crypto orchestration js‑sdk normally does around the `OlmMachine`: to‑device dispatch,
`/keys/upload` + one‑time‑key counts, `/keys/query`, `/keys/claim`, inbound/outbound Megolm
session management + rotation, room‑key sharing, `receive_sync_changes` → `outgoing_requests` →
`mark_request_as_sent`. That is unsupported, fragile, and a protocol surface we'd own forever —
for a *worse* outcome than (A) since we'd still need a native store for the NSE anyway.

> A "crypto‑only in the NSE, WebView unchanged in the app" variant is **impossible**: the NSE
> would need its own `OlmMachine`/store, but two machines on one device don't share room keys and
> corrupt each other. Rejected.

### Recommendation

**Adopt full `matrix-rust-sdk` (A).** (B) is not a supported architecture, and even a partial
hybrid can't satisfy the notification requirement because the store must be native and singly
owned regardless. Go native once, cleanly.

---

## 2. Native module, store, and multi‑process coordination

### 2.1 The native module

- **Rust core:** `matrix-rust-sdk` + `matrix-rust-sdk-ffi`, exposed via **UniFFI** (generates
  Swift **and** Kotlin from one Rust build — both platforms, one source of truth). This is the
  Element X toolchain (`matrix-rust-components-swift` / `matrix-rust-components-kotlin`).
- **RN surface:** an **Expo native module** (`expo-module` skill) — `NativeMatrix` — Swift on iOS
  calling the generated Swift bindings, Kotlin on Android calling the generated Kotlin bindings.
  It exposes the **same method names** as the current `handlers` map so the RN callers are a
  transport swap, not a rewrite. Async results + a single event channel (`sendEvent`) mirror the
  existing `emit()`/`on()` model so `useCrypto`, room hooks, etc. keep their shape.
- **Contract:** keep `src/bridge/protocol.ts` shapes as the *typed contract* between RN and the
  module even though transport is now a native call, so the existing protocol/bridge unit tests
  keep guarding the boundary.

### 2.2 The store

- **rust‑sdk SQLite** state store + crypto store, in the **App Group container**
  `group.chat.bread.app` (new entitlement on both the app target and the NSE), path e.g.
  `<AppGroup>/matrix/<user_id>/`. SQLite in **WAL mode** so app + extension can both open it.
- Store passphrase: derive/hold a random store key in the **iOS Keychain shared access group** /
  Android Keystore, readable by both the app and the NSE. (Distinct from the *recovery PIN*, which
  is SSSS and never persisted — see §4.)

### 2.3 Multi‑process coordination (the safety story)

- **Exactly one live `/sync` loop.** The **app** runs `SyncService`. The **NSE** must use
  `NotificationClient` in its bounded "fetch + decrypt one event" mode — it does **not** start a
  competing background sync.
- **Crypto‑store lock:** `matrix-sdk-crypto` serialises all `OlmMachine` mutation behind a
  `CryptoStoreLock` persisted in the DB. The NSE acquires it, decrypts (which may write an inbound
  room key received via olm to‑device), releases. The app picks those writes up on next access.
  This is the mechanism that makes cross‑process decryption safe — and it's provided, not built by
  us.
- **Fallbacks (see §3):** the NSE has a ~30s / limited‑memory budget. On lock contention, missing
  room key, or timeout → render the generic `"New message"` and let the app decrypt on next
  foreground. Never block, never corrupt.

---

## 3. Notifications: decrypted previews, still `event_id_only`

The pusher stays **`event_id_only`** — the homeserver still sends only `{room_id, event_id}`, no
plaintext. Decryption is 100% on device. Two changes to the current setup:

- Flip the pusher's `default_payload` to **`mutable-content: 1`** (iOS) so the NSE is invoked; keep
  `"New message"` as the fallback body the NSE overwrites (or leaves, on failure).

### iOS — Notification Service Extension

- New **NSE target** (`BreadChatNSE`), member of App Group `group.chat.bread.app`, linking the
  same `matrix-rust-components-swift` framework. Added via a **config plugin** (no first‑party Expo
  NSE support — use a custom config plugin / `@bacons/apple-targets`), so `expo prebuild` keeps
  generating `ios/` (rebuild required — fine per `rebuilds-no-friction`).
- Flow in `didReceive(_:withContentHandler:)`:
  1. Read `room_id` + `event_id` from the push.
  2. Open the shared store, build a `NotificationClient`, call its get‑notification path for that
     event (fetches the single event via `/context`/notification endpoint, decrypts under the
     crypto‑store lock, pulls sender display name + room name from the shared state store).
  3. Render `title = room/sender`, `body = decrypted preview` (respecting image/video/audio →
     "📷 Photo" style summaries, reusing the same summarisation logic as in‑app).
  4. **Fallbacks:** no key / lock busy / timeout / decrypt error → leave the generic `"New
     message"`. Always call `contentHandler`; implement `serviceExtensionTimeWillExpire` to ship
     the best available.

### Android — FCM data‑message worker

- Register the pusher against the Android/FCM gateway with a **data‑only** high‑priority message
  (so our code runs, not the system tray auto‑display). Replace/extend the default expo‑notifications
  FCM handling with a `FirebaseMessagingService` that, on a data message, runs a bounded worker
  calling the **Kotlin** `NotificationClient` against the same shared store, then posts a local
  notification with the decrypted preview. Same fallback ladder as iOS.
- App Group equivalent on Android is just app‑internal storage (single app sandbox), so the
  cross‑process concern is app‑process vs worker — still guarded by the crypto‑store lock.

---

## 4. Migration from the bridge/WebView design

### 4.1 Handler surface: WebView → native

Every handler in `webhost/index.ts` maps to a rust‑sdk call behind the same RPC name. Representative
mapping (not exhaustive):

| Current handler(s) | rust‑sdk equivalent |
|---|---|
| `login` / `register` / `restoreSession` / `logout` | `Client` builder + `matrix_auth` + session persistence in the native store |
| `getRooms` / `rooms-changed` / `getRoomMembers` | `RoomListService` + `Room` APIs |
| `openTimeline*` / `paginate*` / `refreshTimeline` / `timeline-changed` | `Timeline` (`TimelineItem` diffs → our list model) |
| `sendMessage` / `editMessage` / `bumpMessage` / `removeMessage` / `toggleReaction` | `Timeline::send`, edit, redact, `toggle_reaction` |
| `sendImage` / `sendVideo` / `sendAudio` / `resolveMedia*` | rust‑sdk **attachment** API (encryption moves into the SDK — retire `matrix-encrypt-attachment` in RN) |
| custom `app.breadchat.*` (themes, meteor, image‑reaction) | raw custom message/state events (rust‑sdk supports custom content) |
| `getCryptoStatus` / `bootstrapSecureBackup` / `unlockWithPin` | `Encryption` + `Recovery` + `SecretStorage` (see §4.3) |
| `startUserVerification` / `confirmSas` / `sasMismatch` / `getVerificationState` | rust‑sdk SAS verification API |
| `setPushGateway` / `removePusher` | `Client::pusher` API (+ `mutable-content: 1`, §3) |

### 4.2 RN↔native replaces MatrixBridge

`MatrixBridge`/`BridgeHost` are replaced by `NativeMatrixBridge` implementing the **same public
methods** (`call`, `on`) over the Expo native module. `useCrypto`, room hooks, and screens are
unchanged. `protocol.ts` remains the typed contract. `webhost/` and `src/cryptoHost/generatedHost`
are deleted at the end of Phase 1 (mind `webhost-rebuild-required` — this removes that whole
build step).

### 4.3 Recovery PIN / SSSS / key‑backup / cross‑signing carryover

The current model (`CRYPTO.md`): one **6‑digit PIN** → SSSS key (PBKDF2 **800,000** iters,
`SSSS_ITERATIONS`) → cross‑signing + key‑backup; `bootstrapSecureBackup` on first device,
`unlockWithPin` on new devices; `globalBlacklistUnverifiedDevices = false`.

- rust‑sdk `Recovery`/`Encryption` cover bootstrap, backup enable/restore, cross‑signing, and
  self‑verify. Send posture maps to the crypto settings flag.
- **⚠️ Spike:** rust‑sdk's high‑level `Recovery` defaults to a generated **recovery key**. Our
  design uses a **PIN as an SSSS passphrase** with a specific PBKDF2 iteration count. We must
  confirm we can drive SSSS with a passphrase + custom iterations via the FFI (likely the
  lower‑level secret‑storage API, not the one‑shot `Recovery::enable`). If the FFI doesn't expose
  it, either extend the binding or reconsider PIN‑KDF params. **This is the single biggest
  correctness unknown — spike it first.**

### 4.4 Data migration (existing devices' keys)

**Recommended: treat the native crypto as a fresh device that re‑uses the existing account
secrets — no binary store conversion, no re‑verify.** We already have this exact flow
(`unlockWithPin`):

1. On first launch of the native build, the app has the saved session (user/device/token) — or
   the native device does a fresh device login.
2. User enters their **existing PIN once** → native device unlocks SSSS → self‑signs (cross‑signing
   from SSSS) and **restores key backup** → history decrypts. No emoji re‑verification (own devices
   self‑verify via PIN, per `CRYPTO.md`).
3. **Bridge any gap:** for room keys not yet in backup, do a one‑time export from the old WebView
   store (`CryptoApi.exportRoomKeys()`) → import into the native store
   (`import_room_keys`) during the update, so nothing decryptable today becomes undecryptable.
   Run this while the WebView still exists (Phase 0/1 overlap), then retire it.

- **Why not migrate the Olm account/`device_id` in place?** wasm and native share the
  `matrix-sdk-crypto` pickle format, so a pickle transfer is *theoretically* possible, but it's
  format‑fragile and the failure mode is silent decryption loss. The "fresh device + PIN unlock +
  backup restore + one‑time room‑key import" path is **already proven in this codebase** and
  costs the user one PIN entry. Keep pickle‑level `device_id` preservation as an explicit
  **stretch** only if the extra device shows up as noise.

---

## 5. Risks, rebuilds, tests

### Risks (highest first)
1. ~~**SSSS PIN‑passphrase + custom PBKDF2 iters via FFI** (§4.3)~~ — **✅ RESOLVED**, feasible with
   no re-key. See `SPIKE_SSSS_PIN.md`: the core crate's `SecretStorageKey::from_account_data(pin,
   content)` derives the identical key (PBKDF2-**HMAC-SHA512**, salt+iters read from account data),
   so existing js-sdk SSSS unlocks in Rust from the same PIN. Bind the *core* secret-storage API in
   our shim (not the recovery-key-only FFI `Recovery`). Only residual: 800k-vs-500k iters for *new*
   accounts, controllable in our own Rust glue.
2. **Continuwuity `$ME`/`$LAZY` in `required_state` (Continuwuity issue #1661).** Our homeserver is
   **Continuwuity 26.6.2**, not Synapse. It may not resolve the `$ME`/`$LAZY` sentinels that
   rust‑sdk's `NotificationClient` uses to load push rules → push rules fail silently → the NSE
   gets a notification but can't decide/label it and falls back to generic (or worse, silent).
   **Mitigation: validate `NotificationClient` against our homeserver in Phase 0** (pulled early,
   before any NSE UI) — connect a rust‑sdk client, invoke the notification path for a known event,
   and check `journalctl -u conduwuit.service | grep -iE "push|notif|rule"`. If it fails, fix is
   server‑side (Continuwuity patch/config) or a NotificationClient workaround — cheaper to learn now.
3. **No first‑party RN binding** — we own UniFFI + Expo‑module glue and its upkeep across bumps.
4. **Behaviour parity for ~90 handlers**, esp. custom `app.breadchat.*` events, reactions, and
   media (attachment encryption moves SDK‑side).
5. **NSE budget** (time/memory) + cross‑process lock contention → must always fall back cleanly.
6. **App Group entitlement + NSE/FCM target** via config plugin; keeps `expo prebuild` working.

> Sliding‑sync support is **no longer a risk** — confirmed compatible (§1A). Android FCM is **P3
> (deferred)** per the infra audit; Phase 2 ships iOS previews first.

### Required native rebuilds
Dev‑client rebuild for the new native module, App Group entitlement, and NSE target — **expected
and fine** (`rebuilds-no-friction`).

**Native build workflow (established Phase 0):** the Rust core lives in
`modules/native-matrix/rust/` (crate `native_matrix_core`, UniFFI). Building:
`bash modules/native-matrix/rust/build-apple.sh` → host bindgen → iOS device+sim static libs →
stages `NativeMatrixCore.xcframework` + generated `NativeMatrixCore.swift` into the module's `ios/`,
which the podspec vendors. **Run it before `pod install`, then `RCT_USE_PREBUILT_RNCORE=0 npx expo
run:ios --device <UDID>`.** The XCFramework is **git‑ignored** (144 MB for the shell alone; much
larger with matrix‑rust‑sdk) — so plain "commit the prebuilt binary" is out. **Decision needed
before multi‑dev / CI:** build the Rust artifact in CI, or store via Git LFS. Requires the Rust
toolchain (`rustup` + `aarch64-apple-ios{,-sim}` targets; Android NDK targets later).

### Keeping Jest green + E2EE device‑validated
- **Jest (Node)** keeps covering RN‑side pure logic: `pin.ts`, `status.ts`, `verification.ts`,
  `protocol.ts`, `MatrixBridge`‑contract, `notifications.ts`, reducers/components. The native
  module is **mocked** in Jest (same pattern as the zoom‑toolkit native mocks). Add contract tests
  for `NativeMatrixBridge` against the mocked module so the RPC surface stays guarded.
- **E2EE correctness stays integration/device‑level** (per AGENTS.md): room reports encrypted +
  homeserver shows only ciphertext + a second device decrypts + **killed‑app NSE shows a real
  decrypted preview**. Jest never touches real Olm/Megolm.

---

## 6. Phased sequence (each independently shippable)

> Honest note on the requested "crypto store native → send/receive → notifications" split: **crypto
> store and send/receive cannot be separate phases** for the main app. Because matrix‑js‑sdk has no
> pluggable crypto (§1B, verified), you can't have native crypto own the store while js‑sdk still
> sends/receives — the SDK that syncs must be the one that decrypts. So the real, shippable
> boundaries are:

- **Phase 0 — Scaffolding & migration dry‑run (dark ship).**
  Rust/UniFFI toolchain in the build; Expo `NativeMatrix` module builds on both platforms; opens
  the App‑Group SQLite store; proves it can `import_room_keys` from a bundle exported by the
  current WebView store. Feature‑flagged **off**; nothing user‑visible. *Ships because it changes
  no behaviour but de‑risks the toolchain, the store, and the entitlement.* Includes the remaining
  spike (**SSSS PIN passphrase**, §4.3) **and an early `NotificationClient` smoke‑test against our
  Continuwuity homeserver** — connect a headless rust‑sdk client and confirm the notification path
  loads push rules and decrypts one event, catching the `$ME/$LAZY` issue (§5.2) *before* any NSE
  target/UI work. (Sliding‑sync is already confirmed, §1A.)

- **Phase 1 — Native client cutover (sync + timeline + send/receive + crypto).**
  `NativeMatrixBridge` implements the full RPC surface against rust‑sdk; WebView retired; migration
  = PIN unlock + backup restore + one‑time room‑key import (§4.4). **Delivers the `database
  connection is closing` fix.** Gated behind the flag until device‑validated, then default on.

- **Phase 2 — Decrypted push previews.**
  iOS NSE + Android FCM data worker using `NotificationClient` against the shared store; pusher
  flipped to `mutable-content: 1`, still `event_id_only`; full fallback ladder. Independently
  shippable on top of Phase 1.

---

## 7. Immediate next steps (post‑review)

1. ~~Confirm sliding‑sync support~~ **✅ Done** — Continuwuity 26.6.2, `org.matrix.simplified_msc3575`
   (§1A). Homeserver upgraded 2026‑07‑18; backup at `/mnt/media/Continuwuity.bak-0.5.10/`.
2. **Spike SSSS PIN‑as‑passphrase + PBKDF2 iterations** via the rust‑sdk FFI (§4.3) — only remaining
   blocking spike.
3. Prototype the **UniFFI + Expo module** shell (`ping` round‑trip) and the **App‑Group SQLite**
   open from both the app and a stub NSE, exercising the crypto‑store lock.
4. **Early `NotificationClient` validation** against Continuwuity (§5.2, `$ME/$LAZY`) — before NSE UI.
5. Only then start Phase 1 handler porting.

### Your (infra) to‑do — carried from the 2026‑07‑18 audit
- **[P0]** Review `conduwuit.toml.rpmnew` for breaking config changes
  (`sudo diff /etc/conduwuit/conduwuit.toml /etc/conduwuit/conduwuit.toml.rpmnew`).
- **[P1]** Register App Group `group.chat.bread.app` + NSE App ID `chat.bread.app.NSE` in the Apple
  Developer Portal; regenerate main provisioning + create NSE profiles; `eas credentials` after the
  config plugin lands.
- **[P1]** Update the pusher registration to add `"mutable-content": 1` to `default_payload.aps`
  (I'll change `setPushGateway` in code; you re‑register once it ships). Sygnal at
  `https://homeserver.example.com/_matrix/push/v1/notify`, APNs token auth operational.
- **[P3]** Android FCM — deferred.
