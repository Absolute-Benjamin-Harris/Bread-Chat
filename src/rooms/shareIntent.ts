// Pure helpers for the Android "Share to Bread Chat" flow (ACTION_SEND). Kept free of
// native/expo imports so they're unit-testable in Node, mirroring pushNotify.ts. The
// native side (NativeMatrixModule.kt) captures the share intent, copies any shared
// images into the app cache, and hands RN a JSON payload; these helpers normalise it
// and drive the ShareIntoChatScreen. iOS has its own out-of-process Share Extension
// (targets/share/ShareViewController.swift) — this is the Android equivalent, but it
// routes into the running app instead of a separate target.

// A shared non-image file (document / arbitrary file), sent as its own m.file.
export interface SharedFile {
  uri: string; // local file uri (file://…) the native layer copied into the app cache
  name: string; // display filename
  mimetype: string; // best-effort content type
}

// The normalised shared payload the picker screen works with.
export interface SharedContent {
  // Shared plain text and/or a URL, sent as one m.text message (matches iOS sharedItemBody).
  text: string;
  // Local file uris (file://…) for shared images, each sent as its own m.image.
  images: string[];
  // Shared non-image files, each sent as its own m.file.
  files: SharedFile[];
}

// Parse the raw JSON the native layer emits ({ text?, images?: string[], files?: [...] }) into
// a SharedContent, or null when there's nothing shareable. Lenient: ignores non-strings, trims
// text, drops blank/duplicate uris, so a malformed intent never crashes RN.
export function parseSharedContent(raw: unknown): SharedContent | null {
  const r = raw as { text?: unknown; images?: unknown; files?: unknown } | null | undefined;
  if (!r || typeof r !== 'object') return null;
  const text = typeof r.text === 'string' ? r.text.trim() : '';
  const images = Array.isArray(r.images)
    ? Array.from(
        new Set(r.images.filter((u): u is string => typeof u === 'string' && u.trim().length > 0)),
      )
    : [];
  const seen = new Set<string>();
  const files: SharedFile[] = Array.isArray(r.files)
    ? r.files
        .map((f): SharedFile | null => {
          const o = f as { uri?: unknown; name?: unknown; mimetype?: unknown } | null;
          if (!o || typeof o.uri !== 'string' || !o.uri.trim()) return null;
          return {
            uri: o.uri,
            name: typeof o.name === 'string' && o.name.trim() ? o.name.trim() : 'file',
            mimetype: typeof o.mimetype === 'string' && o.mimetype ? o.mimetype : 'application/octet-stream',
          };
        })
        .filter((f): f is SharedFile => f !== null && !seen.has(f.uri) && !!seen.add(f.uri))
    : [];
  if (!text && images.length === 0 && files.length === 0) return null;
  return { text, images, files };
}

// Is there anything to send? (An empty picker Send must stay disabled.) A shared item OR a
// typed accompanying message counts.
export function hasSendableContent(content: SharedContent | null, typedMessage: string): boolean {
  if (typedMessage.trim().length > 0) return true;
  if (!content) return false;
  return content.text.length > 0 || content.images.length > 0 || content.files.length > 0;
}
