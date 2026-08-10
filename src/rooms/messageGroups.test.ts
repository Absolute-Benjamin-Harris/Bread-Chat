import { conversationBreaks, CONVERSATION_GAP_MS, messageGroupFlags } from './messageGroups';
import { Message } from './types';

const msg = (over: Partial<Message>): Message => ({
  eventId: 'e',
  sender: '@a:srv',
  body: 'hi',
  ts: 0,
  mine: false,
  status: 'sent',
  ...over,
});

describe('messageGroupFlags', () => {
  it('marks a lone message as both first and last', () => {
    const flags = messageGroupFlags([msg({ eventId: '1' })]);
    expect(flags['1']).toEqual({ firstInRun: true, lastInRun: true });
  });

  it('groups a run from the same sender: name at top, avatar at bottom', () => {
    const flags = messageGroupFlags([
      msg({ eventId: '1', sender: '@jeff:srv' }),
      msg({ eventId: '2', sender: '@jeff:srv' }),
      msg({ eventId: '3', sender: '@jeff:srv' }),
    ]);
    expect(flags['1']).toEqual({ firstInRun: true, lastInRun: false });
    expect(flags['2']).toEqual({ firstInRun: false, lastInRun: false });
    expect(flags['3']).toEqual({ firstInRun: false, lastInRun: true });
  });

  it('a different sender starts a new run', () => {
    const flags = messageGroupFlags([
      msg({ eventId: '1', sender: '@a:srv' }),
      msg({ eventId: '2', sender: '@b:srv' }),
    ]);
    expect(flags['1']).toEqual({ firstInRun: true, lastInRun: true });
    expect(flags['2']).toEqual({ firstInRun: true, lastInRun: true });
  });

  it('does not group my messages with theirs even at the same sender id edge', () => {
    const flags = messageGroupFlags([
      msg({ eventId: '1', sender: '@me:srv', mine: true }),
      msg({ eventId: '2', sender: '@me:srv', mine: false }),
    ]);
    expect(flags['1'].lastInRun).toBe(true);
    expect(flags['2'].firstInRun).toBe(true);
  });

  it('a system notice breaks a run and gets no flags', () => {
    const flags = messageGroupFlags([
      msg({ eventId: '1', sender: '@jeff:srv' }),
      msg({ eventId: 's', sender: '@jeff:srv', system: 'rename' }),
      msg({ eventId: '2', sender: '@jeff:srv' }),
    ]);
    expect(flags['s']).toBeUndefined();
    expect(flags['1']).toEqual({ firstInRun: true, lastInRun: true });
    expect(flags['2']).toEqual({ firstInRun: true, lastInRun: true });
  });

  // A 🔒 undecryptable placeholder is a system item: it must break runs and get no
  // grouping flags, so it never merges into a real sender's bubble stack.
  it('a utd placeholder breaks a run and gets no flags', () => {
    const flags = messageGroupFlags([
      msg({ eventId: '1', sender: '@jeff:srv' }),
      msg({ eventId: 'u', sender: '@jeff:srv', system: 'utd', body: '' }),
      msg({ eventId: '2', sender: '@jeff:srv' }),
    ]);
    expect(flags['u']).toBeUndefined();
    expect(flags['1']).toEqual({ firstInRun: true, lastInRun: true });
    expect(flags['2']).toEqual({ firstInRun: true, lastInRun: true });
  });
});

describe('conversationBreaks', () => {
  const GAP = CONVERSATION_GAP_MS;

  it('breaks before the earliest loaded message', () => {
    const breaks = conversationBreaks([msg({ eventId: '1', ts: 1000 })]);
    expect(breaks.has('1')).toBe(true);
  });

  it('does not break when messages are within 30 minutes', () => {
    const breaks = conversationBreaks([
      msg({ eventId: '1', ts: 0 }),
      msg({ eventId: '2', ts: GAP - 1 }),
    ]);
    expect([...breaks]).toEqual(['1']);
  });

  it('breaks before a message sent 30+ minutes after the previous one', () => {
    const breaks = conversationBreaks([
      msg({ eventId: '1', ts: 0 }),
      msg({ eventId: '2', ts: GAP }),
    ]);
    expect(breaks.has('2')).toBe(true);
  });

  it('marks each fresh burst after a lull, not messages mid-conversation', () => {
    const breaks = conversationBreaks([
      msg({ eventId: '1', ts: 0 }),
      msg({ eventId: '2', ts: 60_000 }), // 1 min later — same conversation
      msg({ eventId: '3', ts: 60_000 + GAP }), // 30 min lull — new conversation
      msg({ eventId: '4', ts: 60_000 + GAP + 5_000 }), // moments later — same
    ]);
    expect([...breaks]).toEqual(['1', '3']);
  });
});
