/// <reference types="node" />
// (tsconfig restricts global `types` to ["jest"]; this file legitimately needs Node's
// fs/path/__dirname to read the Rust source, so pull @types/node in for this file only.)
import { readFileSync } from 'fs';
import { resolve } from 'path';

// Encrypted-by-default regression guard (mirrors the Rust `mod tests` guard, but runs in
// the standard `npm test` suite that the commit hook executes). Room creation lives in the
// native Rust core, so we assert against its source: if a refactor ever drops the Megolm
// encryption event from group creation, or stops routing DMs through the SDK's encrypted
// `create_dm`, this fails loudly instead of silently shipping a plaintext room.
//
// See modules/native-matrix/rust/src/lib.rs — `megolm_encryption_init_event`,
// `start_group_chat`, `start_direct_message`.

const LIB_RS = resolve(__dirname, '../../modules/native-matrix/rust/src/lib.rs');
const source = readFileSync(LIB_RS, 'utf8');

/** Extract a Rust fn body from `fn <name>` up to the next top-level `#[uniffi::export]`
 *  or `fn ` boundary — enough to scope assertions to one function. */
function fnBody(name: string): string {
  const start = source.indexOf(`fn ${name}(`);
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = source.slice(start + name.length);
  const next = rest.search(/\n(#\[uniffi::export\]|pub fn |fn )/);
  return next >= 0 ? rest.slice(0, next) : rest;
}

describe('rooms are encrypted-by-default (native core)', () => {
  it('defines the Megolm encryption init event', () => {
    const body = fnBody('megolm_encryption_init_event');
    expect(body).toContain('m.room.encryption');
    expect(body).toContain('m.megolm.v1.aes-sha2');
  });

  it('group creation includes the encryption init event', () => {
    const body = fnBody('start_group_chat');
    expect(body).toContain('megolm_encryption_init_event()');
  });

  it('DM creation is encrypted — create_dm, or a create_room carrying the Megolm init event', () => {
    const body = fnBody('start_direct_message');
    // start_direct_message now builds the DM via create_room (to attach a power-level
    // override that lets EITHER member set the shared app.breadchat.* state — create_dm's
    // preset can't do that), so it must add the Megolm encryption init event explicitly,
    // exactly as start_group_chat does. A DM must never be spun up via a hand-rolled
    // create_room WITHOUT encryption.
    if (body.includes('create_room')) {
      expect(body).toContain('megolm_encryption_init_event()');
    } else {
      expect(body).toContain('client.create_dm(');
    }
  });
});
