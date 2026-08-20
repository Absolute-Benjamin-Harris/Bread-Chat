import { useEffect, useRef } from 'react';
import { AppState, AppStateStatus, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { MatrixBridge } from '../bridge/MatrixBridge';
import { useApp } from '../app/AppContext';
import { navigationRef } from '../app/navigationRef';
import {
  AppActivity,
  MENTION_SOUND,
  NOTIFICATION_SOUND,
  NotifyPayload,
  notificationContent,
  notificationIdsForRoom,
  shouldNotify,
} from './notifications';
import { resolveAvatarUri } from '../profile/avatarCache';
import {
  MESSAGE_CATEGORY,
  messageCategoryActions,
  parseNotificationAction,
} from './notificationActions';
import {
  isRoomMuted,
  loadMutes,
  muteRoom,
  setMuteDrain,
  setMuteServerSync,
} from './muteStore';
import { loadRoomStateOverrides } from './roomStateOverrides';
import { MuteMap } from './mute';
import { gatewayUrlForPlatform, pusherForToken } from './pushkey';
import { recordPusherStatus, registerPushBackgroundTask } from './pushBackgroundTask';
import { withRetry } from './pusherRetry';

// Android delivers sound/importance via a channel (Android 8+), not the payload.
const ANDROID_CHANNEL_ID = 'messages';
// A separate channel so @-mentions play the distinct mention sound on Android.
const ANDROID_MENTION_CHANNEL_ID = 'mentions';
// The Sygnal push-gateway notify URL (…/_matrix/push/v1/notify). Unset → no server
// push registered (local notifications still work); set it once Sygnal is deployed.
const PUSH_GATEWAY_URL = process.env.EXPO_PUBLIC_PUSH_GATEWAY_URL;
// Optional Android-only override. On homeservers where Sygnal reaches APNs but not FCM
// (Twisted TLS "ConnectionLost"), Android registers against a standalone FCM forwarder
// instead. Unset → Android falls back to PUSH_GATEWAY_URL (single-gateway deployments).
const PUSH_GATEWAY_URL_ANDROID = process.env.EXPO_PUBLIC_PUSH_GATEWAY_URL_ANDROID;

// True once assets/message.wav is bundled into the native app via Xcode → Copy Bundle
// Resources (NOT via prebuild — that would clobber the hand-maintained ios/ entitlements
// + Info.plist keys). If the file is ever missing from the bundle, local notifications
// throw a "custom sound not found" dev warning and fall back to the system default.
const CUSTOM_SOUND_BUNDLED = true;

// Foreground presentation policy. Our own rich local notifications carry
// `data.local === true` and should show (banner + sound). The generic SERVER push
// (no marker), if it arrives while we're foregrounded, is suppressed to avoid
// duplicating the rich in-app one. (This handler only runs while foregrounded.)
Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const isLocal = (notification.request.content.data as { local?: boolean })?.local === true;
    return {
      shouldPlaySound: isLocal,
      shouldSetBadge: false,
      shouldShowBanner: isLocal,
      shouldShowList: isLocal,
    };
  },
});

function toActivity(s: AppStateStatus): AppActivity {
  return s === 'active' ? 'active' : s === 'inactive' ? 'inactive' : 'background';
}

/** Dismiss any presented notifications for a room — called when that chat is opened (or
 *  re-foregrounded while open) so the user doesn't have to clear them by hand. Best-effort. */
async function dismissNotificationsForRoom(roomId: string): Promise<void> {
  try {
    const presented = await Notifications.getPresentedNotificationsAsync();
    await Promise.all(
      notificationIdsForRoom(presented, roomId).map((id) =>
        Notifications.dismissNotificationAsync(id),
      ),
    );
  } catch {
    /* best-effort; the notification just lingers until the user clears it */
  }
}

/**
 * Wires the webhost 'notify' event to a rich local notification (sender + preview
 * + custom sound), requests permission, sets up the Android channel, and registers
 * the APNs pusher for the generic killed-app push. Mount once inside the signed-in
 * tree (see MessageNotifications).
 */
export function useMessageNotifications(bridge: MatrixBridge, activeRoomId: string | null) {
  const appState = useRef<AppActivity>(toActivity(AppState.currentState));
  const activeRoom = useRef(activeRoomId);
  activeRoom.current = activeRoomId;

  // Warm the per-chat mute cache from the Keychain so the notify handler below can
  // check it synchronously when a message arrives, and wire the store to the native
  // push-rule setter so mutes also silence the killed-app server push. loadMutes()
  // reconciles the server rules (lifting any timed mute that elapsed while away).
  useEffect(() => {
    setMuteServerSync((roomId, muted) => bridge.call('setRoomMuted', { roomId, muted }));
    // Drain mutes applied from a killed-app notification action so a timed one is lifted on
    // schedule and the in-app "muted" state is honest. loadMutes folds these in + reconciles.
    setMuteDrain(async () => {
      const { path } = await bridge.call<{ path: string }>('appGroupStorePath');
      return bridge.call<MuteMap>('drainPendingMutes', { storePath: path });
    });
    void loadMutes();
    // Restore server-recovered chat state (background/theme/nickname) persisted from a prior
    // resync, so it survives an app relaunch without re-resyncing.
    void loadRoomStateOverrides();
    return () => {
      setMuteServerSync(null);
      setMuteDrain(null);
    };
  }, [bridge]);

  // Track foreground/background so shouldNotify only fires a local notification
  // while the app is active (backgrounded/killed → server push instead).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      const next = toActivity(s);
      if (next === 'active' && appState.current !== 'active') {
        // Coming back to the foreground, re-reconcile mutes so a timed mute that
        // elapsed while backgrounded is lifted (locally + on the server rule).
        void loadMutes();
        // If a chat is already open, clear its notifications that arrived while away
        // (opening the chat wouldn't re-fire the activeRoomId effect below).
        if (activeRoom.current) void dismissNotificationsForRoom(activeRoom.current);
      }
      appState.current = next;
    });
    return () => sub.remove();
  }, []);

  // Opening a chat clears its notifications, so a read conversation doesn't leave stale
  // banners the user has to dismiss by hand (both platforms).
  useEffect(() => {
    if (activeRoomId) void dismissNotificationsForRoom(activeRoomId);
  }, [activeRoomId]);

  // Permission → Android channel → APNs pusher, once on mount.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const perm = await Notifications.getPermissionsAsync();
      let granted = perm.granted;
      if (!granted && perm.canAskAgain) {
        const req = await Notifications.requestPermissionsAsync({
          ios: { allowAlert: true, allowBadge: true, allowSound: true },
        });
        granted = req.granted;
      }
      if (cancelled || !granted) return;

      // Register the long-press actions (Reply + mute durations) once permission is granted.
      // Both platforms map this category to the notification's action buttons.
      try {
        await Notifications.setNotificationCategoryAsync(MESSAGE_CATEGORY, messageCategoryActions);
      } catch {
        /* best-effort; notifications still show without actions */
      }

      if (Platform.OS === 'android') {
        await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
          name: 'Messages',
          importance: Notifications.AndroidImportance.HIGH,
          sound: NOTIFICATION_SOUND,
        });
        await Notifications.setNotificationChannelAsync(ANDROID_MENTION_CHANNEL_ID, {
          name: 'Mentions',
          importance: Notifications.AndroidImportance.HIGH,
          sound: MENTION_SOUND,
        });
        // Android's killed-app notification path (the iOS NSE equivalent). Registered
        // only on Android so it never double-fires alongside the iOS NSE.
        await registerPushBackgroundTask();
      }

      // Server push. No-op without a configured gateway. iOS registers an APNs pusher
      // (decrypted on-device by the NSE); Android registers an FCM pusher under a
      // distinct app_id so Sygnal routes it to the FCM pushkin. The pusher binds to
      // this native device (whose crypto decrypts the woken event); pushkey stays the
      // raw token — native applies any transport-specific encoding.
      if (PUSH_GATEWAY_URL || PUSH_GATEWAY_URL_ANDROID) {
        // Retried, not fire-and-forget: both calls below hit the network at app start, and
        // a single slow start used to leave the device with NO pusher — the homeserver
        // then never pushes to it and the user gets silence for the whole session. The
        // outcome is recorded either way so Diagnostics can say whether this device is
        // even registered for push.
        const result = await withRetry(async () => {
          const token = await Notifications.getDevicePushTokenAsync();
          const reg = token ? pusherForToken(token.type, String(token.data)) : null;
          if (!reg) throw new Error('no device push token');
          const gatewayUrl = gatewayUrlForPlatform(
            reg.platform,
            PUSH_GATEWAY_URL,
            PUSH_GATEWAY_URL_ANDROID,
          );
          if (!gatewayUrl) throw new Error('no gateway url for platform');
          if (cancelled) return false;
          await bridge.call('setPushGateway', {
            pushkey: reg.pushkey,
            appId: reg.appId,
            url: gatewayUrl,
            sound: NOTIFICATION_SOUND,
            platform: reg.platform,
          });
          return true;
        });
        if (!cancelled) {
          await recordPusherStatus({
            at: Date.now(),
            ok: result.ok,
            attempts: result.attempts,
            reason: result.reason,
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [bridge]);

  // Present a rich local notification for a genuinely-new incoming message.
  useEffect(() => {
    return bridge.on('notify', (data) => {
      const p = data as NotifyPayload;
      if (!p?.roomId || !p?.eventId) return;
      if (
        !shouldNotify({
          appState: appState.current,
          activeRoomId: activeRoom.current,
          roomId: p.roomId,
          mine: p.mine,
          muted: isRoomMuted(p.roomId),
        })
      ) {
        return;
      }
      const content = notificationContent(p);
      // The standard expo-notifications banner — used on Android, and on iOS whenever there's
      // no avatar to attach. `local: true` marks it as our rich in-app notification so the
      // foreground handler shows it (and suppresses the generic server push instead).
      const scheduleExpo = () =>
        Notifications.scheduleNotificationAsync({
          identifier: p.eventId, // dedupe if the same event notifies twice
          content: {
            title: content.title,
            body: content.body,
            sound: CUSTOM_SOUND_BUNDLED ? content.sound : 'default',
            data: { ...content.data, local: true },
            categoryIdentifier: MESSAGE_CATEGORY, // Reply + mute long-press actions
          },
          // Android routes the custom sound/importance through the channel (mentions use
          // their own); iOS shows immediately with the payload sound.
          trigger:
            Platform.OS === 'android'
              ? {
                  type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
                  seconds: 1,
                  channelId: content.data.mentioned ? ANDROID_MENTION_CHANNEL_ID : ANDROID_CHANNEL_ID,
                }
              : null,
        });

      // iOS: present as a communication notification so the sender's pic (DM) / group image
      // (group) is the icon. Resolve the avatar mxc → base64 and hand it to the native
      // presenter; fall back to the plain banner if there's no avatar or the native call fails.
      if (Platform.OS === 'ios' && p.avatarUrl) {
        void (async () => {
          try {
            const dataUri = await resolveAvatarUri(bridge, p.avatarUrl);
            const avatarBase64 = dataUri && dataUri.includes(',') ? dataUri.split(',')[1] : '';
            if (avatarBase64) {
              await bridge.call('presentCommNotification', {
                eventId: p.eventId,
                title: content.title,
                body: content.body,
                sound: CUSTOM_SOUND_BUNDLED ? content.sound : '',
                avatarBase64,
                senderId: p.senderId,
                senderName: p.senderName,
                isDm: p.isDm,
                roomName: p.roomName,
                roomId: p.roomId,
                category: MESSAGE_CATEGORY, // Reply + mute long-press actions
              });
              return;
            }
          } catch {
            /* fall through to the plain banner */
          }
          void scheduleExpo();
        })();
        return;
      }
      void scheduleExpo();
    });
  }, [bridge]);

  // Handle a notification response: a Reply action sends inline, a Mute action mutes the
  // chat, and a plain tap opens the room. This fires while the app is alive or backgrounded;
  // when the app is KILLED the native handlers take over (they act only when this JS runtime
  // — and thus the client slot — isn't up), so the two never double-handle the same tap.
  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener((resp) => {
      const action = parseNotificationAction(resp);
      if (action.kind === 'reply') {
        // Fire-and-forget; the room needn't be open. Failure is swallowed — the message
        // just doesn't send (the user can open the chat and retry).
        void bridge.call('sendMessage', { roomId: action.roomId, text: action.text }).catch(() => {});
        return;
      }
      if (action.kind === 'mute') {
        void muteRoom(action.roomId, action.duration).catch(() => {});
        return;
      }
      // Plain tap → open the room.
      const data = resp.notification.request.content.data as { roomId?: string; roomName?: string };
      const roomId = action.roomId ?? data?.roomId;
      if (roomId && navigationRef.isReady()) {
        // Nested navigation to the Chat screen under the root's 'Main' screen. Cast
        // because the container ref is typed to the root param list only.
        (navigationRef.navigate as any)('Main', {
          screen: 'Chat',
          params: { roomId, roomName: data?.roomName ?? '' },
        });
      }
    });
    return () => sub.remove();
  }, [bridge]);
}

/** Null-rendering host that runs the notifications hook inside the signed-in tree. */
export function MessageNotifications() {
  const { bridge, activeRoomId } = useApp();
  useMessageNotifications(bridge, activeRoomId);
  return null;
}
