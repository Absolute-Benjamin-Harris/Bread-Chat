# Spike: SSSS PIN-as-passphrase on matrix-rust-sdk

**Branch:** `feat/native-crypto` · **Date:** 2026-07-19 · **Status:** RESOLVED — feasible.
Blocking spike #1 from `NATIVE_CRYPTO_PLAN.md` §4.3 / §5.

## The question

Our current (matrix-js-sdk) setup derives the **SSSS key from a 6-digit PIN** used as an
SSSS *passphrase*: `deriveRecoveryKeyFromPassphrase(pin, salt, iterations=800000, bits=256)`,
stored in account data as `passphrase: { algorithm: 'm.pbkdf2', salt, iterations, bits }`
(`webhost/index.ts:1052` `SSSS_ITERATIONS`, `:1068` `getSecretStorageKey`, `:1085`
`makeSecretStorageKeyFromPin`). Migration requires a **native (rust-sdk) device to unlock the
*existing* SSSS from that same PIN** — otherwise users would have to re-key. Element X's FFI
uses generated **recovery keys only** and is deprecating passphrases, so the question was whether
the passphrase path is reachable at all, and whether its KDF is byte-compatible with js-sdk.

## Findings

**1. The passphrase path exists in the core crate (not just the FFI).**
`matrix_sdk::encryption::secret_storage` exposes `open_secret_store(key)` (accepts a passphrase
*or* a base58 recovery key) and `import_secrets()` (imports cross-signing + megolm backup key from
the opened store into the local crypto store). Underneath,
`matrix_sdk_crypto::secret_storage::SecretStorageKey` provides:
- `from_account_data(input: &str, content: SecretStorageKeyEventContent)` — restores the key from
  a **passphrase or recovery key**, reading `salt` / `iterations` / `bits` from the stored
  `m.secret_storage.key.<id>` description and **validating the derived key against it**.
- `new_from_passphrase(passphrase)` — create a fresh key from a passphrase.
- `decrypt()` returns `MacError` on a wrong key → a **wrong PIN fails cleanly** (matches today's
  behaviour where `loadSessionBackupPrivateKeyFromSecretStorage()` throws on a bad PIN).

**2. The KDF is byte-for-byte identical to js-sdk.**
Source (`matrix_sdk_crypto/secret_storage.rs`): `pbkdf2::<Hmac<Sha512>>(passphrase, salt, …)`,
deriving a **32-byte** key. That is the SSSS-spec `m.pbkdf2` (HMAC-**SHA512**, 256-bit) — the same
algorithm js-sdk's `deriveRecoveryKeyFromPassphrase` implements. Because `from_account_data` reads
`iterations` from the account-data description, our **800,000**-iteration store derives the
*identical* key in Rust. ⇒ **An SSSS created by the current WebView client unlocks in the native
client from the same PIN, with no re-keying.** ✅

**3. Caveat — bootstrap iteration count (new accounts only).**
`new_from_passphrase` uses a hardcoded `DEFAULT_PBKDF_ITERATIONS = 500_000`, not our 800k. This
only affects *creating* a brand-new account's SSSS (existing users hit the read path in #2, which
honours whatever iteration count is already stored). Options, in preference order: (a) in our own
Rust shim, generate a random salt and build the `SecretStorageKey` with an explicit 800k
`PassphraseInfo` (we own the glue, so this is a few lines); (b) accept 500k for new accounts —
still strong under our closed, self-hosted, invite-only threat model (`CRYPTO.md`). Not a blocker.

**4. Consequence for the module boundary.**
These calls live in `matrix_sdk` / `matrix_sdk_crypto`, **not** the high-level `Recovery` FFI
(which is recovery-key-only). Our own UniFFI shim must therefore bind the *core* secret-storage
API, not lean on the prebuilt `matrix-rust-components` `Recovery` surface. This is consistent with
the plan's decision to build our own bindings (§2.1); it just means the shim exposes
`unlock_with_pin` / `bootstrap_with_pin` directly over the core crate.

## Resulting native design (replaces the two webhost handlers)

**`unlock_with_pin(pin)`** — the migration-critical path (mirror of `unlockWithPin`,
`webhost/index.ts:1463`):
1. Read the default `m.secret_storage.key.<id>` account-data event → `SecretStorageKeyEventContent`.
2. `open_secret_store(pin)` (i.e. `SecretStorageKey::from_account_data(pin, content)`); wrong PIN →
   `MacError` → return `{ ok: false }`.
3. `store.import_secrets()` → cross-signing (master/self/user) + megolm backup key into the crypto
   store; self-signs this device (no emoji re-verification, per `CRYPTO.md`).
4. Enable + restore key backup (`encryption().backups()`), so history decrypts.

**`bootstrap_with_pin(pin, password)`** — first device (mirror of `bootstrapSecureBackup`,
`webhost/index.ts:1430`):
1. Bootstrap cross-signing; the device-signing-keys upload needs UIA — supply the account
   `password` via the reset/auth handle (rust-sdk surfaces a UIA handle, analogous to the current
   `authUploadDeviceSigningKeys`).
2. Create the secret store from the PIN passphrase (iterations per caveat #3) and enable key backup.

## Verdict

**FEASIBLE, no re-key, no re-verify.** The biggest correctness unknown in the plan is cleared: the
Rust core reproduces our PIN→SSSS derivation exactly (PBKDF2-HMAC-SHA512, salt+iters from account
data), so existing devices unlock from the same PIN. Only open item is the 800k-vs-500k iteration
count for *new* accounts, controllable in our shim. The RN surface is unchanged — `unlockWithPin`
/ `bootstrapSecureBackup` keep their names and `{ pin, password }` params over the
`BridgeClient`; only the native implementation changes.

## Sources
- https://matrix-org.github.io/matrix-rust-sdk/matrix_sdk/encryption/secret_storage/index.html
- https://matrix-org.github.io/matrix-rust-sdk/matrix_sdk_crypto/secret_storage/struct.SecretStorageKey.html
- https://matrix-org.github.io/matrix-rust-sdk/src/matrix_sdk_crypto/secret_storage.rs.html
- https://matrix-org.github.io/matrix-rust-sdk/matrix_sdk/encryption/recovery/struct.Recovery.html
