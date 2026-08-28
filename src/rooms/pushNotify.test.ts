import { extractPushIds, notificationFromDecryptResult } from './pushNotify';

describe('extractPushIds', () => {
  const ids = { roomId: '!room:s', eventId: '$evt' };

  it('reads room_id/event_id from the top-level payload', () => {
    expect(extractPushIds({ room_id: '!room:s', event_id: '$evt' })).toEqual(ids);
  });

  it('reads them from notification.data', () => {
    expect(extractPushIds({ notification: { data: { room_id: '!room:s', event_id: '$evt' } } })).toEqual(ids);
  });

  it('reads them from an Android remoteMessage trigger', () => {
    const data = { notification: { request: { trigger: { remoteMessage: { data: { room_id: '!room:s', event_id: '$evt' } } } } } };
    expect(extractPushIds(data)).toEqual(ids);
  });

  it('accepts camelCase keys too', () => {
    expect(extractPushIds({ roomId: '!room:s', eventId: '$evt' })).toEqual(ids);
  });

  it('returns roomId even when eventId is absent (latest-message fallback)', () => {
    expect(extractPushIds({ room_id: '!room:s' })).toEqual({ roomId: '!room:s', eventId: undefined });
  });

  it('returns empty for a payload with no ids', () => {
    expect(extractPushIds({ foo: 1 })).toEqual({});
    expect(extractPushIds(null)).toEqual({});
    expect(extractPushIds(undefined)).toEqual({});
  });

  it('ignores non-string ids', () => {
    expect(extractPushIds({ room_id: 123 })).toEqual({});
  });
});

describe('notificationFromDecryptResult', () => {
  it('falls back to a generic notification when not decrypted', () => {
    expect(notificationFromDecryptResult({ decrypted: false, roomId: '!r' })).toMatchObject({
      title: 'Bread Chat',
      body: 'New message',
      mentioned: false,
      roomId: '!r',
      roomName: undefined,
    });
  });

  it('carries the avatar, sender and group flag through for the Android presenter', () => {
    const out = notificationFromDecryptResult({
      decrypted: true,
      body: 'hi',
      senderName: 'Lachlan',
      isDm: true,
      roomId: '!r',
      avatarPath: '/data/notif-avatars/r.img',
    });
    expect(out.avatarPath).toBe('/data/notif-avatars/r.img');
    expect(out.senderName).toBe('Lachlan');
    expect(out.isGroup).toBe(false); // a DM is not a group conversation
  });

  it('marks a non-DM as a group conversation', () => {
    expect(notificationFromDecryptResult({ decrypted: true, body: 'x', isDm: false }).isGroup).toBe(
      true,
    );
  });

  it('falls back when decrypted but the body is empty', () => {
    expect(notificationFromDecryptResult({ decrypted: true, body: '  ', senderName: 'Sam' }).body).toBe('New message');
  });

  it('a DM shows the sender as the title and the message as the body', () => {
    expect(notificationFromDecryptResult({ decrypted: true, isDm: true, senderName: 'Sam', body: 'hi' })).toMatchObject({
      title: 'Sam',
      body: 'hi',
      mentioned: false,
    });
  });

  it('a group titles with the room name and prefixes the sender', () => {
    expect(
      notificationFromDecryptResult({ decrypted: true, isDm: false, roomName: 'Team', senderName: 'Sam', body: 'hi' }),
    ).toMatchObject({ title: 'Team', body: 'Sam: hi' });
  });

  it('an event is titled by group/sender and bodied "<sender> invited you to <event>"', () => {
    expect(
      notificationFromDecryptResult({ decrypted: true, isDm: false, roomName: 'Team', senderName: 'Sam', isEvent: true, eventName: 'Movie Night', body: 'Movie Night' }),
    ).toMatchObject({ title: 'Team', body: 'Sam invited you to Movie Night' });
    expect(
      notificationFromDecryptResult({ decrypted: true, isDm: true, senderName: 'Sam', isEvent: true, eventName: 'Dinner', body: 'Dinner' }),
    ).toMatchObject({ title: 'Sam', body: 'Sam invited you to Dinner' });
    // No name → falls back gracefully (doesn't become "New message").
    expect(
      notificationFromDecryptResult({ decrypted: true, isDm: true, senderName: 'Sam', isEvent: true, eventName: '', body: '' }).body,
    ).toBe('Sam invited you to an event');
  });

  it('a board is titled by group/sender and bodied "<sender> posted a board: <title>"', () => {
    expect(
      notificationFromDecryptResult({ decrypted: true, isDm: false, roomName: 'Team', senderName: 'Sam', isBoard: true, boardTitle: 'Travis’s Birthday', body: 'Travis’s Birthday' }),
    ).toMatchObject({ title: 'Team', body: 'Sam posted a board: Travis’s Birthday' });
    expect(
      notificationFromDecryptResult({ decrypted: true, isDm: true, senderName: 'Sam', isBoard: true, boardTitle: 'Trip', body: 'Trip' }),
    ).toMatchObject({ title: 'Sam', body: 'Sam posted a board: Trip' });
    // No title → falls back gracefully (doesn't become "New message").
    expect(
      notificationFromDecryptResult({ decrypted: true, isDm: true, senderName: 'Sam', isBoard: true, boardTitle: '', body: '' }).body,
    ).toBe('Sam posted a board: a board');
  });

  it('a board comment is titled by group/sender and bodied "<sender> posted on <title>"', () => {
    expect(
      notificationFromDecryptResult({ decrypted: true, isDm: false, roomName: 'Team', senderName: 'Sam', isBoardPost: true, boardPostTitle: 'Travis’s Birthday', body: 'Travis’s Birthday' }),
    ).toMatchObject({ title: 'Team', body: 'Sam posted on Travis’s Birthday' });
    expect(
      notificationFromDecryptResult({ decrypted: true, isDm: true, senderName: 'Sam', isBoardPost: true, boardPostTitle: 'Trip', body: 'Trip' }),
    ).toMatchObject({ title: 'Sam', body: 'Sam posted on Trip' });
    // No title → falls back gracefully (doesn't become "New message").
    expect(
      notificationFromDecryptResult({ decrypted: true, isDm: true, senderName: 'Sam', isBoardPost: true, boardPostTitle: '', body: '' }).body,
    ).toBe('Sam posted on a board');
  });

  it('a mention keeps its "X mentioned you" title and mentioned flag', () => {
    expect(
      notificationFromDecryptResult({ decrypted: true, isDm: false, roomName: 'Team', senderName: 'Sam', body: 'yo', mentioned: true }),
    ).toMatchObject({ title: 'Sam mentioned you', body: 'yo', mentioned: true });
  });

  it('falls back to the raw sender id when no display name resolved', () => {
    expect(notificationFromDecryptResult({ decrypted: true, isDm: true, sender: '@sam:s', body: 'hi' }).title).toBe('@sam:s');
  });

  it('carries roomId/roomName through for tap-to-open', () => {
    expect(notificationFromDecryptResult({ decrypted: true, isDm: false, roomName: 'Team', sender: '@s:s', body: 'x', roomId: '!r' })).toMatchObject({
      roomId: '!r',
      roomName: 'Team',
    });
  });
});
