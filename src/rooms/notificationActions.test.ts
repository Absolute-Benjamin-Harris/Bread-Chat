import type { NotificationResponse } from 'expo-notifications';
import {
  MESSAGE_CATEGORY,
  messageCategoryActions,
  muteActionId,
  parseNotificationAction,
  parseTaskAction,
  REPLY_ACTION,
  roomIdOfNotification,
} from './notificationActions';

const resp = (
  actionIdentifier: string,
  data: unknown,
  extra: Partial<NotificationResponse> = {},
  trigger: unknown = null,
): NotificationResponse =>
  ({
    actionIdentifier,
    notification: { request: { content: { data }, trigger } },
    ...extra,
  }) as unknown as NotificationResponse;

describe('messageCategoryActions', () => {
  it('is Reply (text input) followed by the three mute durations', () => {
    expect(messageCategoryActions.map((a) => a.identifier)).toEqual([
      REPLY_ACTION,
      'mute:1h',
      'mute:8h',
      'mute:always',
    ]);
    expect(messageCategoryActions[0].textInput).toBeTruthy();
    // Inline — none of them foreground the app.
    expect(messageCategoryActions.every((a) => a.options?.opensAppToForeground === false)).toBe(true);
  });

  it('exposes a stable category id', () => {
    expect(MESSAGE_CATEGORY).toBe('breadchat.message');
  });
});

describe('roomIdOfNotification', () => {
  it('reads a local notification’s data.roomId', () => {
    expect(roomIdOfNotification({ request: { content: { data: { roomId: '!x' } } } })).toBe('!x');
  });

  it('reads an Android push’s data.room_id', () => {
    expect(roomIdOfNotification({ request: { content: { data: { room_id: '!y' } } } })).toBe('!y');
  });

  it('reads an iOS push’s room_id from trigger.payload when data is empty', () => {
    expect(
      roomIdOfNotification({
        request: { content: { data: undefined }, trigger: { type: 'push', payload: { room_id: '!z' } } },
      }),
    ).toBe('!z');
  });

  it('returns null when no room id is present', () => {
    expect(roomIdOfNotification({ request: { content: {} } })).toBeNull();
  });
});

describe('parseNotificationAction', () => {
  it('parses a reply with trimmed text', () => {
    expect(parseNotificationAction(resp(REPLY_ACTION, { roomId: '!r' }, { userText: '  hi ' }))).toEqual({
      kind: 'reply',
      roomId: '!r',
      text: 'hi',
    });
  });

  it('falls back to open when reply text is empty', () => {
    expect(parseNotificationAction(resp(REPLY_ACTION, { roomId: '!r' }, { userText: '   ' }))).toEqual({
      kind: 'open',
      roomId: '!r',
    });
  });

  it('parses each mute duration', () => {
    for (const d of ['1h', '8h', 'always'] as const) {
      expect(parseNotificationAction(resp(muteActionId(d), { roomId: '!r' }))).toEqual({
        kind: 'mute',
        roomId: '!r',
        duration: d,
      });
    }
  });

  it('treats a plain tap (default action) as open', () => {
    // expo's DEFAULT_ACTION_IDENTIFIER — any non-reply, non-mute id.
    expect(parseNotificationAction(resp('expo.modules.notifications.actions.DEFAULT', { roomId: '!r' }))).toEqual(
      { kind: 'open', roomId: '!r' },
    );
  });

  it('parses a mute from an iOS push whose room_id is only on trigger.payload', () => {
    expect(
      parseNotificationAction(resp(muteActionId('8h'), undefined, {}, { type: 'push', payload: { room_id: '!p' } })),
    ).toEqual({ kind: 'mute', roomId: '!p', duration: '8h' });
  });

  it('ignores an unknown mute duration', () => {
    expect(parseNotificationAction(resp('mute:2h', { roomId: '!r' }))).toEqual({ kind: 'open', roomId: '!r' });
  });
});

describe('parseTaskAction (Android headless bundle)', () => {
  const bundle = (actionIdentifier: string, data: unknown, userText?: string) => ({
    actionIdentifier,
    ...(userText !== undefined ? { userText } : {}),
    notification: { request: { content: { data } } },
  });

  it('parses a reply from the task bundle', () => {
    expect(parseTaskAction(bundle(REPLY_ACTION, { room_id: '!r' }, 'yo'))).toEqual({
      kind: 'reply',
      roomId: '!r',
      text: 'yo',
    });
  });

  it('parses a mute from the task bundle', () => {
    expect(parseTaskAction(bundle(muteActionId('1h'), { room_id: '!r' }))).toEqual({
      kind: 'mute',
      roomId: '!r',
      duration: '1h',
    });
  });

  it('returns null for a default tap or a non-action payload', () => {
    expect(parseTaskAction(bundle('some.DEFAULT', { room_id: '!r' }))).toBeNull();
    // An incoming push (no actionIdentifier) must not be mistaken for an action.
    expect(parseTaskAction({ room_id: '!r', event_id: '$e' })).toBeNull();
    expect(parseTaskAction(undefined)).toBeNull();
  });

  it('returns null for an empty-text reply', () => {
    expect(parseTaskAction(bundle(REPLY_ACTION, { room_id: '!r' }, '   '))).toBeNull();
  });
});
