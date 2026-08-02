// Recovery PIN validation. We use a 6-digit numeric PIN to unlock secret
// storage (and thus key backup + cross-signing). NOTE: a 6-digit PIN is
// low-entropy; the security trade-off is mitigated with high PBKDF2 iterations
// on the derived key and is documented in CRYPTO.md. Do not relax this without
// revisiting that trade-off.
export const PIN_LENGTH = 6;

export function isValidPin(pin: string): boolean {
  return new RegExp(`^\\d{${PIN_LENGTH}}$`).test(pin);
}

// True once a confirmation entry matches and is itself valid — used by the
// "set PIN" screen (enter twice).
export function pinsMatch(pin: string, confirm: string): boolean {
  return isValidPin(pin) && pin === confirm;
}
