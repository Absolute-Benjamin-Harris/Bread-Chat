import { Reaction } from './types';
import {
  placeReactions,
  reactionEdges,
  stickersFromReactions,
  REACTION_SLOTS,
} from './reactionStickers';

const r = (key: string, count: number, mine = false): Reaction => ({
  key,
  count,
  mine,
  senders: Array.from({ length: count }, (_, i) => `@u${i}:s`),
});

describe('stickersFromReactions', () => {
  it('expands each reaction to one sticker per reactor', () => {
    expect(stickersFromReactions([r('👍', 2), r('❤️', 1)])).toEqual([
      { key: '👍', mine: false, image: false },
      { key: '👍', mine: false, image: false },
      { key: '❤️', mine: false, image: false },
    ]);
  });

  it('flags mine on only the first copy of a key', () => {
    const [a, b] = stickersFromReactions([r('👍', 2, true)]);
    expect(a).toEqual({ key: '👍', mine: true, image: false });
    expect(b).toEqual({ key: '👍', mine: false, image: false });
  });

  it('flags image reactions from the reaction image field', () => {
    const img: Reaction = { key: 'mxc://s/abc', count: 1, mine: true, senders: ['@me:s'], image: true };
    expect(stickersFromReactions([img])).toEqual([{ key: 'mxc://s/abc', mine: true, image: true }]);
  });

  it('caps the total number of stickers', () => {
    expect(stickersFromReactions([r('👍', 20)])).toHaveLength(REACTION_SLOTS);
    expect(stickersFromReactions([r('👍', 20)], 3)).toHaveLength(3);
  });
});

describe('placeReactions', () => {
  const EDGES = ['top', 'right', 'bottom', 'left'];

  it('is deterministic for a given seed (stable across re-renders)', () => {
    expect(placeReactions('$evt', 4)).toEqual(placeReactions('$evt', 4));
  });

  it('returns a placement per sticker, each in range', () => {
    const places = placeReactions('$evt', 5);
    expect(places).toHaveLength(5);
    for (const p of places) {
      expect(EDGES).toContain(p.edge);
      expect(p.pos).toBeGreaterThanOrEqual(8);
      expect(p.pos).toBeLessThanOrEqual(92);
      expect(Math.abs(p.dx)).toBeLessThanOrEqual(4);
      expect(Math.abs(p.dy)).toBeLessThanOrEqual(4);
      expect(Math.abs(p.rot)).toBeLessThanOrEqual(15);
    }
  });

  it('scatters rather than snapping to an even pattern', () => {
    // A full set should spread over several edges and distinct positions — not the
    // old evenly-spaced ring. (Seeded, so this is a stable property of the hash.)
    const places = placeReactions('$evt', REACTION_SLOTS);
    expect(new Set(places.map((p) => p.edge)).size).toBeGreaterThan(1);
    expect(new Set(places.map((p) => p.pos)).size).toBeGreaterThan(1);
  });

  it('varies the first sticker by seed', () => {
    // Different messages shouldn't all clump their first sticker in one spot.
    const firsts = ['$a', '$b', '$c', '$d', '$e'].map((s) => {
      const p = placeReactions(s, 3)[0];
      return `${p.edge}:${p.pos}`;
    });
    expect(new Set(firsts).size).toBeGreaterThan(1);
  });
});

describe('reactionEdges', () => {
  it('reports no edges when there are no reactions', () => {
    expect(reactionEdges('$evt', [])).toEqual({ top: false, bottom: false, left: false, right: false });
  });

  it('flags exactly the edges the placements land on', () => {
    for (const seed of ['$a', '$b', '$c', '$d']) {
      const present = new Set(placeReactions(seed, 5).map((p) => p.edge));
      const edges = reactionEdges(seed, [r('👍', 5)]);
      expect(edges.top).toBe(present.has('top'));
      expect(edges.bottom).toBe(present.has('bottom'));
      expect(edges.left).toBe(present.has('left'));
      expect(edges.right).toBe(present.has('right'));
    }
  });

  it('flags a single edge for a single sticker', () => {
    const edges = reactionEdges('$evt', [r('👍', 1)]);
    expect(Object.values(edges).filter(Boolean)).toHaveLength(1);
    expect(edges[placeReactions('$evt', 1)[0].edge]).toBe(true);
  });
});
