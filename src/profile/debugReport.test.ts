import {
  agoLabel,
  deletedSessionsMessage,
  formatCryptoLogSection,
  formatDebugReport,
  CRYPTO_LOG_TAIL,
  DebugInfo,
  DebugConnection,
} from './debugReport';

describe('deletedSessionsMessage', () => {
  it('handles none / one / many with correct pluralisation', () => {
    expect(deletedSessionsMessage(0)).toBe('No other sessions to remove.');
    expect(deletedSessionsMessage(-1)).toBe('No other sessions to remove.');
    expect(deletedSessionsMessage(1)).toBe('Removed 1 other session.');
    expect(deletedSessionsMessage(3)).toBe('Removed 3 other sessions.');
  });
});

describe('agoLabel', () => {
  it('formats seconds/minutes/hours/days and never', () => {
    expect(agoLabel(-1)).toBe('never');
    expect(agoLabel(5_000)).toBe('5s ago');
    expect(agoLabel(120_000)).toBe('2m ago');
    expect(agoLabel(3 * 3600_000)).toBe('3h ago');
    expect(agoLabel(5 * 24 * 3600_000)).toBe('5d ago');
  });
});

const NOW = 1_000_000_000_000;

const base: DebugInfo = {
  userId: '@harris:srv',
  deviceId: 'ACTIVE',
  homeserver: 'https://srv',
  deviceCount: 1,
  devices: [{ deviceId: 'ACTIVE', displayName: 'iPhone', lastSeenTs: NOW - 10_000 }],
  crossSigningReady: true,
  secretStorageReady: true,
  backupActive: true,
  backupOnServer: true,
  thisDeviceVerified: true,
  oneTimeKeys: 50,
  syncAgoMs: 4_000,
};
const conn: DebugConnection = { reachable: true, latencyMs: 120 };

describe('formatDebugReport', () => {
  it('includes identity, connection, encryption and device sections', () => {
    const out = formatDebugReport(base, conn, NOW);
    expect(out).toContain('@harris:srv');
    expect(out).toContain('reachable: yes  (120ms)');
    expect(out).toContain('last sync: 4s ago');
    expect(out).toContain('one-time keys: 50');
    expect(out).toContain('ACTIVE (this)  seen 10s ago');
  });

  it('flags low one-time keys', () => {
    expect(formatDebugReport({ ...base, oneTimeKeys: 3 }, conn, NOW)).toContain(
      'one-time keys: 3  ⚠ LOW',
    );
    expect(formatDebugReport({ ...base, oneTimeKeys: -1 }, conn, NOW)).toContain(
      'one-time keys: unknown',
    );
  });

  it('flags device sprawl and sorts devices by most-recently-seen', () => {
    const sprawl: DebugInfo = {
      ...base,
      deviceCount: 3,
      devices: [
        { deviceId: 'DEAD', displayName: null, lastSeenTs: NOW - 30 * 24 * 3600_000 },
        { deviceId: 'ACTIVE', displayName: 'iPhone', lastSeenTs: NOW - 10_000 },
        { deviceId: 'OLD', displayName: null, lastSeenTs: NOW - 5 * 24 * 3600_000 },
      ],
    };
    const out = formatDebugReport(sprawl, conn, NOW);
    expect(out).toContain('my devices (3)  ⚠ SPRAWL');
    // most-recent first: ACTIVE, then OLD (5d), then DEAD (30d)
    const order = ['ACTIVE', 'OLD', 'DEAD'].map((id) => out.indexOf(id));
    expect(order[0]).toBeLessThan(order[1]);
    expect(order[1]).toBeLessThan(order[2]);
  });

  it('shows unreachable with no latency', () => {
    const out = formatDebugReport(base, { reachable: false, latencyMs: null }, NOW);
    expect(out).toContain('reachable: NO');
    expect(out).not.toContain('ms)');
  });

  it('lists ping samples in request order so cold-vs-warm is visible', () => {
    const out = formatDebugReport(
      base,
      { reachable: true, latencyMs: 45, samples: [412, 45, 41] },
      NOW,
    );
    // Order preserved (cold first), not sorted like the median is.
    expect(out).toContain('ping samples: 412 / 45 / 41 ms (1st opens a new connection)');
  });

  it('omits the samples line when absent or singular', () => {
    expect(formatDebugReport(base, conn, NOW)).not.toContain('ping samples:');
    expect(
      formatDebugReport(base, { ...conn, samples: [120] }, NOW),
    ).not.toContain('ping samples:');
  });
});

describe('formatCryptoLogSection', () => {
  it('is empty when there is no log (null, zero lines, or blank)', () => {
    expect(formatCryptoLogSection(null)).toBe('');
    expect(formatCryptoLogSection({ lines: 0, log: '' })).toBe('');
    expect(formatCryptoLogSection({ lines: 2, log: '  \n ' })).toBe('');
  });

  it('appends a labelled section with every line when under the tail cap', () => {
    const out = formatCryptoLogSection({ lines: 2, log: 'WARN olm decrypt failed\nDEBUG key shared' });
    expect(out).toContain('-- crypto log (last 2 of 2) --');
    expect(out).toContain('WARN olm decrypt failed');
    expect(out).toContain('DEBUG key shared');
    // Leading blank lines separate it from the report body it is appended to.
    expect(out.startsWith('\n\n--')).toBe(true);
  });

  it('keeps only the tail when the log exceeds the cap, and says so', () => {
    const total = CRYPTO_LOG_TAIL + 20;
    const log = Array.from({ length: total }, (_, i) => `line ${i}`).join('\n');
    const out = formatCryptoLogSection({ lines: total, log });
    expect(out).toContain(`-- crypto log (last ${CRYPTO_LOG_TAIL} of ${total}) --`);
    expect(out).not.toContain('line 19\n'); // rotated out (lines 0..19)
    expect(out).toContain(`line ${total - 1}`); // newest kept
    expect(out).toContain('line 20'); // oldest kept
  });
});
