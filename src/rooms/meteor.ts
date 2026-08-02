// Pure helpers for meteor messages (ephemeral per-user photos that expire at
// midnight). Crypto-/IO-free so they run in Node and are unit-tested — the upload,
// encryption and state events happen in the WebView host + the screen.

/** The `app.breadchat.meteor` per-user state event's content, once decrypted metadata. */
export interface MeteorInfo {
  userId: string;
  /** Local-midnight timestamp (ms) after which the meteor is gone. */
  expiresAt: number;
}

/**
 * The next local midnight (start of tomorrow) as a ms timestamp — when a meteor
 * uploaded `now` should expire. `setHours(24, …)` rolls into the next day at 00:00
 * in the device's own timezone.
 */
export function nextMidnightMs(now: number): number {
  const d = new Date(now);
  d.setHours(24, 0, 0, 0);
  return d.getTime();
}

/** True while a meteor is still viewable — i.e. its expiry is in the future. */
export function isMeteorViewable(expiresAt: number, now: number): boolean {
  return typeof expiresAt === 'number' && Number.isFinite(expiresAt) && expiresAt > now;
}
