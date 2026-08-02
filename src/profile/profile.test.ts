import {
  displayNameFromLocalpart,
  localpartFromUserId,
  profileFromSession,
} from './profile';
import type { Session } from '../auth/session';

describe('localpartFromUserId', () => {
  it('extracts the localpart from a full MXID', () => {
    expect(localpartFromUserId('@sam:example.com')).toBe('sam');
  });

  it('handles an MXID without a leading @', () => {
    expect(localpartFromUserId('sarah:example.com')).toBe('sarah');
  });

  it('returns the whole thing when there is no server part', () => {
    expect(localpartFromUserId('@sam')).toBe('sam');
  });
});

describe('displayNameFromLocalpart', () => {
  it('preserves the localpart casing verbatim (no title-casing)', () => {
    expect(displayNameFromLocalpart('sam')).toBe('sam');
    expect(displayNameFromLocalpart('Sam')).toBe('Sam');
    expect(displayNameFromLocalpart('McKay')).toBe('McKay');
  });

  it('returns empty for empty input', () => {
    expect(displayNameFromLocalpart('')).toBe('');
  });
});

describe('profileFromSession', () => {
  const session: Session = {
    baseUrl: 'https://homeserver.example',
    userId: '@sam:example.com',
    deviceId: 'ABCDEFGH',
    accessToken: 'secret',
  };

  it('derives the full profile from the session', () => {
    expect(profileFromSession(session)).toEqual({
      userId: '@sam:example.com',
      localpart: 'sam',
      displayName: 'sam',
      serverName: 'example.com',
      homeserverUrl: 'https://homeserver.example',
      deviceId: 'ABCDEFGH',
      initial: 'S',
    });
  });

  it('never leaks the access token into the profile', () => {
    const values = Object.values(profileFromSession(session));
    expect(values).not.toContain('secret');
  });
});
