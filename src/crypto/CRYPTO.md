# Bread Chat — Crypto (Phase 2)

Key backup, cross-signing, and user↔user verification. The Rust crypto lives in the WebView
host (`webhost/index.ts`); RN drives it over the bridge (pull model: host emits `crypto-changed`
/ `verification-changed`, RN re-fetches).

## The recovery PIN
One **6-digit numeric PIN** per account unlocks Secret Storage (SSSS), which holds the
cross-signing keys + the key-backup decryption key. It is set once on the first device and
entered on each new device's first login.

- **First device** → `bootstrapSecureBackup({pin, password})`: cross-signing + SSSS(PIN) + key
  backup. The account password is needed once for the UIA step that uploads device-signing keys.
- **New device** → `unlockWithPin({pin})`: derives the SSSS key from the PIN, self-verifies the
  device, and restores key backup so history decrypts.
- The PIN is **never persisted, never logged, never sent back over the bridge**. It lives only in
  the host's `pendingPin` for the duration of a bootstrap/unlock, then is cleared.

### ⚠️ PIN strength trade-off (deliberate, documented)
A 6-digit PIN is low-entropy (~1e6 combinations). The key backup blob is client-encrypted and
stored on the homeserver; anyone who can read that blob could brute-force a weak PIN **offline**.
Accepted because: closed, invite-only, **self-hosted** server on a private tailnet; small trusted
group. Mitigation: the PIN-derived key uses **PBKDF2 with 800,000 iterations** (`SSSS_ITERATIONS`
in `webhost/index.ts`) to make each guess costly. This does **not** make a 6-digit PIN strong — if
the threat model changes (public server, larger group), move to a passphrase.

## Send posture
`globalBlacklistUnverifiedDevices = false` — we **keep sending to all devices**, verified or not,
and surface trust in the UI rather than blocking delivery. Messages are never silently dropped.
Tighten later if desired.

## Verification (user↔user, emoji SAS)
`startUserVerification({userId, roomId})` → emoji compare → `confirmSas()` / `sasMismatch()`.
Incoming requests arrive via `CryptoEvent.VerificationRequestReceived`. Own devices do **not**
need emoji verification — entering the PIN self-verifies them. QR is out of scope this phase.

## Pure logic (unit-tested, `src/crypto/`)
- `pin.ts` — `isValidPin` (exactly 6 digits), `pinsMatch`.
- `status.ts` — `cryptoNeeds` (raw status → `bootstrap | unlock | none`).
- `verification.ts` — `verificationView` (normalized phase + emoji → UI view-state).

The crypto itself (Olm/Megolm, SSSS, backup) runs in the WebView and is validated on real
devices, not in unit tests.
