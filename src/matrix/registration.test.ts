import {
  INVALID_TOKEN_MESSAGE,
  nextRegistrationAuth,
  registrationErrorMessage,
  registrationTokenRejected,
} from './registration';

const TOKEN = 'tok_abc';

describe('nextRegistrationAuth', () => {
  it('asks for the registration token first (stable stage name)', () => {
    const uia = {
      session: 's1',
      flows: [{ stages: ['m.login.registration_token', 'm.login.dummy'] }],
      completed: [],
    };
    expect(nextRegistrationAuth(uia, TOKEN)).toEqual({
      type: 'm.login.registration_token',
      token: TOKEN,
      session: 's1',
    });
  });

  it('moves on to dummy once the token stage is completed', () => {
    const uia = {
      session: 's1',
      flows: [{ stages: ['m.login.registration_token', 'm.login.dummy'] }],
      completed: ['m.login.registration_token'],
    };
    expect(nextRegistrationAuth(uia, TOKEN)).toEqual({
      type: 'm.login.dummy',
      session: 's1',
    });
  });

  it('supports the unstable registration_token stage name', () => {
    const uia = {
      session: 's2',
      flows: [{ stages: ['org.matrix.msc3231.login.registration_token'] }],
      completed: [],
    };
    expect(nextRegistrationAuth(uia, TOKEN)).toEqual({
      type: 'org.matrix.msc3231.login.registration_token',
      token: TOKEN,
      session: 's2',
    });
  });

  it('returns null when every stage is already completed', () => {
    const uia = {
      session: 's1',
      flows: [{ stages: ['m.login.registration_token'] }],
      completed: ['m.login.registration_token'],
    };
    expect(nextRegistrationAuth(uia, TOKEN)).toBeNull();
  });

  it('returns null when no flow is satisfiable (e.g. requires recaptcha)', () => {
    const uia = {
      session: 's1',
      flows: [{ stages: ['m.login.recaptcha', 'm.login.dummy'] }],
      completed: [],
    };
    expect(nextRegistrationAuth(uia, TOKEN)).toBeNull();
  });

  it('picks the token-satisfiable flow when multiple are offered', () => {
    const uia = {
      session: 's3',
      flows: [
        { stages: ['m.login.recaptcha'] },
        { stages: ['m.login.registration_token', 'm.login.dummy'] },
      ],
      completed: [],
    };
    expect(nextRegistrationAuth(uia, TOKEN)).toEqual({
      type: 'm.login.registration_token',
      token: TOKEN,
      session: 's3',
    });
  });
});

describe('registrationErrorMessage', () => {
  it('surfaces a taken username instead of blaming the token', () => {
    expect(registrationErrorMessage(400, { errcode: 'M_USER_IN_USE' }, true)).toMatch(/already taken/i);
  });

  it('prefers the server error message for unauthorized token rejection', () => {
    expect(
      registrationErrorMessage(401, { errcode: 'M_UNAUTHORIZED', error: 'Invalid registration token' }, true),
    ).toBe('Invalid registration token');
  });

  it('falls back to the generic token message when the server gives no detail', () => {
    expect(registrationErrorMessage(403, { errcode: 'M_FORBIDDEN' }, true)).toBe(INVALID_TOKEN_MESSAGE);
  });

  it('surfaces any other server-provided reason verbatim', () => {
    expect(registrationErrorMessage(400, { error: 'Registration is disabled' }, false)).toBe(
      'Registration is disabled',
    );
  });

  it('only assumes a bad token for an opaque 400/403 AFTER the token was submitted', () => {
    expect(registrationErrorMessage(400, {}, true)).toBe(INVALID_TOKEN_MESSAGE);
    expect(registrationErrorMessage(400, undefined, false)).toBe('Registration failed (HTTP 400).');
    expect(registrationErrorMessage(500, undefined, true)).toBe('Registration failed (HTTP 500).');
  });
});

describe('registrationTokenRejected', () => {
  it('is false before the token has been submitted', () => {
    expect(registrationTokenRejected({ completed: [] }, false)).toBe(false);
  });

  it('is true when, after submitting, the token stage still is not completed', () => {
    expect(registrationTokenRejected({ completed: [] }, true)).toBe(true);
    expect(registrationTokenRejected({ completed: ['m.login.recaptcha'] }, true)).toBe(true);
  });

  it('is false when the token stage completed (token accepted)', () => {
    expect(registrationTokenRejected({ completed: ['m.login.registration_token'] }, true)).toBe(false);
    expect(
      registrationTokenRejected({ completed: ['org.matrix.msc3231.login.registration_token'] }, true),
    ).toBe(false);
  });
});
