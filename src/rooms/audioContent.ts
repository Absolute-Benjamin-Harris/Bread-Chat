// Pure assembly of an `m.audio` message content object, shared by the WebView host
// (which uploads/encrypts and calls this) and unit tests. Crypto-free so it runs in
// Node — the encrypt/upload steps happen in the caller and hand their results here.

import type { EncryptedFile } from './imageContent';

export interface AudioContentInput {
  /** Display name / body fallback (the recording's filename). */
  filename: string;
  mimetype: string;
  /** Ciphertext byte length (encrypted) or plaintext byte length. */
  size: number;
  /** Playback length in milliseconds. */
  durationMs: number;
  /** Plaintext upload — the `mxc://` url. Mutually exclusive with `file`. */
  url?: string;
  /** Encrypted upload — the EncryptedFile. Mutually exclusive with `url`. */
  file?: EncryptedFile;
}

/**
 * Build the content for `m.room.message` with `msgtype: 'm.audio'`, per the spec:
 * encrypted rooms carry the media under `file`, unencrypted under `url`. `info.duration`
 * is in milliseconds. We also stamp the MSC1767 `m.audio` extension (duration in ms) so
 * spec-aware clients get the length without opening the file.
 */
export function buildAudioContent(input: AudioContentInput): Record<string, unknown> {
  const { filename, mimetype, size, durationMs, url, file } = input;
  if (!file && !url) throw new Error('buildAudioContent: need either `url` or `file`');
  const content: Record<string, unknown> = {
    msgtype: 'm.audio',
    body: filename,
    info: { mimetype, size, duration: durationMs },
    // MSC1767 voice-message hint: length in ms, empty waveform (we don't compute one).
    'org.matrix.msc1767.audio': { duration: durationMs },
  };
  if (file) content.file = file;
  else content.url = url;
  return content;
}
