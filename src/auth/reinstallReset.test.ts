import { clearStaleReinstallSession, ReinstallDeps } from './reinstallReset';
import { Session } from './session';

const SESSION: Session = {
  baseUrl: 'https://hs.example',
  userId: '@a:example',
  deviceId: 'DEV1',
  accessToken: 'tok',
};

function makeDeps(over: Partial<ReinstallDeps> = {}) {
  const clearAll = jest.fn().mockResolvedValue(undefined);
  const deps: ReinstallDeps = {
    loadSession: jest.fn().mockResolvedValue(SESSION),
    storeExists: jest.fn().mockResolvedValue(true),
    clearAll,
    ...over,
  };
  return { deps, clearAll };
}

describe('clearStaleReinstallSession', () => {
  it('does nothing when there is no persisted session (fresh install / signed out)', async () => {
    const { deps, clearAll } = makeDeps({ loadSession: jest.fn().mockResolvedValue(null) });
    expect(await clearStaleReinstallSession(deps)).toBe(false);
    expect(deps.storeExists).not.toHaveBeenCalled(); // short-circuits before probing
    expect(clearAll).not.toHaveBeenCalled();
  });

  it('keeps a genuine session when the crypto store still exists (normal launch / update)', async () => {
    const { deps, clearAll } = makeDeps({ storeExists: jest.fn().mockResolvedValue(true) });
    expect(await clearStaleReinstallSession(deps)).toBe(false);
    expect(clearAll).not.toHaveBeenCalled();
  });

  it('clears the session when the token outlived its store (delete+reinstall)', async () => {
    const { deps, clearAll } = makeDeps({ storeExists: jest.fn().mockResolvedValue(false) });
    expect(await clearStaleReinstallSession(deps)).toBe(true);
    expect(clearAll).toHaveBeenCalledTimes(1);
  });

  it('keeps the user signed in when the probe is inconclusive (fail-safe default true)', async () => {
    // Callers pass a storeExists that resolves true on error; assert we honour it.
    const { deps, clearAll } = makeDeps({ storeExists: jest.fn().mockResolvedValue(true) });
    expect(await clearStaleReinstallSession(deps)).toBe(false);
    expect(clearAll).not.toHaveBeenCalled();
  });
});
