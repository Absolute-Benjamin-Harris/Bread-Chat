// "Fix missing messages" — the manual half of the room-key recovery protocol.
//
// When a sender's client has recorded its outbound megolm session as already shared with
// your device but you never actually received the key, nothing in Matrix retries: the
// sender won't re-share, and key requests only ever go to your own devices. This asks the
// other members to drop that session so their next message re-shares a fresh key (native
// `requestRekey`; the automatic half fires by itself when a chat opens with undecryptable
// messages). See internal notes.
//
// Kept pure + dependency-injected so the flow is unit-testable without React or native.

export interface RekeyBridge {
  call<T = unknown>(method: string, params?: unknown): Promise<T>;
}

/** Ask this room's other members to re-share its key. Returns how many were asked. */
export async function requestRekey(bridge: RekeyBridge, roomId: string): Promise<number> {
  const res = await bridge.call<{ asked?: number }>('requestRekey', { roomId });
  return typeof res?.asked === 'number' ? res.asked : 0;
}

/**
 * What to tell the user afterwards. Deliberately promises only what the protocol can
 * deliver: new messages recover, already-broken ones do not (the sender discards the old
 * session, so its key is gone for good).
 */
export function rekeyResultMessage(asked: number): string {
  if (asked <= 0) {
    return 'No one else is in this chat yet, so there’s no one to ask.';
  }
  const who = asked === 1 ? 'the other person' : `all ${asked} other people`;
  return `Asked ${who} to resend this chat’s keys. New messages should arrive normally within a few moments — messages that are already locked stay locked.`;
}
