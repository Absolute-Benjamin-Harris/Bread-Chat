// Pure helpers that turn the joined-room list into extra people-picker inputs:
// a global "nickname per user" map (so picker rows read by the nickname you gave
// someone), and the list of group chats to surface as tappable results. No React /
// no network — unit-tested alongside the other DM logic.

import { RoomSnapshot } from './types';
import { roomTitleWithNickname } from './nicknames';

/** A group chat shown as a tappable row in the new-chat picker. */
export interface GroupPickerItem {
  roomId: string;
  title: string;
  avatarUrl: string | null;
  memberCount: number; // including me
}

const otherCount = (r: RoomSnapshot): number => r.otherMembers?.length ?? 0;
const isGroup = (r: RoomSnapshot): boolean => otherCount(r) > 1;

/**
 * A single nickname per user, gathered from every room's per-room nicknames. A 1:1
 * DM nickname (the name you gave that person in your chat with them) wins over a
 * group nickname, so we apply group rooms first and DMs last.
 */
export function globalNicknames(rooms: RoomSnapshot[]): Record<string, string> {
  const out: Record<string, string> = {};
  const apply = (room: RoomSnapshot) => {
    for (const [userId, nick] of Object.entries(room.nicknames ?? {})) {
      const n = nick?.trim();
      if (n) out[userId] = n;
    }
  };
  rooms.filter(isGroup).forEach(apply);
  rooms.filter((r) => otherCount(r) === 1).forEach(apply);
  return out;
}

/** Joined group chats as picker items, titled the same way the chat list titles them. */
export function groupChatItems(rooms: RoomSnapshot[]): GroupPickerItem[] {
  return rooms
    .filter((r) => isGroup(r) && r.membership === 'join')
    .map((r) => ({
      roomId: r.roomId,
      title: roomTitleWithNickname(r, r.nicknames),
      avatarUrl: r.roomAvatar,
      memberCount: otherCount(r) + 1,
    }));
}

/** Case-insensitive filter for group results: term matches the group's title. */
export function filterGroupsByTerm(items: GroupPickerItem[], term: string): GroupPickerItem[] {
  const t = term.trim().toLowerCase();
  if (!t) return items;
  return items.filter((g) => g.title.toLowerCase().includes(t));
}
