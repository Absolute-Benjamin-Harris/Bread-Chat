import { getRoomStateOverride, resyncRoomState, setRoomStateOverride } from './roomStateOverrides';

describe('roomStateOverrides', () => {
  it('merges partial updates without clobbering prior fields', () => {
    const room = `!merge-${Math.random()}:s`;
    setRoomStateOverride(room, { background: 'color:#111' });
    setRoomStateOverride(room, { themeColor: '#abc' });
    expect(getRoomStateOverride(room)).toEqual({ background: 'color:#111', themeColor: '#abc' });
  });

  it('accumulates nicknames and ignores an empty nickname map', () => {
    const room = `!nick-${Math.random()}:s`;
    setRoomStateOverride(room, { nicknames: { '@a:s': 'Ay' } });
    setRoomStateOverride(room, { nicknames: {} }); // empty → no-op
    setRoomStateOverride(room, { nicknames: { '@b:s': 'Bee' } });
    expect(getRoomStateOverride(room).nicknames).toEqual({ '@a:s': 'Ay', '@b:s': 'Bee' });
  });

  it('is empty for an unknown room', () => {
    expect(getRoomStateOverride('!nope:s')).toEqual({});
  });
});

describe('resyncRoomState', () => {
  // A fake bridge whose `call` returns the given refreshRoom result, typed loosely to satisfy
  // resyncRoomState's generic `call<T>` param.
  const fakeBridge = (result: unknown) => {
    const call = jest.fn(async () => result);
    return { bridge: { call } as unknown as Parameters<typeof resyncRoomState>[0], call };
  };

  it('applies the fetched state and returns the type count (no retry when non-empty)', async () => {
    const room = `!r-${Math.random()}:s`;
    const { bridge, call } = fakeBridge({ state: { background: 'color:#222', nicknames: { '@me:s': 'X' } }, types: ['a', 'b'] });
    const count = await resyncRoomState(bridge, room);
    expect(count).toBe(2);
    expect(getRoomStateOverride(room)).toMatchObject({ background: 'color:#222', nicknames: { '@me:s': 'X' } });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('retries with backoff when the server returns no state', async () => {
    jest.useFakeTimers();
    try {
      const { bridge, call } = fakeBridge({ state: {}, types: [] as string[] });
      const p = resyncRoomState(bridge, `!r2-${Math.random()}:s`, 1);
      await jest.runAllTimersAsync();
      expect(await p).toBe(0);
      expect(call).toHaveBeenCalledTimes(2); // initial + 1 retry
    } finally {
      jest.useRealTimers();
    }
  });
});
