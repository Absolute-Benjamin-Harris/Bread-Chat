// Retry for push-gateway registration.
//
// Registering a pusher makes two network calls at app start (fetch the FCM/APNs token,
// then tell the homeserver about it). Both were a single fire-and-forget attempt whose
// failure was swallowed — so on a slow start there was NO pusher, the homeserver never
// pushed to that device, and the user got silence until some later launch happened to
// succeed. That is not hypothetical: an affected Android device measured a 10-SECOND cold
// connection to the homeserver (`ping samples: 10035 / 542 / 311 ms`), which is enough to
// blow an HTTP timeout on either call.
//
// Retrying with backoff turns "one unlucky start = no notifications for the session" into
// "a slow network costs a few seconds". Pure + dependency-injected so the backoff is
// unit-testable without timers or native modules.

export interface RetryOptions {
  /** Extra attempts after the first. */
  retries?: number;
  /** Base delay, multiplied by the attempt number (linear backoff). */
  delayMs?: number;
  /** Injectable sleep for deterministic tests. */
  sleep?: (ms: number) => Promise<void>;
}

export interface RetryResult<T> {
  ok: boolean;
  value?: T;
  /** How many attempts were made, including the successful one. */
  attempts: number;
  reason?: string;
}

function errorText(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  return text.replace(/\s+/g, ' ').trim().slice(0, 80) || 'unknown error';
}

/**
 * Run `fn` until it resolves, up to `retries` extra attempts with linear backoff.
 * Never throws — the caller gets a result describing what happened, so a failure can be
 * reported in diagnostics instead of vanishing.
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: RetryOptions = {},
): Promise<RetryResult<T>> {
  const retries = opts.retries ?? 3;
  const delayMs = opts.delayMs ?? 2000;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  let reason = 'not attempted';
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const value = await fn();
      return { ok: true, value, attempts: attempt + 1 };
    } catch (e) {
      reason = errorText(e);
      if (attempt < retries) await sleep(delayMs * (attempt + 1));
    }
  }
  return { ok: false, attempts: retries + 1, reason };
}
