// Auth orchestration as pure, dependency-injected functions: the bridge and the
// session store are passed in, so this is unit-testable without React or native
// modules. useAuth is a thin state wrapper over these.

import { Session } from './session';

export type LoginResult = {
  userId: string;
  deviceId: string;
  accessToken: string;
  refreshToken?: string;
};

export interface BridgeLike {
  call<T = unknown>(method: string, params?: unknown): Promise<T>;
}

export interface SessionStore {
  load(): Promise<Session | null>;
  save(session: Session): Promise<void>;
  clear(): Promise<void>;
}

function toSession(baseUrl: string, res: LoginResult): Session {
  return {
    baseUrl,
    userId: res.userId,
    deviceId: res.deviceId,
    accessToken: res.accessToken,
    ...(res.refreshToken ? { refreshToken: res.refreshToken } : {}),
  };
}

// The native at-rest-encryption migration deliberately FAILS restore with this marker to
// force one clean re-login (see resume_session's legacy-plaintext-store guard in lib.rs).
// It is the ONLY restore failure for which clearing the stored session is correct.
const LEGACY_PLAINTEXT_MARKER = 'legacy-plaintext-store';

export interface RestoreOptions {
  /** Extra attempts after the first (each backed off). */
  retries?: number;
  /** Base backoff between attempts, multiplied by the attempt number. */
  delayMs?: number;
  /** Injectable sleep for deterministic tests. */
  sleep?: (ms: number) => Promise<void>;
}

function errorText(e: unknown): string {
  if (typeof e === 'string') return e;
  if (e instanceof Error) return e.message;
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message);
  return '';
}

/**
 * Restore a stored session by rebuilding the client in the host.
 *
 * `restoreSession` (native `resume_session`) is a LOCAL, non-network op — its failures are
 * recoverable store/lock hiccups (SQLite open under memory pressure, cross-process lock
 * contention with the NSE), NOT an invalid token. Wiping the session on those forced a
 * re-login that minted a NEW device_id — the root of device sprawl. So we NEVER clear on a
 * generic failure: we retry, then keep the user signed in on the still-valid stored session
 * and let the native sync loop reconcile once the store opens. A genuinely-invalid token is a
 * separate signal handled via the `auth-invalid` event, not here.
 *
 * The one exception is the legacy-plaintext-store migration, which intentionally fails restore
 * to force a single clean re-login; that error clears the session and drops to login.
 */
export async function restoreStoredSession(
  bridge: BridgeLike,
  store: SessionStore,
  opts: RestoreOptions = {},
): Promise<Session | null> {
  const session = await store.load();
  if (!session) return null;

  const retries = opts.retries ?? 3;
  const delayMs = opts.delayMs ?? 500;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      await bridge.call('restoreSession', session);
      return session;
    } catch (e) {
      if (errorText(e).includes(LEGACY_PLAINTEXT_MARKER)) {
        await store.clear();
        return null;
      }
      if (attempt < retries) await sleep(delayMs * (attempt + 1));
    }
  }
  // Retries exhausted on a recoverable failure: stay signed in on the stored session rather
  // than forcing a re-login (which would mint a new device). Never clear here.
  return session;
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
