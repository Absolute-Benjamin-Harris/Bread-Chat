import { RoomSnapshot } from './types';
import { globalNicknames, groupChatItems, filterGroupsByTerm } from './pickerResults';

const room = (over: Partial<RoomSnapshot>): RoomSnapshot => ({
  roomId: '!r:s',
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
});

describe('globalNicknames', () => {
  it('collects nicknames across rooms', () => {
    const rooms = [
      room({ roomId: '!dm:s', otherMembers: ['@sarah:s'], nicknames: { '@sarah:s': 'Sar' } }),
      room({ roomId: '!g:s', otherMembers: ['@amy:s', '@bob:s'], nicknames: { '@amy:s': 'Ames' } }),
    ];
    expect(globalNicknames(rooms)).toEqual({ '@sarah:s': 'Sar', '@amy:s': 'Ames' });
  });

  it('prefers a 1:1 DM nickname over a group nickname for the same user', () => {
    const rooms = [
      room({ roomId: '!g:s', otherMembers: ['@amy:s', '@bob:s'], nicknames: { '@amy:s': 'GroupAmy' } }),
      room({ roomId: '!dm:s', otherMembers: ['@amy:s'], nicknames: { '@amy:s': 'DM Amy' } }),
    ];
    expect(globalNicknames(rooms)['@amy:s']).toBe('DM Amy');
  });

  it('ignores blank nicknames and rooms without any', () => {
    const rooms = [
      room({ otherMembers: ['@a:s'], nicknames: { '@a:s': '   ' } }),
      room({ otherMembers: ['@b:s'] }),
    ];
    expect(globalNicknames(rooms)).toEqual({});
  });
});

describe('groupChatItems', () => {
  it('returns only joined groups (2+ others), titled + counted', () => {
    const rooms = [
      room({ roomId: '!dm:s', otherMembers: ['@sarah:s'] }), // DM — excluded
      room({
        roomId: '!g:s',
        name: 'Team',
        otherMembers: ['@a:s', '@b:s'],
        roomAvatar: 'mxc://x/y',
      }),
      room({ roomId: '!inv:s', membership: 'invite', otherMembers: ['@a:s', '@b:s'] }), // not joined
    ];
    expect(groupChatItems(rooms)).toEqual([
      { roomId: '!g:s', title: 'Team', avatarUrl: 'mxc://x/y', memberCount: 3 },
    ]);
  });
});

describe('filterGroupsByTerm', () => {
  const items = [
    { roomId: '!1', title: 'Book Club', avatarUrl: null, memberCount: 3 },
    { roomId: '!2', title: 'Work', avatarUrl: null, memberCount: 5 },
  ];
  it('keeps everything for a blank term', () => {
    expect(filterGroupsByTerm(items, '  ')).toEqual(items);
  });
  it('matches the title case-insensitively', () => {
    expect(filterGroupsByTerm(items, 'book').map((g) => g.roomId)).toEqual(['!1']);
    expect(filterGroupsByTerm(items, 'WOR').map((g) => g.roomId)).toEqual(['!2']);
  });
});
