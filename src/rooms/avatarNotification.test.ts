import { nativePresentParams, presentWithAvatar } from './avatarNotification';

const base = { roomId: '!r:s', title: 'Group', body: 'hi', avatarPath: '/tmp/a.img' };

describe('nativePresentParams', () => {
  it('builds params when a room and an avatar file are both present', () => {
    expect(nativePresentParams({ ...base, senderName: 'Lachlan', isGroup: true })).toEqual({
      roomId: '!r:s',
      title: 'Group',
      body: 'hi',
      senderName: 'Lachlan',
      avatarPath: '/tmp/a.img',
      isGroup: true,
      mentioned: false,
    });
  });

  it('declines without an avatar — that is the whole point of the native path', () => {
    expect(nativePresentParams({ ...base, avatarPath: null })).toBeNull();
    expect(nativePresentParams({ ...base, avatarPath: '   ' })).toBeNull();
  });

  it('declines without a room id, since the tap would have nowhere to go', () => {
    expect(nativePresentParams({ ...base, roomId: undefined })).toBeNull();
  });

  it('falls back to the title when no sender name is known', () => {
    expect(nativePresentParams({ ...base, senderName: '  ' })?.senderName).toBe('Group');
  });
});

describe('presentWithAvatar', () => {
  it('reports success only when the native side actually posted', async () => {
    const bridge = { call: jest.fn().mockResolvedValue({ presented: true }) };
    await expect(presentWithAvatar(bridge, base)).resolves.toBe(true);
    expect(bridge.call).toHaveBeenCalledWith(
      'presentMessageNotification',
      expect.objectContaining({ roomId: '!r:s', avatarPath: '/tmp/a.img' }),
    );
  });

  it('falls back when the native side declines (no permission, no avatar decode)', async () => {
    const bridge = { call: jest.fn().mockResolvedValue({ presented: false }) };
    await expect(presentWithAvatar(bridge, base)).resolves.toBe(false);
  });

  it('falls back when the RPC is missing or throws, never leaving no notification', async () => {
    const bridge = { call: jest.fn().mockRejectedValue(new Error('not handled')) };
    await expect(presentWithAvatar(bridge, base)).resolves.toBe(false);
  });

  it('does not even call native when there is nothing to show an avatar for', async () => {
    const bridge = { call: jest.fn() };
    await expect(presentWithAvatar(bridge, { ...base, avatarPath: null })).resolves.toBe(false);
    expect(bridge.call).not.toHaveBeenCalled();
  });
});
