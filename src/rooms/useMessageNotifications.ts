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
  shouldNotify,
} from './notifications';
import { isRoomMuted, loadMutes, setMuteServerSync } from './muteStore';
import { gatewayUrlForPlatform, pusherForToken } from './pushkey';
import { registerPushBackgroundTask } from './pushBackgroundTask';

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
    void loadMutes();
    return () => setMuteServerSync(null);
  }, [bridge]);

  // Track foreground/background so shouldNotify only fires a local notification
  // while the app is active (backgrounded/killed → server push instead).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      const next = toActivity(s);
      // Coming back to the foreground, re-reconcile mutes so a timed mute that
      // elapsed while backgrounded is lifted (locally + on the server rule).
      if (next === 'active' && appState.current !== 'active') void loadMutes();
      appState.current = next;
    });
    return () => sub.remove();
  }, []);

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
        try {
          const token = await Notifications.getDevicePushTokenAsync();
          const reg = token ? pusherForToken(token.type, String(token.data)) : null;
          const gatewayUrl = reg
            ? gatewayUrlForPlatform(reg.platform, PUSH_GATEWAY_URL, PUSH_GATEWAY_URL_ANDROID)
            : undefined;
          if (!cancelled && reg && gatewayUrl) {
            await bridge.call('setPushGateway', {
              pushkey: reg.pushkey,
              appId: reg.appId,
              url: gatewayUrl,
              sound: NOTIFICATION_SOUND,
              platform: reg.platform,
            });
          }
        } catch {
          /* best-effort; local notifications still work without a pusher */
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
      void Notifications.scheduleNotificationAsync({
        identifier: p.eventId, // dedupe if the same event notifies twice
        // `local: true` marks this as our rich in-app notification so the foreground
        // handler shows it (and suppresses the generic server push instead).
        content: {
          title: content.title,
          body: content.body,
          sound: CUSTOM_SOUND_BUNDLED ? content.sound : 'default',
          data: { ...content.data, local: true },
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
    });
  }, [bridge]);

  // Tapping a notification opens the room.
  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener((resp) => {
      const data = resp.notification.request.content.data as { roomId?: string; roomName?: string };
      if (data?.roomId && navigationRef.isReady()) {
        // Nested navigation to the Chat screen under the root's 'Main' screen. Cast
        // because the container ref is typed to the root param list only.
        (navigationRef.navigate as any)('Main', {
          screen: 'Chat',
          params: { roomId: data.roomId, roomName: data.roomName ?? '' },
        });
      }
    });
    return () => sub.remove();
  }, []);
}

/** Null-rendering host that runs the notifications hook inside the signed-in tree. */
export function MessageNotifications() {
  const { bridge, activeRoomId } = useApp();
  useMessageNotifications(bridge, activeRoomId);
  return null;
}
