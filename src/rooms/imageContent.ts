// Pure assembly of an `m.image` message content object, shared by the WebView host
// (which uploads/encrypts and calls this) and unit tests. Crypto-free so it runs in
// Node — the encrypt/upload steps happen in the caller and hand their results here.

/** An `EncryptedFile` (JWK key + iv + hashes) plus the `mxc://` of the ciphertext. */
export interface EncryptedFile {
  url: string;
  key: unknown;
  iv: string;
  hashes?: { sha256?: string };
  v?: string;
}

export interface ImageContentInput {
  /** Display name / body fallback (the original filename). */
  filename: string;
  width: number;
  height: number;
  mimetype: string;
  /** Ciphertext byte length (encrypted) or plaintext byte length. */
  size: number;
  /** Plaintext upload — the `mxc://` url. Mutually exclusive with `file`. */
  url?: string;
  /** Encrypted upload — the EncryptedFile. Mutually exclusive with `url`. */
  file?: EncryptedFile;
  /** Shared id for all photos sent in one action, so they render as one album. */
  batchId?: string;
}

/** Namespaced content key carrying the album batch id (see {@link ImageContentInput.batchId}). */
export const BATCH_KEY = 'chat.bread.batch';

/** A poster/thumbnail for a video: its dimensions + mimetype and the (cipher) upload. */
export interface ThumbnailInput {
  width: number;
  height: number;
  mimetype: string;
  /** Ciphertext byte length (encrypted) or plaintext byte length. */
  size: number;
  /** Plaintext upload — the `mxc://` url. Mutually exclusive with `file`. */
  url?: string;
  /** Encrypted upload — the EncryptedFile. Mutually exclusive with `url`. */
  file?: EncryptedFile;
}

export interface VideoContentInput extends ImageContentInput {
  /** Playback length in milliseconds. */
  durationMs: number;
  /** Poster frame, encrypted+uploaded like the video itself. */
  thumbnail: ThumbnailInput;
}

/**
 * Build the content for `m.room.message` with `msgtype: 'm.image'`, per the spec:
 * encrypted rooms carry the media under `file`, unencrypted under `url`.
 */
export function buildImageContent(input: ImageContentInput): Record<string, unknown> {
  const { filename, width, height, mimetype, size, url, file, batchId } = input;
  if (!file && !url) throw new Error('buildImageContent: need either `url` or `file`');
  const content: Record<string, unknown> = {
    msgtype: 'm.image',
    body: filename,
    info: { w: width, h: height, mimetype, size },
  };
  if (file) content.file = file;
  else content.url = url;
  if (batchId) content[BATCH_KEY] = batchId;
  return content;
}

/**
 * Build the content for `m.room.message` with `msgtype: 'm.video'`, per the spec:
 * the video media lives under `file`/`url` (same as an image) and the poster under
 * `info.thumbnail_file`/`info.thumbnail_url` with its own `info.thumbnail_info`.
 * `info.duration` is in milliseconds.
 */
export function buildVideoContent(input: VideoContentInput): Record<string, unknown> {
  const { filename, width, height, mimetype, size, url, file, batchId, durationMs, thumbnail } = input;
  if (!file && !url) throw new Error('buildVideoContent: need either `url` or `file`');
  if (!thumbnail.file && !thumbnail.url) throw new Error('buildVideoContent: thumbnail needs `url` or `file`');
  const info: Record<string, unknown> = {
    w: width,
    h: height,
    mimetype,
    size,
    duration: durationMs,
    thumbnail_info: {
      w: thumbnail.width,
      h: thumbnail.height,
      mimetype: thumbnail.mimetype,
      size: thumbnail.size,
    },
  };
  if (thumbnail.file) info.thumbnail_file = thumbnail.file;
  else info.thumbnail_url = thumbnail.url;

  const content: Record<string, unknown> = { msgtype: 'm.video', body: filename, info };
  if (file) content.file = file;
  else content.url = url;
  if (batchId) content[BATCH_KEY] = batchId;
  return content;
}
