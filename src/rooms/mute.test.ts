import { isMuted, muteStatusLabel, muteUntil, MUTE_OPTIONS, pruneExpired, MuteMap } from './mute';

const NOW = 1_000_000_000_000; // fixed epoch for deterministic maths
const HOUR = 60 * 60 * 1000;

describe('muteUntil', () => {
  it('adds the right offset for timed durations', () => {
    expect(muteUntil('1h', NOW)).toBe(NOW + HOUR);
    expect(muteUntil('8h', NOW)).toBe(NOW + 8 * HOUR);
  });

  it('returns null (no expiry) for "always"', () => {
    expect(muteUntil('always', NOW)).toBeNull();
  });

  it('offers the three requested options in menu order', () => {
    expect(MUTE_OPTIONS.map((o) => o.duration)).toEqual(['1h', '8h', 'always']);
  });
});

describe('isMuted', () => {
  it('is off when the room is absent from the map', () => {
    expect(isMuted(undefined, NOW)).toBe(false);
  });

  it('is on forever when the expiry is null ("always")', () => {
    expect(isMuted(null, NOW)).toBe(true);
    expect(isMuted(null, NOW + 100 * HOUR)).toBe(true);
  });

  it('is on until the timestamp passes', () => {
    const until = muteUntil('1h', NOW) as number;
    expect(isMuted(until, NOW)).toBe(true);
    expect(isMuted(until, until - 1)).toBe(true);
    expect(isMuted(until, until)).toBe(false); // boundary: expiry reached
    expect(isMuted(until, until + 1)).toBe(false);
  });
});

describe('muteStatusLabel', () => {
  it('is null when not muted', () => {
    expect(muteStatusLabel(undefined, NOW)).toBeNull();
    expect(muteStatusLabel(NOW - 1, NOW)).toBeNull(); // expired
  });

  it('describes an "always" mute', () => {
    expect(muteStatusLabel(null, NOW)).toBe('Notifications off');
  });

  it('describes remaining time for a timed mute', () => {
    expect(muteStatusLabel(NOW + 8 * HOUR, NOW)).toBe('Muted for 8h');
    expect(muteStatusLabel(NOW + HOUR + 30 * 60 * 1000, NOW)).toBe('Muted for 1h 30m');
    expect(muteStatusLabel(NOW + 45 * 60 * 1000, NOW)).toBe('Muted for 45m');
  });

  it('rounds up to at least a minute rather than showing 0', () => {
    expect(muteStatusLabel(NOW + 10 * 1000, NOW)).toBe('Muted for 1m');
  });
});

describe('pruneExpired', () => {
  it('keeps active and always mutes, drops elapsed ones', () => {
    const map: MuteMap = {
      '!always:s': null,
      '!active:s': NOW + HOUR,
      '!gone:s': NOW - HOUR,
    };
    expect(pruneExpired(map, NOW)).toEqual({
      '!always:s': null,
      '!active:s': NOW + HOUR,
    });
  });
});
