// Nicknames are shared per-room labels (see the host's app.breadchat.nickname
// event). This is the pure display helper both the chat and group-info screens use.

import { displayNameForUser, roomTitle, type RoomTitleInput } from './directMessages';

/** Name to show for a user: their room nickname if set, else the title-cased account name. */
export function displayNameWithNickname(nickname: string | undefined, userId: string): string {
  const n = nickname?.trim();
  return n || displayNameForUser({ userId, displayName: null });
}

// The title for a room, preferring the counterpart's nickname on a 1:1 DM so the chat
// list + header read as the person's nickname. Groups (and DMs without a nickname) fall
// back to the usual derived/custom title.
export function roomTitleWithNickname(
  room: RoomTitleInput,
  nicknames: Record<string, string> | undefined,
): string {
  const others = room.otherMembers ?? [];
  if (others.length === 1) {
    const nick = nicknames?.[others[0]]?.trim();
    if (nick) return nick;
  }
  return roomTitle(room);
}
