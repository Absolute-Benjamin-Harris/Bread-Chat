import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import * as MediaLibrary from 'expo-media-library/legacy';
import * as FileSystem from 'expo-file-system/legacy';

// Resolving a picked library asset to a real `file://` uri. The raw `ph://` (iOS) reference
// works for a static thumbnail but expo-image won't animate a GIF from it, and expo-video
// can't play it — both need an actual file. Shared by the send paths and the picker's
// GIF-animation / long-press preview.

/**
 * Resolve `asset` to a real `file://` uri: on iOS via `getAssetInfoAsync().localUri`, else a
 * sandbox copy. On Android the info call always throws (needs ACCESS_MEDIA_LOCATION), so we
 * copy straight away.
 */
export async function resolveAssetFile(asset: MediaLibrary.Asset): Promise<string> {
  if (Platform.OS !== 'android') {
    try {
      const info = await MediaLibrary.getAssetInfoAsync(asset);
      if (info.localUri) return info.localUri;
    } catch {
      // fall through to the copy below
    }
  }
  const ext = (asset.filename?.split('.').pop() || 'jpg').toLowerCase();
  const dest = `${FileSystem.cacheDirectory}bread-pick-${Date.now()}.${ext}`;
  await FileSystem.copyAsync({ from: asset.uri, to: dest });
  return dest;
}

// A guaranteed-playable local copy of a video asset. Unlike expo-image, expo-video's AVPlayer
// can't read the Photos-container `localUri`, so copy the clip into the app sandbox (same as
// the send path does). Cached per asset id.
const videoFileCache = new Map<string, string>();
export async function resolveVideoAssetFile(asset: MediaLibrary.Asset): Promise<string> {
  const cached = videoFileCache.get(asset.id);
  if (cached) return cached;
  const src = await resolveAssetFile(asset);
  const ext = (asset.filename?.split('.').pop() || 'mp4').toLowerCase();
  const dest = `${FileSystem.cacheDirectory}bread-vidprev-${asset.id.replace(/[^a-zA-Z0-9]/g, '')}.${ext}`;
  await FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => {});
  await FileSystem.copyAsync({ from: src, to: dest });
  videoFileCache.set(asset.id, dest);
  return dest;
}

// Cache resolved uris by asset id so a scrolling grid doesn't re-resolve the same GIF.
const fileUriCache = new Map<string, string>();

/**
 * A displayable uri for `asset`: when `resolve` is set (e.g. it's a GIF that must animate)
 * this returns the resolved `file://` uri, otherwise the raw `asset.uri` thumbnail. Cached,
 * so scrolling a large grid resolves each asset at most once.
 */
export function useAssetFileUri(asset: MediaLibrary.Asset, resolve: boolean): string {
  const [uri, setUri] = useState(() => (resolve ? fileUriCache.get(asset.id) : undefined) ?? asset.uri);
  useEffect(() => {
    if (!resolve) {
      setUri(asset.uri);
      return;
    }
    const cached = fileUriCache.get(asset.id);
    if (cached) {
      setUri(cached);
      return;
    }
    let alive = true;
    resolveAssetFile(asset)
      .then((u) => {
        fileUriCache.set(asset.id, u);
        if (alive) setUri(u);
      })
      .catch(() => {
        /* keep the thumbnail */
      });
    return () => {
      alive = false;
    };
  }, [asset, resolve]);
  return uri;
}
