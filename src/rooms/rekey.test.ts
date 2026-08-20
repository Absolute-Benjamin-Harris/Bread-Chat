import { requestRekey, rekeyResultMessage } from './rekey';

describe('requestRekey', () => {
  it('calls the native requestRekey RPC with the room id and returns the count', async () => {
    const bridge = { call: jest.fn().mockResolvedValue({ asked: 3 }) };
    await expect(requestRekey(bridge, '!room:srv')).resolves.toBe(3);
    expect(bridge.call).toHaveBeenCalledWith('requestRekey', { roomId: '!room:srv' });
  });

  it('treats a malformed or empty result as nobody asked', async () => {
    for (const result of [{}, { asked: 'lots' }, null]) {
      const bridge = { call: jest.fn().mockResolvedValue(result) };
      await expect(requestRekey(bridge, '!r:s')).resolves.toBe(0);
    }
  });

  it('propagates a failure so the caller can surface it', async () => {
    const bridge = { call: jest.fn().mockRejectedValue(new Error('no session')) };
    await expect(requestRekey(bridge, '!r:s')).rejects.toThrow('no session');
  });
});

describe('rekeyResultMessage', () => {
  it('says there is nobody to ask in an empty chat', () => {
    expect(rekeyResultMessage(0)).toContain('No one else');
    expect(rekeyResultMessage(-1)).toContain('No one else');
  });

  it('reads naturally for one person and for many', () => {
    expect(rekeyResultMessage(1)).toContain('the other person');
    expect(rekeyResultMessage(4)).toContain('all 4 other people');
  });

  it('never promises that already-broken messages will come back', () => {
    // The sender discards the old session, so those keys are gone for good — the copy
    // must not imply otherwise.
    const msg = rekeyResultMessage(2);
    expect(msg).toContain('already locked stay locked');
  });
});
