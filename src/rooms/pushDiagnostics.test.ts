import {
  appendOutcome,
  formatPushSection,
  parseOutcomes,
  PUSH_OUTCOME_LIMIT,
  PushOutcome,
} from './pushDiagnostics';

const NOW = 1_000_000_000_000;
const outcome = (over: Partial<PushOutcome> = {}): PushOutcome => ({
  at: NOW - 5_000,
  ids: true,
  decrypted: true,
  ...over,
});

describe('appendOutcome', () => {
  it('keeps newest last and trims to the limit', () => {
    let list: PushOutcome[] = [];
    for (let i = 0; i < PUSH_OUTCOME_LIMIT + 3; i++) {
      list = appendOutcome(list, outcome({ at: i }));
    }
    expect(list).toHaveLength(PUSH_OUTCOME_LIMIT);
    expect(list[list.length - 1].at).toBe(PUSH_OUTCOME_LIMIT + 2);
    expect(list[0].at).toBe(3); // oldest three dropped
  });
});

describe('parseOutcomes', () => {
  it('reads back what was written', () => {
    const list = [outcome()];
    expect(parseOutcomes(JSON.stringify(list))).toEqual(list);
  });

  it('never throws on missing or malformed data', () => {
    expect(parseOutcomes(null)).toEqual([]);
    expect(parseOutcomes('')).toEqual([]);
    expect(parseOutcomes('not json')).toEqual([]);
    expect(parseOutcomes('{"not":"an array"}')).toEqual([]);
    expect(parseOutcomes('[{"garbage":true}]')).toEqual([]);
  });
});

describe('formatPushSection', () => {
  it('reports an empty trail as the finding it is', () => {
    // No entries means no push ever reached the task — the section must say so rather
    // than render nothing, or the reader assumes the stage passed.
    const out = formatPushSection([], NOW);
    expect(out).toContain('-- background pushes --');
    expect(out).toContain('none handled yet');
  });

  it('distinguishes the three failure stages', () => {
    const out = formatPushSection(
      [
        outcome({ ids: false, decrypted: false }),
        outcome({ ids: true, decrypted: false, reason: 'room key missing' }),
        outcome({ ids: true, decrypted: true }),
      ],
      NOW,
    );
    expect(out).toContain('NO room id in payload');
    expect(out).toContain('NOT decrypted (room key missing)');
    expect(out).toContain('decrypted');
  });

  it('lists newest first', () => {
    const out = formatPushSection(
      [outcome({ at: NOW - 1_800_000, decrypted: false, ids: false }), outcome({ at: NOW - 1_000 })],
      NOW,
    );
    expect(out).toContain('30m ago');
    expect(out.indexOf('1s ago')).toBeLessThan(out.indexOf('30m ago'));
  });
});
