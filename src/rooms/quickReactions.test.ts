import {
  DEFAULT_QUICK_REACTIONS,
  MAX_QUICK_REACTIONS,
  parseQuickReactions,
  toggleQuickReaction,
} from './quickReactions';

describe('parseQuickReactions', () => {
  it('falls back to the default for empty/invalid input', () => {
    expect(parseQuickReactions(null)).toEqual(DEFAULT_QUICK_REACTIONS);
    expect(parseQuickReactions('not json')).toEqual(DEFAULT_QUICK_REACTIONS);
    expect(parseQuickReactions('{"a":1}')).toEqual(DEFAULT_QUICK_REACTIONS);
    expect(parseQuickReactions('[]')).toEqual(DEFAULT_QUICK_REACTIONS);
  });

  it('keeps a valid list, trimming, deduping, and dropping non-strings', () => {
    expect(parseQuickReactions(JSON.stringify(['👍', ' ❤️ ', '👍', 42, '😮']))).toEqual([
      '👍',
      '❤️',
      '😮',
    ]);
  });

  it('caps the list at the maximum', () => {
    const many = JSON.stringify(['😀', '😁', '😂', '🤣', '😃', '😄', '😅', '😆']);
    expect(parseQuickReactions(many)).toHaveLength(MAX_QUICK_REACTIONS);
  });
});

describe('toggleQuickReaction', () => {
  it('adds an emoji that is not present', () => {
    expect(toggleQuickReaction(['👍'], '❤️')).toEqual(['👍', '❤️']);
  });

  it('removes an emoji that is present', () => {
    expect(toggleQuickReaction(['👍', '❤️'], '👍')).toEqual(['❤️']);
  });

  it('ignores an add once the list is full', () => {
    const full = ['😀', '😁', '😂'];
    expect(toggleQuickReaction(full, '❤️', 3)).toEqual(full);
  });

  it('still removes when full', () => {
    const full = ['😀', '😁', '😂'];
    expect(toggleQuickReaction(full, '😁', 3)).toEqual(['😀', '😂']);
  });
});
