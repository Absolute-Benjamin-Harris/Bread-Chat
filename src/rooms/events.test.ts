import {
  ChatEvent,
  parseEvents,
  removeEvent,
  rsvpFromKey,
  rsvpKey,
  rsvpToggleKeys,
  sortEvents,
  summarizeRsvps,
  upsertEvent,
} from './events';
import { Reaction } from './types';

const ev = (eventId: string, startsAt: number, name = 'Party'): ChatEvent => ({ eventId, name, startsAt });

describe('rsvp key mapping', () => {
  it('round-trips a response to/from its reaction key', () => {
    expect(rsvpKey('going')).toBe('rsvp:going');
    expect(rsvpKey('declined')).toBe('rsvp:declined');
    expect(rsvpFromKey('rsvp:going')).toBe('going');
    expect(rsvpFromKey('rsvp:declined')).toBe('declined');
    expect(rsvpFromKey('rsvp:maybe')).toBeNull(); // 'maybe' was removed
    expect(rsvpFromKey('👍')).toBeNull(); // an ordinary emoji reaction isn't an RSVP
    expect(rsvpFromKey('rsvp:nope')).toBeNull();
  });
});

describe('parseEvents', () => {
  it('accepts the { events: [...] } shape and drops malformed entries', () => {
    const parsed = parseEvents({
      events: [
        { eventId: '$a', name: 'Dinner', startsAt: 2000 },
        { eventId: '', name: 'bad', startsAt: 1 }, // no id
        { eventId: '$b', name: 'no date' }, // no startsAt
        { eventId: '$c', name: 'Lunch', startsAt: 1000, creator: '@me:s' },
        'nonsense',
      ],
    });
    expect(parsed.map((e) => e.eventId)).toEqual(['$c', '$a']); // sorted soonest-first
    expect(parsed[0].creator).toBe('@me:s');
  });

  it('returns [] for junk', () => {
    expect(parseEvents(null)).toEqual([]);
    expect(parseEvents({ nope: true })).toEqual([]);
  });
});

describe('sortEvents', () => {
  it('puts upcoming (soonest first) above past events', () => {
    const now = 1_000;
    const sorted = sortEvents([ev('$past', 500), ev('$soon', 1_500), ev('$later', 3_000)], now);
    expect(sorted.map((e) => e.eventId)).toEqual(['$soon', '$later', '$past']);
  });
});

describe('upsert/remove', () => {
  it('replaces by eventId and re-sorts', () => {
    const now = 0;
    let list = [ev('$a', 100)];
    list = upsertEvent(list, ev('$a', 300), now); // moved later
    list = upsertEvent(list, ev('$b', 200), now);
    expect(list.map((e) => e.eventId)).toEqual(['$b', '$a']);
    expect(removeEvent(list, '$a').map((e) => e.eventId)).toEqual(['$b']);
  });
});

describe('summarizeRsvps', () => {
  const members = ['@me:s', '@a:s', '@b:s', '@c:s'];
  const rx = (key: string, senders: string[], mine = false): Reaction => ({
    key,
    senders,
    mine,
    count: senders.length,
  });

  it('buckets responses, finds my choice, and lists who hasn’t replied', () => {
    const reactions = [
      rx('rsvp:going', ['@me:s', '@a:s'], true),
      rx('rsvp:declined', ['@b:s']),
      // @c:s only did a legacy maybe (+ an ordinary reaction) — both ignored, so still pending.
      rx('rsvp:maybe', ['@c:s']),
      rx('👍', ['@c:s']),
    ];
    const s = summarizeRsvps(reactions, members, '@me:s');
    expect(s.going.sort()).toEqual(['@a:s', '@me:s']);
    expect(s.declined).toEqual(['@b:s']);
    expect(s.mine).toBe('going');
    expect(s.pending).toEqual(['@c:s']);
  });

  it('everyone is pending when there are no RSVPs', () => {
    expect(summarizeRsvps(undefined, members, '@me:s').pending).toEqual(members);
    expect(summarizeRsvps([], members, '@me:s').mine).toBeNull();
  });
});

describe('rsvpToggleKeys', () => {
  it('switches from one response to another (off the old, on the new)', () => {
    expect(rsvpToggleKeys(['going'], 'declined')).toEqual(['rsvp:going', 'rsvp:declined']);
  });

  it('tapping my current response clears it (single toggle off)', () => {
    expect(rsvpToggleKeys(['going'], 'going')).toEqual(['rsvp:going']);
  });

  it('responding for the first time just adds the choice', () => {
    expect(rsvpToggleKeys([], 'declined')).toEqual(['rsvp:declined']);
  });
});
