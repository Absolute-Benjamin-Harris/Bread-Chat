# Security Policy

Bread Chat is an end-to-end-encrypted messenger. Security reports are taken seriously.

## Reporting a vulnerability

**Please do not open a public issue for security vulnerabilities.**

Instead, report privately via [GitHub Security Advisories](../../security/advisories/new),
or email the maintainer. Include:

- a description of the issue and its impact,
- steps to reproduce (a proof of concept if possible),
- affected platform(s) and version(s).

You'll receive an acknowledgement, and we'll work with you on a fix and coordinated
disclosure timeline.

## Scope

- **Cryptography**: Bread Chat does not implement its own crypto. Message encryption is
  Olm/Megolm via [vodozemac](https://github.com/matrix-org/vodozemac), used through
  [matrix-rust-sdk](https://github.com/matrix-org/matrix-rust-sdk). Vulnerabilities in
  those upstream libraries should be reported to their respective projects; report here
  anything about how Bread Chat *uses* them.
- **At-rest storage**: the crypto store key is held in the iOS Keychain / Android
  Keystore and the session token in secure storage. Reports about key handling, storage,
  or leakage are in scope.
- **Client behavior**: navigation guards, deep links, share intents, push handling.

## Known accepted risks

- **Interactive SAS (user↔user) verification is not yet shipped.** Cross-signing and
  PIN-based key backup are present.
- On a device with an unavailable secure enclave, the crypto store falls back to
  unencrypted-at-rest rather than blocking login.
