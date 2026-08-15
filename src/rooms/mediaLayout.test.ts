import { hasKnownAspect, thumbSize } from './mediaLayout';

describe('thumbSize', () => {
  const MAX_W = 220;
  const MAX_H = 280;

  it('caps a landscape image to the max width and scales height down', () => {
    // 16:9 → limited by width
    expect(thumbSize(1600, 900, MAX_W, MAX_H)).toEqual({ width: 220, height: 124 });
  });

  it('caps a tall portrait image to the max height and scales width down', () => {
    // 9:16 → would be 220×391, clamps to height 280 → 158×280
    expect(thumbSize(900, 1600, MAX_W, MAX_H)).toEqual({ width: 158, height: 280 });
  });

  it('renders a square for a square image', () => {
    expect(thumbSize(500, 500, MAX_W, MAX_H)).toEqual({ width: 220, height: 220 });
  });

  it('falls back to a square when dimensions are unknown', () => {
    expect(thumbSize(0, 0, MAX_W, MAX_H)).toEqual({ width: 220, height: 220 });
    expect(thumbSize(100, 0, MAX_W, MAX_H)).toEqual({ width: 220, height: 220 });
  });

  it('preserves aspect ratio within the bounds', () => {
    const { width, height } = thumbSize(1200, 800, MAX_W, MAX_H);
    expect(width).toBe(220);
    expect(width / height).toBeCloseTo(1200 / 800, 1);
  });
});

describe('hasKnownAspect', () => {
  it('is true only when both dimensions are positive', () => {
    expect(hasKnownAspect(100, 200)).toBe(true);
    expect(hasKnownAspect(0, 200)).toBe(false);
    expect(hasKnownAspect(100, 0)).toBe(false);
    expect(hasKnownAspect(0, 0)).toBe(false);
  });
});
