// Pure helpers for the Android "Share to Bread Chat" flow (ACTION_SEND). Kept free of
// native/expo imports so they're unit-testable in Node, mirroring pushNotify.ts. The
// native side (NativeMatrixModule.kt) captures the share intent, copies any shared
// images into the app cache, and hands RN a JSON payload; these helpers normalise it
// and drive the ShareIntoChatScreen. iOS has its own out-of-process Share Extension
// (targets/share/ShareViewController.swift) — this is the Android equivalent, but it
// routes into the running app instead of a separate target.

// The normalised shared payload the picker screen works with.
export interface SharedContent {
  // Shared plain text and/or a URL, sent as one m.text message (matches iOS sharedItemBody).
  text: string;
  // Local file uris (file://…) for shared images, each sent as its own m.image.
  images: string[];
}

// Parse the raw JSON the native layer emits ({ text?, images?: string[] }) into a
// SharedContent, or null when there's nothing shareable. Lenient: ignores non-strings,
// trims text, drops blank/duplicate image uris, so a malformed intent never crashes RN.
export function parseSharedContent(raw: unknown): SharedContent | null {
  const r = raw as { text?: unknown; images?: unknown } | null | undefined;
  if (!r || typeof r !== 'object') return null;
  const text = typeof r.text === 'string' ? r.text.trim() : '';
  const images = Array.isArray(r.images)
    ? Array.from(
        new Set(r.images.filter((u): u is string => typeof u === 'string' && u.trim().length > 0)),
      )
    : [];
  if (!text && images.length === 0) return null;
  return { text, images };
}

// Is there anything to send? (An empty picker Send must stay disabled.) A shared item OR a
// typed accompanying message counts.
export function hasSendableContent(content: SharedContent | null, typedMessage: string): boolean {
  if (typedMessage.trim().length > 0) return true;
  if (!content) return false;
  return content.text.length > 0 || content.images.length > 0;
}
