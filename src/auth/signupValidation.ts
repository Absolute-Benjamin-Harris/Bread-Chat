// Pure validation for the signup form: first error (in field order) or the
// canonical homeserver URL when everything checks out. Kept out of the component
// so the rules — including the confirm-password match — are unit-tested.

import { normalizeServerUrl } from './serverUrl';

export interface SignupFields {
  server: string;
  token: string;
  username: string;
  password: string;
  confirm: string;
}

export type SignupValidation = { ok: true; url: string } | { ok: false; error: string };

// Minimum password length, matching the change-password rule (see passwordChange.ts).
const MIN_PASSWORD_LENGTH = 8;

export function validateSignup(f: SignupFields): SignupValidation {
  const norm = normalizeServerUrl(f.server);
  if (!norm.ok) return norm;
  if (!f.token.trim()) return { ok: false, error: 'Enter your registration token.' };
  if (!f.username.trim() || !f.password) return { ok: false, error: 'Choose a username and password.' };
  if (f.password.length < MIN_PASSWORD_LENGTH)
    return { ok: false, error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.` };
  if (f.password !== f.confirm) return { ok: false, error: 'Passwords do not match.' };
  return { ok: true, url: norm.url };
}
