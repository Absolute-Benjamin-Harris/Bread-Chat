// Optimistic local echoes for outgoing text messages: the message shows in the
// timeline instantly (status 'sending') while the native send round-trips, so a slow
// or flaky connection no longer means a lag before your own message appears. When the
// server confirms, the echo is tagged with the real event id and dropped once the
// confirmed event lands in the timeline; on failure it flips to 'failed' for retry.
//
// Mirrors the existing image-echo pattern in ChatScreen, but pure + unit-tested. The
// component owns the `pending` state and the per-echo send params; these helpers just
// transform the echo list.

import { Message, ReplyPreview } from './types';
import { Mentions } from './mentions';

/** Local-echo event ids are prefixed so they're distinguishable from real event ids. */
export const PENDING_PREFIX = 'pending:';

let seq = 0;

export function newPendingId(now: number = Date.now()): string {
  return `${PENDING_PREFIX}${now}:${seq++}:${Math.random().toString(36).slice(2)}`;
}

export function isPendingId(id: string): boolean {
  return id.startsWith(PENDING_PREFIX);
}

/** The send params stashed per echo so a failed send can be retried verbatim. */
export interface PendingSendParams {
  body: string;
  replyToEventId?: string;
  emojiSize?: 'large';
  mentions?: Mentions;
}

export interface TextEchoInput {
  /** My user id, so the echo groups with my other messages (grouping keys on sender). */
  sender: string;
  body: string;
  emojiSize?: 'large';
  /** Preview of the message this one replies to, so the pending bubble shows the quote. */
  replyTo?: ReplyPreview;
  /** Injectable clock for deterministic tests. */
  now?: number;
}

/** Build a 'sending' echo Message for an outgoing text message. */
export function makeTextEcho(input: TextEchoInput): Message {
  const now = input.now ?? Date.now();
  return {
    eventId: newPendingId(now),
    sender: input.sender,
    body: input.body,
    ts: now,
    mine: true,
    status: 'sending',
    ...(input.emojiSize ? { emojiSize: input.emojiSize } : {}),
    ...(input.replyTo ? { replyTo: input.replyTo } : {}),
  };
}

/**
 * Server confirmed the send: retag the echo with its real event id (so `reconcilePending`
 * can drop it once the confirmed event syncs in) and mark it 'sent' so it stops pulsing.
 */
export function confirmEcho(pending: Message[], echoId: string, realEventId: string): Message[] {
  return pending.map((e) =>
    e.eventId === echoId ? { ...e, eventId: realEventId, status: 'sent' as const } : e,
  );
}

/** The send rejected: flip the echo to 'failed' so the bubble offers retry/discard. */
export function failEcho(pending: Message[], echoId: string): Message[] {
  return pending.map((e) => (e.eventId === echoId ? { ...e, status: 'failed' as const } : e));
}

/** Retrying a failed echo: flip it back to 'sending' (it keeps its pending id + params). */
export function retryingEcho(pending: Message[], echoId: string): Message[] {
  return pending.map((e) => (e.eventId === echoId ? { ...e, status: 'sending' as const } : e));
}

export function removeEcho(pending: Message[], echoId: string): Message[] {
  return pending.filter((e) => e.eventId !== echoId);
}

/**
 * Drop echoes the server has now delivered: a confirmed echo's real event id is present in
 * the synced timeline, so keeping it would render a duplicate. Unconfirmed ('sending' with a
 * pending id) and 'failed' echoes are kept — their ids never match a real event.
 */
export function reconcilePending(pending: Message[], messages: Message[]): Message[] {
  if (pending.length === 0) return pending;
  const ids = new Set(messages.map((m) => m.eventId));
  return pending.filter((e) => !ids.has(e.eventId));
}
