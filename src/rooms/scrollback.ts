// Pure helpers for chat scrollback (backed by the host's TimelineWindow).
// Unit-tested in Node; the windowing itself lives in the host + useRoom.

// Whether a backward (older) page can be loaded right now: the window says there
// is more history AND we're not already loading a page.
export function canLoadOlder(canBack: boolean, loadingOlder: boolean): boolean {
  return canBack && !loadingOlder;
}

// The chat FlatList is `inverted`, so the live edge (newest messages) sits at
// scroll offset ~0. Anything within `threshold` px of that counts as "at bottom".
// This gates whether new live messages are pulled into the window (so a user who
// has scrolled up to read history isn't yanked back down / trimmed away).
export function isAtBottom(offsetY: number, threshold = 32): boolean {
  return offsetY <= threshold;
}

// Whether to show the "scroll to latest" button: the user has scrolled up far
// enough from the live edge (offset ~0 in the inverted list) that jumping back
// is worth offering. A larger threshold than `isAtBottom` so the button doesn't
// flicker in during small nudges near the bottom.
export function showScrollToBottom(offsetY: number, threshold = 400): boolean {
  return offsetY > threshold;
}
