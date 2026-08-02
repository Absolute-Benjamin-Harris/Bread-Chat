import { useCallback, useEffect, useMemo, useState } from 'react';
import { MatrixBridge } from '../bridge/MatrixBridge';
import {
  loginAction,
  logoutAction,
  registerAction,
  restoreStoredSession,
  SessionStore,
} from './authActions';
import { Session } from './session';
import {
  clearNativeSession,
  loadNativeSession,
  saveNativeSession,
} from '../bridge/nativeSession';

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
    restoreStoredSession(bridge, store).then((session) => {
      if (cancelled) return;
      setState(session ? { status: 'signedIn', session } : { status: 'signedOut' });
    });
    return () => {
      cancelled = true;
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
