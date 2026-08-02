import { sortRooms } from './roomOrder';
import { RoomSnapshot } from './types';

function room(over: Partial<RoomSnapshot> & { roomId: string }): RoomSnapshot {
  return {
    name: '',
    nameIsAuto: false,
    encrypted: false,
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

const ts = (n: number) => ({ body: 'hi', sender: '@a:hs', ts: n });

describe('sortRooms', () => {
  it('floats pinned chats above unpinned ones', () => {
    const out = sortRooms([
      room({ roomId: '!old-unpinned', lastMessage: ts(1000) }),
      room({ roomId: '!pinned', pinned: true, lastMessage: ts(1) }),
    ]);
    expect(out.map((r) => r.roomId)).toEqual(['!pinned', '!old-unpinned']);
  });

  it('orders by recency within the pinned tier', () => {
    const out = sortRooms([
      room({ roomId: '!p-old', pinned: true, lastMessage: ts(5) }),
      room({ roomId: '!p-new', pinned: true, lastMessage: ts(50) }),
    ]);
    expect(out.map((r) => r.roomId)).toEqual(['!p-new', '!p-old']);
  });

  it('orders by recency within the unpinned tier', () => {
    const out = sortRooms([
      room({ roomId: '!u-old', lastMessage: ts(5) }),
      room({ roomId: '!u-new', lastMessage: ts(50) }),
    ]);
    expect(out.map((r) => r.roomId)).toEqual(['!u-new', '!u-old']);
  });

  it('keeps invites at the very top, even above pinned chats', () => {
    const out = sortRooms([
      room({ roomId: '!pinned', pinned: true, lastMessage: ts(9999) }),
      room({ roomId: '!invite', membership: 'invite', lastMessage: ts(1) }),
      room({ roomId: '!plain', lastMessage: ts(500) }),
    ]);
    expect(out.map((r) => r.roomId)).toEqual(['!invite', '!pinned', '!plain']);
  });

  it('treats a missing last message as oldest', () => {
    const out = sortRooms([
      room({ roomId: '!empty', lastMessage: null }),
      room({ roomId: '!has-msg', lastMessage: ts(1) }),
    ]);
    expect(out.map((r) => r.roomId)).toEqual(['!has-msg', '!empty']);
  });

  it('does not mutate the input array', () => {
    const input = [
      room({ roomId: '!a', lastMessage: ts(1) }),
      room({ roomId: '!b', pinned: true, lastMessage: ts(1) }),
    ];
    const snapshot = input.map((r) => r.roomId);
    sortRooms(input);
    expect(input.map((r) => r.roomId)).toEqual(snapshot);
  });
});
