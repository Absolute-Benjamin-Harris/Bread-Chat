import { useCallback, useEffect, useState } from 'react';
import { MatrixBridge } from '../bridge/MatrixBridge';

/**
 * The room's currently-viewable meteor messages as a `userId → expiresAt` map (the
 * host has already dropped expired ones). Refreshes on room sync ('rooms-changed'),
 * and exposes `refresh` to re-pull immediately after an upload/clear. Drives the
 * avatar glow on the Meteor Message screen.
 */
export function useMeteorMessages(bridge: MatrixBridge, roomId: string) {
  const [meteors, setMeteors] = useState<Record<string, number>>({});
  const rb = bridge;

  const refresh = useCallback(() => {
    return rb
      .call<{ meteors: { userId: string; expiresAt: number }[] }>('listMeteorMessages', { roomId })
      .then((r) => {
        const map: Record<string, number> = {};
        for (const m of r.meteors) map[m.userId] = m.expiresAt;
        setMeteors(map);
      })
      .catch(() => {
        /* transient; the next 'rooms-changed' retries */
      });
  }, [rb, roomId]);

  useEffect(() => {
    const off = rb.on('rooms-changed', refresh);
    void refresh();
    return off;
  }, [rb, refresh]);

  return { meteors, refresh };
}
