import {
  addSubgroup,
  editSubgroup,
  parseSubgroups,
  removeSubgroup,
  Subgroup,
} from './subgroupModel';

const base: Subgroup[] = [{ id: 'a', name: 'Drivers', userIds: ['@a:x'] }];

describe('addSubgroup', () => {
  it('appends a trimmed, immutable copy with a fresh id', () => {
    const next = addSubgroup(base, '  Organisers  ', ['@b:x', '@c:x']);
    expect(next).toHaveLength(2);
    expect(next[1].name).toBe('Organisers');
    expect(next[1].userIds).toEqual(['@b:x', '@c:x']);
    expect(next[1].id).toBeTruthy();
    expect(next[1].id).not.toBe('a');
    expect(base).toHaveLength(1); // original untouched
  });
});

describe('editSubgroup', () => {
  it('patches name and members of only the targeted id', () => {
    const seed: Subgroup[] = [...base, { id: 'b', name: 'Keep', userIds: ['@z:x'] }];
    const next = editSubgroup(seed, 'a', { name: 'New', userIds: ['@a:x', '@d:x'] });
    expect(next.find((s) => s.id === 'a')).toEqual({ id: 'a', name: 'New', userIds: ['@a:x', '@d:x'] });
    expect(next.find((s) => s.id === 'b')).toEqual({ id: 'b', name: 'Keep', userIds: ['@z:x'] });
  });

  it('leaves members untouched when only the name is patched', () => {
    const next = editSubgroup(base, 'a', { name: 'Renamed' });
    expect(next[0]).toEqual({ id: 'a', name: 'Renamed', userIds: ['@a:x'] });
  });
});

describe('removeSubgroup', () => {
  it('drops the matching id', () => {
    expect(removeSubgroup(base, 'a')).toEqual([]);
    expect(removeSubgroup(base, 'nope')).toEqual(base);
  });
});

describe('parseSubgroups', () => {
  it('returns [] for non-arrays', () => {
    expect(parseSubgroups(null)).toEqual([]);
    expect(parseSubgroups({})).toEqual([]);
    expect(parseSubgroups('nope')).toEqual([]);
  });

  it('keeps well-formed entries and coerces the rest', () => {
    const parsed = parseSubgroups([
      { id: 'a', name: 'Drivers', userIds: ['@a:x', 42, '@b:x'] },
      { id: '', name: 'no id', userIds: [] },
      { name: 'missing id', userIds: [] },
      { id: 'b' },
      'garbage',
    ]);
    expect(parsed).toEqual([
      { id: 'a', name: 'Drivers', userIds: ['@a:x', '@b:x'] },
      { id: 'b', name: '', userIds: [] },
    ]);
  });
});
