import { useCallback, useEffect, useState } from 'react';
import { MatrixBridge } from '../bridge/MatrixBridge';
import { Session } from '../auth/session';
import { serverNameFromUserId } from '../matrix/userId';
import { ROSTER_LOCALPARTS } from '../matrix/roster';
import { DirectoryUser, rosterUserIds } from './directMessages';

export type ServerUsersState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; users: DirectoryUser[] };

const SEARCH_DEBOUNCE_MS = 250;

/**
 * Loads the people-picker list. With no term it's the users this client already
 * knows (host-side `client.getUsers()` — zero config, no maintained list). As the
 * user types, the term is debounced and re-queried so the host can also search the
 * server directory to surface people we don't yet share a room with.
 */
export function useServerUsers(bridge: MatrixBridge, session: Session, enabled: boolean, term: string) {
  const [state, setState] = useState<ServerUsersState>({ status: 'loading' });
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey((k) => k + 1), []);
  const rb = bridge;

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const handle = setTimeout(async () => {
      if (alive) setState({ status: 'loading' });
      try {
        const serverName = serverNameFromUserId(session.userId);
        const roster = rosterUserIds(ROSTER_LOCALPARTS, serverName, session.userId);
        const users = await rb.call<DirectoryUser[]>('listUsers', { roster, term });
        if (alive) setState({ status: 'ready', users });
      } catch (e) {
        if (alive) setState({ status: 'error', message: String((e as Error)?.message ?? e) });
      }
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      alive = false;
      clearTimeout(handle);
    };
  }, [rb, session.userId, enabled, term, reloadKey]);

  return { state, reload };
}
