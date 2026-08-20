import {
  activeMentionQuery,
  buildMentionCandidates,
  extractMentions,
  filterMentionCandidates,
  hasMentions,
  insertMention,
  isSelfMentioned,
  MentionCandidate,
  splitMentionSpans,
} from './mentions';
import { RoomMember } from './useRoomMembers';
import { Subgroup } from './subgroupModel';

const member = (userId: string, isSelf = false): RoomMember => ({
  userId,
  membership: 'join',
  isSelf,
  canRemove: false,
  avatarUrl: null,
});

const members: RoomMember[] = [
  member('@me:x', true),
  member('@sarah:x'),
  member('@bob:x'),
];
const subgroups: Subgroup[] = [{ id: 's1', name: 'Drivers', userIds: ['@sarah:x', '@bob:x'] }];
const nameForUser = (u: string) => ({ '@sarah:x': 'Sarah', '@bob:x': 'Bob', '@me:x': 'Me' }[u] ?? u);

describe('buildMentionCandidates', () => {
  it('lists Everyone, sub-groups, then other members (self excluded)', () => {
    const c = buildMentionCandidates({ members, subgroups, nameForUser });
    expect(c.map((x) => x.label)).toEqual(['Everyone', 'Drivers', 'Bob', 'Sarah']);
    expect(c[0]).toMatchObject({ kind: 'everyone', room: true, userIds: [] });
    expect(c.find((x) => x.label === 'Drivers')).toMatchObject({
      kind: 'subgroup',
      userIds: ['@sarah:x', '@bob:x'],
    });
    expect(c.find((x) => x.label === 'Sarah')?.userIds).toEqual(['@sarah:x']);
  });

  it('skips empty/nameless sub-groups', () => {
    const c = buildMentionCandidates({
      members,
      subgroups: [{ id: 'x', name: '  ', userIds: ['@bob:x'] }, { id: 'y', name: 'Empty', userIds: [] }],
      nameForUser,
    });
    expect(c.some((x) => x.kind === 'subgroup')).toBe(false);
  });

  it('carries a member’s real name as an alias, deduped against the label', () => {
    // Nickname is the label; the real name is an alias (so you can @ either).
    const nick = (u: string) => ({ '@sarah:x': 'Sar' }[u] ?? nameForUser(u));
    const real = (u: string) => [nameForUser(u)]; // 'Sarah' for sarah, 'Bob' for bob
    const c = buildMentionCandidates({
      members,
      subgroups: [],
      nameForUser: nick,
      aliasesForUser: real,
    });
    // Sarah has a distinct nickname → real name kept as an alias.
    expect(c.find((x) => x.key === '@sarah:x')).toMatchObject({ label: 'Sar', aliases: ['Sarah'] });
    // Bob's label already IS his real name → no redundant alias.
    expect(c.find((x) => x.key === '@bob:x')?.aliases).toBeUndefined();
  });
});

describe('mentions by nickname OR real name', () => {
  const nick = (u: string) => ({ '@sarah:x': 'Sar' }[u] ?? nameForUser(u));
  const cands = buildMentionCandidates({
    members,
    subgroups,
    nameForUser: nick,
    aliasesForUser: (u) => [nameForUser(u)],
  });

  it('filters on either the nickname label or the real-name alias', () => {
    expect(filterMentionCandidates(cands, 'sar').map((c) => c.label)).toContain('Sar'); // nickname
    expect(filterMentionCandidates(cands, 'sarah').map((c) => c.label)).toContain('Sar'); // real name
  });

  it('extracts the same user whether @nickname or @realname is typed', () => {
    expect(extractMentions('yo @Sar', cands)).toEqual({ user_ids: ['@sarah:x'], room: false });
    expect(extractMentions('yo @Sarah', cands)).toEqual({ user_ids: ['@sarah:x'], room: false });
  });
});

describe('activeMentionQuery', () => {
  it('detects an @-token at the caret', () => {
    expect(activeMentionQuery('hi @sa', 6)).toEqual({ start: 3, query: 'sa' });
    expect(activeMentionQuery('@', 1)).toEqual({ start: 0, query: '' });
  });

  it('requires @ at start or after whitespace (ignores emails)', () => {
    expect(activeMentionQuery('mail@bob', 8)).toBeNull();
  });

  it('is null once the token is closed by a space', () => {
    expect(activeMentionQuery('hi @sarah ', 10)).toBeNull();
  });

  it('reads the token the caret is inside, not a later one', () => {
    expect(activeMentionQuery('@bob and @sa', 12)).toEqual({ start: 9, query: 'sa' });
  });
});

describe('filterMentionCandidates', () => {
  const cands = buildMentionCandidates({ members, subgroups, nameForUser });

  it('returns everything for an empty query', () => {
    expect(filterMentionCandidates(cands, '')).toHaveLength(cands.length);
  });

  it('prefix-matches case-insensitively and prioritises whole-label prefix', () => {
    expect(filterMentionCandidates(cands, 'sa').map((c) => c.label)).toEqual(['Sarah']);
    expect(filterMentionCandidates(cands, 'e').map((c) => c.label)).toContain('Everyone');
  });

  it('is empty when nothing matches (popup dismisses)', () => {
    expect(filterMentionCandidates(cands, 'zzz')).toEqual([]);
  });
});

describe('insertMention', () => {
  it('replaces the token with "@Label " and reports the caret', () => {
    const c: MentionCandidate = { key: '@sarah:x', label: 'Sarah', kind: 'user', userIds: ['@sarah:x'] };
    expect(insertMention('hi @sa', 3, 6, c)).toEqual({ text: 'hi @Sarah ', caret: 10 });
  });

  it('keeps text after the caret', () => {
    const c: MentionCandidate = { key: 'everyone', label: 'Everyone', kind: 'everyone', userIds: [], room: true };
    expect(insertMention('@e!', 0, 2, c)).toEqual({ text: '@Everyone !', caret: 10 });
  });
});

describe('extractMentions', () => {
  const cands = buildMentionCandidates({ members, subgroups, nameForUser });

  it('collects user ids for named mentions', () => {
    const m = extractMentions('hey @Sarah and @Bob!', cands);
    expect(m.room).toBe(false);
    expect(m.user_ids.sort()).toEqual(['@bob:x', '@sarah:x']);
  });

  it('expands a sub-group to its members', () => {
    expect(extractMentions('@Drivers ready?', cands)).toEqual({
      user_ids: ['@sarah:x', '@bob:x'],
      room: false,
    });
  });

  it('sets the room flag for @Everyone', () => {
    expect(extractMentions('@Everyone hi', cands)).toEqual({ user_ids: [], room: true });
  });

  it('ignores a label that is not actually mentioned', () => {
    expect(extractMentions('no mentions here', cands)).toEqual({ user_ids: [], room: false });
  });
});

describe('splitMentionSpans', () => {
  it('marks known @labels as mentions and leaves the rest', () => {
    const spans = splitMentionSpans('hi @Sarah!', ['Sarah', 'Everyone']);
    expect(spans).toEqual([
      { text: 'hi ', mention: false },
      { text: '@Sarah', mention: true },
      { text: '!', mention: false },
    ]);
  });

  it('prefers the longer label', () => {
    const spans = splitMentionSpans('@Sarah Smith hi', ['Sarah', 'Sarah Smith']);
    expect(spans[0]).toEqual({ text: '@Sarah Smith', mention: true });
  });

  it('returns the whole text unmarked when there are no labels', () => {
    expect(splitMentionSpans('plain text', [])).toEqual([{ text: 'plain text', mention: false }]);
  });
});

describe('isSelfMentioned / hasMentions', () => {
  it('detects direct and @room highlights', () => {
    expect(isSelfMentioned({ user_ids: ['@me:x'], room: false }, '@me:x')).toBe(true);
    expect(isSelfMentioned({ user_ids: [], room: true }, '@me:x')).toBe(true);
    expect(isSelfMentioned({ user_ids: ['@bob:x'], room: false }, '@me:x')).toBe(false);
  });

  it('hasMentions is false only when empty', () => {
    expect(hasMentions({ user_ids: [], room: false })).toBe(false);
    expect(hasMentions({ user_ids: ['@x:y'], room: false })).toBe(true);
    expect(hasMentions({ user_ids: [], room: true })).toBe(true);
  });
});
