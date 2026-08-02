// Pure, React-/native-free helpers for voice messages: the record-length cap and
// audio mimetype ↔ extension mapping. Kept crypto-/IO-free so they run in Node and
// are unit-tested — the actual recording, encoding, and upload happen elsewhere.

// Voice messages are capped by length rather than bytes: AAC at the HIGH_QUALITY
// preset is ~16 KB/s, so a few minutes stays well under any homeserver upload cap
// while the base64 payload crossing the RN<->WebView bridge stays small.
export const AUDIO_MAX_MS = 5 * 60 * 1000; // 5 minutes

// Audio container/codec mimetype → file extension (no dot), for naming the temp
// file expo-audio records to / plays back from. expo-audio's HIGH_QUALITY preset
// yields .m4a (AAC in an MPEG-4 container, mimetype audio/mp4).
const EXT_MIME: Record<string, string> = {
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  opus: 'audio/opus',
  wav: 'audio/wav',
  webm: 'audio/webm',
};

/** File extension (no dot) for an audio mimetype, for naming a temp playback file. */
export function extForAudioMimetype(mimetype: string): string {
  const found = Object.entries(EXT_MIME).find(([, m]) => m === mimetype);
  return found ? found[0] : 'm4a';
}

/** Best-effort audio mimetype from a filename's extension, else `fallback`. */
export function audioMimetypeForFilename(filename: string | undefined | null, fallback = 'audio/mp4'): string {
  const ext = typeof filename === 'string' ? filename.split('.').pop()?.toLowerCase() : undefined;
  return (ext && EXT_MIME[ext]) || fallback;
}

/**
 * A deterministic pseudo-waveform (bar heights in 0..1) for a voice message, derived
 * from a stable `seed` (the event id). We don't compute real amplitude data — metering
 * is off during recording — so this stands in as a consistent, non-flickering waveform:
 * the same message always renders the same bars. Heights keep a floor so every bar is
 * visible. `count` is clamped to at least 1.
 */
export function waveformHeights(seed: string, count: number): number[] {
  const n = Math.max(1, Math.floor(count));
  // FNV-1a-ish hash, advanced per bar for a varied-but-stable sequence.
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    h ^= i + 0x9e3779b9;
    h = Math.imul(h, 16777619);
    const r = ((h >>> 0) % 1000) / 1000; // 0..1
    out.push(0.25 + r * 0.75); // floor at 0.25 so short bars still read as bars
  }
  return out;
}
