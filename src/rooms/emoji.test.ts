import {
  isEmojiOnly,
  emojiSizeForHold,
  CHARGE_LARGE_MS,
  EMOJI_STICKER_LARGE_PX,
} from './emoji';

describe('isEmojiOnly', () => {
  it('is true for a single emoji', () => {
    expect(isEmojiOnly('🍞')).toBe(true);
  });

  it('is true for several emoji, with or without whitespace', () => {
    expect(isEmojiOnly('💀😂😭🍞')).toBe(true);
    expect(isEmojiOnly('🍞 🍞  🍞')).toBe(true);
  });

  it('handles skin tones and ZWJ sequences', () => {
    expect(isEmojiOnly('👍🏽')).toBe(true);
    expect(isEmojiOnly('👨‍👩‍👧')).toBe(true);
  });

  it('is false when any non-emoji text is present', () => {
    expect(isEmojiOnly('hello')).toBe(false);
    expect(isEmojiOnly('🍞 nice')).toBe(false);
    expect(isEmojiOnly('nice 🍞')).toBe(false);
  });

  it('is false for empty or whitespace-only bodies', () => {
    expect(isEmojiOnly('')).toBe(false);
    expect(isEmojiOnly('   ')).toBe(false);
  });
});

describe('emojiSizeForHold', () => {
  it('is standard (undefined) for a quick tap', () => {
    expect(emojiSizeForHold(0)).toBeUndefined();
    expect(emojiSizeForHold(CHARGE_LARGE_MS - 1)).toBeUndefined();
  });

  it('is large once held past the large threshold', () => {
    expect(emojiSizeForHold(CHARGE_LARGE_MS)).toBe('large');
    expect(emojiSizeForHold(CHARGE_LARGE_MS + 5000)).toBe('large');
  });

  it('has a positive threshold', () => {
    expect(CHARGE_LARGE_MS).toBeGreaterThan(0);
  });
});

describe('sticker size', () => {
  // Shared by the charge preview and the sent sticker so what you charge up is the
  // size that lands.
  it('is positive', () => {
    expect(EMOJI_STICKER_LARGE_PX).toBeGreaterThan(0);
  });
});
