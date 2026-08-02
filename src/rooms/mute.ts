// Pure, RN-free logic for per-chat notification muting, so it unit-tests in Node.
// Persistence (muteStore) and the details-screen UI wire these to SecureStore and
// the notification gate. A room is muted until an epoch-ms timestamp, or forever
// (`null` = "always"); a room absent from the map is not muted.

export type MuteDuration = '1h' | '8h' | 'always';

/** roomId → mute expiry. A number is an epoch-ms expiry; `null` means "always"
 *  (no expiry). A room absent from the map is not muted. */
export type MuteMap = Record<string, number | null>;

const HOUR_MS = 60 * 60 * 1000;

/** The pickable durations, in menu order, with their button copy. */
export const MUTE_OPTIONS: { duration: MuteDuration; label: string }[] = [
  { duration: '1h', label: 'Mute for 1 hour' },
  { duration: '8h', label: 'Mute for 8 hours' },
  { duration: 'always', label: 'Mute always' },
];

/** Resolve a chosen duration to an expiry timestamp (`null` = forever). */
export function muteUntil(duration: MuteDuration, now: number): number | null {
  switch (duration) {
    case '1h':
      return now + HOUR_MS;
    case '8h':
      return now + 8 * HOUR_MS;
    case 'always':
      return null;
  }
}

/** Whether an entry (as read from a MuteMap) is muting right now. `undefined`
 *  (not in the map) is not muted; `null` is muted forever; a number mutes until
 *  it passes. */
export function isMuted(until: number | null | undefined, now: number): boolean {
  if (until === undefined) return false;
  if (until === null) return true;
  return now < until;
}

/** A short status line for the details screen, or `null` when not muted. */
export function muteStatusLabel(until: number | null | undefined, now: number): string | null {
  if (!isMuted(until, now)) return null;
  // Past the guard, `until` is either null (always) or a future number; `== null`
  // narrows out both null and the unreachable undefined so the maths below is safe.
  if (until == null) return 'Notifications off';
  const mins = Math.max(1, Math.round((until - now) / 60000));
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m ? `Muted for ${h}h ${m}m` : `Muted for ${h}h`;
  }
  return `Muted for ${mins}m`;
}

/** Drop entries whose timed mute has already elapsed, so the store stays small. */
export function pruneExpired(map: MuteMap, now: number): MuteMap {
  const out: MuteMap = {};
  for (const [roomId, until] of Object.entries(map)) {
    if (isMuted(until, now)) out[roomId] = until;
  }
  return out;
}
