// The persistent NATIVE device's session (its own device_id + access token), kept
// separate from the WebView session (src/auth/session.ts). Native runs as its own
// dedicated Matrix device: native_login mints it at sign-in, resume_session restores
// it from this saved token on cold launch (no password), and it owns its own crypto
// store — so it never shares a device_id / OlmMachine with the WebView.

import * as SecureStore from 'expo-secure-store';
import { Session, parseSession } from '../auth/session';

const KEY = 'breadchat.native.session.v1';

// Device-only Keychain accessibility, matching the WebView session token.
const STORE_OPTS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export async function saveNativeSession(session: Session): Promise<void> {
  await SecureStore.setItemAsync(KEY, JSON.stringify(session), STORE_OPTS);
}

export async function loadNativeSession(): Promise<Session | null> {
  return parseSession(await SecureStore.getItemAsync(KEY));
}

export async function clearNativeSession(): Promise<void> {
  await SecureStore.deleteItemAsync(KEY);
}
