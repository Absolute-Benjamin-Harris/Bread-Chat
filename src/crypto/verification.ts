// Pure reducer: normalized verification state (from the host) -> UI view-state.
// The host translates matrix-js-sdk's VerificationRequest/Verifier phases into
// the small `RawVerification` shape below and emits it on 'verification-changed';
// RN renders whatever `verificationView` returns.

export type SasEmoji = [emoji: string, name: string];

// Normalized phase the host emits (maps from VerificationPhase + verifier state).
export type VerifyPhase = 'requested' | 'ready' | 'sas' | 'done' | 'cancelled';

export interface RawVerification {
  active: boolean;
  incoming: boolean; // true if the OTHER side started it (we must accept)
  phase: VerifyPhase | null;
  otherUserId: string | null;
  emoji: SasEmoji[] | null;
}

export type VerificationView =
  | { kind: 'idle' }
  | { kind: 'incoming'; userId: string } // they asked; show Accept/Decline
  | { kind: 'waiting'; userId: string } // negotiating, nothing to do yet
  | { kind: 'compare'; userId: string; emoji: SasEmoji[] } // show emoji, confirm/mismatch
  | { kind: 'done'; userId: string }
  | { kind: 'cancelled'; userId: string | null };

export function verificationView(v: RawVerification): VerificationView {
  if (!v.active || v.phase == null) return { kind: 'idle' };
  const userId = v.otherUserId;

  switch (v.phase) {
    case 'sas':
      if (userId && v.emoji && v.emoji.length > 0) {
        return { kind: 'compare', userId, emoji: v.emoji };
      }
      return userId ? { kind: 'waiting', userId } : { kind: 'idle' };
    case 'requested':
      if (v.incoming && userId) return { kind: 'incoming', userId };
      return userId ? { kind: 'waiting', userId } : { kind: 'idle' };
    case 'ready':
      return userId ? { kind: 'waiting', userId } : { kind: 'idle' };
    case 'done':
      return userId ? { kind: 'done', userId } : { kind: 'idle' };
    case 'cancelled':
      return { kind: 'cancelled', userId };
  }
}
