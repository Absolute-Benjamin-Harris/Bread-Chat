// Interactive notification actions: long-press a message notification to Reply (inline
// text) or Mute the chat (1h / 8h / always — the same increments as the chat-info menu).
//
// The category + its actions are registered once (useMessageNotifications) and stamped
// onto every notification path (local, iOS NSE, Android background task). A response is
// handled RN-side when the app is alive/backgrounded (the expo listener fires); when the
// app is killed the native handlers take over (they detect the empty client slot). This
// module is the pure glue — the action list, id encoding, and response parsing — so it
// unit-tests in Node.

import type { NotificationAction, NotificationResponse } from 'expo-notifications';
import { MUTE_OPTIONS, MuteDuration } from './mute';

/** The single category all message notifications use. */
export const MESSAGE_CATEGORY = 'breadchat.message';

export const REPLY_ACTION = 'reply';
const MUTE_PREFIX = 'mute:';

/** Action id for a mute duration, e.g. 'mute:1h'. */
export function muteActionId(duration: MuteDuration): string {
  return `${MUTE_PREFIX}${duration}`;
}

/**
 * The actions shown when a message notification is long-pressed: Reply (text input) then
 * the mute durations. `opensAppToForeground: false` keeps them inline — the app isn't
 * brought forward — so a locked-phone reply/mute doesn't yank you into the app.
 */
export const messageCategoryActions: NotificationAction[] = [
  {
    identifier: REPLY_ACTION,
    buttonTitle: 'Reply',
    textInput: { submitButtonTitle: 'Send', placeholder: 'Message' },
    options: { opensAppToForeground: false },
  },
  ...MUTE_OPTIONS.map((o) => ({
    identifier: muteActionId(o.duration),
    buttonTitle: o.label,
    options: { opensAppToForeground: false },
  })),
];

/**
 * The room a notification belongs to. Our local notifications tag `data.roomId`; server
 * pushes carry `room_id` on `content.data` (Android FCM) or, on iOS, only on
 * `trigger.payload` (expo fills remote `content.data` from `userInfo["body"]`, which our
 * Sygnal pushes don't use). Mirrors the same fix as notification dismissal.
 */
export function roomIdOfNotification(notification: {
  request: { content: { data?: unknown }; trigger?: unknown };
}): string | null {
  const fromData = pickRoomId(notification.request.content.data);
  if (fromData) return fromData;
  const trigger = notification.request.trigger;
  const payload =
    trigger && typeof trigger === 'object' ? (trigger as { payload?: unknown }).payload : undefined;
  return pickRoomId(payload);
}

function pickRoomId(src: unknown): string | null {
  const d = (src ?? {}) as { roomId?: unknown; room_id?: unknown };
  if (typeof d.roomId === 'string') return d.roomId;
  if (typeof d.room_id === 'string') return d.room_id;
  return null;
}

export type ParsedNotificationAction =
  | { kind: 'reply'; roomId: string; text: string }
  | { kind: 'mute'; roomId: string; duration: MuteDuration }
  // The plain tap (or an action we don't own) — the caller opens the room instead.
  | { kind: 'open'; roomId: string | null };

/**
 * Interpret a notification response into an action to run. Reply requires non-empty text;
 * a mute id decodes to its duration. Anything else (a plain tap, an unknown id) is 'open'.
 */
export function parseNotificationAction(resp: NotificationResponse): ParsedNotificationAction {
  const roomId = roomIdOfNotification(resp.notification);
  const id = resp.actionIdentifier;

  if (id === REPLY_ACTION) {
    const text = (resp.userText ?? '').trim();
    if (roomId && text) return { kind: 'reply', roomId, text };
    return { kind: 'open', roomId };
  }

  if (id.startsWith(MUTE_PREFIX) && roomId) {
    const duration = id.slice(MUTE_PREFIX.length);
    if (duration === '1h' || duration === '8h' || duration === 'always') {
      return { kind: 'mute', roomId, duration };
    }
  }

  return { kind: 'open', roomId };
}

/**
 * Parse the Android headless-task payload for a notification-action response into a Reply or
 * Mute to run, or null if it isn't one of our actions. When the app isn't foregrounded, expo
 * routes a custom action button (not the default tap) to the background task as
 * `{ actionIdentifier, userText?, notification }`, where `notification` has the same
 * `{ request: { content: { data }, trigger } }` shape the response object carries — so we shape
 * it back into a response and reuse `parseNotificationAction`. Used for the killed-app path
 * (see pushBackgroundTask); the app-alive case is handled by the RN response listener.
 */
export function parseTaskAction(
  data: unknown,
):
  | { kind: 'reply'; roomId: string; text: string }
  | { kind: 'mute'; roomId: string; duration: MuteDuration }
  | null {
  const d = (data ?? {}) as { actionIdentifier?: unknown; userText?: unknown; notification?: unknown };
  if (typeof d.actionIdentifier !== 'string') return null;
  const notification = d.notification as { request?: unknown } | undefined;
  if (!notification || typeof notification !== 'object' || !('request' in notification)) return null;
  const parsed = parseNotificationAction({
    actionIdentifier: d.actionIdentifier,
    userText: typeof d.userText === 'string' ? d.userText : undefined,
    notification,
  } as unknown as NotificationResponse);
  return parsed.kind === 'open' ? null : parsed;
}
