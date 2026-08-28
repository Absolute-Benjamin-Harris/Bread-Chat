// Permanent account deletion — the RN half of the flow. Kept pure + dependency-injected
// (no React, no native imports) so the RN↔native RPC contract and the sign-out ordering
// are unit-testable.

export interface DeleteAccountBridge {
  call(method: string, params?: unknown): Promise<unknown>;
}

// Permanently deactivate (delete) this account on the server, then hand off to the app's
// normal sign-out. Deactivation is UIA-gated by the account password, so a wrong password
// (or any server error) REJECTS here — `onSignedOut` never runs, the caller keeps the user
// signed in and surfaces the error. Only once the server has confirmed the account is gone
// do we tear down the local session (store wipe → back to sign-in).
export async function deleteAccount(
  bridge: DeleteAccountBridge,
  password: string,
  onSignedOut: () => void,
): Promise<void> {
  await bridge.call('deactivateAccount', { password });
  onSignedOut();
}
