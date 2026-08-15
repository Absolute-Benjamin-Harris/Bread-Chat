// Device-local persistence + a tiny reactive layer for per-chat mutes. Muting is a
// personal, per-device preference (not shared with the chat), so it lives in the
// Keychain via expo-secure-store — mirroring nativeSession's storage options — rather
// than in synced room state. An in-memory cache backs a synchronous check for the
// notification gate (which fires from a bridge event) and a useSyncExternalStore hook
// for the UI.
//
// This drives BOTH tiers of the notification system:
//  1. the app's rich *local* notifications, via the synchronous isRoomMuted() check
//     in the notification gate (useMessageNotifications), and
//  2. the *server* push (Sygnal/APNs) that fires while the app is backgrounded or
//     killed — by mirroring each mute to a homeserver push rule through the injected
//     `serverSync` (native `setRoomMuted`). The homeserver then never hands a muted
//     room's push to the gateway.
//
// Push rules have no expiry, so a timed mute (1h/8h) is a local timestamp: the server
// rule is set now and cleared when the window elapses — either live (a scheduled
// timer while the app runs) or lazily on next launch, when loadMutes() reconciles
// expired entries back to unmuted.

import * as SecureStore from 'expo-secure-store';
import { useSyncExternalStore } from 'react';
import { MuteDuration, MuteMap, isMuted, muteUntil, pruneExpired } from './mute';

const KEY = 'breadchat.roommutes.v1';

// Device-only Keychain accessibility, matching the native session token.
const STORE_OPTS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

let cache: MuteMap = {};
const listeners = new Set<() => void>();

// Injected bridge-backed setter that mirrors a mute to the homeserver push rule.
// Kept injectable so this store stays free of the bridge/expo and unit-testable.
type ServerSync = (roomId: string, muted: boolean) => Promise<unknown>;
let serverSync: ServerSync | null = null;

/** Register the native push-rule setter (see useMessageNotifications). */
export function setMuteServerSync(fn: ServerSync | null): void {
  serverSync = fn;
}

// Injected source of mutes applied from a killed-app notification action (the native
// handler records them; RN drains them here). Kept injectable for the same reasons.
type MuteDrain = () => Promise<MuteMap>;
let muteDrain: MuteDrain | null = null;

/** Register the killed-app-mute drain (see useMessageNotifications). */
export function setMuteDrain(fn: MuteDrain | null): void {
  muteDrain = fn;
}

/** Best-effort mirror to the server rule; a failure leaves local muting intact and
 *  is retried on the next launch's reconcile, so it's swallowed (no console noise). */
function pushServer(roomId: string, muted: boolean): Promise<void> {
  return serverSync ? serverSync(roomId, muted).then(() => {}, () => {}) : Promise.resolve();
}

function emit() {
  for (const l of listeners) l();
}

async function persist() {
  try {
    await SecureStore.setItemAsync(KEY, JSON.stringify(cache), STORE_OPTS);
  } catch {
    // best-effort: muting is a local convenience, not worth surfacing an error
  }
}

/**
 * Load persisted mutes into memory once, on app start. Prunes already-elapsed timed
 * mutes and writes the pruned map back so the store can't grow unbounded.
 */
export async function loadMutes(now = Date.now()): Promise<void> {
  let parsed: MuteMap = {};
  try {
    const raw = await SecureStore.getItemAsync(KEY);
    parsed = raw ? (JSON.parse(raw) as MuteMap) : {};
  } catch {
    parsed = {};
  }
  // Fold in any mutes applied while the app was killed (via a notification action). The
  // reconcile below then treats them like any other: a still-active one is re-asserted to
  // the server (idempotent — the native handler already set it), an already-elapsed timed
  // one is dropped and its server rule lifted.
  let drainedAny = false;
  if (muteDrain) {
    try {
      const drained = await muteDrain();
      if (Object.keys(drained).length > 0) {
        parsed = { ...parsed, ...drained };
        drainedAny = true; // SecureStore is now stale — force a persist below
      }
    } catch {
      /* best-effort; a killed-app mute just surfaces on the next launch instead */
    }
  }
  const pruned = pruneExpired(parsed, now);
  const changed = drainedAny || Object.keys(pruned).length !== Object.keys(parsed).length;
  cache = pruned;
  emit();
  if (changed) void persist();

  // Reconcile the homeserver rules with local truth: lift any timed mute that
  // elapsed while we were away, and (idempotently) re-assert still-active mutes in
  // case an earlier set never reached the server. The SDK no-ops when already in sync.
  for (const roomId of Object.keys(parsed)) {
    if (!(roomId in pruned)) void pushServer(roomId, false);
  }
  for (const roomId of Object.keys(pruned)) {
    void pushServer(roomId, true);
  }
}

/** Synchronous check for the notification gate. */
export function isRoomMuted(roomId: string, now = Date.now()): boolean {
  return isMuted(cache[roomId], now);
}

/** Mute a room for the chosen duration (persists + notifies subscribers). */
export async function muteRoom(roomId: string, duration: MuteDuration, now = Date.now()): Promise<void> {
  cache = { ...cache, [roomId]: muteUntil(duration, now) };
  emit();
  void pushServer(roomId, true);
  await persist();
}

/** Clear a room's mute (persists + notifies subscribers). */
export async function unmuteRoom(roomId: string): Promise<void> {
  if (!(roomId in cache)) return;
  const next = { ...cache };
  delete next[roomId];
  cache = next;
  emit();
  void pushServer(roomId, false);
  await persist();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/**
 * Reactive per-room mute expiry for the UI: `undefined` = not muted, `null` = muted
 * always, a number = muted until that epoch-ms. Pass the raw value to `isMuted` /
 * `muteStatusLabel` from ./mute to interpret it.
 */
export function useRoomMute(roomId: string): number | null | undefined {
  return useSyncExternalStore(
    subscribe,
    () => cache[roomId],
    () => cache[roomId],
  );
}
