// The status line above a "bumped" (re-surfaced) message: "You bumped Alice's
// message", "Alice bumped your message", "Alice bumped Bob's message", or — when
// someone re-surfaces their own message — "…bumped their own message". Names are
// already display names (nickname-resolved). Mirrors replyStatusText's style.
export function bumpCaption(opts: {
  bumperMine: boolean;
  bumperName: string;
  originalMine: boolean;
  originalName: string;
  // True when the bumper is re-surfacing a message they themselves sent.
  bumpedOwnMessage: boolean;
}): string {
  const who = opts.bumperMine ? 'You' : opts.bumperName;
  if (opts.bumpedOwnMessage) {
    return opts.bumperMine ? 'You bumped your own message' : `${who} bumped their own message`;
  }
  const whose = opts.originalMine ? 'your' : `${opts.originalName}'s`;
  return `${who} bumped ${whose} message`;
}
