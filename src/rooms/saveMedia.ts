import * as FileSystem from 'expo-file-system/legacy';
import * as MediaLibrary from 'expo-media-library/legacy';

// Decrypted images arrive as `data:` URIs. To add one to the photo library we
// must first materialise it as a file (MediaLibrary saves from a file URI, not a
// data URI). The parsing is pure so it can be unit-tested.

/** Split `data:<mime>;base64,<payload>` into its base64 body + a file extension. */
export function base64FromDataUri(dataUri: string): { base64: string; ext: string } {
  const comma = dataUri.indexOf(',');
  const header = comma < 0 ? '' : dataUri.slice(0, comma);
  if (!header.startsWith('data:') || !header.includes('base64')) {
    throw new Error('not a base64 data URI');
  }
  const mime = header.slice(5, header.indexOf(';'));
  const ext = (mime.split('/')[1] || 'jpg').split('+')[0]; // image/svg+xml → svg
  return { base64: dataUri.slice(comma + 1), ext };
}

/** Write a decrypted image data URI to a temp file and add it to the photo library. */
export async function saveDataUriToLibrary(dataUri: string): Promise<void> {
  const { base64, ext } = base64FromDataUri(dataUri);
  const uri = `${FileSystem.cacheDirectory}bread-${Date.now()}-${Math.round(Math.random() * 1e6)}.${ext}`;
  await FileSystem.writeAsStringAsync(uri, base64, { encoding: 'base64' });
  try {
    await MediaLibrary.saveToLibraryAsync(uri);
  } finally {
    // Best-effort cleanup — the asset is copied into the library on save.
    FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
  }
}

/**
 * Add an already-decrypted local video file to the photo library. Videos are
 * resolved to a temp `file://` (via `resolveVideoToFile`) for playback, so unlike
 * images there's nothing to materialise — just hand the file to MediaLibrary.
 */
export async function saveVideoFileToLibrary(fileUri: string): Promise<void> {
  await MediaLibrary.saveToLibraryAsync(fileUri);
}
