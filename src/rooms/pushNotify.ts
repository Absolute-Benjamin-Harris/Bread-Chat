// Pure helpers for the Android killed-app push path (pushBackgroundTask.ts). Kept free of
// native/expo imports so they're unit-testable in Node, mirroring pushkey.ts vs the hook.

// The FCM data payload the forwarder sends is { room_id, event_id, unread }. expo-notifications
// can wrap the received remote message at several depths before handing it to the background
// task, so pull the ids from whichever known location they surface in.
export function extractPushIds(data: unknown): { roomId?: string; eventId?: string } {
  const d = data as any;
  const candidates = [
    d,
    d?.data,
    d?.notification,
    d?.notification?.data,
    d?.notification?.request?.content?.data,
    d?.notification?.request?.trigger?.remoteMessage?.data,
    d?.notification?.request?.trigger?.payload,
  ];
  for (const c of candidates) {
    if (c && typeof c === 'object') {
      const roomId = c.room_id ?? c.roomId;
      const eventId = c.event_id ?? c.eventId;
      if (roomId || eventId) {
        return {
          roomId: typeof roomId === 'string' ? roomId : undefined,
          eventId: typeof eventId === 'string' ? eventId : undefined,
        };
      }
    }
  }
  return {};
}

// The shape decrypt_event returns (see lib.rs decrypt_event). All optional so a partial /
// failed decrypt still yields the generic fallback.
export interface DecryptResult {
  decrypted?: boolean;
  body?: string;
  sender?: string;
  senderName?: string;
  isDm?: boolean;
  roomName?: string;
  mentioned?: boolean;
  roomId?: string;
  isEvent?: boolean; // a chat-event announcement → "<sender> invited you to <event>"
  eventName?: string;
  isBoard?: boolean; // a board announcement → "<sender> posted a board: <title>"
  boardTitle?: string;
  isBoardPost?: boolean; // a board comment → "<sender> posted on <title>"
  boardPostTitle?: string;
  // Why the core couldn't decrypt (set only when `decrypted` is false) — recorded in the
  // push diagnostics trail so a generic notification's cause is visible.
  reason?: string;
  // Local file the core wrote for this room's notification image (sender's pic for a DM, the
  // room's for a group). Drives the Android avatar notification; absent → app icon.
  avatarPath?: string | null;
}

export interface PushNotification {
  title: string;
  body: string;
  mentioned: boolean;
  roomId?: string;
  roomName?: string;
  // Carried through so the Android presenter can show the avatar; see avatarNotification.ts.
  avatarPath?: string | null;
  senderName?: string;
  isGroup?: boolean;
}

// Build the notification title/body from a decrypt result, mirroring the iOS NSE
// (targets/nse/NotificationService.swift): a mention keeps its "X mentioned you" title, a
// group shows the room name with a "sender: body" line, a DM shows the sender as the title.
// Anything not cleanly decrypted falls back to the generic "New message".
export function notificationFromDecryptResult(res: DecryptResult): PushNotification {
  const body = (res.body ?? '').trim();
  const base = {
    roomId: res.roomId,
    roomName: res.roomName,
    avatarPath: res.avatarPath,
    senderName: (res.senderName && res.senderName.trim()) || res.sender || undefined,
    isGroup: res.isDm !== true,
  };
  if (!res.decrypted) {
    return { title: 'Bread Chat', body: 'New message', mentioned: false, ...base };
  }
  const name = (res.senderName && res.senderName.trim()) || res.sender || 'Bread Chat';
  // An event invite: titled by group name (group) / sender (DM), bodied "<sender> invited…".
  if (res.isEvent) {
    const eventName = (res.eventName ?? '').trim() || 'an event';
    const roomName = res.roomName?.trim();
    const title = !res.isDm && roomName ? roomName : name;
    return { title, body: `${name} invited you to ${eventName}`, mentioned: false, ...base };
  }
  // A board announcement: titled by group name (group) / sender (DM), bodied "<sender> posted…".
  if (res.isBoard) {
    const boardTitle = (res.boardTitle ?? '').trim() || 'a board';
    const roomName = res.roomName?.trim();
    const title = !res.isDm && roomName ? roomName : name;
    return { title, body: `${name} posted a board: ${boardTitle}`, mentioned: false, ...base };
  }
  // A board comment: titled by group name (group) / sender (DM), bodied "<sender> posted on…".
  if (res.isBoardPost) {
    const boardTitle = (res.boardPostTitle ?? '').trim() || 'a board';
    const roomName = res.roomName?.trim();
    const title = !res.isDm && roomName ? roomName : name;
    return { title, body: `${name} posted on ${boardTitle}`, mentioned: false, ...base };
  }
  if (!body) {
    return { title: 'Bread Chat', body: 'New message', mentioned: false, ...base };
  }
  if (res.mentioned) {
    return { title: `${name} mentioned you`, body, mentioned: true, ...base };
  }
  const roomName = res.roomName?.trim();
  if (!res.isDm && roomName) {
    return { title: roomName, body: `${name}: ${body}`, mentioned: false, ...base };
  }
  return { title: name, body, mentioned: false, ...base };
}
