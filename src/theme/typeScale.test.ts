import {
  clampFontScale,
  MAX_FONT_SCALE,
  MIN_FONT_SCALE,
  scaleFont,
  scaleTypography,
} from './typeScale';
import { typography } from './typography';

describe('clampFontScale', () => {
  it('passes through a scale within range', () => {
    expect(clampFontScale(1.2)).toBe(1.2);
  });

  it('does not shrink below the designed size', () => {
    expect(clampFontScale(0.8)).toBe(MIN_FONT_SCALE);
  });

  it('caps very large accessibility sizes', () => {
    expect(clampFontScale(3.1)).toBe(MAX_FONT_SCALE);
  });

  it('falls back to 1 for bad input', () => {
    expect(clampFontScale(0)).toBe(1);
    expect(clampFontScale(Number.NaN)).toBe(1);
    expect(clampFontScale(-2)).toBe(1);
  });
});

describe('scaleTypography', () => {
  it('is a no-op at scale 1', () => {
    expect(scaleTypography('body', 1)).toEqual(typography.body);
  });

  it('scales fontSize and lineHeight together, keeping fontFamily', () => {
    const scaled = scaleTypography('body', 1.5);
    expect(scaled.fontSize).toBe(Math.round(typography.body.fontSize * 1.5));
    expect(scaled.lineHeight).toBe(Math.round(typography.body.lineHeight * 1.5));
    expect(scaled.fontFamily).toBe(typography.body.fontFamily);
  });

  it('respects the cap', () => {
    const scaled = scaleTypography('title', 5);
    expect(scaled.fontSize).toBe(Math.round(typography.title.fontSize * MAX_FONT_SCALE));
  });
});

describe('scaleFont', () => {
  it('scales and rounds a raw point size', () => {
    expect(scaleFont(16, 1.25)).toBe(20);
    expect(scaleFont(16, 1)).toBe(16);
    expect(scaleFont(16, 5)).toBe(Math.round(16 * MAX_FONT_SCALE));
  });
});
