// Maps the raw errors thrown by the native bridge (Matrix error codes like
// M_FORBIDDEN / M_USER_IN_USE, UIA text, or network/timeout strings) into short,
// human-friendly copy for the auth + crypto screens. Kept pure and out of the
// components so the mapping is unit-tested.
//
// Login/signup failures are deliberately vague: they never reveal whether an
// account exists or which field was wrong ("Incorrect username, server, or
// password."). The two safe exceptions on signup — a bad registration token and a
// taken username — are kept specific because signup is unusable without them and
// neither leaks the existence of someone else's login.

export type AuthErrorContext = 'login' | 'signup' | 'setPin' | 'changePassword';

/** Lowercased message text for a thrown error, however it was shaped. */
function messageOf(e: unknown): string {
  if (typeof e === 'string') return e.toLowerCase();
  if (e instanceof Error) return e.message.toLowerCase();
  if (e && typeof e === 'object' && 'message' in e)
    return String((e as { message: unknown }).message).toLowerCase();
  return '';
}

function has(haystack: string, ...needles: string[]): boolean {
  return needles.some((n) => haystack.includes(n));
}

// Shared, context-independent signals worth distinguishing because they're
// actionable and don't leak account existence.
function looksLikeNetwork(msg: string): boolean {
  return has(
    msg,
    'network request failed',
    'failed to fetch',
    // reqwest (the Rust core's HTTP client) phrasing for a host that can't be
    // reached / a malformed address — e.g. "error sending request for url (...)".
    'error sending request',
    'sending request for url',
    'timed out',
    'timeout',
    'econn',
    'enotfound',
    'could not connect',
    'connection',
    'unreachable',
    'offline',
    'socket',
    'dns',
  );
}

function looksLikeRateLimited(msg: string): boolean {
  return has(msg, 'm_limit_exceeded', 'too many', 'rate limit', 'ratelimit', 'slow down');
}

const NETWORK = 'Can’t reach the server. Check your connection and the homeserver address.';
const RATE_LIMITED = 'Too many attempts. Please wait a moment and try again.';

/**
 * Turn a thrown auth/crypto error into a short message safe to show a user.
 * Always returns a non-empty string.
 */
export function friendlyAuthError(e: unknown, context: AuthErrorContext): string {
  const msg = messageOf(e);

  if (looksLikeNetwork(msg)) return NETWORK;
  if (looksLikeRateLimited(msg)) return RATE_LIMITED;

  switch (context) {
    case 'login':
      // Deliberately vague — never reveal which field was wrong.
      return 'Incorrect username, server, or password.';

    case 'signup':
      if (has(msg, 'm_invalid_token', 'invalid registration token', 'registration token', 'invalid token'))
        return 'That registration token isn’t valid or has already been used.';
      if (has(msg, 'm_user_in_use', 'in use', 'already taken', 'already exists', 'username is taken'))
        return 'That username is taken. Please choose another.';
      return 'Couldn’t create your account. Check your details and try again.';

    case 'changePassword':
      // The user is already signed in here, so naming the wrong current password
      // is helpful and leaks nothing. A rejected current password comes back as a
      // re-issued UIA challenge ("User-Interactive Authentication required."), so
      // that phrasing means the same thing to the user.
      if (
        has(
          msg,
          'm_forbidden',
          'invalid password',
          'wrong password',
          'incorrect',
          'user-interactive authentication',
        )
      )
        return 'Your current password is incorrect.';
      if (has(msg, 'weak', 'm_password', 'too short', 'complexity'))
        return 'Please choose a stronger password.';
      return 'Couldn’t change your password. Please try again.';

    case 'setPin':
      if (
        has(
          msg,
          'm_forbidden',
          'invalid password',
          'wrong password',
          'incorrect',
          'user-interactive authentication',
        )
      )
        return 'Couldn’t turn on backup — check your account password and try again.';
      return 'Couldn’t set up secure backup. Please try again.';
  }
}
