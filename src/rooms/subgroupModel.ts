// Sub-groups: named clusters of members within a group chat (e.g. "Drivers"). They are
// SHARED — persisted in the room's `app.breadchat.subgroups` state event so everyone in
// the chat sees the same list (read via useRoom, written via the setSubgroups bridge
// call). This module is the pure, storage-free logic: the shape, immutable array
// helpers, and a defensive parser for the synced state (which any client could have
// written). Kept side-effect-free so it's unit-testable in Node.

export interface Subgroup {
  id: string;
  name: string;
  userIds: string[];
}

/** A short, collision-resistant id for a new sub-group. */
export function newSubgroupId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** Append a new sub-group (name trimmed). Returns a new array. */
export function addSubgroup(list: Subgroup[], name: string, userIds: string[]): Subgroup[] {
  return [...list, { id: newSubgroupId(), name: name.trim(), userIds: [...userIds] }];
}

/** Patch one sub-group's name and/or members by id. Returns a new array. */
export function editSubgroup(
  list: Subgroup[],
  id: string,
  patch: { name?: string; userIds?: string[] },
): Subgroup[] {
  return list.map((s) =>
    s.id === id
      ? {
          ...s,
          ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
          ...(patch.userIds ? { userIds: [...patch.userIds] } : {}),
        }
      : s,
  );
}

/** Remove a sub-group by id. Returns a new array. */
export function removeSubgroup(list: Subgroup[], id: string): Subgroup[] {
  return list.filter((s) => s.id !== id);
}

/**
 * Coerce whatever came back in the synced state into a clean Subgroup[] — dropping
 * malformed entries, trimming names, and keeping only string member ids. Defensive
 * because the array is written by other clients (and future/older app versions).
 */
export function parseSubgroups(value: unknown): Subgroup[] {
  if (!Array.isArray(value)) return [];
  const out: Subgroup[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const id = typeof r.id === 'string' ? r.id : '';
    if (!id) continue;
    const name = typeof r.name === 'string' ? r.name : '';
    const userIds = Array.isArray(r.userIds)
      ? r.userIds.filter((u): u is string => typeof u === 'string')
      : [];
    out.push({ id, name, userIds });
  }
  return out;
}
