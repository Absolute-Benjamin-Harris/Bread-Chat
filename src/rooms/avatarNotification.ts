// Decide whether a message notification can be presented natively with the sender's avatar.
//
// expo-notifications cannot show a per-notification avatar on Android — its builder reads
// `largeIcon` from manifest meta-data only and never uses MessagingStyle — so the native
// module posts those itself (MessageNotifications.kt). That path owns its own tap and
// Reply/Mute intents, so we only take it when it can actually work; otherwise the caller
// falls back to the ordinary expo notification and nothing about today's behaviour changes.
//
// Pure + dependency-injected so the decision and payload are unit-testable in Node.

export interface AvatarNotificationInput {
  roomId?: string;
  title: string;
  body: string;
  senderName?: string;
  /** Local file the Rust core wrote (decrypt_event's `avatarPath`). */
  avatarPath?: string | null;
  isGroup?: boolean;
  mentioned?: boolean;
}

export interface NativePresentParams {
  roomId: string;
  title: string;
  body: string;
  senderName: string;
  avatarPath: string;
  isGroup: boolean;
  mentioned: boolean;
}

/**
 * The params for `presentMessageNotification`, or null when the native path can't be used —
 * no room to open, or no avatar file, which is exactly the case the native path exists for.
 */
export function nativePresentParams(input: AvatarNotificationInput): NativePresentParams | null {
  const roomId = input.roomId?.trim();
  const avatarPath = input.avatarPath?.trim();
  if (!roomId || !avatarPath) return null;
  return {
    roomId,
    title: input.title,
    body: input.body,
    senderName: (input.senderName ?? '').trim() || input.title,
    avatarPath,
    isGroup: input.isGroup === true,
    mentioned: input.mentioned === true,
  };
}

export interface PresentBridge {
  call(method: string, params?: unknown): Promise<unknown>;
}

/**
 * Try the native avatar notification. Returns true only when it was actually posted, so a
 * false (missing avatar, denied permission, older core without the RPC) always sends the
 * caller down the expo fallback rather than leaving the user with no notification at all.
 */
export async function presentWithAvatar(
  bridge: PresentBridge,
  input: AvatarNotificationInput,
): Promise<boolean> {
  const params = nativePresentParams(input);
  if (!params) return false;
  try {
    const res = (await bridge.call('presentMessageNotification', params)) as {
      presented?: boolean;
    };
    return res?.presented === true;
  } catch {
    return false;
  }
}
