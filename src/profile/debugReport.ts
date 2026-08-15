// Formats the native `getDebugInfo` snapshot into a plain-text report an affected user
// can screenshot or copy and send back. Metadata only — no message content, no tokens.
// Kept pure (no React / no native) so the formatting is unit-testable.

export interface DebugDevice {
  deviceId: string;
  displayName: string | null;
  lastSeenTs: number | null;
}

export interface DebugInfo {
  userId: string;
  deviceId: string;
  homeserver: string;
  deviceCount: number; // -1 = couldn't read
  devices: DebugDevice[];
  crossSigningReady: boolean;
  secretStorageReady: boolean;
  backupActive: boolean;
  backupOnServer: boolean;
  thisDeviceVerified: boolean;
  oneTimeKeys: number; // -1 = unknown
  syncAgoMs: number; // -1 = never synced this session
}

export interface DebugConnection {
  reachable: boolean;
  latencyMs: number | null;
  /**
   * Individual ping round-trips in request order. The first opens a fresh
   * connection (DNS + TCP + TLS), so cold-vs-warm separates handshake cost —
   * which scales with path round-trips — from steady-state latency. This is the
   * data that distinguishes "bad route to the server's front door" (all samples
   * high) from "connection setup amplifying a long path" (first ≫ rest).
   */
  samples?: number[];
}

/** A compact relative-age label ("42s ago", "3h ago", "5d ago"; "never" for < 0). */
export function agoLabel(ms: number): string {
  if (ms < 0) return 'never';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

const yn = (b: boolean) => (b ? 'yes' : 'NO');

/** Result message after the "log out other sessions" device cleanup. */
export function deletedSessionsMessage(deleted: number): string {
  if (deleted <= 0) return 'No other sessions to remove.';
  return `Removed ${deleted} other session${deleted === 1 ? '' : 's'}.`;
}

// Below this, one-time keys are worth flagging: senders may not be able to establish an
// Olm session to share room keys → missing_megolm_session.
const OTK_LOW = 10;
// More than this many devices on one account is "sprawl" (repeated reinstalls) — the
// prime driver of key-delivery failures we traced.
const SPRAWL_OVER = 2;

/** The native `getCryptoLog` snapshot: captured matrix-sdk-crypto tracing lines. */
export interface CryptoLog {
  lines: number;
  log: string;
}

// How much of the crypto log the report carries. The tail is what matters: the user
// reproduces the bug, then immediately runs Diagnostics — recent lines show whether a
// room key was delivered-but-undecryptable (olm failure logged) or never arrived
// (nothing logged). The full ring stays queryable via getCryptoLog if we need more.
export const CRYPTO_LOG_TAIL = 80;

/**
 * Format the crypto-log section appended to the diagnostics report. Empty string when
 * there is nothing captured (or the RPC failed) so old reports render unchanged.
 */
export function formatCryptoLogSection(log: CryptoLog | null, maxLines = CRYPTO_LOG_TAIL): string {
  if (!log || log.lines <= 0 || !log.log.trim()) return '';
  const all = log.log.split('\n');
  const tail = all.slice(-maxLines);
  return ['', '', `-- crypto log (last ${tail.length} of ${log.lines}) --`, ...tail].join('\n');
}

/** Build the copy/screenshot-friendly diagnostics report. `now` = Date.now() (injectable). */
export function formatDebugReport(info: DebugInfo, conn: DebugConnection, now: number): string {
  const L: string[] = [];
  L.push('=== Bread Chat diagnostics ===');
  L.push(`user:   ${info.userId}`);
  L.push(`device: ${info.deviceId}`);
  L.push(`server: ${info.homeserver}`);
  L.push('');
  L.push('-- connection --');
  L.push(
    `reachable: ${yn(conn.reachable)}` + (conn.latencyMs != null ? `  (${conn.latencyMs}ms)` : ''),
  );
  if (conn.samples && conn.samples.length > 1) {
    L.push(`ping samples: ${conn.samples.join(' / ')} ms (1st opens a new connection)`);
  }
  L.push(`last sync: ${agoLabel(info.syncAgoMs)}`);
  L.push('');
  L.push('-- encryption --');
  L.push(`cross-signing ready:  ${yn(info.crossSigningReady)}`);
  L.push(`this device verified: ${yn(info.thisDeviceVerified)}`);
  L.push(
    `key backup: ${info.backupActive ? 'active' : 'off'}` +
      (info.backupOnServer ? ' (on server)' : ''),
  );
  L.push(`secret storage: ${yn(info.secretStorageReady)}`);
  const otk =
    info.oneTimeKeys < 0
      ? 'unknown'
      : `${info.oneTimeKeys}${info.oneTimeKeys < OTK_LOW ? '  ⚠ LOW' : ''}`;
  L.push(`one-time keys: ${otk}`);
  L.push('');
  const sprawl = info.deviceCount > SPRAWL_OVER ? '  ⚠ SPRAWL' : '';
  L.push(`-- my devices (${info.deviceCount < 0 ? '?' : info.deviceCount})${sprawl} --`);
  const sorted = [...info.devices].sort((a, b) => (b.lastSeenTs ?? 0) - (a.lastSeenTs ?? 0));
  for (const d of sorted) {
    const mine = d.deviceId === info.deviceId ? ' (this)' : '';
    const seen = d.lastSeenTs != null ? agoLabel(now - d.lastSeenTs) : 'unknown';
    L.push(`  ${d.deviceId}${mine}  seen ${seen}`);
  }
  return L.join('\n');
}
