// Pure geometry for the photo-adjust (pan + pinch) cropper. Given the image size, the
// square crop frame, and the current transform (scale + translation in display px),
// compute the crop rectangle in image pixels. React-/native-free so it runs in Node
// and is unit-tested — the gesture wiring + actual crop happen in PhotoAdjust.tsx.

export const MIN_SCALE = 1; // 1 = image exactly covers the frame
export const MAX_SCALE = 5;

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/** Display px per image px so the image *covers* a square `frame` (its short side fills it). */
export function coverScale(imgW: number, imgH: number, frame: number): number {
  const min = Math.min(imgW, imgH);
  return min > 0 ? frame / min : 1;
}

/** Max |translation| (display px) on one axis that keeps the frame fully inside the image. */
export function maxTranslation(imgSide: number, cover: number, scale: number, frame: number): number {
  return Math.max(0, (imgSide * cover * scale - frame) / 2);
}

export interface CropRect {
  originX: number;
  originY: number;
  width: number;
  height: number;
}

/**
 * The crop rectangle (image pixels) currently framed, for the given transform. The
 * frame is centred; `tx`/`ty` translate the image in display px, `scale` (>= 1) is the
 * pinch zoom on top of the cover fit. Origins are clamped to stay within the image.
 */
export function computeCrop(params: {
  imgW: number;
  imgH: number;
  frame: number;
  scale: number;
  tx: number;
  ty: number;
}): CropRect {
  const { imgW, imgH, frame, scale, tx, ty } = params;
  const total = coverScale(imgW, imgH, frame) * scale; // image px -> display px
  const size = frame / total; // side of the crop square, in image px
  const ox = clamp(imgW / 2 - (frame / 2 + tx) / total, 0, Math.max(0, imgW - size));
  const oy = clamp(imgH / 2 - (frame / 2 + ty) / total, 0, Math.max(0, imgH - size));
  return {
    originX: Math.round(ox),
    originY: Math.round(oy),
    width: Math.round(size),
    height: Math.round(size),
  };
}
