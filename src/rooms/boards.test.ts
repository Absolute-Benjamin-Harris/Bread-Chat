import { parseBoards, parseBoardMessages } from './boards';

describe('parseBoardMessages', () => {
  it('keeps valid messages and sorts them oldest first', () => {
    const out = parseBoardMessages([
      { eventId: '$b', sender: '@b:x', mine: false, body: 'second', ts: 200 },
      { eventId: '$a', sender: '@a:x', mine: true, body: 'first', ts: 100 },
    ]);
    expect(out.map((m) => m.body)).toEqual(['first', 'second']);
    expect(out[0]).toMatchObject({ eventId: '$a', mine: true, sender: '@a:x' });
  });

  it('drops entries without an eventId and tolerates junk', () => {
    expect(parseBoardMessages(null)).toEqual([]);
    expect(parseBoardMessages([{ body: 'no id' }, 42, null])).toEqual([]);
  });

  it('defaults missing fields (mine=false, ts=0, empty body)', () => {
    const [m] = parseBoardMessages([{ eventId: '$x' }]);
    expect(m).toEqual({ eventId: '$x', sender: '', mine: false, body: '', ts: 0 });
  });
});

describe('parseBoards', () => {
  it('parses the { boards } wire shape with nested, sorted messages', () => {
    const out = parseBoards({
      boards: [
        {
          eventId: '$board1',
          title: 'Travis’s Birthday',
          description: 'Leave a message!',
          creator: '@me:x',
          ts: 500,
          messages: [
            { eventId: '$m2', sender: '@b:x', body: 'later', ts: 20 },
            { eventId: '$m1', sender: '@a:x', body: 'earlier', ts: 10 },
          ],
        },
      ],
    });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      eventId: '$board1',
      title: 'Travis’s Birthday',
      description: 'Leave a message!',
      creator: '@me:x',
      ts: 500,
    });
    expect(out[0].messages.map((m) => m.body)).toEqual(['earlier', 'later']);
  });

  it('accepts a bare array and drops boards without an eventId', () => {
    const out = parseBoards([{ title: 'no id' }, { eventId: '$ok', title: 'ok' }]);
    expect(out.map((b) => b.eventId)).toEqual(['$ok']);
    expect(out[0].messages).toEqual([]); // absent messages → empty
  });

  it('returns [] for junk', () => {
    expect(parseBoards(null)).toEqual([]);
    expect(parseBoards({ nope: true })).toEqual([]);
  });
});
