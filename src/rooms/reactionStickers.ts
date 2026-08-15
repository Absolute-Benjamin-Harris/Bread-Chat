import { Reaction } from './types';

// Reactions render as little stickers scattered around a message's perimeter
// rather than a pill with a count. Placement is deterministic (seeded by the
// message id) so stickers stay put across re-renders, but positions are
// pseudo-random around the perimeter — a fun, chaotic look rather than an even
// pattern — with a touch of organic jitter/rotation.

// Max stickers shown on one message (the popup still lists them all); keeps a
// heavily-reacted bubble from getting swamped.
export const REACTION_SLOTS = 8;

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export type StickerEdge = 'top' | 'right' | 'bottom' | 'left';

export interface StickerPlacement {
  edge: StickerEdge; // which side of the bubble the sticker clings to
  pos: number; // 0..100, percent along that edge
  dx: number; // organic jitter, px
  dy: number;
  rot: number; // rotation, degrees
}

/** One sticker per reactor (count as multiple stickers), with `mine` flagged once
 *  per emoji so a single copy can show the "you reacted" ring. Capped so a
 *  heavily-reacted message doesn't get swamped — the popup still has the full list. */
export function stickersFromReactions(
  reactions: Reaction[],
  cap = REACTION_SLOTS,
): { key: string; mine: boolean; image: boolean }[] {
  const out: { key: string; mine: boolean; image: boolean }[] = [];
  for (const r of reactions) {
    for (let i = 0; i < r.count; i++)
      out.push({ key: r.key, mine: r.mine && i === 0, image: !!r.image });
  }
  return out.slice(0, cap);
}

// Stickers scatter across three edges, never the one against the phone's edge: a
// right-aligned (mine) bubble skips its `right` edge, a left-aligned bubble skips `left`.
// So reactions always sit on the inner side and can't crowd the screen edge / nudge
// the bubble out of alignment.
const EDGES_MINE: StickerEdge[] = ['top', 'bottom', 'left'];
const EDGES_THEIRS: StickerEdge[] = ['top', 'bottom', 'right'];

export interface ReactionEdges {
  top: boolean;
  bottom: boolean;
  left: boolean;
  right: boolean;
}

/** Which of the message's edges actually carry a sticker, so the caller can pad
 *  only where a sticker overhangs toward a neighbour (not on every reaction). */
export function reactionEdges(seed: string, reactions: Reaction[], mine: boolean): ReactionEdges {
  const edges = placeReactions(seed, stickersFromReactions(reactions).length, mine).map((p) => p.edge);
  return {
    top: edges.includes('top'),
    bottom: edges.includes('bottom'),
    right: edges.includes('right'),
    left: edges.includes('left'),
  };
}

/** Deterministic but *scattered* perimeter placements for `count` stickers, seeded
 *  by `seed` (the message id) so they stay put across re-renders. Each sticker gets
 *  a pseudo-random edge + position along it (plus jitter/rotation) rather than an
 *  evenly-spaced slot, for a fun, chaotic look. The independent hash per index keeps
 *  neighbours from correlating; distinct sub-fields keep edge/pos/rot uncorrelated. */
export function placeReactions(seed: string, count: number, mine: boolean): StickerPlacement[] {
  const edges = mine ? EDGES_MINE : EDGES_THEIRS;
  const out: StickerPlacement[] = [];
  for (let i = 0; i < count; i++) {
    const h = hashStr(`${seed}:${i}`);
    const edge = edges[h % 3];
    const pos = 8 + ((h >>> 2) % 85); // 8..92 percent along the edge (corner margin)
    const dx = ((h >>> 9) % 9) - 4; // -4..4 px
    const dy = ((h >>> 13) % 9) - 4; // -4..4 px
    const rot = ((h >>> 17) % 31) - 15; // -15..15 deg
    out.push({ edge, pos, dx, dy, rot });
  }
  return out;
}
