import { useEffect, useState } from 'react';
import { MatrixBridge } from '../bridge/MatrixBridge';

export interface RoomMember {
  userId: string;
  membership: string; // 'join' | 'invite'
  isSelf: boolean;
  canRemove: boolean; // I have the power to kick this member
  avatarUrl: string | null; // profile-avatar mxc, or null (fall back to initial)
}

/** Loads a room's members and re-pulls when membership changes ('rooms-changed'). */
export function useRoomMembers(bridge: MatrixBridge, roomId: string) {
  const [members, setMembers] = useState<RoomMember[]>([]);
  const rb = bridge;

  useEffect(() => {
    let alive = true;
    const load = () => {
      rb.call<RoomMember[]>('getRoomMembers', { roomId })
        .then((m) => alive && setMembers(m))
        .catch(() => {
          /* transient; the next 'rooms-changed' retries */
        });
    };
    const off = rb.on('rooms-changed', load);
    load();
    return () => {
      alive = false;
      off();
    };
  }, [rb, roomId]);

  return members;
}
