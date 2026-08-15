// Pure layout math for inline media thumbnails (image/video bubbles). Kept out of the
// component so it's unit-testable and shared, rather than duplicated per bubble.

/**
 * Fit an image of natural `width`×`height` into a `maxW`×`maxH` box, preserving aspect
 * ratio (the largest size that fits within both bounds). When the natural dimensions are
 * unknown (0 — e.g. a message whose `info.w/h` never arrived), falls back to a square so
 * the bubble still has a sensible size until the real dimensions are measured on load.
 */
export function thumbSize(
  width: number,
  height: number,
  maxW: number,
  maxH: number,
): { width: number; height: number } {
  const ratio = width && height ? width / height : 1;
  let w = maxW;
  let h = Math.round(maxW / ratio);
  if (h > maxH) {
    h = maxH;
    w = Math.round(maxH * ratio);
  }
  return { width: w, height: h };
}

/** Whether we know the media's true aspect (both dims present) — drives cover vs contain
 *  so an as-yet-unmeasured image is shown whole (letterboxed) rather than cropped. */
export function hasKnownAspect(width: number, height: number): boolean {
  return width > 0 && height > 0;
}
