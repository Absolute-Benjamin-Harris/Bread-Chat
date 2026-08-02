import { useEffect, useState } from 'react';
import {
  ClassifiedLink,
  LinkMeta,
  oembedEndpoint,
  parseOpenGraph,
  providerLabel,
} from './linkPreview';

// Client-side link unfurling. The app is E2EE, so the homeserver can't build previews
// for us — each device fetches the target itself. We prefer a provider's public JSON
// oEmbed (title + thumbnail, no scraping) and fall back to scraping Open Graph tags
// from the page HTML. Results are cached process-wide so a link only fetches once.
//
// PRIVACY: this reveals the device's IP (and that the link was opened) to the target
// site. That's the trade-off of the "auto-load" preference; the pure logic performs no
// I/O, so switching to tap-to-load later only means gating this hook behind a tap.

const CACHE = new Map<string, LinkMeta>();
const INFLIGHT = new Map<string, Promise<LinkMeta>>();
const FETCH_TIMEOUT_MS = 7000;
// Browser-ish UA so sites serve the same Open Graph markup they'd serve a crawler.
const UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

async function fetchWithTimeout(url: string, headers?: Record<string, string>): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, { headers, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

// Merge b into a without overwriting fields a already has (a = higher priority).
function fill(a: LinkMeta, b: LinkMeta): LinkMeta {
  return {
    title: a.title || b.title,
    description: a.description || b.description,
    image: a.image || b.image,
    siteName: a.siteName || b.siteName,
  };
}

async function fromOembed(link: ClassifiedLink): Promise<LinkMeta> {
  const endpoint = oembedEndpoint(link);
  if (!endpoint) return {};
  try {
    const res = await fetchWithTimeout(endpoint, { Accept: 'application/json' });
    if (!res.ok) return {};
    const j = (await res.json()) as {
      title?: string;
      thumbnail_url?: string;
      author_name?: string;
      provider_name?: string;
    };
    return {
      title: j.title,
      image: j.thumbnail_url,
      siteName: j.author_name || j.provider_name,
    };
  } catch {
    return {};
  }
}

async function fromOpenGraph(link: ClassifiedLink): Promise<LinkMeta> {
  try {
    const res = await fetchWithTimeout(link.url, { 'User-Agent': UA, Accept: 'text/html,*/*' });
    if (!res.ok) return {};
    const html = (await res.text()).slice(0, 200_000); // <head> is early; cap the read
    return parseOpenGraph(html);
  } catch {
    return {};
  }
}

async function fetchMeta(link: ClassifiedLink): Promise<LinkMeta> {
  // Seed with anything we know without a fetch (YouTube's derived thumbnail).
  let meta: LinkMeta = link.staticThumbnail ? { image: link.staticThumbnail } : {};
  // oEmbed first (cheap, structured); scrape only to fill what's still missing.
  meta = fill(await fromOembed(link), meta);
  if (!meta.title || !meta.image) meta = fill(meta, await fromOpenGraph(link));
  // Guarantee at least a label so the card never renders empty.
  if (!meta.title) meta.title = link.url;
  if (!meta.siteName) meta.siteName = providerLabel(link);
  return meta;
}

function load(link: ClassifiedLink): Promise<LinkMeta> {
  const key = link.url;
  const cached = CACHE.get(key);
  if (cached) return Promise.resolve(cached);
  const existing = INFLIGHT.get(key);
  if (existing) return existing;
  const p = fetchMeta(link)
    .then((m) => {
      CACHE.set(key, m);
      return m;
    })
    .finally(() => INFLIGHT.delete(key));
  INFLIGHT.set(key, p);
  return p;
}

/** Auto-loads (and caches) preview metadata for a classified link. */
export function useLinkPreview(link: ClassifiedLink): { meta: LinkMeta | null; loading: boolean } {
  const [meta, setMeta] = useState<LinkMeta | null>(() => CACHE.get(link.url) ?? null);
  const [loading, setLoading] = useState(!CACHE.has(link.url));

  useEffect(() => {
    let alive = true;
    const cached = CACHE.get(link.url);
    if (cached) {
      setMeta(cached);
      setLoading(false);
      return;
    }
    setLoading(true);
    load(link)
      .then((m) => {
        if (alive) {
          setMeta(m);
          setLoading(false);
        }
      })
      .catch(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [link.url]); // eslint-disable-line react-hooks/exhaustive-deps

  return { meta, loading };
}
