import { EMOJI_CATEGORIES } from './emojiCatalog';

describe('EMOJI_CATEGORIES', () => {
  it('has the expected named categories, each non-empty', () => {
    expect(EMOJI_CATEGORIES.length).toBeGreaterThanOrEqual(8);
    for (const c of EMOJI_CATEGORIES) {
      expect(c.name).toBeTruthy();
      expect(c.emojis.length).toBeGreaterThan(0);
    }
  });

  it('lists a large, native set of emoji', () => {
    const total = EMOJI_CATEGORIES.reduce((n, c) => n + c.emojis.length, 0);
    expect(total).toBeGreaterThan(1000);
  });

  it('entries have a glyph and a searchable name', () => {
    for (const c of EMOJI_CATEGORIES) {
      for (const e of c.emojis) {
        expect(e.c.length).toBeGreaterThan(0);
        expect(/[A-Za-z]/.test(e.c)).toBe(false); // glyph, not a stray word
        expect(e.n.length).toBeGreaterThan(0);
      }
    }
  });

  it('includes well-known glyphs across categories', () => {
    const all = new Set(EMOJI_CATEGORIES.flatMap((c) => c.emojis.map((e) => e.c)));
    for (const e of ['😀', '🍞', '🐶', '⚽', '🚀', '❤️']) expect(all.has(e)).toBe(true);
  });

  it('names support search (e.g. bread, rocket)', () => {
    const byName = (q: string) =>
      EMOJI_CATEGORIES.some((c) => c.emojis.some((e) => e.n.includes(q)));
    expect(byName('bread')).toBe(true);
    expect(byName('rocket')).toBe(true);
  });
});
