// Pure logic for animating read receipts: track where each reader's avatar sits and
// detect when it advances to a newer message, so the timeline can slide it down into
// its new spot instead of popping it in. Kept out of the component so it's unit-tested.

export interface ReceiptMessage {
  eventId: string;
  // The readers whose receipt sits on this message (their latest read).
  readers?: string[];
}

/** Map each reader (userId) to the message their receipt currently sits on. A reader
 *  appears on exactly one message — their latest read — so last write wins. */
export function receiptPositions(messages: ReceiptMessage[]): Map<string, string> {
  const pos = new Map<string, string>();
  for (const m of messages) {
    if (m.readers) for (const uid of m.readers) pos.set(uid, m.eventId);
  }
  return pos;
}

/** The `${eventId}:${userId}` keys whose receipt landed on a different message than
 *  last render — a move to a newer message OR a fresh appearance (no prior position,
 *  e.g. the reader's previous receipt wasn't in the loaded window). Both slide down.
 *  The caller suppresses the very first fill of a chat so load never animates. */
export function movedReceipts(
  prev: Map<string, string>,
  next: Map<string, string>,
): Set<string> {
  const moved = new Set<string>();
  next.forEach((eventId, uid) => {
    if (prev.get(uid) !== eventId) moved.add(`${eventId}:${uid}`);
  });
  return moved;
}
