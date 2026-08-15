// Per-room state recovered by "Resync Chat Info" straight from the server (GET /rooms/{id}/state)
// when the homeserver's /sync failed to deliver pre-join custom state into the local store.
//
// It lives here — a tiny shared, reactive store — rather than inside a single useRoom instance
// because each screen (the chat + the chat-info page) has its OWN useRoom, and the recovered
// background / theme / nickname need to show in all of them. useRoom merges these over the
// synced snapshot; once /sync ever delivers the real state, the snapshot wins. In-memory
// (device-local, cleared on relaunch — a resync re-fetches).

import { useSyncExternalStore } from 'react';
import * as FileSystem from 'expo-file-system/legacy';

export interface RoomStateOverride {
  background?: string;
  themeColor?: string;
  quickReaction?: string;
  nicknames?: Record<string, string>;
}

let overrides: Record<string, RoomStateOverride> = {};
const listeners = new Set<() => void>();

// Persisted to a plain JSON file (not sensitive — this state already lives in the room) so a
// recovered background/nickname survives an app relaunch, rather than needing a fresh resync
// every cold start until the homeserver's /sync actually delivers the state.
const PERSIST_PATH = `${FileSystem.documentDirectory ?? ''}breadchat-room-state-overrides.json`;

function persist(): void {
  if (!FileSystem.documentDirectory) return;
  void FileSystem.writeAsStringAsync(PERSIST_PATH, JSON.stringify(overrides)).catch(() => {
    /* best-effort; a recovered value just won't survive relaunch */
  });
}

/** Load persisted overrides on app start. Emits so any mounted useRoom re-renders with them. */
export async function loadRoomStateOverrides(): Promise<void> {
  if (!FileSystem.documentDirectory) return;
  try {
    const info = await FileSystem.getInfoAsync(PERSIST_PATH);
    if (!info.exists) return;
    const raw = await FileSystem.readAsStringAsync(PERSIST_PATH);
    const parsed = JSON.parse(raw) as Record<string, RoomStateOverride>;
    if (parsed && typeof parsed === 'object') {
      overrides = { ...parsed, ...overrides }; // keep anything set this session
      emit();
    }
  } catch {
    /* corrupt/missing → start empty */
  }
}

function emit(): void {
  for (const l of listeners) l();
}

/** Merge recovered state for a room (only defined fields overwrite). No-op if empty. */
export function setRoomStateOverride(roomId: string, o: RoomStateOverride): void {
  const next: RoomStateOverride = { ...overrides[roomId] };
  if (typeof o.background === 'string') next.background = o.background;
  if (typeof o.themeColor === 'string') next.themeColor = o.themeColor;
  if (typeof o.quickReaction === 'string') next.quickReaction = o.quickReaction;
  if (o.nicknames && Object.keys(o.nicknames).length > 0) {
    next.nicknames = { ...next.nicknames, ...o.nicknames };
  }
  overrides[roomId] = next;
  emit();
  persist();
}

/** Non-reactive read (for tests / one-off reads). */
export function getRoomStateOverride(roomId: string): RoomStateOverride {
  return overrides[roomId] ?? {};
}

/** Minimal bridge surface — kept local so this module stays free of the full bridge. */
interface CallBridge {
  call<T = unknown>(method: string, params?: unknown): Promise<T>;
}

/**
 * Resync a room's info from the server (refreshRoom) and stash the directly-read state as an
 * override so it shows across all screens. Returns how many state events the server returned;
 * 0 means the fetch didn't land (a transient — e.g. the join hasn't fully propagated), so it
 * retries a couple of times with backoff. Used by the manual "Resync Chat Info" button and
 * automatically right after accepting an invite.
 */
export async function resyncRoomState(
  bridge: CallBridge,
  roomId: string,
  retries = 1,
): Promise<number> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await bridge.call<{ state?: RoomStateOverride; types?: string[] }>('refreshRoom', {
        roomId,
      });
      setRoomStateOverride(roomId, res?.state ?? {});
      const count = res?.types?.length ?? 0;
      if (count > 0 || attempt === retries) return count;
    } catch {
      if (attempt === retries) return 0;
    }
    await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
  }
  return 0;
}

const EMPTY: RoomStateOverride = {};

/** Reactive read of a room's recovered-state override (stable empty object when none). */
export function useRoomStateOverride(roomId: string): RoomStateOverride {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => overrides[roomId] ?? EMPTY,
    () => overrides[roomId] ?? EMPTY,
  );
}
