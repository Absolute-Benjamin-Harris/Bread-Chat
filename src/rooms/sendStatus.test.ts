import { mapSendStatus } from './sendStatus';

describe('mapSendStatus', () => {
  it('treats null/undefined/sent as confirmed', () => {
    expect(mapSendStatus(null)).toBe('sent');
    expect(mapSendStatus(undefined)).toBe('sent');
    expect(mapSendStatus('sent')).toBe('sent');
  });

  it('treats in-flight states as sending', () => {
    expect(mapSendStatus('sending')).toBe('sending');
    expect(mapSendStatus('encrypting')).toBe('sending');
    expect(mapSendStatus('queued')).toBe('sending');
  });

  it('treats not_sent/cancelled as failed', () => {
    expect(mapSendStatus('not_sent')).toBe('failed');
    expect(mapSendStatus('cancelled')).toBe('failed');
  });

  it('defaults unknown values to sent rather than blocking the UI', () => {
    expect(mapSendStatus('weird')).toBe('sent');
  });
});
