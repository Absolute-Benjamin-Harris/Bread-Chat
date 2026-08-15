import { createForegroundCryptoRefresh } from './foregroundRefresh';

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

function bridgeMock(impl?: () => Promise<unknown>) {
  return { call: jest.fn(impl ?? (() => Promise.resolve({ refreshed: true }))) };
}

describe('createForegroundCryptoRefresh', () => {
  it('fires refreshCryptoState on background → active', () => {
    const bridge = bridgeMock();
    const handler = createForegroundCryptoRefresh(bridge, 'background');
    handler('active');
    expect(bridge.call).toHaveBeenCalledTimes(1);
    expect(bridge.call).toHaveBeenCalledWith('refreshCryptoState');
  });

  it('does not fire when launched already active and active repeats', () => {
    const bridge = bridgeMock();
    const handler = createForegroundCryptoRefresh(bridge, 'active');
    handler('active');
    expect(bridge.call).not.toHaveBeenCalled();
  });

  it('does not fire when leaving the foreground', () => {
    const bridge = bridgeMock();
    const handler = createForegroundCryptoRefresh(bridge, 'active');
    handler('inactive');
    handler('background');
    expect(bridge.call).not.toHaveBeenCalled();
  });

  it('fires once per re-entry, across repeated transitions', () => {
    const bridge = bridgeMock();
    const handler = createForegroundCryptoRefresh(bridge, 'active');
    handler('background');
    handler('active'); // 1st re-entry
    handler('active'); // repeat — no fire
    handler('inactive');
    handler('active'); // 2nd re-entry (iOS passes through 'inactive')
    expect(bridge.call).toHaveBeenCalledTimes(2);
  });

  it('swallows a rejected refresh call (best-effort)', async () => {
    const bridge = bridgeMock(() => Promise.reject(new Error('no session')));
    const handler = createForegroundCryptoRefresh(bridge, 'background');
    expect(() => handler('active')).not.toThrow();
    await flush(); // an unhandled rejection here would fail the test run
    expect(bridge.call).toHaveBeenCalledTimes(1);
    // Still retries on the next re-entry after a failure.
    handler('background');
    handler('active');
    await flush();
    expect(bridge.call).toHaveBeenCalledTimes(2);
  });
});
