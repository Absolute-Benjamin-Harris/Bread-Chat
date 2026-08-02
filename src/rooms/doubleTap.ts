export const DOUBLE_TAP_MS = 300; // two taps within this window count as a double-tap

/**
 * Double-tap detection state transition (pure — unit tested). Given the previous
 * tap timestamp and the current one, report whether this tap completes a
 * double-tap and what the stored "last tap" time should become (reset to 0 after
 * a double so a third tap starts fresh).
 */
export function registerTap(
  lastTs: number,
  now: number,
  windowMs = DOUBLE_TAP_MS,
): { isDouble: boolean; last: number } {
  if (lastTs > 0 && now - lastTs < windowMs) return { isDouble: true, last: 0 };
  return { isDouble: false, last: now };
}
