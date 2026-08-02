// Pure validation for the change-password form: the first error, or null when
// it's ready to submit. Kept out of the component so the rules are unit-tested.

export interface PasswordChangeFields {
  current: string;
  next: string;
  confirm: string;
}

const MIN_LENGTH = 8;

export function validatePasswordChange(f: PasswordChangeFields): string | null {
  if (!f.current) return 'Enter your current password.';
  if (!f.next) return 'Enter a new password.';
  if (f.next.length < MIN_LENGTH) return `New password must be at least ${MIN_LENGTH} characters.`;
  if (f.next !== f.confirm) return 'New passwords do not match.';
  if (f.next === f.current) return 'New password must be different from the current one.';
  return null;
}
