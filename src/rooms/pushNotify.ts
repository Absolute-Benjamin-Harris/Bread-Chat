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
}

export interface PushNotification {
  title: string;
  body: string;
  mentioned: boolean;
  roomId?: string;
  roomName?: string;
}

// Build the notification title/body from a decrypt result, mirroring the iOS NSE
// (targets/nse/NotificationService.swift): a mention keeps its "X mentioned you" title, a
// group shows the room name with a "sender: body" line, a DM shows the sender as the title.
// Anything not cleanly decrypted falls back to the generic "New message".
export function notificationFromDecryptResult(res: DecryptResult): PushNotification {
  const body = (res.body ?? '').trim();
  const base = { roomId: res.roomId, roomName: res.roomName };
  if (!res.decrypted || !body) {
    return { title: 'Bread Chat', body: 'New message', mentioned: false, ...base };
  }
  const name = (res.senderName && res.senderName.trim()) || res.sender || 'Bread Chat';
  if (res.mentioned) {
    return { title: `${name} mentioned you`, body, mentioned: true, ...base };
  }
  const roomName = res.roomName?.trim();
  if (!res.isDm && roomName) {
    return { title: roomName, body: `${name}: ${body}`, mentioned: false, ...base };
  }
  return { title: name, body, mentioned: false, ...base };
}
