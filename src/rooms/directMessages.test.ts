import {
  addRoomToDirectMap,
  avatarNoticeText,
  backgroundNoticeText,
  displayNameForUser,
  dmRoomIdsFor,
  filterUsersByTerm,
  initialForUser,
  membersTitle,
  memberLeftNoticeText,
  memberNoticeText,
  meteorNoticeText,
  mergeUsers,
  mxidCandidate,
  nicknameNoticeText,
  quickReactionNoticeText,
  rsvpNoticeText,
  removedNoticeText,
  renameNoticeText,
  themeNoticeText,
  parseDirectMap,
  roomInitial,
  inviteListTitle,
  isDmRoom,
  roomTitle,
  rosterUserIds,
} from './directMessages';

describe('displayNameForUser', () => {
  it('shows the account name (localpart) verbatim, ignoring any server display name', () => {
    expect(displayNameForUser({ userId: '@sarah:s', displayName: null })).toBe('sarah');
    expect(displayNameForUser({ userId: '@bob:s', displayName: 'ignored' })).toBe('bob');
  });
  it('preserves the real username casing (no auto-capitalisation)', () => {
    expect(displayNameForUser({ userId: '@McKay:s', displayName: null })).toBe('McKay');
    expect(displayNameForUser({ userId: '@Sam:s', displayName: null })).toBe('Sam');
  });
});

describe('initialForUser', () => {
  it('is the first letter of the title-cased account name', () => {
    expect(initialForUser({ userId: '@sarah:s', displayName: null })).toBe('S');
    expect(initialForUser({ userId: '@bob:s', displayName: null })).toBe('B');
  });
});

describe('rosterUserIds', () => {
  it('builds MXIDs on the server, drops self, dedupes, and tolerates @/blank', () => {
    const ids = rosterUserIds(['sam', '@sarah', 'sarah', '', '  bob '], 'srv', '@sam:srv');
    expect(ids).toEqual(['@sarah:srv', '@bob:srv']);
  });
});

describe('mergeUsers', () => {
  const me = '@me:s';
  it('excludes self, dedupes by MXID (roster wins), and sorts by label', () => {
    const roster = [
      { userId: '@zoe:s', displayName: 'Zoe' },
      { userId: '@me:s', displayName: 'Me' },
      { userId: '@bob:s', displayName: 'Bob' },
    ];
    const directory = [
      { userId: '@bob:s', displayName: null }, // dupe: roster's richer row wins
      { userId: '@amy:s', displayName: 'Amy' },
      { userId: '@me:s', displayName: 'Me too' },
    ];
    const out = mergeUsers(roster, directory, me);
    expect(out.map((u) => u.userId)).toEqual(['@amy:s', '@bob:s', '@zoe:s']);
    expect(out.find((u) => u.userId === '@bob:s')!.displayName).toBe('Bob');
  });
});

describe('mxidCandidate', () => {
  const me = '@me:srv';
  it('completes a bare localpart against the server, preserving casing', () => {
    expect(mxidCandidate('Sarah', 'srv', me)).toBe('@Sarah:srv');
    expect(mxidCandidate('@bob', 'srv', me)).toBe('@bob:srv');
    expect(mxidCandidate('McKay', 'srv', me)).toBe('@McKay:srv');
  });
  it('accepts a full MXID as typed (casing preserved)', () => {
    expect(mxidCandidate('@Sarah:other.org', 'srv', me)).toBe('@Sarah:other.org');
  });
  it('returns null for blank, whitespace, or self', () => {
    expect(mxidCandidate('  ', 'srv', me)).toBeNull();
    expect(mxidCandidate('a b', 'srv', me)).toBeNull();
    expect(mxidCandidate('me', 'srv', me)).toBeNull();
  });
});

describe('filterUsersByTerm', () => {
  const users = [
    { userId: '@sarah:s', displayName: null },
    { userId: '@bob:s', displayName: null },
    { userId: '@amy:s', displayName: null },
  ];
  it('keeps everyone for a blank term', () => {
    expect(filterUsersByTerm(users, '  ')).toEqual(users);
  });
  it('matches the account name or MXID, case-insensitively', () => {
    expect(filterUsersByTerm(users, 'sar').map((u) => u.userId)).toEqual(['@sarah:s']);
    expect(filterUsersByTerm(users, 'AMY').map((u) => u.userId)).toEqual(['@amy:s']);
    expect(filterUsersByTerm(users, '@bob').map((u) => u.userId)).toEqual(['@bob:s']);
  });
  it('also matches a nickname when a nicknames map is supplied', () => {
    const nicks = { '@bob:s': 'Bobby Tables' };
    expect(filterUsersByTerm(users, 'tables', nicks).map((u) => u.userId)).toEqual(['@bob:s']);
    // The username still matches even when a nickname exists.
    expect(filterUsersByTerm(users, 'bob', nicks).map((u) => u.userId)).toEqual(['@bob:s']);
  });
});

describe('parseDirectMap', () => {
  it('keeps well-formed arrays and drops junk', () => {
    expect(
      parseDirectMap({ '@a:s': ['!r1', '!r1', '!r2'], '@b:s': [], '@c:s': 'nope', '@d:s': [1, '!r3'] }),
    ).toEqual({ '@a:s': ['!r1', '!r2'], '@d:s': ['!r3'] });
  });
  it('returns {} for non-objects', () => {
    expect(parseDirectMap(null)).toEqual({});
    expect(parseDirectMap('x')).toEqual({});
  });
});

describe('dmRoomIdsFor / addRoomToDirectMap', () => {
  it('reads recorded rooms and appends without mutating or duplicating', () => {
    const map = { '@a:s': ['!r1'] };
    expect(dmRoomIdsFor(map, '@a:s')).toEqual(['!r1']);
    expect(dmRoomIdsFor(map, '@x:s')).toEqual([]);

    const next = addRoomToDirectMap(map, '@a:s', '!r2');
    expect(next['@a:s']).toEqual(['!r1', '!r2']);
    expect(map['@a:s']).toEqual(['!r1']); // input untouched

    expect(addRoomToDirectMap(next, '@a:s', '!r2')).toBe(next); // idempotent
    expect(addRoomToDirectMap(map, '@b:s', '!r9')['@b:s']).toEqual(['!r9']);
  });
});

describe('membersTitle', () => {
  it('shows names verbatim, sorts, and comma-joins the members', () => {
    expect(membersTitle(['@sarah:s', '@bob:s'])).toBe('bob, sarah');
    expect(membersTitle(['@sam:s'])).toBe('sam');
    expect(membersTitle([])).toBe('');
  });
});

describe('renameNoticeText', () => {
  it('attributes to the sender (name verbatim) or "You"', () => {
    expect(renameNoticeText(false, '@sarah:s', 'Squad')).toBe('sarah changed the group name to “Squad”');
    expect(renameNoticeText(true, '@me:s', 'Squad')).toBe('You changed the group name to “Squad”');
  });
  it('reads as a removal when the name is cleared', () => {
    expect(renameNoticeText(false, '@sarah:s', '   ')).toBe('sarah removed the group name');
  });
});

describe('avatarNoticeText', () => {
  it('attributes the group-photo change to the sender or "You"', () => {
    expect(avatarNoticeText(false, '@sarah:s')).toBe('sarah changed the group photo');
    expect(avatarNoticeText(true, '@me:s')).toBe('You changed the group photo');
  });
});

describe('nicknameNoticeText', () => {
  it('names actor + target and quotes the new nickname', () => {
    expect(nicknameNoticeText(false, '@sam:s', '@sarah:s', false, 'Sar')).toBe(
      'sam set sarah’s nickname to “Sar”',
    );
    expect(nicknameNoticeText(true, '@me:s', '@sarah:s', false, 'Sar')).toBe('You set sarah’s nickname to “Sar”');
  });
  it('uses "your" when the target is me, and "removed" when cleared', () => {
    expect(nicknameNoticeText(false, '@sam:s', '@me:s', true, 'Boss')).toBe(
      'sam set your nickname to “Boss”',
    );
    expect(nicknameNoticeText(false, '@sam:s', '@sarah:s', false, '  ')).toBe(
      'sam removed sarah’s nickname',
    );
  });
});

describe('quickReactionNoticeText', () => {
  it('attributes the change and shows the emoji', () => {
    expect(quickReactionNoticeText(false, '@sam:s', '🎉')).toBe('sam set the quick reaction to 🎉');
    expect(quickReactionNoticeText(true, '@me:s', '🍞')).toBe('You set the quick reaction to 🍞');
  });
});

describe('meteorNoticeText', () => {
  it('attributes the upload', () => {
    expect(meteorNoticeText(false, '@sam:s')).toBe('sam sent a Meteor ☄️');
    expect(meteorNoticeText(true, '@me:s')).toBe('You sent a Meteor ☄️');
  });

  it('phrases a replace with the right possessive', () => {
    expect(meteorNoticeText(false, '@sam:s', 'replaced')).toBe('sam replaced their Meteor ☄️');
    expect(meteorNoticeText(true, '@me:s', 'replaced')).toBe('You replaced your Meteor ☄️');
  });

  it('phrases a removal with the right possessive', () => {
    expect(meteorNoticeText(false, '@sam:s', 'removed')).toBe('sam removed their Meteor ☄️');
    expect(meteorNoticeText(true, '@me:s', 'removed')).toBe('You removed your Meteor ☄️');
  });
});

describe('rsvpNoticeText', () => {
  it('phrases going / can’t-make, first- vs third-person, with the event name', () => {
    expect(rsvpNoticeText(false, '@sam:s', 'going', 'Dinner')).toBe('sam is going to “Dinner”');
    expect(rsvpNoticeText(true, '@me:s', 'going', 'Dinner')).toBe('You’re going to “Dinner”');
    expect(rsvpNoticeText(false, '@sam:s', 'declined', 'Dinner')).toBe('sam can’t make “Dinner”');
    expect(rsvpNoticeText(true, '@me:s', 'declined', 'Dinner')).toBe('You can’t make “Dinner”');
  });

  it('falls back to "the event" when the name is missing', () => {
    expect(rsvpNoticeText(false, '@sam:s', 'going', '')).toBe('sam is going to the event');
  });
});

describe('themeNoticeText', () => {
  it('attributes the colour change', () => {
    expect(themeNoticeText(false, '@sam:s')).toBe('sam changed the chat colour');
    expect(themeNoticeText(true, '@me:s')).toBe('You changed the chat colour');
  });
});

describe('backgroundNoticeText', () => {
  it('attributes the background change', () => {
    expect(backgroundNoticeText(false, '@sam:s')).toBe('sam changed the chat background');
    expect(backgroundNoticeText(true, '@me:s')).toBe('You changed the chat background');
  });
});

describe('memberNoticeText', () => {
  it('names the actor and target, with You/you for self', () => {
    expect(memberNoticeText('added', false, '@sam:s', '@sarah:s', false)).toBe('sam added sarah');
    expect(memberNoticeText('added', true, '@me:s', '@sarah:s', false)).toBe('You added sarah');
    expect(memberNoticeText('removed', false, '@sam:s', '@me:s', true)).toBe('sam removed you');
  });
});

describe('memberLeftNoticeText', () => {
  it('says who left, with You for self', () => {
    expect(memberLeftNoticeText(false, '@sarah:s')).toBe('sarah left');
    expect(memberLeftNoticeText(true, '@me:s')).toBe('You left');
  });
});

describe('removedNoticeText', () => {
  it('attributes the removal, with "you" for self', () => {
    expect(removedNoticeText(false, 'Sarah')).toBe('Message removed by Sarah');
    expect(removedNoticeText(true, 'Me')).toBe('Message removed by you');
  });
});

describe('roomTitle / roomInitial', () => {
  it('auto-named + joined: derives from the other members (no own name)', () => {
    // Sarah's device: the auto roster name lists everyone, but the joined title excludes her.
    const room = {
      name: 'Bob, Sam, Sarah',
      nameIsAuto: true,
      roomId: '!r',
      otherMembers: ['@bob:s', '@sam:s'],
      membership: 'join',
    };
    expect(roomTitle(room)).toBe('bob, sam');
    expect(roomInitial(room)).toBe('B');
  });
  it('auto-named + invited: uses the roster name since member state is stripped', () => {
    expect(
      roomTitle({
        name: 'Bob, Sam, Sarah',
        nameIsAuto: true,
        roomId: '!r',
        otherMembers: ['@sam:s'],
        membership: 'invite',
      }),
    ).toBe('Bob, Sam, Sarah');
  });
  it('custom name is shown to everyone (joined AND invited)', () => {
    expect(
      roomTitle({ name: 'Squad', roomId: '!r', otherMembers: ['@bob:s', '@sam:s'], membership: 'join' }),
    ).toBe('Squad');
    expect(
      roomTitle({ name: 'Squad', roomId: '!r', otherMembers: ['@sam:s'], membership: 'invite' }),
    ).toBe('Squad');
  });
  it('derives a DM/group title from members when there is no name', () => {
    expect(roomTitle({ name: '', roomId: '!r', otherMembers: ['@sarah:s'], membership: 'join' })).toBe('sarah');
    expect(roomTitle({ name: '', roomId: '!r', otherMembers: ['@sarah:s', '@bob:s'], membership: 'join' })).toBe(
      'bob, sarah',
    );
  });
  it('falls back to the room ID when there is nothing to show', () => {
    expect(roomTitle({ name: '  ', roomId: '!r', otherMembers: [] })).toBe('!r');
  });
});

describe('isDmRoom', () => {
  it('uses isDirect when present (a 2-person group stays a group)', () => {
    expect(isDmRoom({ isDirect: false, otherMembers: ['@a:s'] })).toBe(false);
    expect(isDmRoom({ isDirect: true, otherMembers: ['@a:s'] })).toBe(true);
  });

  it('treats a many-person group as not a DM', () => {
    expect(isDmRoom({ isDirect: false, otherMembers: ['@a:s', '@b:s'] })).toBe(false);
  });

  it('falls back to member count for older snapshots without isDirect', () => {
    expect(isDmRoom({ otherMembers: ['@a:s'] })).toBe(true);
    expect(isDmRoom({ otherMembers: ['@a:s', '@b:s'] })).toBe(false);
    expect(isDmRoom({ otherMembers: [] })).toBe(false);
  });
});

describe('inviteListTitle', () => {
  it('labels a nameless group invite with the inviter', () => {
    expect(inviteListTitle({ membership: 'invite', isDirect: false, name: '' }, 'sarah')).toBe(
      'sarah invited you to a group',
    );
  });

  it('leaves a DM invite as the base title', () => {
    expect(inviteListTitle({ membership: 'invite', isDirect: true, name: '' }, 'sarah')).toBe('sarah');
  });

  it('keeps a named group invite as its roster/name', () => {
    expect(
      inviteListTitle({ membership: 'invite', isDirect: false, name: 'Bob, Sam, Sarah' }, 'Bob, Sam, Sarah'),
    ).toBe('Bob, Sam, Sarah');
  });

  it('does not touch a joined room', () => {
    expect(inviteListTitle({ membership: 'join', isDirect: false, name: '' }, 'bob, sarah')).toBe('bob, sarah');
  });

  it('is safe when isDirect is unknown (older snapshot)', () => {
    expect(inviteListTitle({ membership: 'invite', name: '' }, 'sarah')).toBe('sarah');
  });
});
