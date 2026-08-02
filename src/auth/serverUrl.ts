// Normalises the homeserver URL a user types on the login/signup screens.
// Phase 1: accept a full base URL only (no .well-known discovery). The field is
// blank by default, so this also produces the user-facing validation messages.

export type ServerUrlResult =
  | { ok: true; url: string }
  | { ok: false; error: string };

/**
 * Turn free-form user input into a canonical homeserver base URL, or an error.
 *
 * - adds `https://` when no scheme is given
 * - rejects empty / malformed input and non-http(s) schemes
 * - requires a real host (a dotted domain, or localhost for dev)
 * - strips a trailing slash so we don't build `https://host//_matrix/...`
 */
export function normalizeServerUrl(input: string): ServerUrlResult {
  const trimmed = input.trim();
  if (!trimmed) {
    return { ok: false, error: 'Enter a homeserver URL' };
  }

  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return { ok: false, error: 'That doesn’t look like a valid URL' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'URL must start with http:// or https://' };
  }

  const host = parsed.hostname;
  const looksLikeHost = host === 'localhost' || host.includes('.');
  if (!looksLikeHost) {
    return { ok: false, error: 'Enter a full server address, e.g. https://matrix.example.com' };
  }

  // Canonical base: scheme + host(:port) + path without a trailing slash.
  const path = parsed.pathname.replace(/\/+$/, '');
  return { ok: true, url: `${parsed.protocol}//${parsed.host}${path}` };
}
