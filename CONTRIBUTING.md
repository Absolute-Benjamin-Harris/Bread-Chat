# Contributing to Bread Chat

Thanks for your interest in contributing! This guide covers how to get set up and what
we expect in a change.

## Getting started

See the [README](./README.md) for prerequisites and full setup, in short:

```bash
npm install
./modules/native-matrix/rust/build-apple.sh    # or build-android.sh
npx expo prebuild
npx expo run:ios                                # or run:android
```

Bread Chat runs in a development build (not Expo Go) because it depends on a native
module.

## Testing is part of the workflow

Testing is not an afterthought — it ships with the change:

- **Add tests alongside features.** Pure logic, the RN↔native bridge protocol,
  reducers/state, input validation, and components all warrant unit tests.
- **Keep them green.** When behavior changes, update the affected tests in the same
  change — don't skip them to go green.
- Run the suite with `npm test`. A git hook also runs it after every commit.
- Unit tests (Jest, Node) cover RN-side logic only. E2E-encryption correctness is
  validated on-device (the homeserver stores only ciphertext; a second device decrypts).

## Pull requests

- Keep changes focused; write a clear description of what and why.
- Match the surrounding code's style, naming, and structure.
- Use the design system: tokens and primitives from `src/theme`, vector icons (Feather),
  no hardcoded colours, radii, or font sizes.
- Make sure `npm test` passes.

## Code of conduct

By participating you agree to abide by our [Code of Conduct](./CODE_OF_CONDUCT.md).

## Security

Please report vulnerabilities privately — see [SECURITY.md](./SECURITY.md). Do not open
a public issue for security problems.
