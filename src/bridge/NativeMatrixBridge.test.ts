import { NativeEvent, NativeMatrixBridge, NativeMatrixModuleLike } from './NativeMatrixBridge';

/** A controllable fake of the native module: capture calls, drive replies + events. */
function makeFakeNative() {
  const calls: Array<{ method: string; paramsJson: string }> = [];
  let emit: (e: NativeEvent) => void = () => {};
  let removed = false;
  let resolveNext: ((json: string) => void) | null = null;
  let rejectNext: ((err: Error) => void) | null = null;

  const native: NativeMatrixModuleLike = {
    call(method, paramsJson) {
      calls.push({ method, paramsJson });
      return new Promise<string>((resolve, reject) => {
        resolveNext = resolve;
        rejectNext = reject;
      });
    },
    addEventListener(listener) {
      emit = listener;
      return {
        remove() {
          removed = true;
        },
      };
    },
  };

  return {
    native,
    calls,
    resolve: (json: string) => resolveNext?.(json),
    reject: (err: Error) => rejectNext?.(err),
    push: (e: NativeEvent) => emit(e),
    wasRemoved: () => removed,
  };
}

describe('NativeMatrixBridge', () => {
  it('serializes params and parses the JSON result', async () => {
    const fake = makeFakeNative();
    const bridge = new NativeMatrixBridge(fake.native);

    const p = bridge.call('sendMessage', { roomId: '!a', body: 'hi' });
    expect(fake.calls[0]).toEqual({
      method: 'sendMessage',
      paramsJson: JSON.stringify({ roomId: '!a', body: 'hi' }),
    });

    fake.resolve(JSON.stringify({ eventId: '$1' }));
    await expect(p).resolves.toEqual({ eventId: '$1' });
  });

  it('encodes missing params as null', async () => {
    const fake = makeFakeNative();
    const bridge = new NativeMatrixBridge(fake.native);

    const p = bridge.call('getCryptoStatus');
    expect(fake.calls[0].paramsJson).toBe('null');
    fake.resolve('{"needs":"none"}');
    await expect(p).resolves.toEqual({ needs: 'none' });
  });

  it('resolves undefined when the native result is empty', async () => {
    const fake = makeFakeNative();
    const bridge = new NativeMatrixBridge(fake.native);

    const p = bridge.call('markRoomRead', { roomId: '!a' });
    fake.resolve('');
    await expect(p).resolves.toBeUndefined();
  });

  it('rejects when the native call rejects', async () => {
    const fake = makeFakeNative();
    const bridge = new NativeMatrixBridge(fake.native);

    const p = bridge.call('login');
    fake.reject(new Error('bad creds'));
    await expect(p).rejects.toThrow('bad creds');
  });

  it('times out a native call that never settles', async () => {
    jest.useFakeTimers();
    try {
      const fake = makeFakeNative();
      const bridge = new NativeMatrixBridge(fake.native);
      const p = bridge.call('slow', undefined, 1000);
      const assertion = expect(p).rejects.toThrow(/timed out/);
      jest.advanceTimersByTime(1001);
      await assertion;
    } finally {
      jest.useRealTimers();
    }
  });

  it('routes pushed events to listeners and supports unsubscribe', () => {
    const fake = makeFakeNative();
    const bridge = new NativeMatrixBridge(fake.native);
    const seen: unknown[] = [];
    const off = bridge.on('timeline-changed', (d) => seen.push(d));

    fake.push({ name: 'timeline-changed', dataJson: JSON.stringify({ roomId: '!a' }) });
    expect(seen).toEqual([{ roomId: '!a' }]);

    off();
    fake.push({ name: 'timeline-changed', dataJson: JSON.stringify({ roomId: '!b' }) });
    expect(seen).toHaveLength(1);
  });

  it('delivers an event with no payload as undefined', () => {
    const fake = makeFakeNative();
    const bridge = new NativeMatrixBridge(fake.native);
    const seen: unknown[] = [];
    bridge.on('ready', (d) => seen.push(d));

    fake.push({ name: 'ready', dataJson: '' });
    expect(seen).toEqual([undefined]);
  });

  it('ignores a malformed event payload rather than throwing', () => {
    const fake = makeFakeNative();
    const bridge = new NativeMatrixBridge(fake.native);
    const seen: unknown[] = [];
    bridge.on('sync', (d) => seen.push(d));

    expect(() => fake.push({ name: 'sync', dataJson: 'not json' })).not.toThrow();
    expect(seen).toHaveLength(0);
  });

  it('waitUntilReady resolves immediately (native has no reload window)', async () => {
    const fake = makeFakeNative();
    const bridge = new NativeMatrixBridge(fake.native);
    await expect(bridge.waitUntilReady()).resolves.toBeUndefined();
  });

  it('dispose() removes the native event subscription', () => {
    const fake = makeFakeNative();
    const bridge = new NativeMatrixBridge(fake.native);
    bridge.dispose();
    expect(fake.wasRemoved()).toBe(true);
  });
});
