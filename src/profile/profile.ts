// Derives the basic profile fields shown on the Profile screen from the login
// Session. The app has no display-name-setting UI, so the MXID localpart is the
// effective identity — pure + unit-tested so the screen stays presentational.

import type { Session } from '../auth/session';
import { serverNameFromUserId } from '../matrix/userId';

export interface ProfileInfo {
  /** Full Matrix ID, e.g. @sam:example.com */
  userId: string;
  /** The localpart, e.g. "sam" (without the leading @). */
  localpart: string;
  /** Human-friendly name derived from the localpart, e.g. "Sam". */
  displayName: string;
  /** Server name portion of the MXID, e.g. example.com */
  serverName: string;
  /** Homeserver base URL the session is connected to. */
  homeserverUrl: string;
  /** This device's ID. */
  deviceId: string;
  /** Single uppercase initial for the avatar, e.g. "H". */
  initial: string;
}

/** The localpart of an MXID: the part between "@" and ":". */
export function localpartFromUserId(userId: string): string {
  const withoutAt = userId.startsWith('@') ? userId.slice(1) : userId;
  const idx = withoutAt.indexOf(':');
  return idx >= 0 ? withoutAt.slice(0, idx) : withoutAt;
}

/**
 * Display name for a localpart. Usernames are no longer forced lowercase at signup, so
 * we show the localpart's real casing verbatim ("sam" -> "sam", "McKay" -> "McKay")
 * rather than title-casing it, which would misrepresent the actual username.
 */
export function displayNameFromLocalpart(localpart: string): string {
  return localpart;
}

export function profileFromSession(session: Session): ProfileInfo {
  const localpart = localpartFromUserId(session.userId);
  const displayName = displayNameFromLocalpart(localpart);
  return {
    userId: session.userId,
    localpart,
    displayName,
    serverName: serverNameFromUserId(session.userId),
    homeserverUrl: session.baseUrl,
    deviceId: session.deviceId,
    initial: (displayName || session.userId || '?').charAt(0).toUpperCase(),
  };
}
