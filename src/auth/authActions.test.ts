import {
  BridgeLike,
  loginAction,
  logoutAction,
  registerAction,
  restoreStoredSession,
  SessionStore,
} from './authActions';

const STORED = {
  baseUrl: 'https://hs.example.com',
  userId: '@sam:hs.example.com',
  deviceId: 'DEV1',
  accessToken: 'tok',
};

function makeStore(overrides: Partial<SessionStore> = {}): jest.Mocked<SessionStore> {
  return {
    load: jest.fn().mockResolvedValue(null),
    save: jest.fn().mockResolvedValue(undefined),
    clear: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  } as jest.Mocked<SessionStore>;
}

function makeBridge(call: jest.Mock): BridgeLike {
  return { call };
}

describe('restoreStoredSession', () => {
  it('returns null and does not touch the bridge when nothing is stored', async () => {
    const call = jest.fn();
    const store = makeStore({ load: jest.fn().mockResolvedValue(null) });
    expect(await restoreStoredSession(makeBridge(call), store)).toBeNull();
    expect(call).not.toHaveBeenCalled();
  });

  it('restores via the bridge and returns the stored session', async () => {
    const call = jest.fn().mockResolvedValue({});
    const store = makeStore({ load: jest.fn().mockResolvedValue(STORED) });
    expect(await restoreStoredSession(makeBridge(call), store)).toEqual(STORED);
    expect(call).toHaveBeenCalledWith('restoreSession', STORED);
    expect(store.clear).not.toHaveBeenCalled();
  });

  // No sleeping in tests: retries are immediate.
  const fast = { retries: 3, sleep: async () => {} };

  it('clears and returns null only on the legacy-plaintext-store migration error', async () => {
    const call = jest
      .fn()
      .mockRejectedValue(new Error('legacy-plaintext-store: re-login required for at-rest encryption'));
    const store = makeStore({ load: jest.fn().mockResolvedValue(STORED) });
    expect(await restoreStoredSession(makeBridge(call), store, fast)).toBeNull();
    expect(store.clear).toHaveBeenCalledTimes(1);
  });

  it('does NOT clear the session on a recoverable store/lock failure — stays signed in', async () => {
    // A transient local failure must not wipe the session (that mints a new device / sprawl).
    const call = jest.fn().mockRejectedValue(new Error('the database connection is closing'));
    const store = makeStore({ load: jest.fn().mockResolvedValue(STORED) });
    expect(await restoreStoredSession(makeBridge(call), store, fast)).toEqual(STORED);
    expect(store.clear).not.toHaveBeenCalled();
    // First attempt + the configured retries.
    expect(call).toHaveBeenCalledTimes(fast.retries + 1);
  });

  it('returns the session as soon as a retry succeeds', async () => {
    const call = jest
      .fn()
      .mockRejectedValueOnce(new Error('store busy'))
      .mockResolvedValueOnce({});
    const store = makeStore({ load: jest.fn().mockResolvedValue(STORED) });
    expect(await restoreStoredSession(makeBridge(call), store, fast)).toEqual(STORED);
    expect(call).toHaveBeenCalledTimes(2);
    expect(store.clear).not.toHaveBeenCalled();
  });
});

describe('loginAction', () => {
  it('calls login, persists the session, and returns it', async () => {
    const call = jest.fn().mockResolvedValue({ userId: '@a:hs', deviceId: 'D', accessToken: 'T' });
    const store = makeStore();

    const session = await loginAction(makeBridge(call), store, 'https://hs', 'a', 'pw');

    expect(call).toHaveBeenCalledWith('login', { baseUrl: 'https://hs', username: 'a', password: 'pw' });
    const expected = { baseUrl: 'https://hs', userId: '@a:hs', deviceId: 'D', accessToken: 'T' };
    expect(store.save).toHaveBeenCalledWith(expected);
    expect(session).toEqual(expected);
  });

  it('propagates a login failure and does not persist', async () => {
    const call = jest.fn().mockRejectedValue(new Error('M_FORBIDDEN'));
    const store = makeStore();
    await expect(loginAction(makeBridge(call), store, 'https://hs', 'a', 'bad')).rejects.toThrow('M_FORBIDDEN');
    expect(store.save).not.toHaveBeenCalled();
  });
});

describe('registerAction', () => {
  it('calls register with the token and persists the session', async () => {
    const call = jest.fn().mockResolvedValue({ userId: '@new:hs', deviceId: 'D2', accessToken: 'T2' });
    const store = makeStore();

    const session = await registerAction(makeBridge(call), store, 'https://hs', 'mytoken', 'new', 'pw');

    expect(call).toHaveBeenCalledWith('register', {
      baseUrl: 'https://hs',
      token: 'mytoken',
      username: 'new',
      password: 'pw',
    });
    expect(store.save).toHaveBeenCalledWith({
      baseUrl: 'https://hs',
      userId: '@new:hs',
      deviceId: 'D2',
      accessToken: 'T2',
    });
    expect(session.userId).toBe('@new:hs');
  });
});

describe('logoutAction', () => {
  it('revokes via the host, then clears the stored session', async () => {
    const call = jest.fn().mockResolvedValue({ ok: true });
    const store = makeStore();
    await logoutAction(makeBridge(call), store);
    expect(call).toHaveBeenCalledWith('logout');
    expect(store.clear).toHaveBeenCalledTimes(1);
  });

  it('still clears locally when the host/server call fails', async () => {
    const call = jest.fn().mockRejectedValue(new Error('offline'));
    const store = makeStore();
    await logoutAction(makeBridge(call), store);
    expect(store.clear).toHaveBeenCalledTimes(1);
  });
});
