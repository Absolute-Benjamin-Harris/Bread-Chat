import { confirmCircleDiameter, framingCircleDiameter, maskRingSize } from './cameraCircle';

// Representative windows: a phone (iPhone 14) and an iPad (11" portrait).
const PHONE = { w: 390, h: 844 };
const IPAD = { w: 834, h: 1194 };

describe('framingCircleDiameter', () => {
  it('keeps phones at roughly the previous size (≥ 300)', () => {
    const d = framingCircleDiameter(PHONE.w, PHONE.h);
    expect(d).toBeGreaterThanOrEqual(300);
    expect(d).toBeLessThanOrEqual(320);
  });

  it('is much larger on an iPad', () => {
    expect(framingCircleDiameter(IPAD.w, IPAD.h)).toBeGreaterThan(
      framingCircleDiameter(PHONE.w, PHONE.h) + 200,
    );
  });

  it('uses the shorter edge and caps growth', () => {
    // Landscape iPad → shorter edge is the height; still capped at 620.
    expect(framingCircleDiameter(1194, 834)).toBe(620);
  });
});

describe('maskRingSize', () => {
  it('extends past the furthest corner in any orientation', () => {
    for (const { w, h } of [PHONE, IPAD, { w: 1366, h: 1024 }]) {
      const circle = framingCircleDiameter(w, h);
      const ring = maskRingSize(w, h, circle);
      const outerRadius = ring / 2;
      const halfDiagonal = Math.hypot(w, h) / 2;
      // The clear centre is `circle`; the border must reach beyond the screen corner.
      expect(outerRadius).toBeGreaterThan(halfDiagonal);
      expect((ring - circle) / 2).toBeGreaterThan(0); // positive border width
    }
  });
});

describe('confirmCircleDiameter', () => {
  it('keeps phones at the previous 220', () => {
    expect(confirmCircleDiameter(PHONE.w, PHONE.h)).toBe(220);
  });

  it('scales up on an iPad but stays capped', () => {
    const d = confirmCircleDiameter(IPAD.w, IPAD.h);
    expect(d).toBeGreaterThan(220);
    expect(d).toBeLessThanOrEqual(420);
  });
});
