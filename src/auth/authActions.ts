// Auth orchestration as pure, dependency-injected functions: the bridge and the
// session store are passed in, so this is unit-testable without React or native
// modules. useAuth is a thin state wrapper over these.

import { Session } from './session';

export type LoginResult = { userId: string; deviceId: string; accessToken: string };

export interface BridgeLike {
  call<T = unknown>(method: string, params?: unknown): Promise<T>;
}

export interface SessionStore {
  load(): Promise<Session | null>;
  save(session: Session): Promise<void>;
  clear(): Promise<void>;
}

function toSession(baseUrl: string, res: LoginResult): Session {
  return { baseUrl, userId: res.userId, deviceId: res.deviceId, accessToken: res.accessToken };
}

/**
 * Restore a stored session by rebuilding the client in the host. Returns the
 * session, or null if there was none or it was stale (stale tokens are cleared).
 */
export async function restoreStoredSession(
  bridge: BridgeLike,
  store: SessionStore,
): Promise<Session | null> {
  const session = await store.load();
  if (!session) return null;
  try {
    await bridge.call('restoreSession', session);
    return session;
  } catch {
    await store.clear();
    return null;
  }
}

export async function loginAction(
  bridge: BridgeLike,
  store: SessionStore,
  baseUrl: string,
  username: string,
  password: string,
): Promise<Session> {
  const res = await bridge.call<LoginResult>('login', { baseUrl, username, password });
  const session = toSession(baseUrl, res);
  await store.save(session);
  return session;
}

export async function registerAction(
  bridge: BridgeLike,
  store: SessionStore,
  baseUrl: string,
  token: string,
  username: string,
  password: string,
): Promise<Session> {
  const res = await bridge.call<LoginResult>('register', { baseUrl, token, username, password });
  const session = toSession(baseUrl, res);
  await store.save(session);
  return session;
}

export async function logoutAction(bridge: BridgeLike, store: SessionStore): Promise<void> {
  // Revoke token + stop client + wipe crypto store in the host. If that fails
  // (offline/server error), still clear the local token so the user is signed out.
  try {
    await bridge.call('logout');
  } catch {
    /* fall through to local clear */
  }
  await store.clear();
}
