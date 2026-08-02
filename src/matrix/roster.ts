// OPTIONAL pre-seed for the people picker. Normally you don't need this: the picker
// defaults to everyone the client already knows from sync (people in your rooms) and
// searches the server user-directory as you type. This list only helps surface someone
// you neither share a room with NOR can find via the directory — each localpart here is
// hydrated via getProfileInfo (a public lookup that works without a shared room).
//
// Leave it empty unless you have such a case. No build step — just edit the value.

/** Bare localparts (without the leading "@" or ":server") to always include. */
export const ROSTER_LOCALPARTS: string[] = [];
