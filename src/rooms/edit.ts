import { Message } from './types';

// How long after sending you can still edit a message. Kept short so editing is
// "fix a typo", not "silently rewrite history hours later".
export const EDIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

// You can edit only your own, successfully-sent, text messages, and only within the
// edit window. Photos/videos, removed tombstones, system notices, still-sending or
// failed messages, and other people's messages are not editable.
export function canEditMessage(message: Message, now: number): boolean {
  if (!message.mine) return false;
  if (message.system) return false;
  if (message.image || message.video) return false;
  if (message.status !== 'sent') return false;
  return now - message.ts <= EDIT_WINDOW_MS;
}
