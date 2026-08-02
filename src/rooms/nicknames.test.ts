import { displayNameWithNickname, roomTitleWithNickname } from './nicknames';

describe('displayNameWithNickname', () => {
  it('prefers the nickname, else the account name (verbatim casing)', () => {
    expect(displayNameWithNickname('Sar', '@sarah:s')).toBe('Sar');
    expect(displayNameWithNickname(undefined, '@sarah:s')).toBe('sarah');
    expect(displayNameWithNickname('   ', '@sarah:s')).toBe('sarah');
  });
});

describe('roomTitleWithNickname', () => {
  const dm = { roomId: '!r', name: '', membership: 'join', otherMembers: ['@sarah:s'] };

  it('uses the counterpart’s nickname on a DM when set', () => {
    expect(roomTitleWithNickname(dm, { '@sarah:s': 'Sar' })).toBe('Sar');
  });

  it('falls back to the derived title when there is no nickname', () => {
    expect(roomTitleWithNickname(dm, {})).toBe('sarah');
    expect(roomTitleWithNickname(dm, { '@sarah:s': '  ' })).toBe('sarah');
    expect(roomTitleWithNickname(dm, undefined)).toBe('sarah');
  });

  it('ignores nicknames for group chats (more than one other member)', () => {
    const group = { roomId: '!g', name: '', membership: 'join', otherMembers: ['@a:s', '@b:s'] };
    expect(roomTitleWithNickname(group, { '@a:s': 'Ay' })).toBe(roomTitleWithNickname(group, {}));
  });
});
