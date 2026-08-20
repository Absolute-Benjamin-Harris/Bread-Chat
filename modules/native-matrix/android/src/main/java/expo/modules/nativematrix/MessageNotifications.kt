package expo.modules.nativematrix

import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.app.RemoteInput
import androidx.core.graphics.drawable.IconCompat
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import org.json.JSONObject
import java.io.File
import uniffi.native_matrix_core.rpcCall

// Android message notifications that show the SENDER'S AVATAR instead of the app icon.
//
// Why this exists at all: expo-notifications cannot do it. Its Android builder reads
// `largeIcon` from manifest meta-data only — one static app-wide resource, never per
// notification (ExpoNotificationBuilder.kt) — and it never uses MessagingStyle. Showing a
// per-message avatar therefore means posting the notification ourselves.
//
// The moment we post it ourselves we also own the interactions expo used to provide, so this
// file re-implements them: tapping opens the chat, and the long-press actions (Reply with
// inline text, Mute) route to NotificationActionReceiver below, which calls the SAME Rust
// `*_ext` entry points the JS background task uses. Anything missing (no avatar file, no
// notification permission) makes the caller fall back to the ordinary expo path, so this is
// strictly additive.
object MessageNotifications {
  const val CHANNEL_MESSAGES = "messages"
  const val CHANNEL_MENTIONS = "mentions"

  const val ACTION_REPLY = "chat.bread.action.REPLY"
  const val ACTION_MUTE = "chat.bread.action.MUTE"
  const val EXTRA_ROOM_ID = "chat.bread.roomId"
  const val EXTRA_MUTE_DURATION = "chat.bread.muteDuration"
  const val EXTRA_NOTIFICATION_ID = "chat.bread.notificationId"
  const val REMOTE_INPUT_KEY = "chat.bread.replyText"

  /** Avatars are small on screen; cap the decode so a full-size profile pic can't blow memory. */
  private const val AVATAR_MAX_PX = 256

  /**
   * One notification per ROOM (not per message), so a chatty conversation collapses into a
   * single entry the way MessagingStyle intends. Stable across messages because it is derived
   * from the room id.
   */
  private fun notificationId(roomId: String): Int = roomId.hashCode()

  /** Decode + downscale the avatar the Rust core wrote. Null on any miss — caller falls back. */
  private fun loadAvatar(path: String?): Bitmap? {
    if (path.isNullOrEmpty()) return null
    val file = File(path)
    if (!file.exists()) return null
    return try {
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeFile(path, bounds)
      val largest = maxOf(bounds.outWidth, bounds.outHeight)
      val opts = BitmapFactory.Options().apply {
        inSampleSize = if (largest > AVATAR_MAX_PX) largest / AVATAR_MAX_PX else 1
      }
      BitmapFactory.decodeFile(path, opts)
    } catch (e: Throwable) {
      null
    }
  }

  private fun activityIntent(ctx: Context, roomId: String): PendingIntent? {
    // MainActivity is singleTask, so this resumes the running app rather than stacking a copy;
    // the room id rides along as an extra for the module's OnNewIntent to forward to RN.
    val launch = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName) ?: return null
    launch.action = Intent.ACTION_MAIN
    launch.putExtra(EXTRA_ROOM_ID, roomId)
    launch.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
    return PendingIntent.getActivity(
      ctx,
      notificationId(roomId),
      launch,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
  }

  private fun actionIntent(
    ctx: Context,
    action: String,
    roomId: String,
    duration: String?,
    requestCode: Int,
  ): PendingIntent {
    val intent = Intent(ctx, NotificationActionReceiver::class.java).apply {
      this.action = action
      putExtra(EXTRA_ROOM_ID, roomId)
      putExtra(EXTRA_NOTIFICATION_ID, notificationId(roomId))
      duration?.let { putExtra(EXTRA_MUTE_DURATION, it) }
    }
    // Reply carries RemoteInput, which REQUIRES a mutable PendingIntent on API 31+ (the system
    // writes the typed text into it). Mute has no input but shares the flag for consistency.
    return PendingIntent.getBroadcast(
      ctx,
      requestCode,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
    )
  }

  /**
   * Post a message notification carrying `avatarPath` as the sender's image. Returns false if
   * it could not be posted (no avatar, no permission, anything else) so the caller can fall
   * back to the ordinary expo notification rather than showing the user nothing.
   */
  fun present(
    ctx: Context,
    roomId: String,
    title: String,
    body: String,
    senderName: String,
    avatarPath: String?,
    isGroup: Boolean,
    mentioned: Boolean,
  ): Boolean {
    val avatar = loadAvatar(avatarPath) ?: return false
    return try {
      val icon = IconCompat.createWithAdaptiveBitmap(avatar)
      val sender = Person.Builder().setName(senderName).setIcon(icon).setKey(roomId).build()
      // "me" carries no icon: it is only used to attribute messages in the style.
      val me = Person.Builder().setName("You").build()
      val style = NotificationCompat.MessagingStyle(me)
        .addMessage(body, System.currentTimeMillis(), sender)
      if (isGroup) {
        style.conversationTitle = title
        style.isGroupConversation = true
      }

      val builder = NotificationCompat.Builder(
        ctx,
        if (mentioned) CHANNEL_MENTIONS else CHANNEL_MESSAGES,
      )
        .setSmallIcon(ctx.applicationInfo.icon)
        .setStyle(style)
        .setLargeIcon(avatar)
        .setAutoCancel(true)
        .setCategory(NotificationCompat.CATEGORY_MESSAGE)
        .setPriority(NotificationCompat.PRIORITY_HIGH)

      activityIntent(ctx, roomId)?.let { builder.setContentIntent(it) }

      val id = notificationId(roomId)
      builder.addAction(
        NotificationCompat.Action.Builder(
          ctx.applicationInfo.icon,
          "Reply",
          actionIntent(ctx, ACTION_REPLY, roomId, null, id),
        )
          .addRemoteInput(RemoteInput.Builder(REMOTE_INPUT_KEY).setLabel("Reply").build())
          .setAllowGeneratedReplies(true)
          .build(),
      )
      // Android shows at most three actions, so the two most useful mutes ship here; the 8h
      // option remains available inside the app.
      builder.addAction(
        ctx.applicationInfo.icon,
        "Mute 1h",
        actionIntent(ctx, ACTION_MUTE, roomId, "1h", id + 1),
      )
      builder.addAction(
        ctx.applicationInfo.icon,
        "Mute",
        actionIntent(ctx, ACTION_MUTE, roomId, "always", id + 2),
      )

      NotificationManagerCompat.from(ctx).notify(id, builder.build())
      true
    } catch (e: Throwable) {
      // Most likely POST_NOTIFICATIONS was never granted (API 33+). Falling back is pointless
      // in that case, but it is never worth crashing a notification over.
      false
    }
  }

  // --- session for the action receiver -------------------------------------------------
  //
  // Replying from a notification needs the Matrix session, and the receiver runs with no React
  // context (the app may be dead). The JS background task reads it from expo-secure-store,
  // which is not practical to open from a BroadcastReceiver, so the module mirrors the session
  // here whenever one is established — same Keystore-backed storage as the store key.

  private const val PREFS = "breadchat.notif.session"

  private fun prefs(ctx: Context) = EncryptedSharedPreferences.create(
    ctx,
    PREFS,
    MasterKey.Builder(ctx).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build(),
    EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
    EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
  )

  fun saveSession(ctx: Context, baseUrl: String, userId: String, deviceId: String, token: String) {
    try {
      prefs(ctx).edit()
        .putString("baseUrl", baseUrl)
        .putString("userId", userId)
        .putString("deviceId", deviceId)
        .putString("accessToken", token)
        .apply()
    } catch (e: Throwable) {
      // Notification actions degrade to opening the app; never block sign-in over this.
    }
  }

  fun clearSession(ctx: Context) {
    try {
      prefs(ctx).edit().clear().apply()
    } catch (e: Throwable) {
    }
  }

  /** The persisted session as the param block the Rust `*_ext` handlers expect, or null. */
  fun sessionParams(ctx: Context): JSONObject? {
    return try {
      val p = prefs(ctx)
      val baseUrl = p.getString("baseUrl", null) ?: return null
      val userId = p.getString("userId", null) ?: return null
      val deviceId = p.getString("deviceId", null) ?: return null
      val token = p.getString("accessToken", null) ?: return null
      JSONObject()
        .put("baseUrl", baseUrl)
        .put("userId", userId)
        .put("deviceId", deviceId)
        .put("accessToken", token)
        .put("storePath", File(ctx.filesDir, "matrix-native").absolutePath)
    } catch (e: Throwable) {
      null
    }
  }
}

/**
 * Handles the Reply / Mute buttons on the notifications posted above, including when the app
 * is dead. Calls the same Rust `*_ext` entry points the JS background task uses, so a reply
 * sent from the lock screen goes out through the identical encrypted path.
 */
class NotificationActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val roomId = intent.getStringExtra(MessageNotifications.EXTRA_ROOM_ID) ?: return
    val action = intent.action ?: return
    val notificationId = intent.getIntExtra(MessageNotifications.EXTRA_NOTIFICATION_ID, 0)
    val replyText = RemoteInput.getResultsFromIntent(intent)
      ?.getCharSequence(MessageNotifications.REMOTE_INPUT_KEY)
      ?.toString()
    val duration = intent.getStringExtra(MessageNotifications.EXTRA_MUTE_DURATION)
    val ctx = context.applicationContext

    // Network + crypto must not run on the main thread; goAsync keeps the process alive.
    val pending = goAsync()
    Thread {
      try {
        val params = MessageNotifications.sessionParams(ctx)
        if (params != null) {
          when (action) {
            MessageNotifications.ACTION_REPLY ->
              if (!replyText.isNullOrBlank()) {
                rpcCall("sendMessageExt", params.put("roomId", roomId).put("body", replyText).toString())
              }
            MessageNotifications.ACTION_MUTE -> {
              rpcCall("setRoomMutedExt", params.put("roomId", roomId).put("muted", true).toString())
              // Timed mutes are lifted by the app later; record when this one should expire.
              val untilMs = when (duration) {
                "1h" -> System.currentTimeMillis() + 3_600_000L
                "8h" -> System.currentTimeMillis() + 28_800_000L
                else -> 0L
              }
              val storePath = params.optString("storePath")
              rpcCall(
                "recordPendingMute",
                JSONObject()
                  .put("storePath", storePath)
                  .put("roomId", roomId)
                  .put("untilMs", untilMs)
                  .toString(),
              )
            }
          }
        }
      } catch (e: Throwable) {
        // Swallow: the user already dismissed the notification by acting on it.
      } finally {
        try {
          val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
          nm.cancel(notificationId)
        } catch (e: Throwable) {
        }
        pending.finish()
      }
    }.start()
  }
}
