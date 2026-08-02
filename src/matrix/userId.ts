// Helpers for Matrix user IDs (MXIDs look like @localpart:server.name).

/** The server name portion of an MXID, e.g. @sam:example.com -> example.com */
export function serverNameFromUserId(userId: string): string {
  const idx = userId.indexOf(':');
  return idx >= 0 ? userId.slice(idx + 1) : '';
}

/**
 * Normalise a typed account name for register/login: trim surrounding whitespace
 * but PRESERVE case, so accounts whose usernames contain capitals work. (We used to
 * force-lowercase, which locked those users out.) Pure — unit tested.
 */
export function normalizeUsername(input: string): string {
  return input.trim();
}

/**
 * Turn user input into a full MXID. Accepts an already-full "@user:server",
 * or a bare localpart which gets the given server appended. Returns '' for empty.
 */
export function toUserId(input: string, serverName: string): string {
  const v = input.trim();
  if (!v) return '';
  if (v.startsWith('@')) return v;
  const local = v.replace(/^@/, '');
  return `@${local}:${serverName}`;
}

/** Parse a comma/space separated invite list into MXIDs (deduped, empties removed). */
export function parseInvites(input: string, serverName: string): string[] {
  const ids = input
    .split(/[,\s]+/)
    .map((part) => toUserId(part, serverName))
    .filter(Boolean);
  return Array.from(new Set(ids));
}
