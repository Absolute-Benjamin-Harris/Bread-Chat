import { ReplyPreview } from './types';

// The little status line above a reply bubble: "You replied to Alice",
// "Alice replied to you", "Alice replied to Bob", or "…to themselves".
// `replierName`/`targetName` are already display names (nickname-resolved).
export function replyStatusText(
  replierMine: boolean,
  replierName: string,
  targetMine: boolean,
  targetName: string,
): string {
  const who = replierMine ? 'You' : replierName;
  const to = targetMine
    ? replierMine
      ? 'yourself'
      : 'you'
    : targetName;
  return `${who} replied to ${to}`;
}

// A one-line snippet of the replied-to message for the quoted preview. Media
// messages carry a filename as their body, not real text, so label them by
// type; otherwise collapse whitespace so a multi-line quote stays a single
// tidy line.
export function replyPreviewBody(
  reply: Pick<ReplyPreview, 'body' | 'image' | 'video' | 'audio'>,
): string {
  if (reply.image) return '📷 Photo';
  if (reply.video) return '🎬 Video';
  if (reply.audio) return '🎤 Voice message';
  const text = stripReplyFallback(reply.body).replace(/\s+/g, ' ').trim();
  return text || 'Message';
}

// Standard Matrix rich replies prepend a `> quoted` fallback to the body. We
// never add one ourselves, but a message from another client might — strip the
// leading quote block (and the blank line after it) so it isn't shown twice.
export function stripReplyFallback(body: string): string {
  if (!body.startsWith('> ')) return body;
  const lines = body.split('\n');
  let i = 0;
  while (i < lines.length && lines[i].startsWith('> ')) i++;
  if (i < lines.length && lines[i] === '') i++;
  return lines.slice(i).join('\n');
}
