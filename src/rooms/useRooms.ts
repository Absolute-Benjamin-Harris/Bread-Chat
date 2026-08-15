import { useCallback, useEffect, useState } from 'react';
import { BridgeClient } from '../bridge/BridgeClient';
import { RoomSnapshot } from './types';
import { sortRooms } from './roomOrder';

/** Subscribes to the joined-room list, re-pulling it when the native SDK signals a change. */
export function useRooms(bridge: BridgeClient) {
  const [rooms, setRooms] = useState<RoomSnapshot[]>([]);
  const [syncState, setSyncState] = useState<string | null>(null);
  // True once the first getRooms pull has resolved — lets the screen tell "still
  // loading" apart from "genuinely no chats" instead of flashing the empty state.
  const [loaded, setLoaded] = useState(false);

  const refresh = useCallback(async () => {
    try {
      // RN owns the display order (invites → pinned → recent) via the pure,
      // unit-tested sortRooms, so the list is correct regardless of host order.
      setRooms(sortRooms(await bridge.call<RoomSnapshot[]>('getRooms')));
      setLoaded(true);
    } catch {
      // transient; the next 'rooms-changed' will retry
    }
  }, [bridge]);

  useEffect(() => {
    const offRooms = bridge.on('rooms-changed', () => void refresh());
    const offSync = bridge.on('sync', (d) => setSyncState((d as any)?.state ?? null));
    void refresh();
    return () => {
      offRooms();
      offSync();
    };
  }, [bridge, refresh]);

  return { rooms, syncState, loaded, refresh };
}
