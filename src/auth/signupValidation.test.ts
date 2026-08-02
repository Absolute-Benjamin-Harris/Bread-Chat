import { validateSignup } from './signupValidation';

const base = {
  server: 'https://s.example',
  token: 'tok',
  username: 'sam',
  password: 'secret12',
  confirm: 'secret12',
};

describe('validateSignup', () => {
  it('returns the canonical url when everything is valid', () => {
    expect(validateSignup(base)).toEqual({ ok: true, url: 'https://s.example' });
  });

  it('rejects mismatched passwords', () => {
    expect(validateSignup({ ...base, confirm: 'secret34' })).toEqual({
      ok: false,
      error: 'Passwords do not match.',
    });
  });

  it('rejects a password shorter than 8 characters (before the match check)', () => {
    expect(validateSignup({ ...base, password: 'short', confirm: 'short' })).toEqual({
      ok: false,
      error: 'Password must be at least 8 characters.',
    });
  });

  it('checks fields in order: server, token, then username/password, then match', () => {
    expect(validateSignup({ ...base, server: '' }).ok).toBe(false);
    expect(validateSignup({ ...base, token: '  ' })).toEqual({
      ok: false,
      error: 'Enter your registration token.',
    });
    expect(validateSignup({ ...base, username: '' })).toEqual({
      ok: false,
      error: 'Choose a username and password.',
    });
    // A blank password is caught before the match check, even if confirm is blank too.
    expect(validateSignup({ ...base, password: '', confirm: '' })).toEqual({
      ok: false,
      error: 'Choose a username and password.',
    });
  });
});
