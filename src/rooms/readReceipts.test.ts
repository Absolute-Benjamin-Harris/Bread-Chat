import { movedReceipts, receiptPositions } from './readReceipts';

describe('receiptPositions', () => {
  it('maps each reader to the message their receipt sits on', () => {
    const pos = receiptPositions([
      { eventId: 'a', readers: ['@x:s'] },
      { eventId: 'b', readers: ['@y:s', '@z:s'] },
    ]);
    expect(pos.get('@x:s')).toBe('a');
    expect(pos.get('@y:s')).toBe('b');
    expect(pos.get('@z:s')).toBe('b');
  });

  it('ignores messages with no readers', () => {
    const pos = receiptPositions([{ eventId: 'a' }, { eventId: 'b', readers: [] }]);
    expect(pos.size).toBe(0);
  });
});

describe('movedReceipts', () => {
  it('flags a reader whose receipt advanced to a new message', () => {
    const prev = new Map([['@x:s', 'a']]);
    const next = new Map([['@x:s', 'b']]);
    expect([...movedReceipts(prev, next)]).toEqual(['b:@x:s']);
  });

  it('does not flag a receipt that stayed put', () => {
    const prev = new Map([['@x:s', 'a']]);
    const next = new Map([['@x:s', 'a']]);
    expect(movedReceipts(prev, next).size).toBe(0);
  });

  it('flags a fresh appearance (no prior position) — the caller suppresses first load', () => {
    const prev = new Map<string, string>();
    const next = new Map([['@x:s', 'a']]);
    expect([...movedReceipts(prev, next)]).toEqual(['a:@x:s']);
  });

  it('flags only the readers that moved when several are present', () => {
    const prev = new Map([
      ['@x:s', 'a'],
      ['@y:s', 'a'],
    ]);
    const next = new Map([
      ['@x:s', 'b'], // moved
      ['@y:s', 'a'], // stayed
    ]);
    expect([...movedReceipts(prev, next)]).toEqual(['b:@x:s']);
  });
});
