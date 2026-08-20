import { withRetry } from './pusherRetry';

const noSleep = () => Promise.resolve();

describe('withRetry', () => {
  it('returns the value on a first-attempt success without sleeping', async () => {
    const sleep = jest.fn(noSleep);
    const res = await withRetry(async () => 'token', { sleep });
    expect(res).toEqual({ ok: true, value: 'token', attempts: 1 });
    expect(sleep).not.toHaveBeenCalled();
  });

  it('recovers from a slow start and reports how many attempts it took', async () => {
    let calls = 0;
    const fn = jest.fn(async () => {
      calls++;
      if (calls < 3) throw new Error('timeout');
      return 'token';
    });
    const res = await withRetry(fn, { sleep: noSleep });
    expect(res.ok).toBe(true);
    expect(res.value).toBe('token');
    expect(res.attempts).toBe(3);
  });

  it('backs off linearly between attempts', async () => {
    const waits: number[] = [];
    const sleep = jest.fn(async (ms: number) => {
      waits.push(ms);
    });
    await withRetry(async () => Promise.reject(new Error('nope')), {
      retries: 3,
      delayMs: 1000,
      sleep,
    });
    expect(waits).toEqual([1000, 2000, 3000]);
  });

  it('never throws, and reports the last failure reason', async () => {
    const res = await withRetry(async () => Promise.reject(new Error('ETIMEDOUT reaching host')), {
      retries: 2,
      sleep: noSleep,
    });
    expect(res.ok).toBe(false);
    expect(res.attempts).toBe(3);
    expect(res.reason).toContain('ETIMEDOUT');
  });

  it('truncates and flattens a noisy error into one short line', async () => {
    const noisy = new Error(`line one\n   line two ${'x'.repeat(200)}`);
    const res = await withRetry(async () => Promise.reject(noisy), { retries: 0, sleep: noSleep });
    expect(res.reason).not.toContain('\n');
    expect((res.reason ?? '').length).toBeLessThanOrEqual(80);
  });
});
