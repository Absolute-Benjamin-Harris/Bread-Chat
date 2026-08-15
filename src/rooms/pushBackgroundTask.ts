import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';
import { nativeBridge } from '../bridge/nativeMatrix';
import { loadNativeSession } from '../bridge/nativeSession';
import { MENTION_SOUND, NOTIFICATION_SOUND } from './notifications';
import {
  DecryptResult,
  PushNotification,
  extractPushIds,
  notificationFromDecryptResult,
} from './pushNotify';
import { MESSAGE_CATEGORY, parseTaskAction } from './notificationActions';
import { muteUntil } from './mute';

// Android's equivalent of the iOS Notification Service Extension. expo-notifications invokes
// this task when an FCM push arrives even if the app is KILLED, so it's defined at module
// load (imported from the entry point) to register in the headless process the push spins up.
// It does NOT add a rival FirebaseMessagingService, so the FCM-token flow expo-notifications
// owns is untouched.
//
// It reads {room_id, event_id} from the event_id_only push, decrypts that one event on-device
// via the shared Rust core (bridge.call('decryptEvent', …) — the exact path the iOS NSE uses),
// and posts a notification with the real sender + preview. Any failure falls back to a generic
// "New message" (never leaks state, never crashes the headless task).
export const PUSH_BACKGROUND_TASK = 'breadchat-push-background';
const ANDROID_CHANNEL_ID = 'messages';
const ANDROID_MENTION_CHANNEL_ID = 'mentions';

TaskManager.defineTask(PUSH_BACKGROUND_TASK, async ({ data, error }) => {
  if (error) return;
  try {
    // A Reply / Mute action response, routed here by expo when the app isn't foregrounded
    // (Android's equivalent of the iOS notification delegate). Handle it headlessly and never
    // present a notification for it. The app-alive/backgrounded case is handled by the RN
    // response listener instead — we defer to it via hasActiveSession to avoid double-handling.
    const action = parseTaskAction(data);
    if (action) {
      await handleActionResponse(action);
      return;
    }
    if (Platform.OS === 'android') await ensureChannels();
    let note = notificationFromDecryptResult({ decrypted: false });
    const { roomId, eventId } = extractPushIds(data);
    if (roomId) {
      const decrypted = await decryptForNotification(roomId, eventId);
      if (decrypted) note = notificationFromDecryptResult({ ...decrypted, roomId });
    }
    await present(note, eventId);
  } catch {
    try {
      await present(notificationFromDecryptResult({ decrypted: false }));
    } catch {
      /* give up quietly */
    }
  }
});

// Send a reply / apply a mute from a killed-app notification action, headlessly. Uses the
// *_ext core fns (they resolve-or-build a client) with the persisted session + shared store
// path, since no live client may be loaded. Defers when a live session IS loaded (app
// backgrounded but alive) so the RN listener — which also fires then — is the sole handler.
type Action =
  | { kind: 'reply'; roomId: string; text: string }
  | { kind: 'mute'; roomId: string; duration: '1h' | '8h' | 'always' };

async function handleActionResponse(action: Action): Promise<void> {
  const bridge = nativeBridge();
  // If the check fails the core likely isn't ready (a send would fail too); skip rather than
  // risk a double-send when the app is merely backgrounded.
  let active = true;
  try {
    active = (await bridge.call<{ active: boolean }>('hasActiveSession')).active;
  } catch {
    return;
  }
  if (active) return;

  const session = await loadNativeSession();
  if (!session) return;
  const { path } = await bridge.call<{ path: string }>('appGroupStorePath');
  const base = {
    baseUrl: session.baseUrl,
    userId: session.userId,
    deviceId: session.deviceId,
    accessToken: session.accessToken,
    storePath: path,
  };
  if (action.kind === 'reply') {
    await bridge.call('sendMessageExt', { ...base, roomId: action.roomId, body: action.text });
    return;
  }
  await bridge.call('setRoomMutedExt', { ...base, roomId: action.roomId, muted: true });
  const until = muteUntil(action.duration, Date.now());
  await bridge.call('recordPendingMute', { storePath: path, roomId: action.roomId, untilMs: until ?? 0 });
}

async function decryptForNotification(
  roomId: string,
  eventId: string | undefined,
): Promise<DecryptResult | null> {
  const session = await loadNativeSession();
  if (!session) return null;
  const bridge = nativeBridge();
  const { path } = await bridge.call<{ path: string }>('appGroupStorePath');
  return bridge.call<DecryptResult>('decryptEvent', {
    baseUrl: session.baseUrl,
    userId: session.userId,
    deviceId: session.deviceId,
    accessToken: session.accessToken,
    storePath: path,
    roomId,
    eventId: eventId ?? '',
  });
}

async function present(note: PushNotification, eventId?: string): Promise<void> {
  await Notifications.scheduleNotificationAsync({
    identifier: eventId,
    content: {
      title: note.title,
      body: note.body,
      data: { roomId: note.roomId, roomName: note.roomName },
      categoryIdentifier: MESSAGE_CATEGORY, // Reply + mute long-press actions
    },
    // Android routes the sound/importance through the channel (mentions get their own);
    // a 1s trigger hands the notification to the OS so it fires even if the headless
    // process is torn down. iOS shows immediately.
    trigger:
      Platform.OS === 'android'
        ? {
            type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
            seconds: 1,
            channelId: note.mentioned ? ANDROID_MENTION_CHANNEL_ID : ANDROID_CHANNEL_ID,
          }
        : null,
  });
}

// Create the channels idempotently: on a cold killed-app start the signed-in tree that
// normally creates them (useMessageNotifications) hasn't run.
async function ensureChannels(): Promise<void> {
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
}

// Register the task with expo-notifications so incoming pushes invoke it. Safe to call on
// every app start (registration is idempotent).
export async function registerPushBackgroundTask(): Promise<void> {
  try {
    await Notifications.registerTaskAsync(PUSH_BACKGROUND_TASK);
  } catch {
    /* best-effort — local/foreground notifications still work without the background task */
  }
}
