// Pure three-way render state for lists that populate asynchronously (the chat list
// and a room's timeline). Screens use this to decide whether their empty slot shows a
// loading spinner, the "nothing here yet" copy, or nothing (the list has items).
//
// The distinction matters because both lists read from a local store that starts empty
// and fills in after the first sync/open — without it, they flash "No chats"/"No
// messages" for a moment before the real content lands.

export type ListLoadState = 'loading' | 'empty' | 'ready';

/**
 * Chat list: still loading until the first `getRooms` pull resolves AND the initial
 * sync has reached a live state. Only once both settle and there are still no rooms do
 * we call it genuinely empty.
 */
export function roomListState(opts: {
  itemCount: number;
  loaded: boolean; // first getRooms() resolved
  connecting: boolean; // initial sync not yet PREPARED/SYNCING/CATCHUP
}): ListLoadState {
  if (opts.itemCount > 0) return 'ready';
  if (!opts.loaded || opts.connecting) return 'loading';
  return 'empty';
}

/**
 * Room timeline: still loading until the first `openTimeline` for this room resolves.
 * After that, an empty window is a genuinely empty conversation.
 */
export function timelineState(opts: {
  itemCount: number;
  loaded: boolean; // first openTimeline() resolved for this room
}): ListLoadState {
  if (opts.itemCount > 0) return 'ready';
  return opts.loaded ? 'empty' : 'loading';
}
