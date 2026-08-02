// Sizing for the round photo-capture UI (image reactions, group + profile pictures).
// These were fixed pixel constants tuned for a phone, so on an iPad's much larger screen
// the framing circle looked tiny. Size them to the device instead — a fraction of the
// shorter screen edge, clamped so phones stay as before and huge screens don't overshoot.
// Pure so it unit-tests in Node; the components read live window dimensions.

/**
 * Diameter of the camera's round framing mask (the clear centre you shoot through).
 * ~0.8 of the shorter edge, clamped to keep small phones ≥ the old ~300 and cap growth
 * on tablets.
 */
export function framingCircleDiameter(width: number, height: number): number {
  const short = Math.min(width, height);
  return Math.round(Math.max(300, Math.min(short * 0.8, 620)));
}

/**
 * Side length of the masking ring: its thick border darkens everything outside the
 * circle, so it must extend past the furthest screen corner in any orientation. Circle
 * diameter plus twice the screen diagonal guarantees full coverage on any device.
 */
export function maskRingSize(width: number, height: number, circle: number): number {
  return Math.ceil(circle + 2 * Math.hypot(width, height));
}

/**
 * Diameter of the "keep this photo?" confirm preview circle. Smaller than the framing
 * circle (it sits inside a card), but still scales up on larger screens; phones keep the
 * previous 220.
 */
export function confirmCircleDiameter(width: number, height: number): number {
  const short = Math.min(width, height);
  return Math.round(Math.max(220, Math.min(short * 0.42, 420)));
}
