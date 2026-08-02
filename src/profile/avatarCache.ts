// Resolves a profile-avatar mxc to a displayable data URI, exactly once per mxc.
//
// The same picture appears in many places (chat sender avatars, room list, member
// lists), so a naive `resolveAvatar` call per render would re-download it every
// time. We memoise by mxc at module scope: the first caller for an mxc kicks off
// the download; concurrent + later callers share that one promise. Results (and
// nulls) are cached for the app session — an avatar_url is content-addressed, so a
// changed picture is a new mxc and busts the cache naturally.

import { useEffect, useState } from 'react';
import { MatrixBridge } from '../bridge/MatrixBridge';

const cache = new Map<string, Promise<string | null>>();

/**
 * Resolve an avatar mxc to a `data:` URI (or null when there's no avatar / it can't
 * be fetched). Deduped across callers by mxc for the session.
 */
export function resolveAvatarUri(appBridge: MatrixBridge, mxc: string | null | undefined): Promise<string | null> {
  if (!mxc) return Promise.resolve(null);
  const hit = cache.get(mxc);
  if (hit) return hit;
  const bridge = appBridge;
  const p = bridge
    .call<{ dataUri: string | null }>('resolveAvatar', { mxc }, 30000)
    .then((r) => r?.dataUri ?? null)
    .catch(() => {
      // Drop the failed entry so a later render can retry (transient network),
      // rather than caching the failure for the whole session.
      cache.delete(mxc);
      return null;
    });
  cache.set(mxc, p);
  return p;
}

/** Test-only: clear the memoised entries. */
export function _clearAvatarCache(): void {
  cache.clear();
}

/**
 * Subscribe a component to an avatar mxc's resolved data URI. Returns null while
 * loading, when `mxc` is null, or when the fetch fails — callers render their
 * initial/emoji fallback in that case.
 */
export function useAvatarUri(bridge: MatrixBridge, mxc: string | null | undefined): string | null {
  const [uri, setUri] = useState<string | null>(null);

  useEffect(() => {
    if (!mxc) {
      setUri(null);
      return;
    }
    let alive = true;
    resolveAvatarUri(bridge, mxc).then((u) => {
      if (alive) setUri(u);
    });
    return () => {
      alive = false;
    };
  }, [bridge, mxc]);

  return uri;
}
