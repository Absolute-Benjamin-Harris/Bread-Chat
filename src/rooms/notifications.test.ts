import {
  MENTION_SOUND,
  NOTIFICATION_SOUND,
  NotifyPayload,
  notificationContent,
  notificationIdsForRoom,
  previewForMessage,
  shouldNotify,
} from './notifications';

describe('notificationIdsForRoom', () => {
  const mk = (identifier: string, data: unknown) => ({
    request: { identifier, content: { data } },
  });
  // An iOS server (APNs) push: expo leaves content.data empty for Sygnal/Matrix pushes
  // and exposes the full userInfo (with top-level room_id) on trigger.payload instead.
  const mkPush = (identifier: string, payload: unknown) => ({
    request: { identifier, content: { data: undefined }, trigger: { type: 'push', payload } },
  });

  it('matches local (roomId) and server-push (room_id) notifications for the room', () => {
    const presented = [
      mk('a', { roomId: '!x' }),
      mk('b', { room_id: '!x' }),
      mk('c', { roomId: '!y' }),
      mk('d', {}),
      mk('e', undefined),
    ];
    expect(notificationIdsForRoom(presented, '!x')).toEqual(['a', 'b']);
  });

  it('matches an iOS server push whose room_id is only on trigger.payload', () => {
    const presented = [
      mkPush('p1', { room_id: '!x', event_id: '$1' }),
      mkPush('p2', { room_id: '!y', event_id: '$2' }),
    ];
    expect(notificationIdsForRoom(presented, '!x')).toEqual(['p1']);
  });

  it('matches whether the room lives on content.data or trigger.payload', () => {
    const presented = [
      mk('local', { roomId: '!x' }),
      mkPush('push', { room_id: '!x' }),
    ];
    expect(notificationIdsForRoom(presented, '!x')).toEqual(['local', 'push']);
  });

  it('returns nothing when no notification belongs to the room', () => {
    expect(notificationIdsForRoom([mk('a', { roomId: '!y' })], '!x')).toEqual([]);
  });
});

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

  it('titles an event by the group and bodies it "<sender> invited you to <event>"', () => {
    const c = notificationContent({ ...payload, event: { name: 'Movie Night' } });
    expect(c.title).toBe('Family'); // group → room name
    expect(c.body).toBe('Sam invited you to Movie Night');
    expect(c.sound).toBe(NOTIFICATION_SOUND);
  });

  it('titles an event in a DM by the sender', () => {
    const c = notificationContent({ ...payload, isDm: true, roomName: 'Sam', event: { name: 'Dinner' } });
    expect(c.title).toBe('Sam');
    expect(c.body).toBe('Sam invited you to Dinner');
  });

  it('falls back when the event has no name', () => {
    const c = notificationContent({ ...payload, event: { name: '  ' } });
    expect(c.body).toBe('Sam invited you to an event');
  });

  it('titles a board by the group and bodies it "<sender> posted a board: <title>"', () => {
    const c = notificationContent({ ...payload, board: { title: 'Travis’s Birthday' } });
    expect(c.title).toBe('Family'); // group → room name
    expect(c.body).toBe('Sam posted a board: Travis’s Birthday');
    expect(c.sound).toBe(NOTIFICATION_SOUND);
  });

  it('titles a board in a DM by the sender, and falls back on an empty title', () => {
    expect(
      notificationContent({ ...payload, isDm: true, roomName: 'Sam', board: { title: 'Trip' } }),
    ).toMatchObject({ title: 'Sam', body: 'Sam posted a board: Trip' });
    expect(notificationContent({ ...payload, board: { title: '  ' } }).body).toBe(
      'Sam posted a board: a board',
    );
  });

  it('titles a board comment by the group and bodies it "<sender> posted on <title>"', () => {
    const c = notificationContent({ ...payload, boardPost: { title: 'Travis’s Birthday' } });
    expect(c.title).toBe('Family'); // group → room name
    expect(c.body).toBe('Sam posted on Travis’s Birthday');
    expect(c.sound).toBe(NOTIFICATION_SOUND);
  });

  it('titles a board comment in a DM by the sender, and falls back on an empty title', () => {
    expect(
      notificationContent({ ...payload, isDm: true, roomName: 'Sam', boardPost: { title: 'Trip' } }),
    ).toMatchObject({ title: 'Sam', body: 'Sam posted on Trip' });
    expect(notificationContent({ ...payload, boardPost: { title: '  ' } }).body).toBe(
      'Sam posted on a board',
    );
  });

  it('titles a DM mention with just the sender', () => {
    const c = notificationContent({ ...payload, isDm: true, roomName: 'Sam', mentioned: true });
    expect(c.title).toBe('Sam mentioned you');
  });
});
