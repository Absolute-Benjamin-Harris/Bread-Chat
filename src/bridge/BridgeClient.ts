// The transport-agnostic contract every RPC client implements.
//
// Today this is the WebView-backed `MatrixBridge`; the native-crypto migration
// (see src/crypto/NATIVE_CRYPTO_PLAN.md) adds `NativeMatrixBridge` over a Rust
// native module. Both satisfy this interface, so the whole app can be typed
// against `BridgeClient` and the concrete implementation swapped in one place
// (App.tsx) without touching a single caller.

/** A listener for a pushed bridge event (sync updates, timeline changes, …). */
export type BridgeEventListener = (data: unknown) => void;

export interface BridgeClient {
  /** Call a method on the host and await its result. */
  call<T = unknown>(method: string, params?: unknown, timeoutMs?: number): Promise<T>;

  /** Subscribe to a pushed event. Returns an unsubscribe function. */
  on(name: string, listener: BridgeEventListener): () => void;

  /**
   * Resolve once the host is ready to take calls. Immediate for a transport
   * that is always ready (the native module); waits for the next 'ready' for a
   * host that can reload (the WebView). Never rejects — resolves after a timeout
   * so callers can't hang.
   */
  waitUntilReady(timeoutMs?: number): Promise<void>;
}
