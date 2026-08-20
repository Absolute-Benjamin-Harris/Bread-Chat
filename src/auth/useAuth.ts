import { useCallback, useEffect, useMemo, useState } from 'react';
import { MatrixBridge } from '../bridge/MatrixBridge';
import {
  loginAction,
  logoutAction,
  registerAction,
  restoreStoredSession,
  SessionStore,
} from './authActions';
import { Session, clearSession } from './session';
import {
  clearNativeSession,
  loadNativeSession,
  saveNativeSession,
} from '../bridge/nativeSession';
import { clearStaleReinstallSession } from './reinstallReset';

export type AuthState =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'signedIn'; session: Session };

// The persisted session IS the native device's session (its own device_id + token),
// so restoring it lines up with the native crypto store.
const nativeStore: SessionStore = {
  load: loadNativeSession,
  save: saveNativeSession,
  clear: clearNativeSession,
};

/**
 * Owns auth state on the RN side, driving the native Rust session. The orchestration
 * lives in authActions (pure, unit-tested) over the bridge; this maps it onto React
 * state and marks the native session active so screens read from it.
 */
export function useAuth(bridge: MatrixBridge) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  const store = useMemo(() => nativeStore, []);

  useEffect(() => {
    let cancelled = false;
    // First, drop any session left behind by an iOS delete+reinstall (Keychain survives app
    // deletion; the App-Group crypto store does not). If one is cleared, we're signed out and
    // must NOT try to restore it.
    clearStaleReinstallSession({
      loadSession: loadNativeSession,
      // Default to `true` (store present) if the probe fails, so an unknown/rejected call keeps
      // the user signed in rather than wrongly wiping a valid session.
      storeExists: () => bridge.call<boolean>('nativeSessionStoreExists').catch(() => true),
      clearAll: async () => {
        await clearNativeSession();
        await clearSession(); // legacy WebView-era token, if any
        // Purge the NSE's shared-Keychain copy too (best-effort; iOS-only, no-op elsewhere).
        await bridge.call('clearSessionForNSE').catch(() => {});
      },
    })
      .then((cleared) => (cleared ? null : restoreStoredSession(bridge, store)))
      .then((session) => {
        if (cancelled) return;
        setState(session ? { status: 'signedIn', session } : { status: 'signedOut' });
      });
    return () => {
      cancelled = true;
    };
  }, [bridge, store]);

  // Native session lifecycle events. 'session-tokens-changed' fires when the SDK renews the
  // access token on this same device (handle_refresh_tokens) — persist the rotated pair so the
  // next cold launch uses it. 'auth-invalid' fires only when the token is genuinely rejected
  // and could not be refreshed — the ONE place a clean sign-out (wiping the session) is correct.
  useEffect(() => {
    const offTokens = bridge.on('session-tokens-changed', (d) => {
      const t = d as { accessToken?: unknown; refreshToken?: unknown } | null;
      const accessToken = typeof t?.accessToken === 'string' ? t.accessToken : undefined;
      if (!accessToken) return;
      const refreshToken = typeof t?.refreshToken === 'string' ? t.refreshToken : undefined;
      void store.load().then((cur) => {
        if (!cur) return;
        const next: Session = { ...cur, accessToken, ...(refreshToken ? { refreshToken } : {}) };
        return store.save(next).then(() => {
          setState({ status: 'signedIn', session: next });
          // Keep the NSE's shared-Keychain copy in sync so killed-app push decryption uses
          // the rotated token (best-effort; a failure only degrades notifications).
          void bridge.call('saveSessionForNSE', next).catch(() => {});
        });
      });
    });
    const offInvalid = bridge.on('auth-invalid', () => {
      void logoutAction(bridge, store).finally(() => setState({ status: 'signedOut' }));
    });
    return () => {
      offTokens();
      offInvalid();
    };
  }, [bridge, store]);

  const login = useCallback(
    async (baseUrl: string, username: string, password: string) => {
      const session = await loginAction(bridge, store, baseUrl, username, password);
      setState({ status: 'signedIn', session });
    },
    [bridge, store],
  );

  const register = useCallback(
    async (baseUrl: string, token: string, username: string, password: string) => {
      const session = await registerAction(bridge, store, baseUrl, token, username, password);
      setState({ status: 'signedIn', session });
    },
    [bridge, store],
  );

  const logout = useCallback(async () => {
    await logoutAction(bridge, store);
    setState({ status: 'signedOut' });
  }, [bridge, store]);

  return { state, login, register, logout };
}
