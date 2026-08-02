// Pure, React-/native-free helpers for video messages: duration formatting, the
// send-size cap, and mimetype sniffing. Kept crypto-/IO-free so they run in Node
// and are unit-tested — the actual picking, encoding, and upload happen elsewhere.

// Videos in E2EE rooms are decrypted and shuttled whole across the RN<->WebView
// bridge as base64 (on both send and playback), so an unbounded file can jank the
// UI or exhaust memory. 50 MB comfortably covers a typical phone clip while
// keeping the base64 payload (~67 MB) manageable.
export const VIDEO_MAX_BYTES = 50 * 1024 * 1024;

/** True when a picked video is within the send-size cap. */
export function withinSizeCap(bytes: number): boolean {
  return bytes > 0 && bytes <= VIDEO_MAX_BYTES;
}

// Clips at or under this size are sent untouched — transcoding them mostly costs
// quality for little size win. Larger clips are still downscaled to fit the cap.
export const VIDEO_COMPRESS_THRESHOLD_BYTES = 10 * 1024 * 1024;

/** True when a picked video is big enough that transcoding is worth the quality hit. */
export function shouldCompressVideo(bytes: number): boolean {
  return bytes > VIDEO_COMPRESS_THRESHOLD_BYTES;
}

/** Human-readable cap for warning copy, e.g. "50 MB". */
export function sizeCapLabel(): string {
  return `${Math.round(VIDEO_MAX_BYTES / (1024 * 1024))} MB`;
}

/**
 * Format a playback length (milliseconds) as `m:ss`, or `h:mm:ss` past an hour —
 * the compact form shown on a video's poster. Negative/NaN inputs clamp to `0:00`.
 */
export function formatDuration(ms: number): string {
  const total = Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${ss}`;
  return `${minutes}:${ss}`;
}

/** True for a video mimetype (`video/*`). */
export function isVideoMimetype(mimetype: string | undefined | null): boolean {
  return typeof mimetype === 'string' && mimetype.toLowerCase().startsWith('video/');
}

// Extension → mimetype for the handful of container formats a phone camera roll
// yields. iOS clips are typically `.mov` (quicktime); Android `.mp4`.
const EXT_MIME: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  '3gp': 'video/3gpp',
};

/** Best-effort mimetype from a filename's extension, else `fallback`. */
export function mimetypeForFilename(filename: string | undefined | null, fallback: string): string {
  const ext = typeof filename === 'string' ? filename.split('.').pop()?.toLowerCase() : undefined;
  return (ext && EXT_MIME[ext]) || fallback;
}

/** File extension (no dot) for a video mimetype, for naming a temp playback file. */
export function extForVideoMimetype(mimetype: string): string {
  const found = Object.entries(EXT_MIME).find(([, m]) => m === mimetype);
  return found ? found[0] : 'mp4';
}
