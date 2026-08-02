import { presenceStatus, onlineNowEntries } from './presence';
import { RoomSnapshot } from './types';

const NOW = 1_700_000_000_000;
const minsAgo = (m: number) => NOW - m * 60_000;

describe('presenceStatus', () => {
  it('is active (green) under 15 minutes', () => {
    expect(presenceStatus(minsAgo(0), NOW)).toBe('active');
    expect(presenceStatus(minsAgo(14), NOW)).toBe('active');
  });

  it('is recent (yellow) from 15 to under 45 minutes', () => {
    expect(presenceStatus(minsAgo(15), NOW)).toBe('recent');
    expect(presenceStatus(minsAgo(44), NOW)).toBe('recent');
  });

  it('is idle from 45 to under 60 minutes', () => {
    expect(presenceStatus(minsAgo(45), NOW)).toBe('idle');
    expect(presenceStatus(minsAgo(59), NOW)).toBe('idle');
  });

  it('is away at 60+ minutes or when unknown', () => {
    expect(presenceStatus(minsAgo(60), NOW)).toBe('away');
    expect(presenceStatus(minsAgo(600), NOW)).toBe('away');
    expect(presenceStatus(null, NOW)).toBe('away');
  });
});

function dm(over: Partial<RoomSnapshot> & { roomId: string }): RoomSnapshot {
  return {
    name: '',
    nameIsAuto: false,
    encrypted: true,
    membership: 'join',
    lastMessage: null,
    unread: false,
    pinned: false,
    otherMembers: ['@alice:hs'],
    avatars: {},
    roomAvatar: null,
    ...over,
  };
}

describe('onlineNowEntries', () => {
  it('includes only joined 1:1 DMs (skips groups and invites)', () => {
    const rooms: RoomSnapshot[] = [
      dm({ roomId: '!dm' }),
      dm({ roomId: '!group', otherMembers: ['@a:hs', '@b:hs'] }),
      dm({ roomId: '!invite', membership: 'invite' }),
    ];
    const entries = onlineNowEntries(rooms, NOW);
    expect(entries.map((e) => e.roomId)).toEqual(['!dm']);
    expect(entries[0].userId).toBe('@alice:hs');
  });

  it('bases status on the counterpart’s message, not mine', () => {
    const theirs = onlineNowEntries(
      [dm({ roomId: '!r', lastMessage: { body: 'hi', sender: '@alice:hs', ts: minsAgo(5) } })],
      NOW,
    );
    expect(theirs[0].status).toBe('active');

    // My message is the latest → their recency is unknown → away.
    const mine = onlineNowEntries(
      [dm({ roomId: '!r', lastMessage: { body: 'hi', sender: '@me:hs', ts: minsAgo(5) } })],
      NOW,
    );
    expect(mine[0].status).toBe('away');
  });

  it('counts a recent read receipt as activity, even when I sent last', () => {
    const entries = onlineNowEntries(
      [
        dm({
          roomId: '!r',
          lastMessage: { body: 'hi', sender: '@me:hs', ts: minsAgo(90) },
          receipts: { '@alice:hs': minsAgo(3) },
        }),
      ],
      NOW,
    );
    expect(entries[0].status).toBe('active');
  });

  it('uses the later of their message and their receipt', () => {
    const entries = onlineNowEntries(
      [
        dm({
          roomId: '!r',
          lastMessage: { body: 'hi', sender: '@alice:hs', ts: minsAgo(5) },
          receipts: { '@alice:hs': minsAgo(90) },
        }),
      ],
      NOW,
    );
    expect(entries[0].status).toBe('active'); // their 5-min-ago message wins
  });

  it('sorts most-active first', () => {
    const rooms: RoomSnapshot[] = [
      dm({ roomId: '!away', otherMembers: ['@z:hs'], lastMessage: { body: 'x', sender: '@z:hs', ts: minsAgo(200) } }),
      dm({ roomId: '!active', otherMembers: ['@a:hs'], lastMessage: { body: 'x', sender: '@a:hs', ts: minsAgo(2) } }),
      dm({ roomId: '!recent', otherMembers: ['@r:hs'], lastMessage: { body: 'x', sender: '@r:hs', ts: minsAgo(30) } }),
    ];
    expect(onlineNowEntries(rooms, NOW).map((e) => e.roomId)).toEqual(['!active', '!recent', '!away']);
  });
});
