// Navigation policy for the host WebView. The host is trusted, inline content
// served at the https://localhost origin (baseUrl). Nothing should ever navigate
// away from it — block every other URL.

export const HOST_ORIGIN = 'https://localhost';

/**
 * True only for the inline host origin (and the initial about:blank). Anything
 * else — remote URLs, look-alike hosts (localhost.evil.com), other schemes — is
 * blocked. Used by the WebView's onShouldStartLoadWithRequest.
 */
export function isAllowedHostNavigation(url: string): boolean {
  if (url === 'about:blank') return true;
  if (url === HOST_ORIGIN) return true;
  // Must match the origin boundary: '/.../' but not 'localhost.evil.com'.
  return url.startsWith(HOST_ORIGIN + '/');
}
