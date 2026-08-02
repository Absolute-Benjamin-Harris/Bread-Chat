// Pure link-preview logic: find a URL in a message, classify it by provider, and
// build the embed / thumbnail / oEmbed URLs the card + hook need. React-free and
// URL-API-free (manual parsing) so it runs identically in Node tests and Hermes.
//
// Privacy note: the app is E2EE, so previews are fetched CLIENT-SIDE (see
// useLinkPreview). This module only derives URLs — it performs no network I/O.

export type LinkProvider = 'youtube' | 'tiktok' | 'instagram' | 'reddit' | 'maps' | 'generic';

export interface ClassifiedLink {
  /** The original, cleaned URL. */
  url: string;
  provider: LinkProvider;
  /** Provider-specific id/shortcode when we can parse one (video id, reel code, …). */
  id?: string;
  /** The provider's embeddable player URL, when one exists (kept as metadata). */
  embedUrl?: string;
  /** A thumbnail available WITHOUT any network fetch (YouTube derives one from the id). */
  staticThumbnail?: string;
  /** A video platform (YouTube/TikTok/Reels) — the card shows a play affordance. */
  isVideo: boolean;
  /** Width / height of the media, for sizing the thumbnail. */
  aspect: number;
}

const LANDSCAPE = 16 / 9;
const PORTRAIT = 9 / 16;

// A single URL matcher. Stops at whitespace and common wrapping punctuation; trailing
// sentence punctuation is trimmed separately so "see https://x.com/y." works.
const URL_RE = /https?:\/\/[^\s<>()[\]{}"']+/i;
const URL_RE_G = /https?:\/\/[^\s<>()[\]{}"']+/gi;
// The whole (trimmed) body is nothing but a single URL token — anchored, so any other
// words (which introduce whitespace) fall through. A lone URL with trailing "." or "!"
// still counts as link-only; the card previews its cleaned form (see extractFirstUrl).
const URL_RE_FULL = /^https?:\/\/[^\s<>()[\]{}"']+$/i;

function trimUrl(raw: string): string {
  // Drop trailing punctuation that's almost always sentence/markup, not part of the URL.
  return raw.replace(/[.,;:!?)]+$/, '');
}

/** The first URL in a message body, cleaned — or null when there is none. */
export function extractFirstUrl(text: string): string | null {
  const m = text.match(URL_RE);
  return m ? trimUrl(m[0]) : null;
}

/** True when the body is solely a single URL (no other text) — so the raw link can be
 * hidden in favour of just its preview card. */
export function isOnlyUrl(text: string): boolean {
  return URL_RE_FULL.test(text.trim());
}

/** Every URL in a body (cleaned), in order. */
export function extractUrls(text: string): string[] {
  const out: string[] = [];
  const matches = text.match(URL_RE_G);
  if (matches) for (const m of matches) out.push(trimUrl(m));
  return out;
}

// ── manual URL parsing (no URL global — unreliable under Hermes) ──────────────
function hostOf(url: string): string {
  const m = url.match(/^https?:\/\/([^/?#]+)/i);
  return (m ? m[1] : '').toLowerCase().replace(/^www\./, '');
}
function pathOf(url: string): string {
  const m = url.match(/^https?:\/\/[^/?#]+(\/[^?#]*)?/i);
  return m && m[1] ? m[1] : '/';
}
function queryParam(url: string, key: string): string | undefined {
  const m = url.match(new RegExp(`[?&]${key}=([^&#]+)`, 'i'));
  return m ? decodeURIComponent(m[1]) : undefined;
}

function hostIs(host: string, base: string): boolean {
  return host === base || host.endsWith('.' + base);
}

/** Classify a URL into a provider and derive its embed/thumbnail URLs. */
export function classifyLink(url: string): ClassifiedLink {
  const host = hostOf(url);
  const path = pathOf(url);
  const base: ClassifiedLink = { url, provider: 'generic', isVideo: false, aspect: LANDSCAPE };

  // YouTube — id from watch?v=, youtu.be/<id>, /shorts/<id>, /embed/<id>, /live/<id>.
  if (hostIs(host, 'youtube.com') || host === 'youtu.be' || hostIs(host, 'youtube-nocookie.com')) {
    const id =
      queryParam(url, 'v') ||
      (host === 'youtu.be' ? path.slice(1).split('/')[0] : undefined) ||
      path.match(/\/(?:shorts|embed|live|v)\/([\w-]+)/)?.[1];
    const isShort = /\/shorts\//.test(path);
    if (id) {
      return {
        url,
        provider: 'youtube',
        id,
        embedUrl: `https://www.youtube.com/embed/${id}`,
        staticThumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
        isVideo: true,
        aspect: isShort ? PORTRAIT : LANDSCAPE,
      };
    }
    return { ...base, provider: 'youtube' };
  }

  // TikTok — id from /video/<digits> (works for /@user/video/<id>). Short vm./vt. links
  // have no id in the URL, so they fall back to a card that opens externally.
  if (hostIs(host, 'tiktok.com')) {
    const id = path.match(/\/video\/(\d+)/)?.[1];
    if (id) {
      return {
        url,
        provider: 'tiktok',
        id,
        embedUrl: `https://www.tiktok.com/embed/v2/${id}`,
        isVideo: true,
        aspect: PORTRAIT,
      };
    }
    return { ...base, provider: 'tiktok' };
  }

  // Instagram — reels/posts/tv. Posts are square-ish, reels portrait.
  if (hostIs(host, 'instagram.com')) {
    const m = path.match(/\/(reel|reels|p|tv)\/([\w-]+)/);
    if (m) {
      const kind = m[1] === 'reels' ? 'reel' : m[1];
      const code = m[2];
      return {
        url,
        provider: 'instagram',
        id: code,
        embedUrl: `https://www.instagram.com/${kind}/${code}/embed`,
        isVideo: true,
        aspect: kind === 'p' ? 1 : PORTRAIT,
      };
    }
    return { ...base, provider: 'instagram' };
  }

  if (hostIs(host, 'reddit.com') || host === 'redd.it') {
    return { ...base, provider: 'reddit' };
  }

  // Maps — Google/Apple. Card only (open externally); the query is the display name.
  if (
    hostIs(host, 'google.com') && /\/maps/.test(path) ||
    host === 'maps.app.goo.gl' ||
    host === 'goo.gl' && /\/maps/.test(path) ||
    hostIs(host, 'maps.apple.com')
  ) {
    return { ...base, provider: 'maps' };
  }

  return base;
}

/** The public JSON oEmbed endpoint for a provider, or null (→ fall back to OG scrape). */
export function oembedEndpoint(link: ClassifiedLink): string | null {
  const enc = encodeURIComponent(link.url);
  switch (link.provider) {
    case 'youtube':
      return `https://www.youtube.com/oembed?format=json&url=${enc}`;
    case 'tiktok':
      return `https://www.tiktok.com/oembed?url=${enc}`;
    default:
      // Instagram needs an app token; Reddit/maps/generic serve usable Open Graph tags.
      return null;
  }
}

export interface LinkMeta {
  title?: string;
  description?: string;
  image?: string;
  siteName?: string;
}

// Pull a meta tag's content by property/name, tolerant of attribute order + quoting.
function metaContent(html: string, key: string): string | undefined {
  const patterns = [
    new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]*content=["']([^"']*)["']`, 'i'),
    new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${key}["']`, 'i'),
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m && m[1]) return decodeHtml(m[1].trim());
  }
  return undefined;
}

function decodeHtml(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&nbsp;/g, ' ');
}

/** Parse Open Graph / Twitter-card / <title> out of a page's HTML into LinkMeta. */
export function parseOpenGraph(html: string): LinkMeta {
  const title =
    metaContent(html, 'og:title') ||
    metaContent(html, 'twitter:title') ||
    decodeHtml((html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ?? '').trim()) ||
    undefined;
  return {
    title: title || undefined,
    description: metaContent(html, 'og:description') || metaContent(html, 'twitter:description') || metaContent(html, 'description'),
    image: metaContent(html, 'og:image') || metaContent(html, 'twitter:image') || metaContent(html, 'twitter:image:src'),
    siteName: metaContent(html, 'og:site_name'),
  };
}

/** A human label for the source line on the card. */
export function providerLabel(link: ClassifiedLink): string {
  switch (link.provider) {
    case 'youtube':
      return 'YouTube';
    case 'tiktok':
      return 'TikTok';
    case 'instagram':
      return 'Instagram';
    case 'reddit':
      return 'Reddit';
    case 'maps':
      return 'Maps';
    default:
      return hostOf(link.url);
  }
}
