import { nextMidnightMs, isMeteorViewable } from './meteor';

describe('nextMidnightMs', () => {
  it('returns a future timestamp at local 00:00:00.000', () => {
    const now = Date.now();
    const mid = nextMidnightMs(now);
    expect(mid).toBeGreaterThan(now);
    const d = new Date(mid);
    expect(d.getHours()).toBe(0);
    expect(d.getMinutes()).toBe(0);
    expect(d.getSeconds()).toBe(0);
    expect(d.getMilliseconds()).toBe(0);
  });

  it('is within the next 24h', () => {
    const now = Date.now();
    const mid = nextMidnightMs(now);
    expect(mid - now).toBeLessThanOrEqual(24 * 60 * 60 * 1000);
  });

  it('is the start of the following day', () => {
    // 15:30 local on some day → midnight is the next calendar day at 00:00.
    const noon = new Date(2026, 6, 15, 15, 30, 0, 0).getTime();
    const mid = new Date(nextMidnightMs(noon));
    expect(mid.getDate()).toBe(16);
    expect(mid.getHours()).toBe(0);
  });
});

describe('isMeteorViewable', () => {
  it('is true while the expiry is in the future', () => {
    expect(isMeteorViewable(2000, 1000)).toBe(true);
  });

  it('is false at or past expiry', () => {
    expect(isMeteorViewable(1000, 1000)).toBe(false);
    expect(isMeteorViewable(500, 1000)).toBe(false);
  });

  it('is false for missing/invalid expiry', () => {
    expect(isMeteorViewable(NaN, 1000)).toBe(false);
    expect(isMeteorViewable(undefined as unknown as number, 1000)).toBe(false);
  });
});
