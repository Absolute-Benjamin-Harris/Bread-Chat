import { RoomSnapshot } from './types';

// Ordering for the chat list. Pure + unit-tested so the "pinned float to the top"
// rule is validated in Node without a running client.
//
// Tiers, top to bottom:
//   1. Invites        — actionable, always surfaced first (matches prior behaviour)
//   2. Pinned chats   — the user chose to keep these at the top
//   3. Everything else
// Within a tier, most-recent activity first (by last message timestamp).
function rank(room: RoomSnapshot): number {
  if (room.membership === 'invite') return 0;
  if (room.pinned) return 1;
  return 2;
}

export function sortRooms(rooms: RoomSnapshot[]): RoomSnapshot[] {
  // Copy first: never mutate the caller's array (React state is frozen-ish).
  return [...rooms].sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    return (b.lastMessage?.ts ?? 0) - (a.lastMessage?.ts ?? 0);
  });
}
