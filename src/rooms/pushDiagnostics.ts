// A breadcrumb trail for the killed/backgrounded push path (pushBackgroundTask.ts).
//
// When a push arrives as the generic "New message" instead of the real sender + preview,
// the failure could be at any of four stages, and they are indistinguishable from the
// outside:
//   1. the background task never ran at all (the push wasn't a data message, or task
//      registration failed) — no entry is recorded,
//   2. the payload carried no room_id/event_id (a push-gateway/forwarder problem) —
//      `ids: false`,
//   3. the on-device decrypt failed (no room key yet, or the core errored) —
//      `ids: true, decrypted: false` plus the reason,
//   4. it decrypted fine and the presentation is at fault — `decrypted: true`.
// The Diagnostics report shows the last few outcomes so the stage is read off directly
// rather than guessed at.
//
// Metadata only: booleans, a short reason, and a timestamp. No room ids, no sender, no
// message content — same privacy contract as the rest of the report.

export interface PushOutcome {
  /** Wall-clock ms when the push was handled. */
  at: number;
  /** Did the payload carry a room id we could act on? */
  ids: boolean;
  /** Did the event decrypt to a real message? */
  decrypted: boolean;
  /** Short failure reason when it didn't (never message content). */
  reason?: string;
}

/** Keep the trail short — enough to see a pattern, small enough to paste. */
export const PUSH_OUTCOME_LIMIT = 5;

/** Append an outcome, newest last, trimmed to the limit. Pure — storage lives in the caller. */
export function appendOutcome(existing: PushOutcome[], next: PushOutcome): PushOutcome[] {
  return [...existing, next].slice(-PUSH_OUTCOME_LIMIT);
}

/** Parse the persisted blob, tolerating anything malformed (it must never break the report). */
export function parseOutcomes(raw: string | null): PushOutcome[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (o): o is PushOutcome =>
        !!o && typeof o.at === 'number' && typeof o.ids === 'boolean' && typeof o.decrypted === 'boolean',
    );
  } catch {
    return [];
  }
}

const ago = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
};

/**
 * Whether this device ever successfully told the homeserver where to push it. Without a
 * pusher the server never sends anything, so the push trail stays empty for a reason that
 * has nothing to do with the push path itself — the two are indistinguishable in the
 * report unless we record this.
 */
export interface PusherStatus {
  at: number;
  ok: boolean;
  /** Attempts made (a slow network can fail several before succeeding). */
  attempts: number;
  reason?: string;
}

/** One line describing pusher registration, or a clear "never attempted". */
export function formatPusherLine(status: PusherStatus | null, now: number): string {
  if (!status) return 'push registration: never completed on this device';
  const tries = status.attempts > 1 ? ` after ${status.attempts} attempts` : '';
  return status.ok
    ? `push registration: OK${tries} (${ago(now - status.at)})`
    : `push registration: FAILED${tries}${status.reason ? ` — ${status.reason}` : ''} (${ago(now - status.at)})`;
}

/**
 * The report section. An empty trail is itself the finding — it means no push ever reached
 * the background task — so this always renders something rather than staying silent. The
 * pusher line above it says whether the server was ever asked to push here at all.
 */
export function formatPushSection(
  outcomes: PushOutcome[],
  now: number,
  pusher: PusherStatus | null = null,
): string {
  const lines = ['', '', '-- background pushes --', formatPusherLine(pusher, now)];
  if (outcomes.length === 0) {
    lines.push('none handled yet (no push has reached the app’s background task)');
    return lines.join('\n');
  }
  for (const o of [...outcomes].reverse()) {
    const verdict = o.decrypted
      ? 'decrypted'
      : o.ids
        ? `NOT decrypted${o.reason ? ` (${o.reason})` : ''}`
        : 'NO room id in payload';
    lines.push(`  ${ago(now - o.at)}: ${verdict}`);
  }
  return lines.join('\n');
}
