import { canLoadOlder, isAtBottom, showScrollToBottom } from './scrollback';

describe('canLoadOlder', () => {
  it('is true only when more history exists and not already loading', () => {
    expect(canLoadOlder(true, false)).toBe(true);
  });

  it('is false when at the start or already loading', () => {
    expect(canLoadOlder(false, false)).toBe(false);
    expect(canLoadOlder(true, true)).toBe(false);
    expect(canLoadOlder(false, true)).toBe(false);
  });
});

describe('isAtBottom', () => {
  it('treats offsets within the threshold of the (inverted) live edge as bottom', () => {
    expect(isAtBottom(0)).toBe(true);
    expect(isAtBottom(32)).toBe(true); // default threshold inclusive
    expect(isAtBottom(33)).toBe(false);
  });

  it('honours a custom threshold', () => {
    expect(isAtBottom(50, 64)).toBe(true);
    expect(isAtBottom(70, 64)).toBe(false);
  });
});

describe('showScrollToBottom', () => {
  it('is hidden near the live edge and shown once scrolled well up', () => {
    expect(showScrollToBottom(0)).toBe(false);
    expect(showScrollToBottom(400)).toBe(false); // default threshold exclusive
    expect(showScrollToBottom(401)).toBe(true);
  });

  it('honours a custom threshold', () => {
    expect(showScrollToBottom(120, 100)).toBe(true);
    expect(showScrollToBottom(80, 100)).toBe(false);
  });
});
