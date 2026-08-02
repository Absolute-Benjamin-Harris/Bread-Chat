// Pure logic for collapsing a burst of photos (several m.image events sent
// together) into a single album bubble, and for laying that album out. Kept
// React-free so it's unit-testable in Node.

import { Message } from './types';

export interface PhotoGroups {
  /** Image eventIds folded into an album — rendered by their anchor, not on their own. */
  folded: Set<string>;
  /** anchorId (the album's last/newest image) → the album's eventIds in order. */
  anchorGroups: Map<string, string[]>;
  /** Every album member's eventId → its album's eventIds (for opening the viewer). */
  memberGroup: Map<string, string[]>;
}

// Two adjacent messages belong to the same album only when they carry the SAME
// batch id — i.e. they were sent together in one action. Adjacent photos from
// separate sends have different (or no) batch ids and stay separate.
function sameBatch(a: Message, b: Message): boolean {
  return (
    !!a.image?.batchId &&
    a.image.batchId === b.image?.batchId &&
    !a.system &&
    !b.system &&
    a.mine === b.mine &&
    a.sender === b.sender
  );
}

/**
 * Collapse each burst of ≥2 photos sent together (shared batch id) into an album.
 * The last (newest) image is the anchor — the one bubble that renders the whole
 * album, so the sender avatar / read receipts (which sit at a run's bottom) still
 * attach correctly. Messages in timeline order (oldest → newest).
 */
export function photoGroups(messages: Message[]): PhotoGroups {
  const folded = new Set<string>();
  const anchorGroups = new Map<string, string[]>();
  const memberGroup = new Map<string, string[]>();
  let i = 0;
  while (i < messages.length) {
    if (!messages[i].image) {
      i++;
      continue;
    }
    let j = i;
    const ids = [messages[i].eventId];
    while (j + 1 < messages.length && sameBatch(messages[j], messages[j + 1])) {
      j++;
      ids.push(messages[j].eventId);
    }
    if (ids.length >= 2) {
      anchorGroups.set(ids[ids.length - 1], ids);
      ids.forEach((id, k) => {
        memberGroup.set(id, ids);
        if (k < ids.length - 1) folded.add(id);
      });
    }
    i = j + 1;
  }
  return { folded, anchorGroups, memberGroup };
}

/** At most this many tiles are shown; the rest fold into a "+N" on the last tile. */
export const ALBUM_MAX_TILES = 4;

/**
 * Row layout for `n` album tiles (indices into the shown tiles). A single wide
 * tile marks a full-width row; pairs are square. 1→one, 2→row, 3→one over two,
 * 4+→2×2 (with the 4th carrying any overflow count).
 */
export function albumRows(n: number): number[][] {
  if (n <= 1) return [[0]];
  if (n === 2) return [[0, 1]];
  if (n === 3) return [[0], [1, 2]];
  return [
    [0, 1],
    [2, 3],
  ];
}
