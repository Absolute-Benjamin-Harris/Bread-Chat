import { validatePasswordChange } from './passwordChange';

const ok = { current: 'oldpass12', next: 'newpass12', confirm: 'newpass12' };

describe('validatePasswordChange', () => {
  it('passes a well-formed change', () => {
    expect(validatePasswordChange(ok)).toBeNull();
  });
  it('requires the current password', () => {
    expect(validatePasswordChange({ ...ok, current: '' })).toBe('Enter your current password.');
  });
  it('requires a new password of at least 8 chars', () => {
    expect(validatePasswordChange({ ...ok, next: '', confirm: '' })).toBe('Enter a new password.');
    expect(validatePasswordChange({ ...ok, next: 'short', confirm: 'short' })).toMatch(/at least 8/);
  });
  it('requires the confirmation to match', () => {
    expect(validatePasswordChange({ ...ok, confirm: 'different1' })).toBe('New passwords do not match.');
  });
  it('rejects reusing the current password', () => {
    expect(validatePasswordChange({ current: 'samepass1', next: 'samepass1', confirm: 'samepass1' })).toMatch(
      /must be different/,
    );
  });
});
