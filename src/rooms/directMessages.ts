// Pure logic for the Direct Messages feature: building the people-picker list
// (roster + directory merge), the m.direct find-or-create bookkeeping, and
// deriving a DM's title from the OTHER member. No React / no network here so all
// of it is unit-tested; the WebView host and RN screens supply the raw data.

import { displayNameFromLocalpart, localpartFromUserId } from '../profile/profile';

/** A person shown in the picker / referenced as a DM counterpart. */
export interface DirectoryUser {
  userId: string;
  /** Retained for the merge plumbing; not used for display (see displayNameForUser). */
  displayName: string | null;
  /** Profile-avatar mxc, when known from membership/profile. null = fall back to initial. */
  avatarUrl?: string | null;
}

/**
 * Human label for a user. We don't have display names — accounts are first names —
 * so the label is the MXID localpart, title-cased (e.g. @sarah:… -> "Sarah"), which
 * matches how the profile screen renders your own name.
 */
export function displayNameForUser(user: DirectoryUser): string {
  return displayNameFromLocalpart(localpartFromUserId(user.userId));
}

/** Single uppercase initial for the fallback avatar. */
export function initialForUser(user: DirectoryUser): string {
  return (displayNameForUser(user) || user.userId || '?').charAt(0).toUpperCase();
}

/**
 * Full MXIDs for the configured roster localparts on the given server, with the
 * current user removed and duplicates collapsed. Pure so the picker stays
 * deterministic regardless of which homeserver the session is on.
 */
export function rosterUserIds(localparts: string[], serverName: string, myUserId: string): string[] {
  const ids = localparts
    .map((p) => p.trim().replace(/^@/, ''))
    .filter(Boolean)
    .map((local) => `@${local}:${serverName}`)
    .filter((id) => id !== myUserId);
  return Array.from(new Set(ids));
}

/**
 * Merge roster-hydrated profiles with user-directory hits into one picker list:
 * excludes the current user, dedupes by MXID (first occurrence wins so a
 * hydrated roster profile beats a sparser directory row), and sorts by label.
 */
export function mergeUsers(
  rosterProfiles: DirectoryUser[],
  directoryResults: DirectoryUser[],
  myUserId: string,
): DirectoryUser[] {
  const byId = new Map<string, DirectoryUser>();
  for (const u of [...rosterProfiles, ...directoryResults]) {
    if (!u?.userId || u.userId === myUserId) continue;
    if (!byId.has(u.userId)) byId.set(u.userId, u);
  }
  return Array.from(byId.values()).sort((a, b) =>
    displayNameForUser(a).localeCompare(displayNameForUser(b)),
  );
}

/**
 * Turn a search term into the MXID to resolve via getProfileInfo, so you can DM
 * someone you've never messaged (the directory can't surface strangers on Conduit).
 * Accepts a bare localpart ("Sarah") — completed against your server — or a full
 * "@user:server". The localpart casing is preserved verbatim (usernames are no longer
 * forced lowercase, and MXIDs are case-sensitive), so a mixed-case account resolves to
 * the exact ID typed. Returns null when the term can't be an MXID (blank / whitespace)
 * or resolves to yourself.
 */
export function mxidCandidate(term: string, serverName: string, myUserId: string): string | null {
  const t = term.trim();
  if (!t || /\s/.test(t)) return null;
  const raw = t.startsWith('@') ? t.slice(1) : t;
  const colon = raw.indexOf(':');
  const local = colon >= 0 ? raw.slice(0, colon) : raw;
  const server = colon >= 0 ? raw.slice(colon + 1) : serverName;
  if (!local || !server) return null;
  const candidate = `@${local}:${server}`;
  return candidate === myUserId ? null : candidate;
}

/**
 * Case-insensitive filter for the picker's search box: term matches the display
 * label, the MXID, or the user's nickname (when a `nicknames` map is supplied), so
 * you can search by either the username or the name you gave someone. An empty/blank
 * term keeps everyone (the default listing).
 */
export function filterUsersByTerm(
  users: DirectoryUser[],
  term: string,
  nicknames: Record<string, string> = {},
): DirectoryUser[] {
  const t = term.trim().toLowerCase();
  if (!t) return users;
  return users.filter(
    (u) =>
      displayNameForUser(u).toLowerCase().includes(t) ||
      u.userId.toLowerCase().includes(t) ||
      (nicknames[u.userId] ?? '').toLowerCase().includes(t),
  );
}

// --- m.direct bookkeeping -------------------------------------------------

/** The m.direct account-data shape: MXID -> room IDs flagged as DMs with them. */
export type DirectMap = Record<string, string[]>;

/** Coerce raw m.direct account data into a well-formed DirectMap (drops junk). */
export function parseDirectMap(raw: unknown): DirectMap {
  if (typeof raw !== 'object' || raw === null) return {};
  const out: DirectMap = {};
  for (const [userId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(value)) continue;
    const rooms = value.filter((r): r is string => typeof r === 'string' && !!r);
    if (rooms.length) out[userId] = Array.from(new Set(rooms));
  }
  return out;
}

/** Room IDs recorded as DMs with a given user (empty if none). */
export function dmRoomIdsFor(map: DirectMap, userId: string): string[] {
  return map[userId] ?? [];
}

/**
 * Return a new DirectMap with roomId recorded as a DM with userId (idempotent —
 * never duplicates, never mutates the input).
 */
export function addRoomToDirectMap(map: DirectMap, userId: string, roomId: string): DirectMap {
  const existing = map[userId] ?? [];
  if (existing.includes(roomId)) return map;
  return { ...map, [userId]: [...existing, roomId] };
}

// --- Room title derivation ------------------------------------------------

/** Title-cased names of the given users, sorted and comma-joined (e.g. "Bob, Sarah"). */
export function membersTitle(userIds: string[]): string {
  return userIds
    .map((id) => displayNameForUser({ userId: id, displayName: null }))
    .sort((a, b) => a.localeCompare(b))
    .join(', ');
}

export interface RoomTitleInput {
  name?: string | null;
  /** True when `name` is our auto-generated roster (not a user-chosen custom name). */
  nameIsAuto?: boolean;
  roomId: string;
  otherMembers?: string[];
  membership?: string;
}

/**
 * Title to show for a room:
 *  - A CUSTOM (user-set) name is shown to everyone — that's what "rename" produces.
 *  - Otherwise, once JOINED we derive from the OTHER members (everyone but you), so a
 *    DM reads as the counterpart and a group as "everyone else" — no one sees their
 *    own name.
 *  - An INVITE only carries stripped state (often just the inviter), so there we fall
 *    back to the explicit name (the auto roster the server includes in the invite).
 */
export function roomTitle(room: RoomTitleInput): string {
  const name = room.name?.trim();
  const others = room.otherMembers ?? [];
  if (name && !room.nameIsAuto) return name;
  if (room.membership === 'join' && others.length) return membersTitle(others);
  if (name) return name;
  if (others.length) return membersTitle(others);
  return room.roomId;
}

/**
 * The room-list title for an invite. A group invite we can't name — no roster name and
 * not a DM (e.g. the room was created by another client that didn't set one) — carries
 * only the inviter in its stripped state, so rather than showing just their name like a
 * DM, label it "<inviter> invited you to a group". Any other room returns `baseTitle`.
 */
export function inviteListTitle(
  room: { membership?: string; isDirect?: boolean; name?: string },
  baseTitle: string,
): string {
  const isGroupInvite =
    room.membership === 'invite' && room.isDirect === false && !room.name?.trim();
  return isGroupInvite ? `${baseTitle} invited you to a group` : baseTitle;
}

/**
 * Whether a room is a 1:1 DM (vs a group). Uses the authoritative `isDirect` flag when
 * present so a group NEVER becomes a DM just because it shrank to two people (a 2-person
 * group stays a group, so you can add people later). Falls back to member count only for
 * older snapshots that predate the flag.
 */
export function isDmRoom(room: { isDirect?: boolean; otherMembers?: string[] }): boolean {
  if (typeof room.isDirect === 'boolean') return room.isDirect;
  return (room.otherMembers?.length ?? 0) === 1;
}

/** Single uppercase initial for a room's avatar, consistent with roomTitle. */
export function roomInitial(room: RoomTitleInput): string {
  return (roomTitle(room) || '?').charAt(0).toUpperCase();
}

/** Timeline notice text for a group-name change ('' newName = the name was cleared). */
export function renameNoticeText(mine: boolean, senderUserId: string, newName: string): string {
  const who = mine ? 'You' : displayNameForUser({ userId: senderUserId, displayName: null });
  const name = newName.trim();
  return name ? `${who} changed the group name to “${name}”` : `${who} removed the group name`;
}

/** Timeline notice text for a nickname change, e.g. "Sam set Sarah's nickname to “Sar”". */
export function nicknameNoticeText(
  actorMine: boolean,
  actorId: string,
  targetId: string,
  targetMine: boolean,
  name: string,
): string {
  const actor = actorMine ? 'You' : displayNameForUser({ userId: actorId, displayName: null });
  const targetPoss = targetMine ? 'your' : `${displayNameForUser({ userId: targetId, displayName: null })}’s`;
  const n = name.trim();
  return n ? `${actor} set ${targetPoss} nickname to “${n}”` : `${actor} removed ${targetPoss} nickname`;
}

/** Timeline notice text for a chat theme (colour) change, e.g. "Sam changed the chat colour". */
export function themeNoticeText(mine: boolean, senderUserId: string): string {
  const who = mine ? 'You' : displayNameForUser({ userId: senderUserId, displayName: null });
  return `${who} changed the chat colour`;
}

/** Timeline notice text for a background change, e.g. "Sam changed the chat background". */
export function backgroundNoticeText(mine: boolean, senderUserId: string): string {
  const who = mine ? 'You' : displayNameForUser({ userId: senderUserId, displayName: null });
  return `${who} changed the chat background`;
}

/** Timeline notice text for a group-photo change, e.g. "Sam changed the group photo". */
export function avatarNoticeText(mine: boolean, senderUserId: string): string {
  const who = mine ? 'You' : displayNameForUser({ userId: senderUserId, displayName: null });
  return `${who} changed the group photo`;
}

/** Timeline notice text for a quick-reaction change, e.g. "Sam set the quick reaction to 🎉". */
export function quickReactionNoticeText(mine: boolean, senderUserId: string, emoji: string): string {
  const who = mine ? 'You' : displayNameForUser({ userId: senderUserId, displayName: null });
  return `${who} set the quick reaction to ${emoji}`;
}

/**
 * Timeline notice text for a meteor change: "Sam sent a Meteor ☄️" (posted), "Sam replaced
 * their Meteor ☄️", or "Sam removed their Meteor ☄️". Defaults to 'sent' so existing callers
 * are unchanged.
 */
export function meteorNoticeText(
  mine: boolean,
  senderUserId: string,
  kind: 'sent' | 'replaced' | 'removed' = 'sent',
): string {
  const who = mine ? 'You' : displayNameForUser({ userId: senderUserId, displayName: null });
  const poss = mine ? 'your' : 'their';
  if (kind === 'replaced') return `${who} replaced ${poss} Meteor ☄️`;
  if (kind === 'removed') return `${who} removed ${poss} Meteor ☄️`;
  return `${who} sent a Meteor ☄️`;
}

/** Timeline notice for an RSVP, e.g. "Sam is going to “Dinner”" / "You can’t make “Dinner”". */
export function rsvpNoticeText(
  mine: boolean,
  senderUserId: string,
  response: 'going' | 'declined',
  eventName: string,
): string {
  const who = mine ? 'You' : displayNameForUser({ userId: senderUserId, displayName: null });
  const ev = eventName.trim() ? `“${eventName.trim()}”` : 'the event';
  if (response === 'going') return mine ? `You’re going to ${ev}` : `${who} is going to ${ev}`;
  return mine ? `You can’t make ${ev}` : `${who} can’t make ${ev}`;
}

/** Timeline notice for a sub-group being created, e.g. "Sam created the sub-group “Drivers”". */
export function subgroupCreatedNoticeText(mine: boolean, senderUserId: string, name: string): string {
  const who = mine ? 'You' : displayNameForUser({ userId: senderUserId, displayName: null });
  const n = name.trim();
  return n ? `${who} created the sub-group “${n}”` : `${who} created a sub-group`;
}

/**
 * Timeline notice for members being added to a sub-group. A single add names the person
 * (e.g. "Sam added Sarah to “Drivers”"); a bulk add uses the count
 * (e.g. "Sam added 3 people to “Drivers”").
 */
export function subgroupJoinedNoticeText(
  actorMine: boolean,
  actorId: string,
  name: string,
  opts: { targetId?: string; targetMine?: boolean; count?: number },
): string {
  const actor = actorMine ? 'You' : displayNameForUser({ userId: actorId, displayName: null });
  const n = name.trim();
  const where = n ? ` to “${n}”` : ' to a sub-group';
  const added =
    opts.count && opts.count > 1
      ? `${opts.count} people`
      : opts.targetMine
        ? 'you'
        : displayNameForUser({ userId: opts.targetId ?? '', displayName: null });
  return `${actor} added ${added}${where}`;
}

// The tombstone text inside a removed message's bubble, e.g. "Message removed by
// Sarah". `removerName` is already a display name (nickname-resolved by the caller).
export function removedNoticeText(removerMine: boolean, removerName: string): string {
  return `Message removed by ${removerMine ? 'you' : removerName}`;
}

/** Timeline notice text for a member leaving the group themselves, e.g. "Sarah left". */
export function memberLeftNoticeText(mine: boolean, senderUserId: string): string {
  const who = mine ? 'You' : displayNameForUser({ userId: senderUserId, displayName: null });
  return `${who} left`;
}

/** Timeline notice text for a member being added or removed, e.g. "Sam added Sarah". */
export function memberNoticeText(
  action: 'added' | 'removed',
  actorMine: boolean,
  actorId: string,
  targetId: string,
  targetMine: boolean,
): string {
  const actor = actorMine ? 'You' : displayNameForUser({ userId: actorId, displayName: null });
  const target = targetMine ? 'you' : displayNameForUser({ userId: targetId, displayName: null });
  return `${actor} ${action} ${target}`;
}
