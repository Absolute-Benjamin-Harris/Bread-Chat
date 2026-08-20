package expo.modules.nativematrix

import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.SecureRandom
import uniffi.native_matrix_core.EventSink
import uniffi.native_matrix_core.nativeLogin
import uniffi.native_matrix_core.nativeLogout
import uniffi.native_matrix_core.nativeRegister
import uniffi.native_matrix_core.resumeSession
import uniffi.native_matrix_core.rpcCall
import uniffi.native_matrix_core.setEventSink
import uniffi.native_matrix_core.setStoreKey

// Android shell for the native matrix-rust-sdk core — the sibling of the iOS
// NativeMatrixModule (Swift). The ~90 RPC handlers live in the SHARED Rust core
// (`rpcCall` / dispatch.rs); this shell only wires the event channel + the store
// path and forwards `call`. See src/crypto/NATIVE_CRYPTO_PLAN.md.
//
// Difference from iOS: Android is a single app sandbox — no App Group, no NSE
// cross-process store. The crypto/state store lives in app-internal storage and
// the (future) FCM worker runs in-process, so no shared-Keychain plumbing is
// needed. At-rest store-key hardening via the Android Keystore is a follow-up;
// this spike opens the store without a passphrase (like a pre-hardening iOS install).
class NativeMatrixModule : Module() {

  // A cold-start share is read once from the launch intent via getInitialShareIntent; this
  // guards it so a re-mount can't re-send the same shared item. A warm-app share is pushed
  // straight to RN from OnNewIntent instead.
  private var coldStartShareConsumed = false

  // The shared crypto/state store dir (app-internal) — the Android equivalent of the
  // iOS App-Group container path returned by `appGroupStorePath`.
  private fun storePath(): String {
    val ctx = appContext.reactContext ?: throw IllegalStateException("no React context")
    val dir = File(ctx.filesDir, "matrix-native")
    dir.mkdirs()
    return dir.absolutePath
  }

  // At-rest hardening: a high-entropy passphrase (matrix-sdk-store-encryption) that the
  // SQLite crypto/state store is opened with, so private device keys / cross-signing
  // secrets / Megolm sessions aren't readable from the raw DB file. Generated once and kept
  // in Android Keystore-backed EncryptedSharedPreferences (device-only, hardware-backed when
  // available) — the same bytes on every launch. NOT derived from the recovery PIN; never
  // logged. The Android equivalent of the iOS Keychain-held store key. Returns null if the
  // Keystore is unavailable, in which case the store opens plaintext (never blocks login).
  private fun storeEncryptionKey(): String? {
    val ctx = appContext.reactContext ?: return null
    return try {
      val masterKey = MasterKey.Builder(ctx)
        .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
        .build()
      val prefs = EncryptedSharedPreferences.create(
        ctx,
        "breadchat_native_secure",
        masterKey,
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
      )
      prefs.getString(STORE_KEY_PREF, null) ?: run {
        val bytes = ByteArray(32).also { SecureRandom().nextBytes(it) }
        val key = Base64.encodeToString(bytes, Base64.NO_WRAP)
        prefs.edit().putString(STORE_KEY_PREF, key).apply()
        key
      }
    } catch (e: Throwable) {
      null
    }
  }

  // Turn an ACTION_SEND / ACTION_SEND_MULTIPLE intent into the {text, images:[file://…]} JSON
  // the RN share flow consumes (see src/rooms/shareIntent.ts), or null if it carries nothing
  // shareable. Shared images arrive as content:// uris the app can't hold a durable grant to,
  // so each is copied into the app cache and referenced by a file:// path. Best-effort: a
  // single unreadable image is skipped rather than failing the whole share.
  private fun parseShareIntent(intent: Intent?): String? {
    if (intent == null) return null
    if (intent.action != Intent.ACTION_SEND && intent.action != Intent.ACTION_SEND_MULTIPLE) return null

    val text = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim().orEmpty()

    val uris: List<Uri> = when (intent.action) {
      Intent.ACTION_SEND ->
        @Suppress("DEPRECATION") (intent.getParcelableExtra(Intent.EXTRA_STREAM) as? Uri)
          ?.let { listOf(it) } ?: emptyList()
      else ->
        @Suppress("DEPRECATION") intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)
          ?: emptyList()
    }
    // Split the shared uris into images (downscaled + re-encoded before upload) and everything
    // else (arbitrary files → m.file, sent byte-for-byte with their real name + mimetype).
    val ctx = appContext.reactContext
    val images = ArrayList<String>()
    val files = JSONArray()
    for (uri in uris) {
      val mime = ctx?.contentResolver?.getType(uri) ?: (intent.type ?: "")
      if (mime.startsWith("image/")) {
        copyShareToCache(uri)?.let { images.add(it) }
      } else {
        copyFileShareToCache(uri, mime)?.let { files.put(it) }
      }
    }

    if (text.isEmpty() && images.isEmpty() && files.length() == 0) return null
    return JSONObject()
      .put("text", text)
      .put("images", JSONArray(images))
      .put("files", files)
      .toString()
  }

  // Copy a shared content:// uri into a private cache file we control, returning a file:// uri
  // (or null if it can't be read). RN downscales + re-encodes before upload, so the raw bytes
  // just need to survive until then.
  private fun copyShareToCache(uri: Uri): String? {
    val ctx = appContext.reactContext ?: return null
    return try {
      val dir = File(ctx.cacheDir, "shared").apply { mkdirs() }
      val out = File(dir, "share-${System.currentTimeMillis()}-${uri.hashCode()}.jpg")
      ctx.contentResolver.openInputStream(uri)?.use { input ->
        out.outputStream().use { input.copyTo(it) }
      } ?: return null
      Uri.fromFile(out).toString()
    } catch (e: Throwable) {
      null
    }
  }

  // Copy a shared non-image content:// uri into a private cache file we control, preserving its
  // display name (so the recipient sees the real filename) and resolving its mimetype. Returns a
  // {uri, name, mimetype} object for the `files` array (or null if unreadable). Mirrors the iOS
  // Share Extension's arbitrary-file branch.
  private fun copyFileShareToCache(uri: Uri, mime: String): JSONObject? {
    val ctx = appContext.reactContext ?: return null
    return try {
      val name = queryDisplayName(uri) ?: "file"
      val mimetype = mime.ifEmpty { "application/octet-stream" }
      val dir = File(ctx.cacheDir, "shared").apply { mkdirs() }
      // Keep the real name but namespace it so concurrent shares of same-named files don't collide.
      val out = File(dir, "share-${System.currentTimeMillis()}-${uri.hashCode()}-$name")
      ctx.contentResolver.openInputStream(uri)?.use { input ->
        out.outputStream().use { input.copyTo(it) }
      } ?: return null
      JSONObject()
        .put("uri", Uri.fromFile(out).toString())
        .put("name", name)
        .put("mimetype", mimetype)
    } catch (e: Throwable) {
      null
    }
  }

  // Resolve a content:// uri's human-readable filename via OpenableColumns, falling back to the
  // last path segment. Null only if nothing usable is available.
  private fun queryDisplayName(uri: Uri): String? {
    val ctx = appContext.reactContext ?: return null
    try {
      ctx.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
        if (c.moveToFirst()) {
          val idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
          if (idx >= 0) {
            val name = c.getString(idx)
            if (!name.isNullOrBlank()) return name
          }
        }
      }
    } catch (e: Throwable) {
      /* fall through to the path segment */
    }
    return uri.lastPathSegment?.substringAfterLast('/')?.takeIf { it.isNotBlank() }
  }

  private companion object {
    private const val STORE_KEY_PREF = "store_key_v1"
  }

  override fun definition() = ModuleDefinition {
    Name("NativeMatrix")

    Events("onEvent")

    OnCreate {
      // Forward native -> RN events from the Rust sync loop to the Expo `onEvent` channel.
      setEventSink(object : EventSink {
        override fun emit(name: String, dataJson: String) {
          sendEvent("onEvent", mapOf("name" to name, "dataJson" to dataJson))
        }
      })
      // Push the at-rest store-encryption key into the Rust core before any client is built —
      // login/register/resume open the SQLite store with it. Mirrors the iOS OnCreate.
      storeEncryptionKey()?.let { setStoreKey(it) }
    }

    // "Share to Bread Chat" (ACTION_SEND): a warm app receives the share here (MainActivity is
    // singleTask). Capture it, copy any images into the app cache, and push a `share-intent`
    // event so RN can open the chat picker. A cold-start share is read on demand instead (the
    // launch intent is still on currentActivity when getInitialShareIntent runs). iOS uses a
    // separate Share Extension; Android routes into the running app.
    OnNewIntent { intent ->
      parseShareIntent(intent)?.let { json ->
        sendEvent("onEvent", mapOf("name" to "share-intent", "dataJson" to json))
      }
      // Tapping an avatar notification (posted by MessageNotifications, which owns its own
      // content intent) resumes this singleTask activity with the room id attached.
      intent?.getStringExtra(MessageNotifications.EXTRA_ROOM_ID)?.let { roomId ->
        sendEvent(
          "onEvent",
          mapOf(
            "name" to "notification-tap",
            "dataJson" to JSONObject().put("roomId", roomId).toString(),
          ),
        )
      }
    }

    AsyncFunction("call") { method: String, paramsJson: String, promise: Promise ->
      try {
        promise.resolve(handleCall(method, paramsJson))
      } catch (e: Throwable) {
        // CoreException (and anything else) → a rejected promise, mirroring the iOS E_SDK path.
        promise.reject("E_SDK", e.message ?: e.toString(), e)
      }
    }
  }

  // The 4 platform-specific handlers the iOS Swift module keeps (store path / auth), plus a
  // no-op for the iOS-only NSE persistence. Everything else routes to the shared dispatcher.
  private fun handleCall(method: String, paramsJson: String): String {
    // Parse params leniently: a no-arg call arrives as "null" (JS JSON.stringify(undefined/null)),
    // and JSONObject("null") THROWS. Tokenize and fall back to an empty object for anything that
    // isn't a JSON object (null / blank / array). Mirrors the iOS Swift `as? [String: Any] ?? [:]`.
    val p = (runCatching { org.json.JSONTokener(paramsJson).nextValue() }.getOrNull() as? JSONObject)
      ?: JSONObject()
    return when (method) {
      // The store dir the app opens the crypto store from (iOS: appGroupStorePath).
      "appGroupStorePath" -> JSONObject().put("path", storePath()).toString()

      // Auth flow: the native layer owns the store path (like iOS). No Keychain persistence
      // needed on Android — a future FCM worker runs in-process and shares this store.
      "login" -> nativeLogin(
        p.getString("baseUrl"), p.getString("username"), p.getString("password"), storePath()
      )
      "register" -> nativeRegister(
        p.getString("baseUrl"), p.getString("username"), p.getString("password"),
        p.getString("token"), storePath()
      )
      "restoreSession" -> {
        resumeSession(
          p.getString("baseUrl"), p.getString("userId"),
          p.getString("deviceId"), p.getString("accessToken"),
          p.optString("refreshToken", ""), storePath()
        )
        // Mirror the session where NotificationActionReceiver can reach it: replying from a
        // notification may happen with the app dead, so it cannot go through JS/SecureStore.
        appContext.reactContext?.let {
          MessageNotifications.saveSession(
            it, p.getString("baseUrl"), p.getString("userId"),
            p.getString("deviceId"), p.getString("accessToken")
          )
        }
        "{\"ok\":true}"
      }
      // Post a notification carrying the sender's avatar (expo-notifications cannot: it has no
      // per-notification large icon and never uses MessagingStyle). Returns {"presented":bool}
      // so the JS caller falls back to the ordinary expo notification when this can't run.
      "presentMessageNotification" -> {
        val presented = appContext.reactContext?.let {
          MessageNotifications.present(
            it,
            p.getString("roomId"),
            p.optString("title", "Bread Chat"),
            p.optString("body", ""),
            p.optString("senderName", ""),
            p.optString("avatarPath", null),
            p.optBoolean("isGroup", false),
            p.optBoolean("mentioned", false)
          )
        } ?: false
        JSONObject().put("presented", presented).toString()
      }
      "logout" -> {
        appContext.reactContext?.let { MessageNotifications.clearSession(it) }
        nativeLogout(storePath())
      }

      // iOS-only (Notification Service Extension). Android's push worker is in-process, so
      // there's nothing to persist for a separate process — accept and no-op.
      "saveSessionForNSE" -> "{\"saved\":true}"

      // A share that COLD-STARTED the app: the ACTION_SEND intent is still on the launch
      // activity. Parse it once (guarded so re-mounts don't re-send), returning the same
      // {text,images} JSON the live share-intent event carries, or "null" when there's none.
      "getInitialShareIntent" -> {
        if (coldStartShareConsumed) "null"
        else {
          coldStartShareConsumed = true
          parseShareIntent(appContext.currentActivity?.intent) ?: "null"
        }
      }

      // Everything else: the shared cross-platform dispatcher in the Rust core (dispatch.rs).
      else -> rpcCall(method, paramsJson)
    }
  }
}
