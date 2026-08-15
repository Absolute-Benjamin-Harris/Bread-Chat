// Chat events: a member creates a named event with a date/time; an announcement is posted
// in the chat that everyone can RSVP to. Events are synced via the room's
// `app.breadchat.events` state (enumerable for the Events menu); the in-chat announcement is
// a timeline event, and RSVPs ride on the existing reaction pipeline (a reaction whose key is
// one of RSVP_KEYS). This module is the pure, storage-free logic so it unit-tests in Node.

import { Reaction } from './types';

export type RsvpResponse = 'going' | 'declined';

/** The RSVP choices, in display order. */
export const RSVP_RESPONSES: { key: RsvpResponse; label: string }[] = [
  { key: 'going', label: 'Going' },
  { key: 'declined', label: "Can't go" },
];

// An RSVP is a reaction with one of these keys (namespaced so it never collides with an
// emoji reaction). Mapped to/from a RsvpResponse. ('maybe' was removed — a legacy
// rsvp:maybe reaction now reads as no response.)
export const RSVP_KEY_PREFIX = 'rsvp:';
export function rsvpKey(r: RsvpResponse): string {
  return `${RSVP_KEY_PREFIX}${r}`;
}
export function rsvpFromKey(key: string): RsvpResponse | null {
  if (!key.startsWith(RSVP_KEY_PREFIX)) return null;
  const r = key.slice(RSVP_KEY_PREFIX.length);
  return r === 'going' || r === 'declined' ? r : null;
}

export interface ChatEvent {
  /** Matrix event_id of the in-chat announcement — RSVP reactions target it. */
  eventId: string;
  name: string;
  /** Start date+time, epoch ms. */
  startsAt: number;
  /** MXID of whoever created it. */
  creator?: string;
}

/** The per-event wire shape from the `getEvents` RPC: a ChatEvent plus its aggregated RSVP
 *  reaction senders (reaction key → user ids), scanned from recent history for the menu. */
export interface EventWire extends ChatEvent {
  rsvps?: Record<string, string[]>;
}

/** Build the Reaction[] a summarizer/bubble expects from a wire event's rsvps map. */
export function reactionsFromRsvps(rsvps: Record<string, string[]> | undefined, me: string): Reaction[] {
  return Object.entries(rsvps ?? {}).map(([key, senders]) => ({
    key,
    senders,
    count: senders.length,
    mine: senders.includes(me),
  }));
}

/** Defensively parse the synced `app.breadchat.events` state (any client could write it). */
export function parseEvents(raw: unknown): ChatEvent[] {
  const arr = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { events?: unknown }).events)
      ? (raw as { events: unknown[] }).events
      : [];
  const out: ChatEvent[] = [];
  for (const e of arr) {
    if (!e || typeof e !== 'object') continue;
    const { eventId, name, startsAt, creator } = e as Record<string, unknown>;
    if (typeof eventId !== 'string' || !eventId) continue;
    if (typeof name !== 'string') continue;
    if (typeof startsAt !== 'number' || !Number.isFinite(startsAt)) continue;
    out.push({
      eventId,
      name: name.trim(),
      startsAt,
      ...(typeof creator === 'string' && creator ? { creator } : {}),
    });
  }
  return sortEvents(out);
}

/** Soonest first, but past events sink below upcoming ones. */
export function sortEvents(list: ChatEvent[], now: number = Date.now()): ChatEvent[] {
  return [...list].sort((a, b) => {
    const ap = a.startsAt < now;
    const bp = b.startsAt < now;
    if (ap !== bp) return ap ? 1 : -1; // upcoming before past
    return a.startsAt - b.startsAt;
  });
}

/** Append (or replace by eventId) an event; returns a new, sorted array. */
export function upsertEvent(list: ChatEvent[], ev: ChatEvent, now: number = Date.now()): ChatEvent[] {
  const without = list.filter((e) => e.eventId !== ev.eventId);
  return sortEvents([...without, ev], now);
}

export function removeEvent(list: ChatEvent[], eventId: string): ChatEvent[] {
  return list.filter((e) => e.eventId !== eventId);
}

export interface RsvpSummary {
  going: string[];
  declined: string[];
  /** Members who haven't responded. */
  pending: string[];
  /** My current response, or null. */
  mine: RsvpResponse | null;
}

/**
 * Bucket a message's reactions into RSVP responses, and work out who hasn't replied. A member
 * counted in more than one bucket (shouldn't happen — the client enforces single-choice) is
 * attributed to their strongest signal via reaction order; `pending` is every member not in any
 * bucket. `memberIds` should be the current join members.
 */
export function summarizeRsvps(
  reactions: Reaction[] | undefined,
  memberIds: string[],
  me: string,
): RsvpSummary {
  const buckets: Record<RsvpResponse, string[]> = { going: [], declined: [] };
  let mine: RsvpResponse | null = null;
  for (const r of reactions ?? []) {
    const resp = rsvpFromKey(r.key);
    if (!resp) continue;
    for (const s of r.senders) {
      if (!buckets[resp].includes(s)) buckets[resp].push(s);
    }
    if (r.mine) mine = resp;
  }
  const responded = new Set([...buckets.going, ...buckets.declined]);
  const pending = memberIds.filter((m) => !responded.has(m));
  return { ...buckets, pending, mine };
}

/**
 * The reaction keys to toggle so my RSVP becomes `next` (single-choice). Tapping my current
 * response clears it; tapping another switches. `myCurrent` is my existing responses (from
 * summarizeRsvps().mine, or derived from `mine` reactions).
 */
export function rsvpToggleKeys(myCurrent: RsvpResponse[], next: RsvpResponse): string[] {
  const others = myCurrent.filter((r) => r !== next);
  // Toggle off any other response I'm currently showing, then flip the chosen one (on if I'm
  // not already in it, off if I am — i.e. un-RSVP).
  return [...others.map(rsvpKey), rsvpKey(next)];
}
