import { roomListState, timelineState } from './loadingState';

describe('roomListState', () => {
  it('is loading before the first getRooms resolves', () => {
    expect(roomListState({ itemCount: 0, loaded: false, connecting: true })).toBe('loading');
    expect(roomListState({ itemCount: 0, loaded: false, connecting: false })).toBe('loading');
  });

  it('stays loading while the initial sync is still connecting', () => {
    // getRooms resolved (from the local store) but sync hasn't caught up yet — rooms may
    // still arrive, so we must not flash the empty state.
    expect(roomListState({ itemCount: 0, loaded: true, connecting: true })).toBe('loading');
  });

  it('is empty only once loaded and connected with no rooms', () => {
    expect(roomListState({ itemCount: 0, loaded: true, connecting: false })).toBe('empty');
  });

  it('is ready as soon as there are rooms, regardless of sync state', () => {
    expect(roomListState({ itemCount: 3, loaded: false, connecting: true })).toBe('ready');
    expect(roomListState({ itemCount: 1, loaded: true, connecting: false })).toBe('ready');
  });
});

describe('timelineState', () => {
  it('is loading until the first openTimeline resolves', () => {
    expect(timelineState({ itemCount: 0, loaded: false })).toBe('loading');
  });

  it('is empty once loaded with no messages', () => {
    expect(timelineState({ itemCount: 0, loaded: true })).toBe('empty');
  });

  it('is ready when there are messages', () => {
    expect(timelineState({ itemCount: 5, loaded: false })).toBe('ready');
    expect(timelineState({ itemCount: 5, loaded: true })).toBe('ready');
  });
});
