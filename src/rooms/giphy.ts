// Pure helpers for the GIPHY integration: API-key resolution, endpoint URL
// building, and parsing the GIPHY response into the minimal shape the UI needs.
// Crypto-/network-free so it runs in Node and is unit-tested — the actual fetch,
// download, encrypt and send happen in the caller (GifTray / ChatScreen).

/** The GIF renditions this app cares about, distilled from a GIPHY API item. */
export interface GifItem {
  id: string;
  title: string;
  /** Small animated rendition shown in the picker grid. */
  previewUrl: string;
  previewWidth: number;
  previewHeight: number;
  /** Larger rendition that gets downloaded, encrypted and sent to the room. */
  sendUrl: string;
  sendWidth: number;
  sendHeight: number;
}

const API_BASE = 'https://api.giphy.com/v1/gifs';
// PG-13 keeps the picker roughly chat-appropriate; `messaging_non_clips` biases
// the results toward true GIFs (not GIPHY's video clips, which we can't render).
const RATING = 'pg-13';
const BUNDLE = 'messaging_non_clips';

/**
 * The GIPHY API key, read from the public Expo env var. `EXPO_PUBLIC_`-prefixed
 * vars are inlined into the JS bundle at build time — a GIPHY key is a client
 * key (rate-limited, not a secret), so this is the intended place for it. Returns
 * null when unset so callers can show a "not configured" state instead of firing
 * a doomed request.
 */
export function giphyApiKey(): string | null {
  const key = process.env.EXPO_PUBLIC_GIPHY_API_KEY;
  return key && key.length > 0 ? key : null;
}

export interface PageOpts {
  limit?: number;
  offset?: number;
}

function query(params: Record<string, string | number>): string {
  return Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
}

/** Trending GIFs endpoint — the picker's default (empty-search) view. */
export function trendingUrl(apiKey: string, { limit = 24, offset = 0 }: PageOpts = {}): string {
  return `${API_BASE}/trending?${query({ api_key: apiKey, limit, offset, rating: RATING, bundle: BUNDLE })}`;
}

/** Search endpoint. Callers should guard against empty `q` and use trending instead. */
export function searchUrl(apiKey: string, q: string, { limit = 24, offset = 0 }: PageOpts = {}): string {
  return `${API_BASE}/search?${query({ api_key: apiKey, q, limit, offset, rating: RATING, bundle: BUNDLE })}`;
}

interface Rendition {
  url?: string;
  width?: string;
  height?: string;
}

function dims(r: Rendition | undefined): { url: string; width: number; height: number } | null {
  if (!r?.url) return null;
  return { url: r.url, width: Number(r.width) || 0, height: Number(r.height) || 0 };
}

/**
 * Parse a raw GIPHY `trending`/`search` response into {@link GifItem}s, skipping
 * any entry missing the renditions we need. Preview uses `fixed_width` (~200px,
 * light enough for a scrolling grid); the sent rendition prefers `downsized`
 * (capped ~2MB by GIPHY) and falls back to the preview so we never send nothing.
 */
export function parseGifs(json: unknown): GifItem[] {
  const data = (json as { data?: unknown })?.data;
  if (!Array.isArray(data)) return [];
  const items: GifItem[] = [];
  for (const raw of data) {
    const entry = raw as { id?: unknown; title?: unknown; images?: Record<string, Rendition> };
    const images = entry.images ?? {};
    const preview = dims(images.fixed_width) ?? dims(images.fixed_height) ?? dims(images.original);
    if (!preview || typeof entry.id !== 'string') continue;
    const send = dims(images.downsized) ?? dims(images.fixed_width) ?? preview;
    items.push({
      id: entry.id,
      title: typeof entry.title === 'string' && entry.title.length > 0 ? entry.title : 'GIF',
      previewUrl: preview.url,
      previewWidth: preview.width,
      previewHeight: preview.height,
      sendUrl: send.url,
      sendWidth: send.width,
      sendHeight: send.height,
    });
  }
  return items;
}
