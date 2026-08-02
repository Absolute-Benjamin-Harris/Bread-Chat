import { replyPreviewBody, replyStatusText, stripReplyFallback } from './replyPreview';

describe('replyStatusText', () => {
  it('reads "You replied to <name>" when I reply to someone else', () => {
    expect(replyStatusText(true, 'Me', false, 'Alice')).toBe('You replied to Alice');
  });

  it('reads "<name> replied to you" when someone replies to me', () => {
    expect(replyStatusText(false, 'Alice', true, 'Me')).toBe('Alice replied to you');
  });

  it('reads "<name> replied to <name>" between two others', () => {
    expect(replyStatusText(false, 'Alice', false, 'Bob')).toBe('Alice replied to Bob');
  });

  it('reads "You replied to yourself" when I reply to my own message', () => {
    expect(replyStatusText(true, 'Me', true, 'Me')).toBe('You replied to yourself');
  });
});

describe('replyPreviewBody', () => {
  it('labels an image reply', () => {
    expect(replyPreviewBody({ body: '', image: true })).toBe('📷 Photo');
  });

  it('labels a video reply by type, not its filename', () => {
    expect(replyPreviewBody({ body: 'recording.mp4', video: true })).toBe('🎬 Video');
  });

  it('labels a voice-memo reply by type, not its filename', () => {
    expect(replyPreviewBody({ body: 'Voice message', audio: true })).toBe('🎤 Voice message');
  });

  it('collapses whitespace to a single line', () => {
    expect(replyPreviewBody({ body: 'hello\n\n  world  ' })).toBe('hello world');
  });

  it('falls back to "Message" for an empty body', () => {
    expect(replyPreviewBody({ body: '   ' })).toBe('Message');
  });

  it('drops a rich-reply fallback quote before showing the body', () => {
    expect(replyPreviewBody({ body: '> <@a:x> hi\n\nmy reply' })).toBe('my reply');
  });
});

describe('stripReplyFallback', () => {
  it('returns the body unchanged when there is no fallback', () => {
    expect(stripReplyFallback('plain text')).toBe('plain text');
  });

  it('strips a multi-line quote block and its trailing blank line', () => {
    expect(stripReplyFallback('> line one\n> line two\n\nactual')).toBe('actual');
  });
});
