import { friendlyAuthError } from './authErrors';

// Helper: the native bridge rejects with an Error whose message carries the
// Matrix code / server text; string throws happen too.
const err = (m: string) => new Error(m);

describe('friendlyAuthError', () => {
  describe('network + rate-limit signals (all contexts)', () => {
    it('maps network/timeout failures to a connectivity message', () => {
      const network = 'Can’t reach the server. Check your connection and the homeserver address.';
      expect(friendlyAuthError(err('Network request failed'), 'login')).toBe(network);
      expect(friendlyAuthError(err('The request timed out'), 'signup')).toBe(network);
      expect(friendlyAuthError(err('could not connect to host'), 'changePassword')).toBe(network);
      expect(friendlyAuthError(err('native bridge: \'login\' timed out after 30000ms'), 'login')).toBe(
        network,
      );
      // Real reqwest error for an unreachable / mistyped homeserver.
      expect(
        friendlyAuthError(
          err('Failed(reason: "error sending request for url (https://spiral.tail.ts.ne/_matrix/client/versions)")'),
          'login',
        ),
      ).toBe(network);
    });

    it('maps rate limiting to a back-off message', () => {
      const rl = 'Too many attempts. Please wait a moment and try again.';
      expect(friendlyAuthError(err('M_LIMIT_EXCEEDED: too many requests'), 'login')).toBe(rl);
      expect(friendlyAuthError(err('Please slow down'), 'setPin')).toBe(rl);
    });
  });

  describe('login', () => {
    it('is deliberately vague for any credential failure', () => {
      const vague = 'Incorrect username, server, or password.';
      // Exact strings observed on-device.
      expect(
        friendlyAuthError(
          err('Failed(reason: "the server returned an error: [403 / M_FORBIDDEN] Invalid identifier or password.")'),
          'login',
        ),
      ).toBe(vague);
      expect(
        friendlyAuthError(
          err('Failed(reason: "the server returned an error: [404 / M_NOT_FOUND] This account does not exist.")'),
          'login',
        ),
      ).toBe(vague);
      expect(friendlyAuthError(err('anything at all'), 'login')).toBe(vague);
    });
  });

  describe('signup', () => {
    it('names a bad registration token', () => {
      expect(friendlyAuthError(err('M_INVALID_TOKEN'), 'signup')).toBe(
        'That registration token isn’t valid or has already been used.',
      );
    });

    it('names a taken username', () => {
      expect(friendlyAuthError(err('M_USER_IN_USE: User ID already taken'), 'signup')).toBe(
        'That username is taken. Please choose another.',
      );
    });

    it('falls back to a generic message otherwise', () => {
      expect(friendlyAuthError(err('M_UNKNOWN'), 'signup')).toBe(
        'Couldn’t create your account. Check your details and try again.',
      );
    });
  });

  describe('changePassword', () => {
    it('names an incorrect current password', () => {
      expect(friendlyAuthError(err('M_FORBIDDEN'), 'changePassword')).toBe(
        'Your current password is incorrect.',
      );
    });

    it('treats a re-issued UIA challenge as a wrong current password', () => {
      // On-device: submitting the wrong current password comes back as this.
      expect(
        friendlyAuthError(
          err('Failed(reason: "the server returned an error: User-Interactive Authentication required.")'),
          'changePassword',
        ),
      ).toBe('Your current password is incorrect.');
    });

    it('flags a weak new password', () => {
      expect(friendlyAuthError(err('M_PASSWORD_TOO_SHORT: password is too weak'), 'changePassword')).toBe(
        'Please choose a stronger password.',
      );
    });

    it('falls back to a generic message otherwise', () => {
      expect(friendlyAuthError(err('boom'), 'changePassword')).toBe(
        'Couldn’t change your password. Please try again.',
      );
    });
  });

  describe('setPin', () => {
    it('points at the account password when the UIA step is rejected', () => {
      expect(friendlyAuthError(err('M_FORBIDDEN: invalid password'), 'setPin')).toBe(
        'Couldn’t turn on backup — check your account password and try again.',
      );
    });

    it('falls back to a generic message otherwise', () => {
      expect(friendlyAuthError(err('secret storage bootstrap failed'), 'setPin')).toBe(
        'Couldn’t set up secure backup. Please try again.',
      );
    });
  });

  it('handles non-Error throws (string / unknown)', () => {
    expect(friendlyAuthError('M_FORBIDDEN', 'login')).toBe('Incorrect username, server, or password.');
    expect(friendlyAuthError(undefined, 'setPin')).toBe('Couldn’t set up secure backup. Please try again.');
  });
});
