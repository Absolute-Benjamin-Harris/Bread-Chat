// Pure grouping logic for stacked message bubbles. Consecutive messages from the
// same person form a "run": the sender's name floats once above the first bubble,
// and their avatar shows once beside the last. Kept React-free so it's unit-testable.

import { Message } from './types';

export interface GroupFlags {
  /** First bubble of a run — the visual top, where the floating name belongs. */
  firstInRun: boolean;
  /** Last bubble of a run — the visual bottom, where the sender avatar belongs. */
  lastInRun: boolean;
}

// Two messages belong to the same run when they're adjacent, neither is a system
// notice, and they share a sender (and side — mine never groups with theirs).
function sameRun(a: Message | undefined, b: Message | undefined): boolean {
  return (
    !!a && !!b && !a.system && !b.system && a.mine === b.mine && a.sender === b.sender
  );
}

/**
 * Flag each real (non-system) message as the start and/or end of its run, given
 * messages in timeline order (oldest → newest). System notices break runs and get
 * no entry. A lone message is both first and last in its own run.
 */
export function messageGroupFlags(messages: Message[]): Record<string, GroupFlags> {
  const flags: Record<string, GroupFlags> = {};
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.system) continue;
    flags[m.eventId] = {
      firstInRun: !sameRun(messages[i - 1], m),
      lastInRun: !sameRun(messages[i + 1], m),
    };
  }
  return flags;
}

/** A message this long (ms) after the previous one starts a new "conversation". */
export const CONVERSATION_GAP_MS = 30 * 60 * 1000;

/**
 * Event ids that begin a new conversation: the earliest loaded message, plus any
 * message sent CONVERSATION_GAP_MS or longer after the one before it. A time
 * header is shown above each, marking where a fresh burst of activity started.
 * Messages in timeline order (oldest → newest).
 */
export function conversationBreaks(
  messages: Message[],
  gapMs = CONVERSATION_GAP_MS,
): Set<string> {
  const breaks = new Set<string>();
  for (let i = 0; i < messages.length; i++) {
    const prev = messages[i - 1];
    if (!prev || messages[i].ts - prev.ts >= gapMs) breaks.add(messages[i].eventId);
  }
  return breaks;
}
