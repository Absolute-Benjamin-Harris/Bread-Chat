import { useCallback, useEffect, useRef, useState } from 'react';
import { MatrixBridge } from '../bridge/MatrixBridge';

// The `m.typing` server-side lifetime we ask for (ms) and how often we refresh it
// while the user keeps typing (must be < lifetime so it never lapses mid-typing).
const TYPING_LIFETIME = 4000;
const REFRESH_AFTER = 3000;

/** The userIds currently typing in a room (others only) — drives the indicator. */
export function useTyping(bridge: MatrixBridge, roomId: string): string[] {
  const [userIds, setUserIds] = useState<string[]>([]);
  const rb = bridge;

  useEffect(() => {
    let alive = true;
    setUserIds([]);
    // Seed from the current set so an already-typing peer shows immediately.
    rb.call<{ userIds: string[] }>('getTyping', { roomId })
      .then((r) => alive && setUserIds(r?.userIds ?? []))
      .catch(() => {
        /* no-op; the next typing event fills it in */
      });
    const off = rb.on('typing-changed', (d) => {
      const data = d as { roomId?: string; userIds?: string[] };
      if (data?.roomId === roomId) setUserIds(Array.isArray(data.userIds) ? data.userIds : []);
    });
    return () => {
      alive = false;
      off();
    };
  }, [rb, roomId]);

  return userIds;
}

/**
 * Broadcasts my own typing state. Call `notify(hasText)` on every composer change:
 * it refreshes an `m.typing` true at most every {@link REFRESH_AFTER}ms while there's
 * text, and debounces a false once typing pauses. `stop()` ends it immediately (send
 * / clear / leaving the chat).
 */
export function useTypingSender(bridge: MatrixBridge, roomId: string) {
  const typing = useRef(false);
  const lastTrue = useRef(0);
  const stopTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rb = bridge;

  const send = useCallback(
    (isTyping: boolean) => {
      rb.call('sendTyping', { roomId, typing: isTyping }).catch(() => {});
    },
    [rb, roomId],
  );

  const stop = useCallback(() => {
    if (stopTimer.current) {
      clearTimeout(stopTimer.current);
      stopTimer.current = null;
    }
    if (typing.current) {
      typing.current = false;
      send(false);
    }
  }, [send]);

  const notify = useCallback(
    (hasText: boolean) => {
      if (!hasText) {
        stop();
        return;
      }
      const now = Date.now();
      if (!typing.current || now - lastTrue.current > REFRESH_AFTER) {
        typing.current = true;
        lastTrue.current = now;
        send(true);
      }
      if (stopTimer.current) clearTimeout(stopTimer.current);
      stopTimer.current = setTimeout(stop, TYPING_LIFETIME);
    },
    [send, stop],
  );

  // Stop typing when the composer unmounts (leaving the chat).
  useEffect(() => () => stop(), [stop]);

  return { notify, stop };
}
