// Pure helper for the deterministic avatar background. No React / no storage here
// so the key→pastel mapping stays unit-testable.

// Import from the colours module directly (not the theme barrel) so this pure
// helper doesn't pull in the vector-icon components under the Node test env.
import { colors } from '../theme/colors';

/**
 * Deterministic pastel for any key (typically a user id), so the same key always
 * gets the same background (stable across restarts) while different keys spread
 * across the palette. Pure — sums the code units and indexes into the pastel list.
 */
export function pastelForKey(key: string): string {
  const pastels = colors.avatarPastels;
  if (!key) return pastels[0];
  let sum = 0;
  for (let i = 0; i < key.length; i++) sum += key.charCodeAt(i);
  return pastels[sum % pastels.length];
}
