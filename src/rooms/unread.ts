import { RoomSnapshot } from './types';

/**
 * Whether a chat is unread. `unread` is computed host-side from read receipts
 * (the last message is from someone else and we have no receipt at/after it), so
 * it clears when we open the chat. Invites don't count as unread. Pure so the
 * badge/count logic stays unit-tested.
 */
export function isUnread(room: RoomSnapshot): boolean {
  return room.membership === 'join' && room.unread;
}

/** How many chats are unread. */
export function unreadChatCount(rooms: RoomSnapshot[]): number {
  return rooms.reduce((n, r) => (isUnread(r) ? n + 1 : n), 0);
}

// "Many" unread messages: the count at/above which opening a chat offers a
// jump-to-unread button (below this the first unread is likely already on screen).
export const UNREAD_JUMP_MIN = 5;

/** Whether to offer the jump-to-unread button for this many unread messages. */
export function shouldShowJumpToUnread(count: number, min = UNREAD_JUMP_MIN): boolean {
  return count >= min;
}
