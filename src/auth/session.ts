// Persisted login session. The access token is the credential, so it lives in
// the OS keychain via expo-secure-store. The WebView's IndexedDB holds the crypto
// keys separately; on relaunch we pass this session back into the host to rebuild
// the client.

import * as SecureStore from 'expo-secure-store';

export interface Session {
  baseUrl: string;
  userId: string;
  deviceId: string;
  accessToken: string;
  // Present when the homeserver issues refresh tokens. The native SDK renews the access
  // token on the same device (handle_refresh_tokens) and emits 'session-tokens-changed' so
  // we persist the rotated pair. Optional: older sessions and servers without refresh
  // tokens simply omit it.
  refreshToken?: string;
}

const KEY = 'breadchat.session.v1';

/** Validate/parse a stored string into a Session (pure — unit tested). */
export function parseSession(raw: string | null): Session | null {
  if (!raw) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof v !== 'object' || v === null) return null;
  const s = v as Record<string, unknown>;
  if (
    typeof s.baseUrl !== 'string' ||
    typeof s.userId !== 'string' ||
    typeof s.deviceId !== 'string' ||
    typeof s.accessToken !== 'string'
  ) {
    return null;
  }
  return {
    baseUrl: s.baseUrl,
    userId: s.userId,
    deviceId: s.deviceId,
    accessToken: s.accessToken,
    ...(typeof s.refreshToken === 'string' ? { refreshToken: s.refreshToken } : {}),
  };
}

// Device-only Keychain accessibility: the token is unavailable until first unlock
// and is NOT included in iCloud Keychain / encrypted device backups, and never
// migrates to another device.
const STORE_OPTS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export async function saveSession(session: Session): Promise<void> {
  await SecureStore.setItemAsync(KEY, JSON.stringify(session), STORE_OPTS);
}

export async function loadSession(): Promise<Session | null> {
  const session = parseSession(await SecureStore.getItemAsync(KEY));
  // Migrate any token written before STORE_OPTS existed to device-only accessibility.
  if (session) await saveSession(session);
  return session;
}

export async function clearSession(): Promise<void> {
  await SecureStore.deleteItemAsync(KEY);
}
