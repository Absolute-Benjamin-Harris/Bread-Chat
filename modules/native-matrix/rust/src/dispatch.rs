// Cross-platform RPC dispatch.
//
// Historically the ~90-handler method→function routing lived in each platform's
// glue (iOS `NativeMatrixModule.swift`). That meant every new shell (Android
// Kotlin, desktop Tauri) had to re-implement the same param-parsing table. This
// module moves that routing into the Rust core: one `call(method, params_json)`
// entry point that parses the JSON params and forwards to the existing exported
// handlers. Each platform shell now only has to:
//   1. push the store path + store key + event sink into the core, and
//   2. forward (method, paramsJson) to `call`,
// plus the few genuinely platform-specific handlers that touch the OS keychain /
// app-group container (login/register/restoreSession/logout/saveSessionForNSE/
// appGroupStorePath stay in the platform layer).
//
// The wire contract (method names, param keys, result JSON) is a faithful port of
// the Swift dispatch, so the RN `BridgeClient` and its tests are unchanged. See
// src/crypto/NATIVE_CRYPTO_PLAN.md.

use crate::CoreError;
use serde_json::{json, Value};

fn err(msg: String) -> CoreError {
    CoreError::Failed { reason: msg }
}

/// Parse the params blob; a malformed/empty blob becomes an empty object so
/// optional-only handlers still work (mirrors the Swift `?? [:]`).
fn parse(params_json: &str) -> Value {
    serde_json::from_str(params_json).unwrap_or_else(|_| Value::Object(Default::default()))
}

/// A required string param; missing/non-string ⇒ E_BADARGS-style error.
fn req(p: &Value, key: &str, method: &str) -> Result<String, CoreError> {
    p.get(key)
        .and_then(Value::as_str)
        .map(str::to_string)
        .ok_or_else(|| err(format!("{method}: missing {key}")))
}

/// An optional string param (None when absent/null/non-string).
fn opt(p: &Value, key: &str) -> Option<String> {
    p.get(key).and_then(Value::as_str).map(str::to_string)
}

/// An optional string param with a default.
fn or(p: &Value, key: &str, default: &str) -> String {
    opt(p, key).unwrap_or_else(|| default.to_string())
}

fn req_bool(p: &Value, key: &str, method: &str) -> Result<bool, CoreError> {
    p.get(key)
        .and_then(Value::as_bool)
        .ok_or_else(|| err(format!("{method}: missing {key}")))
}

fn int_or(p: &Value, key: &str, default: i64) -> i64 {
    p.get(key).and_then(Value::as_i64).unwrap_or(default)
}

/// An array param re-serialised to a JSON string (userIds / roster / subgroups),
/// defaulting to `[]` when absent — the shape the underlying handlers expect.
fn arr_json(p: &Value, key: &str) -> String {
    match p.get(key) {
        Some(v) if !v.is_null() => v.to_string(),
        _ => "[]".to_string(),
    }
}

/// The single cross-platform RPC entry point. Returns a JSON-encoded result
/// (`""`-free — every branch returns a JSON object/array/string), or a CoreError
/// the shell surfaces as a rejected promise.
///
/// NOTE: the auth/session-establishment methods that must also touch the OS
/// keychain (`login`, `register`, `restoreSession`, `logout`) and the pure
/// platform helpers (`saveSessionForNSE`, `appGroupStorePath`) are intentionally
/// NOT handled here — the platform shell keeps those. Everything else routes here.
#[uniffi::export]
pub fn rpc_call(method: String, params_json: String) -> Result<String, CoreError> {
    let m = method.as_str();
    let p = parse(&params_json);

    match m {
        // --- liveness / linkage -------------------------------------------------
        "ping" => Ok(r#"{"pong":true}"#.to_string()),
        "rustPing" => Ok(crate::sdk_ping()),
        "coreVersion" => Ok(json!({ "version": crate::core_version() }).to_string()),
        "matrixSdkLinked" => Ok(crate::matrix_sdk_linked()),

        // --- session lifecycle (store path arrives in params from JS) -----------
        "startSession" => {
            crate::start_session(
                req(&p, "baseUrl", m)?,
                req(&p, "userId", m)?,
                req(&p, "deviceId", m)?,
                req(&p, "accessToken", m)?,
                opt(&p, "refreshToken").unwrap_or_default(),
                req(&p, "storePath", m)?,
            )?;
            Ok(r#"{"started":true}"#.to_string())
        }
        "resumeSession" => {
            crate::resume_session(
                req(&p, "baseUrl", m)?,
                req(&p, "userId", m)?,
                req(&p, "deviceId", m)?,
                req(&p, "accessToken", m)?,
                opt(&p, "refreshToken").unwrap_or_default(),
                req(&p, "storePath", m)?,
            )?;
            Ok(r#"{"resumed":true}"#.to_string())
        }
        "stopSession" => {
            crate::stop_session();
            Ok(r#"{"stopped":true}"#.to_string())
        }
        // App-foreground hook: reload crypto state written by the NSE / share extension
        // while backgrounded (cross-process store-lock generation check; never syncs).
        "refreshCryptoState" => crate::refresh_crypto_state(),
        // Crypto diagnostics: the captured matrix-sdk-crypto tracing ring (appended to
        // the Diagnostics report) + a reset for a clean capture window before a repro.
        "getCryptoLog" => crate::get_crypto_log(),
        "clearCryptoLog" => crate::clear_crypto_log(),
        // "Fix missing messages": ask this room's other members to re-share its key
        // (the automatic path fires on its own when a chat opens with UTDs).
        "requestRekey" => crate::request_rekey(req(&p, "roomId", m)?),
        "nativeLogin" => crate::native_login(
            req(&p, "baseUrl", m)?,
            req(&p, "username", m)?,
            req(&p, "password", m)?,
            req(&p, "storePath", m)?,
        ),
        "restoreAndListRooms" => crate::restore_and_list_rooms(
            req(&p, "baseUrl", m)?,
            req(&p, "userId", m)?,
            req(&p, "deviceId", m)?,
            req(&p, "accessToken", m)?,
            req(&p, "storePath", m)?,
        ),

        // --- crypto / backup ----------------------------------------------------
        "bootstrapSecureBackup" => {
            crate::bootstrap_with_pin(req(&p, "pin", m)?, req(&p, "password", m)?)
        }
        "changePassword" => crate::native_change_password(
            req(&p, "currentPassword", m)?,
            req(&p, "newPassword", m)?,
        ),
        "deactivateAccount" => crate::native_deactivate_account(req(&p, "password", m)?),
        "getCryptoStatus" => crate::get_crypto_status(),
        "getDebugInfo" => crate::get_debug_info(),
        "deleteOtherDevices" => crate::delete_other_devices(req(&p, "password", m)?),
        "unlockLive" | "unlockWithPin" => crate::unlock_live(req(&p, "pin", m)?),
        "unlockAndDecryptLatest" => crate::unlock_and_decrypt_latest(
            req(&p, "baseUrl", m)?,
            req(&p, "userId", m)?,
            req(&p, "deviceId", m)?,
            req(&p, "accessToken", m)?,
            req(&p, "storePath", m)?,
            req(&p, "pin", m)?,
            or(&p, "roomId", ""),
        ),
        "decryptEvent" => crate::decrypt_event(
            req(&p, "baseUrl", m)?,
            req(&p, "userId", m)?,
            req(&p, "deviceId", m)?,
            req(&p, "accessToken", m)?,
            req(&p, "storePath", m)?,
            or(&p, "roomId", ""),
            or(&p, "eventId", ""),
        ),

        // --- rooms list ---------------------------------------------------------
        "getRooms" => crate::get_rooms(),

        // --- timeline -----------------------------------------------------------
        "openTimeline" => {
            crate::open_timeline(req(&p, "roomId", m)?, int_or(&p, "limit", 50) as u32)
        }
        "openTimelineAt" => crate::open_timeline_at(
            req(&p, "roomId", m)?,
            or(&p, "eventId", ""),
            int_or(&p, "limit", 50) as u32,
        ),
        "refreshTimeline" => {
            crate::refresh_timeline(req(&p, "roomId", m)?, int_or(&p, "limit", 50) as u32)
        }
        "paginateTimeline" => crate::paginate_timeline(
            req(&p, "roomId", m)?,
            or(&p, "dir", "b"),
            int_or(&p, "limit", 50) as u32,
        ),

        // --- sending ------------------------------------------------------------
        "sendMessage" => {
            let body = opt(&p, "text")
                .or_else(|| opt(&p, "body"))
                .ok_or_else(|| err(format!("{m}: missing text/body")))?;
            // Intentional @-mentions (m.mentions): forward the RN-sent object as JSON.
            let mentions_json = p
                .get("mentions")
                .filter(|v| !v.is_null())
                .map(|v| v.to_string());
            crate::send_message(
                req(&p, "roomId", m)?,
                body,
                opt(&p, "replyToEventId"),
                opt(&p, "emojiSize"),
                mentions_json,
            )
        }
        // sendFile ships an arbitrary document: send_media → send_attachment infers m.file
        // from the (non-media) mimetype.
        "sendImage" | "sendVideo" | "sendAudio" | "sendFile" => {
            let fallback = match m {
                "sendVideo" => "video.mp4",
                "sendAudio" => "voice.m4a",
                "sendFile" => "file",
                _ => "image.jpg",
            };
            crate::send_media(
                req(&p, "roomId", m)?,
                req(&p, "base64", m)?,
                req(&p, "mimetype", m)?,
                or(&p, "filename", fallback),
                int_or(&p, "width", 0) as u32,
                int_or(&p, "height", 0) as u32,
                int_or(&p, "durationMs", 0),
                // Video poster (sendVideo); images/audio send none.
                or(&p, "thumbBase64", ""),
                or(&p, "thumbMimetype", "image/jpeg"),
                int_or(&p, "thumbWidth", 0) as u32,
                int_or(&p, "thumbHeight", 0) as u32,
                opt(&p, "replyToEventId"),
            )
        }
        "sendImageReaction" => crate::send_image_reaction(
            req(&p, "roomId", m)?,
            req(&p, "eventId", m)?,
            req(&p, "base64", m)?,
            or(&p, "mimetype", "image/jpeg"),
        ),

        // --- message actions ----------------------------------------------------
        "toggleReaction" => crate::toggle_reaction(
            req(&p, "roomId", m)?,
            req(&p, "eventId", m)?,
            req(&p, "key", m)?,
        ),
        "editMessage" => crate::edit_message(
            req(&p, "roomId", m)?,
            req(&p, "eventId", m)?,
            req(&p, "text", m)?,
        ),
        "bumpMessage" => crate::bump_message(req(&p, "roomId", m)?, req(&p, "eventId", m)?),
        "removeMessage" => crate::remove_message(req(&p, "roomId", m)?, req(&p, "eventId", m)?),
        // No persistent failed local echo in the native path ⇒ resend/cancel are no-ops.
        "resendMessage" | "cancelMessage" => Ok(r#"{"ok":true}"#.to_string()),

        // --- read / pin / mute / typing ----------------------------------------
        "markRoomRead" => crate::mark_room_read(req(&p, "roomId", m)?),
        "setRoomPinned" => {
            crate::set_room_pinned(req(&p, "roomId", m)?, req_bool(&p, "pinned", m)?)
        }
        "setRoomMuted" => crate::set_room_muted(req(&p, "roomId", m)?, req_bool(&p, "muted", m)?),
        "sendTyping" => crate::send_typing(req(&p, "roomId", m)?, req_bool(&p, "typing", m)?),
        "getTyping" => crate::get_typing(or(&p, "roomId", "")),

        // --- room state events (content built here, sent generically) -----------
        "setChatTheme" | "setChatBackground" | "setQuickReaction" | "renameRoom" => {
            let room_id = req(&p, "roomId", m)?;
            let (event_type, content) = match m {
                "setChatTheme" => (
                    "app.breadchat.theme",
                    json!({ "color": or(&p, "color", "") }),
                ),
                "setChatBackground" => (
                    "app.breadchat.background",
                    json!({ "background": or(&p, "background", "") }),
                ),
                "setQuickReaction" => (
                    "app.breadchat.quick_reaction",
                    json!({ "emoji": or(&p, "emoji", "") }),
                ),
                _ => ("m.room.name", json!({ "name": or(&p, "name", "") })),
            };
            crate::send_state_event(room_id, event_type.to_string(), String::new(), content.to_string())
        }
        "setSubgroups" => {
            let room_id = req(&p, "roomId", m)?;
            let subgroups = p.get("subgroups").cloned().unwrap_or_else(|| Value::Array(vec![]));
            let content = json!({ "subgroups": subgroups }).to_string();
            crate::send_state_event(
                room_id,
                "app.breadchat.subgroups".to_string(),
                String::new(),
                content,
            )
        }

        // --- avatars / backgrounds ----------------------------------------------
        "setRoomAvatar" => crate::set_room_avatar(
            req(&p, "roomId", m)?,
            or(&p, "base64", ""),
            or(&p, "mimetype", "image/jpeg"),
        ),
        "setChatBackgroundImage" => crate::set_chat_background_image(
            req(&p, "roomId", m)?,
            req(&p, "base64", m)?,
            or(&p, "mimetype", "image/jpeg"),
        ),
        "getMyAvatar" => crate::get_my_avatar(),
        "setAvatar" => crate::set_avatar(or(&p, "base64", ""), or(&p, "mimetype", "image/jpeg")),

        // --- media resolution ---------------------------------------------------
        "resolveMedia" => crate::resolve_media(req(&p, "roomId", m)?, req(&p, "eventId", m)?),
        "resolveThumbnail" => crate::resolve_thumbnail(req(&p, "roomId", m)?, req(&p, "eventId", m)?),
        "resolveVideo" => crate::resolve_video(req(&p, "roomId", m)?, req(&p, "eventId", m)?),
        "resolveAudio" => crate::resolve_audio(req(&p, "roomId", m)?, req(&p, "eventId", m)?),
        "resolveFile" => crate::resolve_file(req(&p, "roomId", m)?, req(&p, "eventId", m)?),
        // Both resolve a PLAIN mxc (reaction key / profile avatar) to a data URI.
        "resolveReactionImage" | "resolveAvatar" => {
            let mxc = opt(&p, "url").or_else(|| opt(&p, "mxc")).unwrap_or_default();
            crate::resolve_plain(mxc)
        }
        "uploadLimit" => crate::upload_limit(),

        // --- search / media grid ------------------------------------------------
        "searchMessages" => crate::search_messages(req(&p, "roomId", m)?, or(&p, "query", "")),
        "listRoomMedia" => crate::list_room_media(req(&p, "roomId", m)?),
        "paginateRoomMedia" => crate::paginate_room_media(req(&p, "roomId", m)?),

        // --- meteor -------------------------------------------------------------
        "setMeteorMessage" => crate::set_meteor_message(
            req(&p, "roomId", m)?,
            req(&p, "base64", m)?,
            or(&p, "mimetype", "image/jpeg"),
            int_or(&p, "width", 0) as i32,
            int_or(&p, "height", 0) as i32,
            int_or(&p, "expiresAt", 0),
        ),
        "listMeteorMessages" => crate::list_meteor_messages(req(&p, "roomId", m)?),
        "resolveMeteorMessage" => {
            crate::resolve_meteor_message(req(&p, "roomId", m)?, req(&p, "userId", m)?)
        }
        "clearMeteorMessage" => crate::clear_meteor_message(req(&p, "roomId", m)?),

        // --- push ---------------------------------------------------------------
        "setPushGateway" => crate::set_push_gateway(
            req(&p, "pushkey", m)?,
            req(&p, "appId", m)?,
            req(&p, "url", m)?,
            or(&p, "sound", ""),
            or(&p, "platform", "ios"),
        ),

        // --- members / membership ----------------------------------------------
        "setNickname" => crate::set_nickname(
            req(&p, "roomId", m)?,
            req(&p, "userId", m)?,
            or(&p, "name", ""),
        ),
        "getRoomMembers" => crate::get_room_members(req(&p, "roomId", m)?),
        "createEvent" => {
            crate::create_event(req(&p, "roomId", m)?, req(&p, "name", m)?, int_or(&p, "startsAt", 0))
        }
        "editEvent" => crate::edit_event(
            req(&p, "roomId", m)?,
            req(&p, "eventId", m)?,
            req(&p, "name", m)?,
            int_or(&p, "startsAt", 0),
        ),
        // Delete = redact the announcement (the event branch renders it removed + get_events
        // drops it). Reuses remove_message.
        "deleteEvent" => crate::remove_message(req(&p, "roomId", m)?, req(&p, "eventId", m)?),
        "getEvents" => crate::get_events(req(&p, "roomId", m)?),
        // Boards: a title+description announcement (createBoard) that members add messages to
        // (addBoardMessage → board_message events aggregated under the card). getBoards enumerates
        // them for the menu; deleteBoard redacts the announcement (reuses remove_message).
        "createBoard" => crate::create_board(
            req(&p, "roomId", m)?,
            req(&p, "title", m)?,
            opt(&p, "description").unwrap_or_default(),
        ),
        "addBoardMessage" => crate::add_board_message(
            req(&p, "roomId", m)?,
            req(&p, "boardId", m)?,
            req(&p, "body", m)?,
        ),
        "deleteBoard" => crate::remove_message(req(&p, "roomId", m)?, req(&p, "eventId", m)?),
        "getBoards" => crate::get_boards(req(&p, "roomId", m)?),
        "refreshRoom" => crate::refresh_room(req(&p, "roomId", m)?),
        "drainPendingMutes" => crate::drain_pending_mutes(req(&p, "storePath", m)?),

        // Notification-action handlers for the Android killed-app path (the iOS handler calls
        // the same core fns directly from Swift). The headless task passes the session +
        // shared store path since no live client may be loaded.
        "hasActiveSession" => Ok(json!({ "active": crate::has_active_session() }).to_string()),
        "sendMessageExt" => crate::send_message_ext(
            req(&p, "baseUrl", m)?,
            req(&p, "userId", m)?,
            req(&p, "deviceId", m)?,
            req(&p, "accessToken", m)?,
            req(&p, "storePath", m)?,
            req(&p, "roomId", m)?,
            req(&p, "body", m)?,
            // Optional: lets the transient client refresh a short-lived access token that
            // expired while the app was killed. Empty when the session has none.
            opt(&p, "refreshToken").unwrap_or_default(),
        ),
        "setRoomMutedExt" => crate::set_room_muted_ext(
            req(&p, "baseUrl", m)?,
            req(&p, "userId", m)?,
            req(&p, "deviceId", m)?,
            req(&p, "accessToken", m)?,
            req(&p, "storePath", m)?,
            req(&p, "roomId", m)?,
            req_bool(&p, "muted", m)?,
            opt(&p, "refreshToken").unwrap_or_default(),
        ),
        "recordPendingMute" => crate::record_pending_mute(
            req(&p, "storePath", m)?,
            req(&p, "roomId", m)?,
            int_or(&p, "untilMs", 0),
        )
        .map(|_| String::new()),
        "inviteToRoom" => crate::invite_to_room(req(&p, "roomId", m)?, arr_json(&p, "userIds")),
        "kickFromRoom" => crate::kick_from_room(req(&p, "roomId", m)?, req(&p, "userId", m)?),
        "joinRoom" => crate::join_room(req(&p, "roomId", m)?),
        "leaveRoom" => crate::leave_room(req(&p, "roomId", m)?),
        "deleteRoom" => crate::delete_room(req(&p, "roomId", m)?),

        // --- chat creation / directory -----------------------------------------
        "startDirectMessage" => crate::start_direct_message(req(&p, "userId", m)?),
        "startGroupChat" => {
            crate::start_group_chat(arr_json(&p, "userIds"), or(&p, "name", ""))
        }
        "listUsers" => crate::list_users(or(&p, "term", ""), arr_json(&p, "roster")),
        "getProfile" => crate::get_profile(req(&p, "userId", m)?),

        _ => Err(err(format!(
            "call: method '{m}' is not handled by the Rust dispatcher"
        ))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // refreshCryptoState must route to the handler (whose no-session guard fires in a
    // test process) rather than fall through to the unknown-method arm — a routing typo
    // here would silently disable the app-foreground crypto reload.
    #[test]
    fn refresh_crypto_state_is_routed() {
        let CoreError::Failed { reason } =
            rpc_call("refreshCryptoState".into(), "{}".into()).unwrap_err();
        assert!(reason.contains("no session"), "expected the no-session guard, got: {reason}");
    }

    #[test]
    fn unknown_method_falls_through_to_the_rejection_arm() {
        let CoreError::Failed { reason } =
            rpc_call("definitelyNotAMethod".into(), "{}".into()).unwrap_err();
        assert!(reason.contains("not handled"), "got: {reason}");
    }
}
