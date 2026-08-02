// Dynamic Type: scale the type ramp by the OS font-size setting so users with larger
// accessibility text sizes can read Bread Chat. We scale EXPLICITLY (rather than relying
// on RN's implicit `allowFontScaling`) for two reasons: our variants pin a `lineHeight`,
// which RN's fontSize scaling would leave fixed → clipped/overlapping lines; and we want
// a sane upper cap so fixed chrome (header, tab bar) doesn't shatter at the largest
// accessibility sizes. Pure + unit-tested; the themed `Text` reads the live scale.

import { typography, type TypeVariant } from './typography';

// Don't shrink below the designed size (keeps small text legible), and cap growth so
// the layout survives the biggest accessibility sizes while still clearly enlarging.
export const MIN_FONT_SCALE = 1;
export const MAX_FONT_SCALE = 1.5;

/** Clamp the OS `fontScale` (from useWindowDimensions) into our supported range. */
export function clampFontScale(scale: number): number {
  if (!Number.isFinite(scale) || scale <= 0) return 1;
  return Math.min(MAX_FONT_SCALE, Math.max(MIN_FONT_SCALE, scale));
}

/**
 * A variant's style with `fontSize` and `lineHeight` scaled together by the clamped OS
 * font scale (so enlarged text keeps its proportional spacing). `fontFamily` and any
 * other fields pass through unchanged.
 */
export function scaleTypography(variant: TypeVariant, scale: number) {
  const t = typography[variant];
  const s = clampFontScale(scale);
  return {
    ...t,
    fontSize: Math.round(t.fontSize * s),
    lineHeight: Math.round(t.lineHeight * s),
  };
}

/** Scale an arbitrary point value (e.g. a raw StyleSheet fontSize) by the clamped scale. */
export function scaleFont(size: number, scale: number): number {
  return Math.round(size * clampFontScale(scale));
}
