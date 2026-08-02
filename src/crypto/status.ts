// Pure mapping from the host's raw crypto status to what the app must do next.
// Drives the post-sign-in gate in App.tsx.

export interface RawCryptoStatus {
  secretStorageReady: boolean; // account has SSSS set up (account_data)
  crossSigningReady: boolean; // this device holds cross-signing secrets
  thisDeviceVerified: boolean; // this device is signed by our identity
  backupOnServer: boolean; // a key backup version exists server-side
  backupActive: boolean; // this session is actively using/backing up to it
}

// 'bootstrap' = first device on the account: set a PIN, create cross-signing +
//   SSSS + backup.
// 'unlock'    = account is set up but this device isn't keyed/trusted/restored:
//   enter the PIN to restore backup + self-verify.
// 'none'      = fully set up and active on this device.
export type CryptoNeeds = 'bootstrap' | 'unlock' | 'none';

export function cryptoNeeds(s: RawCryptoStatus): CryptoNeeds {
  // A key backup on the server means the account is ALREADY set up (this or another
  // device created SSSS + backup). The right move is to unlock with the existing PIN —
  // never bootstrap. Bootstrap tries to recreate the backup and the homeserver refuses
  // to overwrite it ("A backup already exists on the homeserver…"), a dead-end that hit
  // accounts set up under the old WebView crypto. `backupOnServer` comes from a direct
  // server query (exists_on_server), so it's reliable even before account_data has
  // synced — unlike `secretStorageReady`, which can read false transiently right after
  // login and wrongly route to bootstrap. recover(PIN) only imports keys (it deletes
  // nothing), so if the account is truly orphaned the unlock fails cleanly instead.
  if (!s.backupOnServer && !s.secretStorageReady) return 'bootstrap';
  // Account is set up: enter the PIN until the backup is active on THIS device. We gate
  // on `backupActive`, NOT device verification — once history is restored the app is
  // usable; cross-signing self-verification is best-effort (see thisDeviceVerified, the
  // trust cue only) and must not re-loop the user back to the unlock screen.
  if (!s.backupActive) return 'unlock';
  return 'none';
}

export function isCryptoReady(s: RawCryptoStatus): boolean {
  return cryptoNeeds(s) === 'none';
}
