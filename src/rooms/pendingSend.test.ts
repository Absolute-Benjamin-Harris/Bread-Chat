import {
  confirmEcho,
  failEcho,
  isPendingId,
  makeTextEcho,
  newPendingId,
  PENDING_PREFIX,
  reconcilePending,
  removeEcho,
  retryingEcho,
} from './pendingSend';
import { Message } from './types';

const real = (eventId: string, over: Partial<Message> = {}): Message => ({
  eventId,
  sender: '@me:s',
  body: 'hi',
  ts: 1,
  mine: true,
  status: 'sent',
  ...over,
});

describe('pending ids', () => {
  it('newPendingId is prefixed and unique', () => {
    const a = newPendingId(1000);
    const b = newPendingId(1000);
    expect(a.startsWith(PENDING_PREFIX)).toBe(true);
    expect(isPendingId(a)).toBe(true);
    expect(a).not.toBe(b);
  });

  it('isPendingId rejects real event ids', () => {
    expect(isPendingId('$realEvent')).toBe(false);
  });
});

describe('makeTextEcho', () => {
  it('builds a sending, mine echo carrying the body + my sender for grouping', () => {
    const echo = makeTextEcho({ sender: '@me:s', body: '  hi ', now: 42 });
    // body is passed through verbatim (the composer already trimmed it).
    expect(echo).toMatchObject({ sender: '@me:s', body: '  hi ', ts: 42, mine: true, status: 'sending' });
    expect(isPendingId(echo.eventId)).toBe(true);
  });

  it('carries a reply preview and large-emoji flag when given', () => {
    const replyTo = { eventId: '$t', sender: '@x:s', body: 'q', mine: false } as Message['replyTo'];
    const echo = makeTextEcho({ sender: '@me:s', body: 'y', emojiSize: 'large', replyTo, now: 1 });
    expect(echo.emojiSize).toBe('large');
    expect(echo.replyTo).toBe(replyTo);
  });

  it('omits optional fields when absent', () => {
    const echo = makeTextEcho({ sender: '@me:s', body: 'y', now: 1 });
    expect('emojiSize' in echo).toBe(false);
    expect('replyTo' in echo).toBe(false);
  });
});

describe('echo state transitions', () => {
  it('confirmEcho retags with the real id and marks sent', () => {
    const p = [makeTextEcho({ sender: '@me:s', body: 'y', now: 1 })];
    const id = p[0].eventId;
    const next = confirmEcho(p, id, '$real');
    expect(next[0].eventId).toBe('$real');
    expect(next[0].status).toBe('sent');
  });

  it('failEcho flips only the target echo to failed', () => {
    const a = makeTextEcho({ sender: '@me:s', body: 'a', now: 1 });
    const b = makeTextEcho({ sender: '@me:s', body: 'b', now: 2 });
    const next = failEcho([a, b], b.eventId);
    expect(next.find((e) => e.eventId === a.eventId)!.status).toBe('sending');
    expect(next.find((e) => e.eventId === b.eventId)!.status).toBe('failed');
  });

  it('retryingEcho flips a failed echo back to sending (keeping its id)', () => {
    const a = makeTextEcho({ sender: '@me:s', body: 'a', now: 1 });
    const failed = failEcho([a], a.eventId);
    const retry = retryingEcho(failed, a.eventId);
    expect(retry[0].eventId).toBe(a.eventId);
    expect(retry[0].status).toBe('sending');
  });

  it('removeEcho drops the target', () => {
    const a = makeTextEcho({ sender: '@me:s', body: 'a', now: 1 });
    expect(removeEcho([a], a.eventId)).toEqual([]);
  });
});

describe('reconcilePending', () => {
  it('drops a confirmed echo once its real event is in the timeline', () => {
    const echo = makeTextEcho({ sender: '@me:s', body: 'y', now: 1 });
    const confirmed = confirmEcho([echo], echo.eventId, '$real');
    // Before the real event syncs in, the echo is still shown.
    expect(reconcilePending(confirmed, [real('$other')])).toEqual(confirmed);
    // Once it lands, the echo is dropped (no duplicate).
    expect(reconcilePending(confirmed, [real('$real')])).toEqual([]);
  });

  it('keeps unconfirmed (sending) and failed echoes — their ids never match a real event', () => {
    const sending = makeTextEcho({ sender: '@me:s', body: 'a', now: 1 });
    const b = makeTextEcho({ sender: '@me:s', body: 'b', now: 2 });
    const failed = failEcho([b], b.eventId);
    const both = [sending, ...failed];
    expect(reconcilePending(both, [real('$whatever')])).toEqual(both);
  });

  it('is a no-op on an empty pending list', () => {
    const empty: Message[] = [];
    expect(reconcilePending(empty, [real('$x')])).toBe(empty);
  });
});
