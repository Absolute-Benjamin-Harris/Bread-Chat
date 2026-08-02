# Expo HAS CHANGED

Read the exact versioned docs at https://docs.expo.dev/versions/v56.0.0/ before writing any code.

# Testing workflow (permanent project rule)

Testing is part of the development workflow, not an afterthought.

- **Flag tests as we build.** When developing functionality, proactively call out where unit
  tests are warranted (pure logic, the RN↔WebView RPC protocol, reducers/state, input
  validation, components). Add them alongside the feature, in the same change.
- **Tests run after every commit, with validatable results.** A git hook runs the unit suite
  after each commit and prints pass/fail; `npm test` reproduces it on demand.
- **Maintain tests as the project evolves.** When behavior changes, update/extend the affected
  tests in the same change — never let them rot or get skipped to go green.
- **Scope:** unit tests (Jest, runs in Node) cover RN-side logic + components. They do NOT
  exercise the real Olm/Megolm crypto (that lives in the WebView). E2E-encryption correctness
  is integration-level — validated on the simulator/device (SDK reports room encrypted + the
  homeserver shows only ciphertext + a second device decrypts). Keep the two kinds separate.
