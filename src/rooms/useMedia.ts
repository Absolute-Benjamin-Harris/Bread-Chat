import { useEffect, useState } from 'react';
import * as FileSystem from 'expo-file-system/legacy';
import { MatrixBridge } from '../bridge/MatrixBridge';
import { BridgeClient } from '../bridge/BridgeClient';
import { useApp } from '../app/AppContext';
import { extForVideoMimetype } from './videoMeta';
import { extForAudioMimetype } from './audioMeta';

// Decrypted media come back from the WebView as `data:` URIs (images/posters) or,
// for videos, raw base64 we write to a temp file. All are immutable per event, so
// cache them module-wide: a thumbnail and the full-screen viewer share the same
// resolved value, and re-renders don't refetch. Each `inflight` map dedupes
// concurrent requests for the same event (e.g. bubble + gallery at once).
const mediaCache = new Map<string, string>();
const mediaInflight = new Map<string, Promise<string>>();
const thumbCache = new Map<string, string>();
const thumbInflight = new Map<string, Promise<string>>();
const videoFileCache = new Map<string, string>();
const videoFileInflight = new Map<string, Promise<string>>();
const audioFileCache = new Map<string, string>();
const audioFileInflight = new Map<string, Promise<string>>();
const fileCache = new Map<string, string>();
const fileInflight = new Map<string, Promise<string>>();

// Shared resolver for the two data-URI RPCs (`resolveMedia`, `resolveThumbnail`):
// return the cache hit, join an in-flight request, or start one and cache it.
function resolveDataUri(
  method: 'resolveMedia' | 'resolveThumbnail',
  cache: Map<string, string>,
  inflight: Map<string, Promise<string>>,
  bridge: BridgeClient,
  roomId: string,
  eventId: string,
): Promise<string> {
  const hit = cache.get(eventId);
  if (hit) return Promise.resolve(hit);
  const existing = inflight.get(eventId);
  if (existing) return existing;
  const p = bridge
    .call<{ dataUri: string }>(method, { roomId, eventId })
    .then((r) => {
      cache.set(eventId, r.dataUri);
      inflight.delete(eventId);
      return r.dataUri;
    })
    .catch((e) => {
      inflight.delete(eventId);
      throw e;
    });
  inflight.set(eventId, p);
  return p;
}

/** Resolve (and cache) an image event's displayable data URI via the bridge. */
export function resolveMedia(bridge: BridgeClient, roomId: string, eventId: string): Promise<string> {
  return resolveDataUri('resolveMedia', mediaCache, mediaInflight, bridge, roomId, eventId);
}

/** Resolve (and cache) a video event's poster data URI via the bridge. */
export function resolveThumbnail(bridge: BridgeClient, roomId: string, eventId: string): Promise<string> {
  return resolveDataUri('resolveThumbnail', thumbCache, thumbInflight, bridge, roomId, eventId);
}

// Image reactions are keyed by their `mxc://` URL (not an event id), and the same
// URL can appear on many messages, so cache them by URL rather than event.
const reactionImageCache = new Map<string, string>();
const reactionImageInflight = new Map<string, Promise<string>>();

/** Resolve (and cache) an image reaction's data URI from its `mxc://` url. */
export function resolveReactionImage(appBridge: MatrixBridge, roomId: string, url: string): Promise<string> {
  const hit = reactionImageCache.get(url);
  if (hit) return Promise.resolve(hit);
  const existing = reactionImageInflight.get(url);
  if (existing) return existing;
  const bridge = appBridge;
  const p = bridge
    .call<{ dataUri: string }>('resolveReactionImage', { roomId, url })
    .then((r) => {
      reactionImageCache.set(url, r.dataUri);
      reactionImageInflight.delete(url);
      return r.dataUri;
    })
    .catch((e) => {
      reactionImageInflight.delete(url);
      throw e;
    });
  reactionImageInflight.set(url, p);
  return p;
}

/**
 * Download + decrypt a video's full bytes and write them to a temp file, returning
 * the `file://` URI for expo-video (scrubbing needs a local file, not a data URI).
 * Cached per event so re-opening the player doesn't re-download. The generous
 * timeout matches the up-to-50 MB payload crossing the bridge.
 */
export function resolveVideoToFile(bridge: BridgeClient, roomId: string, eventId: string): Promise<string> {
  const hit = videoFileCache.get(eventId);
  if (hit) return Promise.resolve(hit);
  const existing = videoFileInflight.get(eventId);
  if (existing) return existing;
  const p = bridge
    .call<{ base64: string; mimetype: string }>('resolveVideo', { roomId, eventId }, 120000)
    .then(async (r) => {
      const uri = `${FileSystem.cacheDirectory}bread-vid-${eventId.replace(/[^a-zA-Z0-9]/g, '')}.${extForVideoMimetype(r.mimetype)}`;
      await FileSystem.writeAsStringAsync(uri, r.base64, { encoding: 'base64' });
      videoFileCache.set(eventId, uri);
      videoFileInflight.delete(eventId);
      return uri;
    })
    .catch((e) => {
      videoFileInflight.delete(eventId);
      throw e;
    });
  videoFileInflight.set(eventId, p);
  return p;
}

/**
 * Download + decrypt a voice message's full bytes and write them to a temp file,
 * returning the `file://` URI for expo-audio (a local file). Cached per event so
 * re-opening a chat doesn't re-download. Mirrors {@link resolveVideoToFile}.
 */
export function resolveAudioToFile(bridge: BridgeClient, roomId: string, eventId: string): Promise<string> {
  const hit = audioFileCache.get(eventId);
  if (hit) return Promise.resolve(hit);
  const existing = audioFileInflight.get(eventId);
  if (existing) return existing;
  const p = bridge
    .call<{ base64: string; mimetype: string }>('resolveAudio', { roomId, eventId }, 60000)
    .then(async (r) => {
      const uri = `${FileSystem.cacheDirectory}bread-aud-${eventId.replace(/[^a-zA-Z0-9]/g, '')}.${extForAudioMimetype(r.mimetype)}`;
      await FileSystem.writeAsStringAsync(uri, r.base64, { encoding: 'base64' });
      audioFileCache.set(eventId, uri);
      audioFileInflight.delete(eventId);
      return uri;
    })
    .catch((e) => {
      audioFileInflight.delete(eventId);
      throw e;
    });
  audioFileInflight.set(eventId, p);
  return p;
}

/** Sanitise a shared filename for use as a temp-file name (keep the extension so the OS
 *  viewer/share sheet recognises the type). */
function safeFileName(name: string): string {
  const cleaned = (name || 'file').replace(/[/\\?%*:|"<>]/g, '_').replace(/\s+/g, ' ').trim();
  return cleaned || 'file';
}

/**
 * Download + decrypt an m.file's full bytes and write them to a temp file named after the
 * original filename (so the OS preview/share sheet shows the right name + type). Returns the
 * `file://` URI. Cached per event so re-tapping doesn't re-download. Generous timeout for a
 * large document crossing the bridge as base64.
 */
export function resolveFileToFile(
  bridge: BridgeClient,
  roomId: string,
  eventId: string,
  filename: string,
): Promise<string> {
  const hit = fileCache.get(eventId);
  if (hit) return Promise.resolve(hit);
  const existing = fileInflight.get(eventId);
  if (existing) return existing;
  const p = bridge
    .call<{ base64: string; mimetype: string; filename?: string }>('resolveFile', { roomId, eventId }, 180000)
    .then(async (r) => {
      const name = safeFileName(filename || r.filename || 'file');
      // A per-event subdir so files with the same name from different events don't collide.
      const dir = `${FileSystem.cacheDirectory}bread-file-${eventId.replace(/[^a-zA-Z0-9]/g, '')}/`;
      await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
      const uri = `${dir}${name}`;
      await FileSystem.writeAsStringAsync(uri, r.base64, { encoding: 'base64' });
      fileCache.set(eventId, uri);
      fileInflight.delete(eventId);
      return uri;
    })
    .catch((e) => {
      fileInflight.delete(eventId);
      throw e;
    });
  fileInflight.set(eventId, p);
  return p;
}

/** Returns the local `file://` URI for a voice message's clip, or `null` until it
 *  resolves (download + decrypt). Feeds expo-audio for inline playback. */
export function useAudioFile(roomId: string, eventId: string | null): string | null {
  const { bridge: appBridge } = useApp();
  const bridge = appBridge;
  const [uri, setUri] = useState<string | null>(() => (eventId ? audioFileCache.get(eventId) ?? null : null));

  useEffect(() => {
    if (!eventId) return;
    const cached = audioFileCache.get(eventId);
    if (cached) {
      setUri(cached);
      return;
    }
    let alive = true;
    resolveAudioToFile(bridge, roomId, eventId)
      .then((u) => alive && setUri(u))
      .catch(() => {}); // a failed decrypt just leaves the bubble without playback
    return () => {
      alive = false;
    };
  }, [bridge, roomId, eventId]);

  return uri;
}

// Shared hook body for the data-URI resolvers.
function useDataUri(
  resolver: (bridge: BridgeClient, roomId: string, eventId: string) => Promise<string>,
  cache: Map<string, string>,
  roomId: string,
  eventId: string | null,
): string | null {
  const { bridge: appBridge } = useApp();
  const bridge = appBridge;
  const [uri, setUri] = useState<string | null>(() => (eventId ? cache.get(eventId) ?? null : null));

  useEffect(() => {
    if (!eventId) return;
    const cached = cache.get(eventId);
    if (cached) {
      setUri(cached);
      return;
    }
    let alive = true;
    resolver(bridge, roomId, eventId)
      .then((u) => alive && setUri(u))
      .catch(() => {}); // a failed decrypt just leaves the placeholder
    return () => {
      alive = false;
    };
  }, [bridge, roomId, eventId, resolver, cache]);

  return uri;
}

/** Returns the data URI for an image event, or `null` until it resolves. */
export function useMedia(roomId: string, eventId: string | null): string | null {
  return useDataUri(resolveMedia, mediaCache, roomId, eventId);
}

/** Returns the poster data URI for a video event, or `null` until it resolves. */
export function useThumbnail(roomId: string, eventId: string | null): string | null {
  return useDataUri(resolveThumbnail, thumbCache, roomId, eventId);
}

/** Returns the data URI for an image reaction's `mxc://` url, or `null` until it
 *  resolves. Cached by url (a reaction photo can be reused across messages). */
export function useReactionImage(roomId: string, url: string | null): string | null {
  const { bridge } = useApp();
  const [uri, setUri] = useState<string | null>(() => (url ? reactionImageCache.get(url) ?? null : null));

  useEffect(() => {
    if (!url) return;
    const cached = reactionImageCache.get(url);
    if (cached) {
      setUri(cached);
      return;
    }
    let alive = true;
    resolveReactionImage(bridge, roomId, url)
      .then((u) => alive && setUri(u))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [bridge, roomId, url]);

  return uri;
}
