import { RoomSnapshot } from './types';
import { roomTitleWithNickname } from './nicknames';
import { isDmRoom } from './directMessages';

// A lightweight "who's around" status for the Chats screen, derived from activity
// recency (NOT real Matrix presence). "Last active" is the most recent of the
// counterpart's last message AND their last read receipt — so reading counts too, and
// it still works when I sent the last message. Buckets, by minutes since that:
//   active  <15m   → green
//   recent  15–45m → yellow
//   idle    45–60m → grey dot
//   away    60m+ or unknown → grey circle with a cross
export type PresenceStatus = 'active' | 'recent' | 'idle' | 'away';

const ACTIVE_MAX_MIN = 15;
const RECENT_MAX_MIN = 45;
const IDLE_MAX_MIN = 60;

export function presenceStatus(theirLastTs: number | null, now: number): PresenceStatus {
  if (theirLastTs == null) return 'away';
  const mins = (now - theirLastTs) / 60_000;
  if (mins < ACTIVE_MAX_MIN) return 'active';
  if (mins < RECENT_MAX_MIN) return 'recent';
  if (mins < IDLE_MAX_MIN) return 'idle';
  return 'away';
}

export type OnlineEntry = {
  roomId: string;
  userId: string;
  name: string;
  avatarMxc: string | null;
  status: PresenceStatus;
  lastTs: number | null;
};

const STATUS_ORDER: Record<PresenceStatus, number> = { active: 0, recent: 1, idle: 2, away: 3 };

// The direct-message counterparts to show in the Online-now row, each with a status.
// Only 1:1 joined DMs count (by is_direct, so a 2-person GROUP is excluded; groups +
// invites are skipped). The status reflects when THAT person last messaged — which we
// only know when their message is the room's latest one; if you sent last, their recency
// is unknown → 'away'. Sorted most-active first, then most-recent message.
export function onlineNowEntries(rooms: RoomSnapshot[], now: number): OnlineEntry[] {
  const entries: OnlineEntry[] = [];
  for (const room of rooms) {
    if (room.membership === 'invite') continue;
    if (!isDmRoom(room) || room.otherMembers.length !== 1) continue; // DMs only
    const userId = room.otherMembers[0];
    // Their last activity = the later of their last message and their last read receipt.
    const messageTs =
      room.lastMessage && room.lastMessage.sender === userId ? room.lastMessage.ts : null;
    const receiptTs = room.receipts?.[userId] ?? null;
    const lastTs =
      messageTs == null ? receiptTs : receiptTs == null ? messageTs : Math.max(messageTs, receiptTs);
    entries.push({
      roomId: room.roomId,
      userId,
      name: roomTitleWithNickname(room, room.nicknames),
      avatarMxc: room.avatars[userId] ?? null,
      status: presenceStatus(lastTs, now),
      lastTs,
    });
  }
  entries.sort((a, b) => {
    const byStatus = STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
    if (byStatus !== 0) return byStatus;
    return (b.lastTs ?? 0) - (a.lastTs ?? 0);
  });
  return entries;
}
