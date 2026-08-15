// Foreground crypto-state refresh: when the app returns to the foreground, ask the
// native core to reload crypto state that a sibling process (the iOS Notification
// Service Extension or share extension) may have written to the shared store while we
// were backgrounded. Without this, the app's in-memory OlmMachine only notices sibling
// writes on its next *send* (matrix-sdk checks the cross-process store-lock generation
// there), so receive-side crypto could stay stale for a whole foreground session — one
// leg of the "key never arrived" (missing_megolm_session) bug. The transition logic is
// a pure factory so it's unit-testable without React or AppState.

/** The one bridge capability this module needs (structurally satisfied by BridgeClient). */
export interface RefreshCaller {
  call(method: string, params?: unknown): Promise<unknown>;
}

/**
 * Returns an AppState 'change' handler that fires `refreshCryptoState` exactly once per
 * background→foreground transition — not on repeated 'active' events, and not when
 * leaving the foreground. Failures are swallowed: the refresh is best-effort, and the
 * next foreground (or the SDK's own generation check on the next send) picks it up.
 */
export function createForegroundCryptoRefresh(
  bridge: RefreshCaller,
  initialState: string,
): (next: string) => void {
  let prev = initialState;
  return (next: string) => {
    if (next === 'active' && prev !== 'active') {
      void bridge.call('refreshCryptoState').catch(() => {
        /* best-effort; retried on the next foreground/send */
      });
    }
    prev = next;
  };
}
