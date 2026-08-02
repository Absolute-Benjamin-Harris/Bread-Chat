import { isUnread, shouldShowJumpToUnread, UNREAD_JUMP_MIN, unreadChatCount } from './unread';
import { RoomSnapshot } from './types';

function room(over: Partial<RoomSnapshot>): RoomSnapshot {
  return {
    roomId: '!r',
    name: '',
    nameIsAuto: false,
    encrypted: true,
    membership: 'join',
    lastMessage: null,
    unread: false,
    pinned: false,
    otherMembers: [],
    avatars: {},
    roomAvatar: null,
    ...over,
  };
}

describe('isUnread', () => {
  it('is true for a joined room flagged unread', () => {
    expect(isUnread(room({ unread: true }))).toBe(true);
  });
  it('is false when read, or for invites even if flagged', () => {
    expect(isUnread(room({ unread: false }))).toBe(false);
    expect(isUnread(room({ membership: 'invite', unread: true }))).toBe(false);
  });
});

describe('unreadChatCount', () => {
  it('counts joined unread chats only', () => {
    const rooms = [
      room({ roomId: '!a', unread: true }),
      room({ roomId: '!b', unread: false }),
      room({ roomId: '!c', unread: true }),
      room({ roomId: '!d', membership: 'invite', unread: true }),
    ];
    expect(unreadChatCount(rooms)).toBe(2);
  });
});

describe('shouldShowJumpToUnread', () => {
  it('shows only once there are "many" unread (at/above the threshold)', () => {
    expect(shouldShowJumpToUnread(UNREAD_JUMP_MIN)).toBe(true);
    expect(shouldShowJumpToUnread(UNREAD_JUMP_MIN - 1)).toBe(false);
    expect(shouldShowJumpToUnread(0)).toBe(false);
  });
  it('honours a custom threshold', () => {
    expect(shouldShowJumpToUnread(3, 3)).toBe(true);
    expect(shouldShowJumpToUnread(2, 3)).toBe(false);
  });
});
