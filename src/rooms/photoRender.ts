import { Image } from 'react-native';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

/** A local image's pixel dimensions (fast header read), for laying out an optimistic preview
 *  at the right aspect before the processed/uploaded version exists. */
export function imageDims(uri: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    Image.getSize(
      uri,
      (width, height) => resolve({ width, height }),
      () => resolve({ width: 1, height: 1 }),
    );
  });
}

// expo-image-manipulator's context (`manipulate(...)`) is a JS-GC'd SharedObject. On Android
// Hermes can collect it mid-render — even when held in a const, it can be reclaimed during the
// `await` — which cancels the native coroutine (kotlinx JobCancellationException). It's
// intermittent, and v56 ships no legacy single-call API to sidestep the context. So retry the
// whole pipeline a few times: a fresh attempt with different GC timing almost always succeeds.
async function withRetry<T>(fn: () => Promise<T>, attempts = 4): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

/**
 * Bake a photo's EXIF orientation into pixels, downscale it to `maxEdge` along its
 * longest side, and return a compressed JPEG with base64. Shared by the composer
 * photo path, image reactions, and meteor messages. Kept as a plain module (no
 * React) so any screen can call it before handing the base64 to the WebView.
 */
export async function renderPhotoJpeg(uri: string, maxEdge: number) {
  return withRetry(async () => {
    // Stage 1: bake orientation into pixels (full quality, no resize).
    const baseCtx = ImageManipulator.manipulate(uri);
    const baseRef = await baseCtx.renderAsync();
    const upright = await baseRef.saveAsync({ format: SaveFormat.JPEG });
    // Stage 2: downscale the upright image if needed, along its longest edge.
    const ctx = ImageManipulator.manipulate(upright.uri);
    if (Math.max(upright.width, upright.height) > maxEdge) {
      if (upright.width >= upright.height) ctx.resize({ width: maxEdge });
      else ctx.resize({ height: maxEdge });
    }
    const rendered = await ctx.renderAsync();
    return rendered.saveAsync({ compress: 0.8, format: SaveFormat.JPEG, base64: true });
  });
}

/** The largest centred square that fits in a `width`×`height` image — the crop rect
 *  for a square avatar. Pure, so it's unit-tested. */
export function centerSquareRect(width: number, height: number) {
  const side = Math.min(width, height);
  return {
    originX: Math.round((width - side) / 2),
    originY: Math.round((height - side) / 2),
    side,
  };
}

/**
 * Bake orientation, then centre-crop to the largest square and downscale to `edge`,
 * returning a compressed JPEG with base64. Used for avatars captured with the round
 * camera framing: the centred square inscribes that circle, so what you framed is what
 * lands (and it stays right wherever the avatar is shown, circular or not).
 */
export async function renderSquareJpeg(uri: string, edge: number) {
  return withRetry(async () => {
    const baseCtx = ImageManipulator.manipulate(uri);
    const baseRef = await baseCtx.renderAsync();
    const upright = await baseRef.saveAsync({ format: SaveFormat.JPEG });
    const { originX, originY, side } = centerSquareRect(upright.width, upright.height);
    const ctx = ImageManipulator.manipulate(upright.uri);
    ctx.crop({ originX, originY, width: side, height: side });
    if (side > edge) ctx.resize({ width: edge, height: edge });
    const rendered = await ctx.renderAsync();
    return rendered.saveAsync({ compress: 0.85, format: SaveFormat.JPEG, base64: true });
  });
}

/**
 * Like {@link renderPhotoJpeg} but returns only a downscaled JPEG FILE (no base64), so
 * it doesn't hold a big string in memory. Used to shrink a photo before it enters the
 * image editor — a full-resolution bitmap plus the editor's canvas + capture can spike
 * memory enough for iOS to kill the off-screen crypto WebView (closing its IndexedDB).
 */
export async function renderPhotoFile(uri: string, maxEdge: number) {
  return withRetry(async () => {
    const baseCtx = ImageManipulator.manipulate(uri);
    const baseRef = await baseCtx.renderAsync();
    const upright = await baseRef.saveAsync({ format: SaveFormat.JPEG });
    const ctx = ImageManipulator.manipulate(upright.uri);
    if (Math.max(upright.width, upright.height) > maxEdge) {
      if (upright.width >= upright.height) ctx.resize({ width: maxEdge });
      else ctx.resize({ height: maxEdge });
    }
    const rendered = await ctx.renderAsync();
    return rendered.saveAsync({ compress: 0.9, format: SaveFormat.JPEG });
  });
}
