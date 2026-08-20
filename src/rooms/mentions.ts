// Pure logic for @-mentions: the composer autocomplete (detect the @-token being
// typed, filter candidates), turning the composed text into Matrix `m.mentions`
// (user_ids + the @room flag), and splitting a body into bold mention spans for
// rendering. Kept free of react-native so it unit-tests in Node.
//
// A "candidate" is anyone/anything you can mention: every other member, each sub-group
// (notifies its members), and @Everyone (the @room highlight). A sub-group / Everyone
// has no Matrix identity of its own — it's expanded to the underlying user_ids (and,
// for Everyone, the `room: true` flag) so the homeserver's highlight push rules fire
// for exactly those people.

import { RoomMember } from './useRoomMembers';
import { Subgroup } from './subgroupModel';

export type MentionKind = 'everyone' | 'subgroup' | 'user';

export interface MentionCandidate {
  key: string; // unique: 'everyone' | `sg:${id}` | userId
  label: string; // shown after '@', e.g. 'Everyone', 'Drivers', 'Sarah'
  kind: MentionKind;
  userIds: string[]; // targets — user → [userId], subgroup → members, everyone → []
  room?: boolean; // everyone → true (the @room highlight)
  avatarUrl?: string | null; // for a user candidate, their profile-pic mxc (popup face)
  // Extra names this candidate also answers to — matched, extracted, and bolded like the
  // label, but never shown. A nicknamed member's real name goes here, so you can @ either.
  aliases?: string[];
}

/** Every name a candidate answers to: its display label plus any aliases. */
function candidateNames(c: MentionCandidate): string[] {
  return c.aliases && c.aliases.length ? [c.label, ...c.aliases] : [c.label];
}

export interface Mentions {
  user_ids: string[];
  room: boolean;
}

export const EVERYONE_LABEL = 'Everyone';

/**
 * The mentionable candidates for a room: @Everyone first, then each named sub-group,
 * then every other member (by display name). Self is excluded from the user list (you
 * don't @-mention yourself), but @Everyone still targets the room.
 */
export function buildMentionCandidates(args: {
  members: RoomMember[];
  subgroups: Subgroup[];
  nameForUser: (userId: string) => string;
  // Extra names a member also answers to (their real name when a nickname is the label), so
  // you can @ either. Deduped against the label; empty/absent → the label is the only name.
  aliasesForUser?: (userId: string) => string[];
  includeEveryone?: boolean;
}): MentionCandidate[] {
  const { members, subgroups, nameForUser, aliasesForUser, includeEveryone = true } = args;
  const out: MentionCandidate[] = [];
  if (includeEveryone) {
    out.push({ key: 'everyone', label: EVERYONE_LABEL, kind: 'everyone', userIds: [], room: true });
  }
  for (const sg of subgroups) {
    const name = sg.name.trim();
    if (!name || sg.userIds.length === 0) continue;
    out.push({ key: `sg:${sg.id}`, label: name, kind: 'subgroup', userIds: [...sg.userIds] });
  }
  const users = members
    .filter((m) => !m.isSelf)
    .map((m) => {
      const label = nameForUser(m.userId);
      const aliases = [
        ...new Set(
          (aliasesForUser?.(m.userId) ?? [])
            .map((a) => a.trim())
            .filter((a) => a && a.toLowerCase() !== label.toLowerCase()),
        ),
      ];
      return {
        key: m.userId,
        label,
        kind: 'user' as const,
        userIds: [m.userId],
        avatarUrl: m.avatarUrl,
        ...(aliases.length ? { aliases } : {}),
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
  return [...out, ...users];
}

/**
 * If the caret sits inside an @-token, return where it starts and the query typed so
 * far (the run of non-space chars after '@'); else null. '@' must be at the start of
 * the text or follow whitespace, so an email address never triggers the popup.
 */
export function activeMentionQuery(
  text: string,
  caret: number,
): { start: number; query: string } | null {
  const upto = text.slice(0, caret);
  // Walk back from the caret over the current token (stop at whitespace).
  let i = upto.length - 1;
  while (i >= 0 && !/\s/.test(upto[i]) && upto[i] !== '@') i--;
  if (i < 0 || upto[i] !== '@') return null;
  // The '@' must open a token: at string start or right after whitespace.
  if (i > 0 && !/\s/.test(upto[i - 1])) return null;
  return { start: i, query: upto.slice(i + 1) };
}

/** True when `label` matches the typed `query` (prefix on the whole label, any word,
 *  or the spaceless label — so "sar" and "sarahs" both hit "Sarah Smith"). */
function labelMatches(label: string, queryLower: string): boolean {
  if (!queryLower) return true;
  const l = label.toLowerCase();
  if (l.startsWith(queryLower)) return true;
  if (l.replace(/\s+/g, '').startsWith(queryLower)) return true;
  return l.split(/\s+/).some((w) => w.startsWith(queryLower));
}

/**
 * Candidates matching the query, whole-label prefix matches first (then the original
 * @Everyone → sub-groups → members order preserved). Empty when nothing matches — the
 * caller hides the popup.
 */
export function filterMentionCandidates(
  candidates: MentionCandidate[],
  query: string,
): MentionCandidate[] {
  const q = query.trim().toLowerCase();
  // A candidate matches if ANY of its names (label or an alias/real name) matches the query.
  const matches = candidates.filter((c) => candidateNames(c).some((n) => labelMatches(n, q)));
  if (!q) return matches;
  return matches
    .map((c, i) => ({
      c,
      i,
      prefix: candidateNames(c).some((n) => n.toLowerCase().startsWith(q)) ? 0 : 1,
    }))
    .sort((a, b) => a.prefix - b.prefix || a.i - b.i)
    .map((x) => x.c);
}

/**
 * Replace the @-token at [start, caret) with the picked mention ("@Label ") and report
 * the new caret (just past the trailing space).
 */
export function insertMention(
  text: string,
  start: number,
  caret: number,
  candidate: MentionCandidate,
): { text: string; caret: number } {
  const inserted = `@${candidate.label} `;
  return {
    text: text.slice(0, start) + inserted + text.slice(caret),
    caret: start + inserted.length,
  };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// A mention token in the body: '@Label' opening at start/whitespace and closing at
// end/whitespace/trailing punctuation. Built for a specific label.
function mentionTokenRegExp(label: string, flags = ''): RegExp {
  return new RegExp(`(^|\\s)@${escapeRegExp(label)}(?=$|\\s|[.,!?;:…])`, flags);
}

/**
 * The `m.mentions` for a composed body: scan it for each candidate's "@Label" token
 * (so deleting a mention drops it), unioning user_ids and OR-ing the @room flag. This
 * is the source of truth on send — not what was tapped — so edits stay consistent.
 */
export function extractMentions(text: string, candidates: MentionCandidate[]): Mentions {
  const userIds = new Set<string>();
  let room = false;
  const longestName = (c: MentionCandidate) =>
    candidateNames(c).reduce((max, n) => Math.max(max, n.length), 0);
  // Longest name first so "Sarah Smith" is preferred over "Sarah" when both exist.
  const ordered = [...candidates].sort((a, b) => longestName(b) - longestName(a));
  for (const c of ordered) {
    // A candidate is mentioned if its label OR any alias (real name) appears as an @-token.
    if (!candidateNames(c).some((n) => mentionTokenRegExp(n).test(text))) continue;
    if (c.room) room = true;
    for (const u of c.userIds) userIds.add(u);
  }
  return { user_ids: [...userIds], room };
}

export interface MentionSpan {
  text: string;
  mention: boolean;
}

/**
 * Split a body into runs for rendering, marking "@Label" tokens (for any known label)
 * as mentions so they can be bolded. Longest labels win to avoid a prefix label eating
 * part of a longer one.
 */
export function splitMentionSpans(text: string, labels: string[]): MentionSpan[] {
  const usable = labels.map((l) => l.trim()).filter(Boolean);
  if (!usable.length || !text) return [{ text, mention: false }];
  const ordered = [...new Set(usable)].sort((a, b) => b.length - a.length);
  const alt = ordered.map(escapeRegExp).join('|');
  const re = new RegExp(`(^|\\s)@(?:${alt})(?=$|\\s|[.,!?;:…])`, 'g');
  const spans: MentionSpan[] = [];
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    // m[1] is the leading boundary (start-of-string or a space) — keep it un-bolded.
    const lead = m[1].length;
    const tokenStart = m.index + lead;
    if (tokenStart > last) spans.push({ text: text.slice(last, tokenStart), mention: false });
    spans.push({ text: text.slice(tokenStart, re.lastIndex), mention: true });
    last = re.lastIndex;
  }
  if (last < text.length) spans.push({ text: text.slice(last), mention: false });
  return spans.length ? spans : [{ text, mention: false }];
}

/** Whether `mentions` highlights me (directly or via @room). */
export function isSelfMentioned(mentions: Mentions, selfId: string): boolean {
  return mentions.room || mentions.user_ids.includes(selfId);
}

/** Drop empty mentions so we only attach `m.mentions` when there's something to send. */
export function hasMentions(m: Mentions): boolean {
  return m.room || m.user_ids.length > 0;
}
