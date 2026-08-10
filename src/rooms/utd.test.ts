import { utdReasonLabel, utdPlaceholderText } from './utd';

describe('utdReasonLabel', () => {
  it('maps known reason codes to friendly labels', () => {
    expect(utdReasonLabel('missing_megolm_session')).toBe('the key never arrived');
    expect(utdReasonLabel('unknown_message_index')).toBe('the key arrived too late');
    expect(utdReasonLabel('mismatched_identity_keys')).toBe('the sender’s device changed');
    expect(utdReasonLabel('sender_identity_not_trusted')).toBe('the sender isn’t verified');
  });

  it('falls back to a generic label for unknown/missing codes', () => {
    expect(utdReasonLabel(undefined)).toBe('the encryption key hasn’t arrived yet');
    expect(utdReasonLabel('')).toBe('the encryption key hasn’t arrived yet');
    expect(utdReasonLabel('some_future_code')).toBe('the encryption key hasn’t arrived yet');
  });
});

describe('utdPlaceholderText', () => {
  it('appends the raw reason code (for screenshot diagnosis) when known', () => {
    expect(utdPlaceholderText('missing_megolm_session')).toBe(
      '🔒 Waiting for this message — the key never arrived (missing_megolm_session)',
    );
  });

  it('omits the parenthetical when there is no reason code', () => {
    expect(utdPlaceholderText(undefined)).toBe(
      '🔒 Waiting for this message — the encryption key hasn’t arrived yet',
    );
  });
});
