// iOS keeps Keychain items when an app is DELETED and restores them on reinstall, so the
// access token (expo-secure-store → Keychain) outlives the app — a delete+reinstall would
// silently resume the old session instead of dropping to login. The App-Group crypto/state
// store, by contrast, lives in the app container, which iOS DOES wipe on delete.
//
// So "Keychain session present but its crypto store is gone" is the exact fingerprint of a
// reinstall: the token is stale and we clear it. A normal app/OTA update preserves BOTH the
// Keychain AND the container, so this never fires for updating users — which is why we key off
// the store's existence rather than a first-run marker file (a marker can't tell an update
// apart from a reinstall on the launch it's first introduced).
//
// (Android wipes expo-secure-store on uninstall, so `loadSession` already returns null there
// and this short-circuits before probing.)

import { Session } from './session';

export interface ReinstallDeps {
  /** The persisted (Keychain) session, if any. */
  loadSession(): Promise<Session | null>;
  /** Whether the native device's crypto/state store still exists on disk. */
  storeExists(): Promise<boolean>;
  /** Wipe every persisted credential (Keychain session + NSE copy). */
  clearAll(): Promise<void>;
}

/**
 * Detect and clear a session left behind by an iOS delete+reinstall. Returns true if it wiped
 * a stale session (caller should treat the user as signed out and skip restore), false if
 * there's nothing to do (no session, or the store is intact so the session is genuine).
 *
 * Fail-safe by construction: the caller supplies a `storeExists` that resolves to `true` when
 * it can't determine the answer, so an ambiguous probe keeps the user signed in rather than
 * wrongly logging them out.
 */
export async function clearStaleReinstallSession(deps: ReinstallDeps): Promise<boolean> {
  const session = await deps.loadSession();
  if (!session) return false; // nothing persisted (fresh install, or already signed out)
  if (await deps.storeExists()) return false; // store intact → genuine session, keep it
  await deps.clearAll();
  return true;
}
