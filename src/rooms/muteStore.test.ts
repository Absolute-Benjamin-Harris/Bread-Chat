// In-memory expo-secure-store so muteStore's persistence works under Node.
jest.mock('expo-secure-store', () => {
  let store: Record<string, string> = {};
  return {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'whenUnlockedThisDeviceOnly',
    getItemAsync: jest.fn(async (k: string) => store[k] ?? null),
    setItemAsync: jest.fn(async (k: string, v: string) => {
      store[k] = v;
    }),
    __reset: () => {
      store = {};
    },
  };
});

import * as SecureStore from 'expo-secure-store';
import { isRoomMuted, loadMutes, setMuteDrain, setMuteServerSync } from './muteStore';

const NOW = 1_000_000_000;

describe('loadMutes: killed-app mute drain + reconcile', () => {
  beforeEach(() => {
    (SecureStore as unknown as { __reset: () => void }).__reset();
    setMuteServerSync(null);
    setMuteDrain(null);
  });

  it('folds a still-active drained mute in and re-asserts it to the server', async () => {
    const server = jest.fn(async () => {});
    setMuteServerSync(server);
    setMuteDrain(async () => ({ '!r:s': NOW + 3_600_000 })); // +1h

    await loadMutes(NOW);

    expect(isRoomMuted('!r:s', NOW)).toBe(true);
    expect(server).toHaveBeenCalledWith('!r:s', true);
  });

  it('treats a drained null as a permanent (always) mute', async () => {
    setMuteDrain(async () => ({ '!always:s': null }));

    await loadMutes(NOW);

    expect(isRoomMuted('!always:s', NOW)).toBe(true);
    expect(isRoomMuted('!always:s', NOW + 999_999_999)).toBe(true);
  });

  it('drops an already-elapsed drained timed mute and lifts its server rule', async () => {
    const server = jest.fn(async () => {});
    setMuteServerSync(server);
    setMuteDrain(async () => ({ '!stale:s': NOW - 1_000 })); // already past

    await loadMutes(NOW);

    expect(isRoomMuted('!stale:s', NOW)).toBe(false);
    expect(server).toHaveBeenCalledWith('!stale:s', false);
  });

  it('persists a drained mute so it survives without the pending file', async () => {
    setMuteDrain(async () => ({ '!p:s': NOW + 3_600_000 }));
    await loadMutes(NOW);

    // Second load with no drain source: the mute must still be there (from SecureStore).
    setMuteDrain(null);
    await loadMutes(NOW);
    expect(isRoomMuted('!p:s', NOW)).toBe(true);
  });
});
