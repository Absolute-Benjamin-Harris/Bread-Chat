import { BridgeClient, BridgeEventListener } from './BridgeClient';

/**
 * The RN-facing surface of the native Rust module (`modules/native-matrix`).
 *
 * Deliberately tiny and JSON-only so this class stays free of `expo` and is
 * unit-testable in Node: the real module is injected (see `modules/native-matrix`),
 * a fake is injected in tests. The wire shape mirrors the old WebView protocol —
 * a single generic `call(method, paramsJson)` plus one push-event channel — so
 * the ~90 handlers don't each need a typed native binding.
 */
export interface NativeEvent {
  /** Event name, e.g. 'timeline-changed', 'sync', 'ready'. */
  name: string;
  /** JSON-encoded event payload (or '' for no payload). */
  dataJson: string;
}

export interface NativeMatrixModuleLike {
  /**
   * Invoke a handler. Resolves with the JSON-encoded result ('' for no result),
   * rejects with an Error when the native handler throws. Unlike the WebView
   * transport there are no request ids — the native promise correlates the reply.
   */
  call(method: string, paramsJson: string): Promise<string>;

  /** Subscribe to pushed events; returns a handle whose `remove()` unsubscribes. */
  addEventListener(listener: (event: NativeEvent) => void): { remove(): void };
}

const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * RN-side RPC client backed by the native Rust module. Drop-in for `MatrixBridge`
 * (same {@link BridgeClient} contract) — the WebView-specific lifecycle (queueing,
 * host reloads, request loss on restart) is gone because a native module can't be
 * torn down by the OS the way the off-screen WebView could. See
 * src/crypto/NATIVE_CRYPTO_PLAN.md.
 */
export class NativeMatrixBridge implements BridgeClient {
  private readonly listeners = new Map<string, Set<BridgeEventListener>>();
  private readonly subscription: { remove(): void };

  constructor(
    private readonly native: NativeMatrixModuleLike,
    private readonly defaultTimeoutMs: number = DEFAULT_TIMEOUT_MS,
  ) {
    this.subscription = native.addEventListener((event) => this.dispatch(event));
  }

  call<T = unknown>(method: string, params?: unknown, timeoutMs?: number): Promise<T> {
    const limit = timeoutMs ?? this.defaultTimeoutMs;
    const paramsJson = JSON.stringify(params ?? null);

    const invoke = this.native.call(method, paramsJson).then((resultJson) =>
      resultJson === '' ? undefined : (JSON.parse(resultJson) as T),
    );

    // Guard against a native call that never settles, matching the WebView bridge's
    // per-call timeout so a caller can never hang.
    let timer: ReturnType<typeof setTimeout>;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`native bridge: '${method}' timed out after ${limit}ms`)),
        limit,
      );
    });

    return Promise.race([invoke, timeout]).finally(() => clearTimeout(timer)) as Promise<T>;
  }

  on(name: string, listener: BridgeEventListener): () => void {
    let set = this.listeners.get(name);
    if (!set) {
      set = new Set();
      this.listeners.set(name, set);
    }
    set.add(listener);
    return () => this.listeners.get(name)?.delete(listener);
  }

  /** The native module is ready as soon as it's loaded — nothing to wait for. */
  waitUntilReady(): Promise<void> {
    return Promise.resolve();
  }

  /** Detach the native event subscription (e.g. on teardown in tests). */
  dispose() {
    this.subscription.remove();
  }

  private dispatch(event: NativeEvent) {
    const set = this.listeners.get(event.name);
    if (!set || set.size === 0) return;
    let data: unknown;
    try {
      data = event.dataJson === '' ? undefined : JSON.parse(event.dataJson);
    } catch {
      return; // ignore a malformed payload rather than throwing into RN
    }
    for (const listener of set) listener(data);
  }
}
