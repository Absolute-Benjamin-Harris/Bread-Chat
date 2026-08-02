import {
  MENTION_SOUND,
  NOTIFICATION_SOUND,
  NotifyPayload,
  notificationContent,
  previewForMessage,
  shouldNotify,
} from './notifications';

describe('previewForMessage', () => {
  it('returns trimmed, single-spaced text for a text message', () => {
    expect(previewForMessage({ msgtype: 'm.text', body: '  hey   there\n ' })).toBe('hey there');
  });

  it('labels media by type', () => {
    expect(previewForMessage({ msgtype: 'm.image', body: '' })).toBe('📷 Photo');
    expect(previewForMessage({ msgtype: 'm.image', body: '', mimetype: 'image/gif' })).toBe('GIF');
    expect(previewForMessage({ msgtype: 'm.video', body: '' })).toBe('🎬 Video');
    expect(previewForMessage({ msgtype: 'm.audio', body: '' })).toBe('🎤 Audio');
    expect(previewForMessage({ msgtype: 'm.file', body: '' })).toBe('📎 File');
  });

  it('falls back to "New message" for an empty/unknown body', () => {
    expect(previewForMessage({ msgtype: 'm.text', body: '   ' })).toBe('New message');
    expect(previewForMessage({ msgtype: 'm.notice', body: '' })).toBe('New message');
  });

  it('ellipsises overly long bodies', () => {
    const long = 'a'.repeat(300);
    const out = previewForMessage({ msgtype: 'm.text', body: long });
    expect(out.length).toBe(140);
    expect(out.endsWith('…')).toBe(true);
  });
});

describe('shouldNotify', () => {
  const base = { appState: 'active' as const, activeRoomId: null, roomId: '!r:s', mine: false };

  it('notifies for an incoming message while foreground-active in another room', () => {
    expect(shouldNotify(base)).toBe(true);
    expect(shouldNotify({ ...base, activeRoomId: '!other:s' })).toBe(true);
  });

  it('never notifies for my own message', () => {
    expect(shouldNotify({ ...base, mine: true })).toBe(false);
  });

  it('suppresses when the user is viewing that room', () => {
    expect(shouldNotify({ ...base, activeRoomId: '!r:s' })).toBe(false);
  });

  it('suppresses when the app is not foreground-active (server push takes over)', () => {
    expect(shouldNotify({ ...base, appState: 'background' })).toBe(false);
    expect(shouldNotify({ ...base, appState: 'inactive' })).toBe(false);
  });

  it('suppresses when the room is muted', () => {
    expect(shouldNotify({ ...base, muted: true })).toBe(false);
    expect(shouldNotify({ ...base, muted: false })).toBe(true);
  });
});

describe('notificationContent', () => {
  const payload: NotifyPayload = {
    roomId: '!r:s',
    eventId: '$e',
    roomName: 'Family',
    senderId: '@sam:s',
    senderName: 'Sam',
    msgtype: 'm.text',
    body: 'dinner at 8?',
    isDm: false,
    mine: false,
  };

  it('prefixes the sender in a group and titles with the room', () => {
    const c = notificationContent(payload);
    expect(c.title).toBe('Family');
    expect(c.body).toBe('Sam: dinner at 8?');
    expect(c.sound).toBe(NOTIFICATION_SOUND);
    expect(c.data).toEqual({ roomId: '!r:s', roomName: 'Family', mentioned: false });
  });

  it('titles a DM with the sender and drops the redundant prefix', () => {
    const c = notificationContent({ ...payload, isDm: true, roomName: 'Sam' });
    expect(c.title).toBe('Sam');
    expect(c.body).toBe('dinner at 8?');
  });

  it('uses the media label as the body', () => {
    const c = notificationContent({ ...payload, msgtype: 'm.video', body: '' });
    expect(c.body).toBe('Sam: 🎬 Video');
  });

  it('gives an @-mention a distinct title + mention sound', () => {
    const c = notificationContent({ ...payload, mentioned: true });
    expect(c.title).toBe('Sam mentioned you in Family');
    expect(c.body).toBe('dinner at 8?');
    expect(c.sound).toBe(MENTION_SOUND);
    expect(c.data.mentioned).toBe(true);
  });

  it('titles a DM mention with just the sender', () => {
    const c = notificationContent({ ...payload, isDm: true, roomName: 'Sam', mentioned: true });
    expect(c.title).toBe('Sam mentioned you');
  });
});
