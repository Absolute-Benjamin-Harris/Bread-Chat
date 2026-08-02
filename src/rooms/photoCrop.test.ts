import { computeCrop, coverScale, maxTranslation, clamp, MIN_SCALE, MAX_SCALE } from './photoCrop';

describe('coverScale', () => {
  it('fills the frame by the short side', () => {
    expect(coverScale(1000, 1000, 300)).toBeCloseTo(0.3);
    expect(coverScale(2000, 1000, 300)).toBeCloseTo(0.3); // short side 1000
    expect(coverScale(1000, 2000, 300)).toBeCloseTo(0.3);
  });
});

describe('computeCrop', () => {
  it('crops the whole square image at rest (scale 1, no pan)', () => {
    expect(computeCrop({ imgW: 1000, imgH: 1000, frame: 300, scale: 1, tx: 0, ty: 0 })).toEqual({
      originX: 0,
      originY: 0,
      width: 1000,
      height: 1000,
    });
  });

  it('crops the centre square of a landscape image', () => {
    expect(computeCrop({ imgW: 2000, imgH: 1000, frame: 300, scale: 1, tx: 0, ty: 0 })).toEqual({
      originX: 500,
      originY: 0,
      width: 1000,
      height: 1000,
    });
  });

  it('zooms into a smaller centred region', () => {
    expect(computeCrop({ imgW: 1000, imgH: 1000, frame: 300, scale: 2, tx: 0, ty: 0 })).toEqual({
      originX: 250,
      originY: 250,
      width: 500,
      height: 500,
    });
  });

  it('pans the crop and clamps within the image bounds', () => {
    // A big positive tx reveals the left of the image → origin clamps to 0.
    const c = computeCrop({ imgW: 1000, imgH: 1000, frame: 300, scale: 2, tx: 100000, ty: 0 });
    expect(c.originX).toBe(0);
    expect(c.originY).toBe(250);
    // A big negative tx pushes to the right edge → origin clamps to imgW - size.
    const c2 = computeCrop({ imgW: 1000, imgH: 1000, frame: 300, scale: 2, tx: -100000, ty: 0 });
    expect(c2.originX).toBe(500); // 1000 - 500
  });
});

describe('maxTranslation', () => {
  it('is zero at rest (image exactly covers) and grows with zoom', () => {
    expect(maxTranslation(1000, 0.3, 1, 300)).toBe(0);
    expect(maxTranslation(1000, 0.3, 2, 300)).toBe(150); // (1000*0.3*2 - 300)/2
  });

  it('never goes negative', () => {
    expect(maxTranslation(1000, 0.3, 0.5, 300)).toBe(0);
  });
});

describe('clamp / scale bounds', () => {
  it('clamps values into range', () => {
    expect(clamp(5, 1, 3)).toBe(3);
    expect(clamp(-1, 0, 10)).toBe(0);
    expect(clamp(2, 0, 10)).toBe(2);
  });
  it('exposes sane zoom bounds', () => {
    expect(MIN_SCALE).toBe(1);
    expect(MAX_SCALE).toBeGreaterThan(MIN_SCALE);
  });
});
