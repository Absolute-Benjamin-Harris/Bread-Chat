export interface RoomSnapshot {
  roomId: string;
  name: string; // explicit m.room.name, or '' when unnamed (title is then derived)
  nameIsAuto: boolean; // true when `name` is our auto roster, not a user-chosen name
  encrypted: boolean;
  // A 1:1 DM vs a group. Correct even for invites (reads the stripped is_direct), so a
  // group invite — which carries only the inviter in stripped state — is distinguishable
  // from a DM invite. Absent on older/stub snapshots.
  isDirect?: boolean;
  membership: string; // 'join' | 'invite' | ...
  lastMessage: { body: string; sender: string; ts: number } | null;
  unread: boolean; // last message is from someone else and we haven't read it (receipt)
  pinned: boolean; // user pinned this chat (Matrix m.favourite tag) to keep it at the top
  // Join+invite members other than me, for deriving the title per-device so no one
  // sees their own name (a DM shows the counterpart; a group shows everyone else).
  otherMembers: string[];
  // userId -> profile-avatar mxc, for members that have one. Used to show a DM
  // counterpart's picture in the room list without a per-user profile lookup.
  avatars: Record<string, string>;
  // The group's own picture (m.room.avatar) as an mxc, or null. Shown for group
  // chats (a DM instead shows the counterpart's profile pic); any member may set it.
  roomAvatar: string | null;
  // Other members' last read-receipt timestamps (userId → ms). A "last active" signal
  // for the Who's-Around row that also counts reading. Absent on older/stub snapshots.
  receipts?: Record<string, number>;
  // Other members' room nicknames (userId → nickname). Lets the chat list title a DM by
  // the person's nickname, matching the open chat. Absent on older/stub snapshots.
  nicknames?: Record<string, string>;
}

import { SendStatus } from './sendStatus';

// One aggregated emoji reaction on a message. `senders` are the MXIDs who reacted
// with this `key`, for the who-reacted popup; `mine` is whether I'm one of them.
export interface Reaction {
  key: string;
  count: number;
  mine: boolean;
  senders: string[];
  // True when this is an image reaction: `key` is an `mxc://` URL to a (square)
  // photo, rendered as a circular cutout sticker instead of an emoji glyph. RN
  // resolves the pixels by url via the `resolveReactionImage` RPC.
  image?: boolean;
}

// A compact summary of the message a reply points at, resolved host-side from
// its `m.in_reply_to` relation. Enough to render the quoted preview + the
// "X replied to Y" status without RN having to look the event up itself.
export interface ReplyPreview {
  eventId: string;
  sender: string;
  body: string;
  mine: boolean; // the replied-to message is mine
  image?: boolean; // the replied-to message is a photo (no text body)
  video?: boolean; // the replied-to message is a video (label it, don't show the filename)
  audio?: boolean; // the replied-to message is a voice memo (label it, don't show the filename)
}

export interface Message {
  eventId: string;
  sender: string;
  body: string;
  ts: number;
  mine: boolean;
  status: SendStatus; // 'sending' | 'sent' | 'failed' (mine only; others are always 'sent')
  // Set for a system event, rendered as a centered notice instead of a bubble. The
  // actor is `sender`/`mine`. For 'rename', `body` is the new name. For member
  // changes, `target`/`targetMine` is the affected user. For 'removed' (a redacted
  // message), `sender`/`mine` is who removed it. For 'utd' (an undecryptable incoming
  // message we're missing the room key for), it's shown as a 🔒 placeholder that
  // backfills into the real message once the key arrives.
  system?:
    | 'rename'
    | 'avatar'
    | 'member-added'
    | 'member-removed'
    | 'member-left'
    | 'nickname'
    | 'quickReaction'
    | 'theme'
    | 'background'
    | 'meteor'
    | 'meteor-replaced'
    | 'meteor-removed'
    | 'subgroup-created'
    | 'subgroup-joined'
    | 'removed'
    | 'rsvp'
    | 'utd';
  // For an 'rsvp' notice: the response, with `body` carrying the event name.
  rsvp?: 'going' | 'declined';
  // For 'utd' placeholders: the SDK's structured decryption-failure reason code (e.g.
  // 'missing_megolm_session') + the megolm session id — surfaced on the placeholder so an
  // affected user's screenshot classifies *why* the message couldn't be decrypted.
  utdReason?: string;
  utdSessionId?: string;
  target?: string;
  targetMine?: boolean;
  // For 'subgroup-joined' when more than one member was added at once: how many.
  // (A single add uses `target`/`targetMine` instead, like member-added.)
  count?: number;
  // Other members whose read receipt sits at this message (i.e. this is the latest
  // message they've read) — rendered as small avatars beneath the bubble.
  readers?: string[];
  // Aggregated emoji reactions on this message, sorted by count (desc).
  reactions?: Reaction[];
  // Set for an `m.image` message. The bytes live behind the crypto WebView; RN
  // fetches the displayable data URI by `eventId` via the `resolveMedia` RPC. Only
  // the dimensions (for aspect ratio) + mimetype cross the bridge — never the key.
  // `batchId` groups photos sent together in one action into a single album.
  image?: { width: number; height: number; mimetype: string; batchId?: string };
  // Optimistic local echo for an image being sent: the local file uri to show immediately
  // (bypassing resolveMedia by eventId) plus a progress overlay while status === 'sending'.
  // Dropped once the real event lands.
  pendingUri?: string;
  // Set for an `m.video` message. Like `image`, the bytes live behind the crypto
  // WebView: RN shows the poster via `resolveThumbnail` and plays the decrypted
  // clip (`resolveVideo`) on tap. `durationMs` drives the poster's time pill;
  // `hasThumbnail` false → RN shows a play-icon placeholder instead of a still.
  video?: {
    width: number;
    height: number;
    mimetype: string;
    durationMs: number;
    hasThumbnail: boolean;
    batchId?: string;
  };
  // Set for an `m.audio` message (a recorded voice message). Like image/video, the
  // bytes live behind the crypto WebView: RN resolves the decrypted clip to a temp
  // file (`resolveAudio`) and plays it inline. `durationMs` drives the bubble's
  // scrubber + time label.
  audio?: { durationMs: number; mimetype: string };
  // Set for an `m.file` message (a shared document / arbitrary file). Tapping resolves the
  // bytes (resolveFile) to a temp file and opens the OS preview/share sheet (view + save).
  file?: { name: string; size: number; mimetype: string };
  // Set when this message is a reply — a preview of the message it points at,
  // rendered above the bubble and tappable to jump to the original.
  replyTo?: ReplyPreview;
  // True when this message has been edited (has an m.replace relation applied). The
  // body already reflects the latest edit; this just drives the "edited" label.
  edited?: boolean;
  // Set when this message is a "bump": a re-surfaced copy of an earlier message,
  // pushed back to the bottom of the chat. `sender`/`mine` identify the ORIGINAL
  // author (the bumper is this message's own `sender`/`mine`). Drives the
  // "X bumped Y's message" caption above the re-rendered content.
  bumped?: { sender: string; mine: boolean };
  // Set for an emoji-only quick reaction sent by *holding* the quick-react button:
  // the sticker renders bigger for everyone. 'standard' (a normal tap) is omitted;
  // only a held 'large' is marked.
  emojiSize?: 'large';
  // Set for a chat-event announcement (app.breadchat.event): rendered as an interactive
  // event bubble (name + start time + RSVP). RSVPs are this message's `reactions` (keys
  // `rsvp:going` | `rsvp:maybe` | `rsvp:declined`); see src/rooms/events.ts.
  event?: { name: string; startsAt: number };
  // Set for a board announcement (app.breadchat.board): rendered as a board card (title +
  // description + the messages posted under it). `messages` are aggregated board_message events;
  // see src/rooms/boards.ts.
  board?: {
    title: string;
    description: string;
    messages: BoardMessage[];
  };
}

/** One message posted under a board (an app.breadchat.board_message event). */
export interface BoardMessage {
  eventId: string;
  sender: string;
  mine: boolean;
  body: string;
  ts: number;
}
