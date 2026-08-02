// Local preference: the personal set of emoji offered in the long-press quick-react
// bar (the tapback row). Personal, not synced to Matrix — presentation only.
// Parsing + list edits are pure (unit tested); load/save wrap expo-secure-store,
// mirroring profilePrefs.

import * as SecureStore from 'expo-secure-store';

// Bread leads. Capped so the bar (emoji + pencil + "+") still fits the narrowest
// supported iPhone.
export const DEFAULT_QUICK_REACTIONS = ['🍞', '❤️', '😆', '😮', '😢', '👍'];
export const MAX_QUICK_REACTIONS = 6;

const KEY = 'breadchat.quickReactions.v1';

/** Validate/parse a stored string into a quick-react list (pure — unit tested).
 *  Dedupes, trims, caps at MAX, and falls back to the default when empty/invalid. */
export function parseQuickReactions(raw: string | null): string[] {
  if (!raw) return [...DEFAULT_QUICK_REACTIONS];
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return [...DEFAULT_QUICK_REACTIONS];
  }
  if (!Array.isArray(v)) return [...DEFAULT_QUICK_REACTIONS];
  const list: string[] = [];
  for (const e of v) {
    if (typeof e !== 'string') continue;
    const t = e.trim();
    if (t && !list.includes(t)) list.push(t);
    if (list.length >= MAX_QUICK_REACTIONS) break;
  }
  return list.length ? list : [...DEFAULT_QUICK_REACTIONS];
}

/** Add `emoji` to the list, or remove it if already present. Adds are ignored once
 *  the list is full (pure — unit tested). */
export function toggleQuickReaction(
  list: string[],
  emoji: string,
  max = MAX_QUICK_REACTIONS,
): string[] {
  if (list.includes(emoji)) return list.filter((e) => e !== emoji);
  if (list.length >= max) return list;
  return [...list, emoji];
}

export async function loadQuickReactions(): Promise<string[]> {
  return parseQuickReactions(await SecureStore.getItemAsync(KEY));
}

export async function saveQuickReactions(list: string[]): Promise<void> {
  await SecureStore.setItemAsync(KEY, JSON.stringify(list));
}
