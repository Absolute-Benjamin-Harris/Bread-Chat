// Pure logic for local message notifications. Kept free of expo-notifications /
// react-native so it unit-tests in Node. The hook (useMessageNotifications) wires
// these to the real notification API and the bridge's 'notify' event.
//
// Two tiers (see the WebView-crypto constraint): while the app is alive it can
// decrypt, so we fire a RICH local notification from here. When it's backgrounded
// or force-quit a generic server push handles it instead — so `shouldNotify` only
// fires while the app is foreground-active, avoiding a double with that push.

/** The bundled custom sound (assets/message.wav via the expo-notifications plugin).
 *  Referenced by base filename on both platforms. */
export const NOTIFICATION_SOUND = 'message.wav';

/** A distinct sound for when you're @-mentioned (assets/mention.wav). */
export const MENTION_SOUND = 'mention.wav';

/** Longest preview body we put in a notification before ellipsising. */
export const PREVIEW_MAX_LEN = 140;

/** The decrypted, notifiable message the webhost emits over the 'notify' event. */
export interface NotifyPayload {
  roomId: string;
  eventId: string;
  roomName: string; // room title as the webhost derived it (counterpart name for a DM)
  senderId: string;
  senderName: string; // resolved display name (member name → localpart fallback)
  msgtype: string; // 'm.text' | 'm.image' | 'm.video' | 'm.notice' | ...
  mimetype?: string; // present for m.image, so we can tell a GIF from a photo
  body: string; // decrypted text body ('' for media)
  isDm: boolean;
  mine: boolean;
  mentioned?: boolean; // I'm intentionally @-mentioned (directly or via @room / a sub-group)
}

/** App foreground state, mirroring react-native's AppStateStatus values we care about. */
export type AppActivity = 'active' | 'background' | 'inactive';

/** A short human preview of a message for the notification body. */
export function previewForMessage(msg: {
  msgtype: string;
  body: string;
  mimetype?: string;
}): string {
  switch (msg.msgtype) {
    case 'm.image':
      return msg.mimetype === 'image/gif' ? 'GIF' : '📷 Photo';
    case 'm.video':
      return '🎬 Video';
    case 'm.audio':
      return '🎤 Audio';
    case 'm.file':
      return '📎 File';
    default: {
      const body = msg.body.trim().replace(/\s+/g, ' ');
      if (!body) return 'New message';
      return body.length > PREVIEW_MAX_LEN ? body.slice(0, PREVIEW_MAX_LEN - 1) + '…' : body;
    }
  }
}

/**
 * Whether to fire a rich local notification for an incoming message.
 * - never for my own messages
 * - never for a room the user has muted
 * - only while the app is foreground-active (backgrounded/killed → server push)
 * - never for the room the user is currently viewing
 */
export function shouldNotify(args: {
  appState: AppActivity;
  activeRoomId: string | null;
  roomId: string;
  mine: boolean;
  muted?: boolean;
}): boolean {
  if (args.mine) return false;
  if (args.muted) return false;
  if (args.appState !== 'active') return false;
  if (args.activeRoomId === args.roomId) return false;
  return true;
}

/** Build the notification title/body/sound for a payload. A DM shows just the
 *  sender as the title; a group shows the room name with a "Sender:" body prefix. */
export function notificationContent(p: NotifyPayload): {
  title: string;
  body: string;
  sound: string;
  data: { roomId: string; roomName: string; mentioned: boolean };
} {
  const preview = previewForMessage({ msgtype: p.msgtype, body: p.body, mimetype: p.mimetype });
  // An @-mention gets a distinct title ("X mentioned you") + the mention sound so it
  // stands out from an ordinary message. In a group we still show the sender's preview.
  if (p.mentioned) {
    const title = p.isDm ? `${p.senderName} mentioned you` : `${p.senderName} mentioned you in ${p.roomName || 'a chat'}`;
    return {
      title,
      body: preview,
      sound: MENTION_SOUND,
      data: { roomId: p.roomId, roomName: p.roomName, mentioned: true },
    };
  }
  const title = p.isDm ? p.senderName : p.roomName || p.senderName;
  const body = p.isDm ? preview : `${p.senderName}: ${preview}`;
  return {
    title,
    body,
    sound: NOTIFICATION_SOUND,
    data: { roomId: p.roomId, roomName: p.roomName, mentioned: false },
  };
}
