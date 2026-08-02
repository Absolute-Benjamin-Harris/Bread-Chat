import { canEditMessage, EDIT_WINDOW_MS } from './edit';
import { Message } from './types';

const NOW = 1_000_000_000;

function msg(over: Partial<Message>): Message {
  return {
    eventId: '$e',
    sender: '@me:hs',
    body: 'hello',
    ts: NOW,
    mine: true,
    status: 'sent',
    ...over,
  };
}

describe('canEditMessage', () => {
  it('allows my own recently-sent text message', () => {
    expect(canEditMessage(msg({}), NOW)).toBe(true);
    expect(canEditMessage(msg({ ts: NOW - (EDIT_WINDOW_MS - 1000) }), NOW)).toBe(true);
  });

  it('rejects once the edit window has passed', () => {
    expect(canEditMessage(msg({ ts: NOW - (EDIT_WINDOW_MS + 1) }), NOW)).toBe(false);
  });

  it("rejects other people's messages", () => {
    expect(canEditMessage(msg({ mine: false }), NOW)).toBe(false);
  });

  it('rejects photos, videos, system notices', () => {
    expect(canEditMessage(msg({ image: { width: 1, height: 1, mimetype: 'image/jpeg' } }), NOW)).toBe(false);
    expect(
      canEditMessage(
        msg({ video: { width: 1, height: 1, mimetype: 'video/mp4', durationMs: 0, hasThumbnail: false } }),
        NOW,
      ),
    ).toBe(false);
    expect(canEditMessage(msg({ system: 'removed' }), NOW)).toBe(false);
  });

  it('rejects messages that are still sending or failed', () => {
    expect(canEditMessage(msg({ status: 'sending' }), NOW)).toBe(false);
    expect(canEditMessage(msg({ status: 'failed' }), NOW)).toBe(false);
  });
});
