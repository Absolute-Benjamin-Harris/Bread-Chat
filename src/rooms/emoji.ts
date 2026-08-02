// Detect messages that are nothing but emoji, so the timeline can render them
// large and bare (sticker-style) rather than in a bubble. The emoji themselves
// render via the system emoji font — no bundled images needed on device.

// Allowed alongside the pictographs: whitespace, ZWJ (family/profession joins),
// variation selector, skin-tone modifiers, and regional-indicator letters (flags).
const EMOJI_ONLY =
  /^[\s\u200D\uFE0F\u{1F3FB}-\u{1F3FF}\u{1F1E6}-\u{1F1FF}\p{Extended_Pictographic}]+$/u;
const HAS_PICTOGRAPH = /\p{Extended_Pictographic}/u;

/** True when `body` is solely emoji (plus optional whitespace). */
export function isEmojiOnly(body: string): boolean {
  const t = body.trim();
  if (!t) return false;
  return HAS_PICTOGRAPH.test(t) && EMOJI_ONLY.test(t);
}

// The size tier of a held quick reaction: a normal tap is standard (undefined) and
// holding grows the sticker to 'large'. Two tiers only.
export type EmojiSize = 'large';

// How long (ms) the quick-react button must be held to send the 'large' sticker; a
// shorter press stays standard.
export const CHARGE_LARGE_MS = 350;

// A press shorter than this reads as a plain tap: it sends a standard reaction with
// no on-screen "charging" preview. Only a longer hold reveals the growing emoji.
export const CHARGE_HOLD_MS = 180;

// Rendered font size (px) of a held 'large' quick-reaction sticker. Shared by the
// charge PREVIEW (the emoji that grows while you hold) and the SENT sticker, so what
// you charge up is exactly the size that lands. (A plain tap uses the normal
// emoji-only message size, not this.)
export const EMOJI_STICKER_LARGE_PX = 120;

/** Map a hold duration (ms) to the emoji size tier it sends (undefined = standard). */
export function emojiSizeForHold(heldMs: number): EmojiSize | undefined {
  if (heldMs >= CHARGE_LARGE_MS) return 'large';
  return undefined;
}
