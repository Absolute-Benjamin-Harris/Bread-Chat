// Pure logic for driving Matrix's User-Interactive Auth (UIA) during token-gated
// registration. Shared by the WebView host (which talks to the server) and unit
// tested here so the fiddly flow handling isn't buried in the bundle.
//
// Flow: POST /register with no auth -> 401 with { session, flows, completed }.
// We resubmit an `auth` dict for the next stage until registration completes.
// Token-gated servers require the registration_token stage, often followed by dummy.

export interface UiaData {
  session?: string;
  flows?: { stages: string[] }[];
  completed?: string[];
}

export type AuthDict =
  | { type: string; token: string; session?: string } // registration_token (stable or unstable)
  | { type: 'm.login.dummy'; session?: string };

// Stable + historical unstable identifier for the registration-token stage.
const TOKEN_STAGES = ['m.login.registration_token', 'org.matrix.msc3231.login.registration_token'];

function isTokenStage(stage: string): boolean {
  return TOKEN_STAGES.includes(stage);
}

function isSupported(stage: string): boolean {
  return isTokenStage(stage) || stage === 'm.login.dummy';
}

/**
 * Given the server's UIA challenge and the registration token, return the next
 * `auth` dict to submit, or null if we're done / the flow needs something we
 * don't support.
 */
export function nextRegistrationAuth(uia: UiaData, token: string): AuthDict | null {
  const completed = uia.completed ?? [];

  // Pick a flow whose every stage we can satisfy (token [+ dummy]).
  const flow = (uia.flows ?? []).find((f) => f.stages.every(isSupported));
  if (!flow) return null;

  const nextStage = flow.stages.find((s) => !completed.includes(s));
  if (!nextStage) return null; // all stages done

  if (isTokenStage(nextStage)) {
    return { type: nextStage, token, session: uia.session };
  }
  if (nextStage === 'm.login.dummy') {
    return { type: 'm.login.dummy', session: uia.session };
  }
  return null;
}

/** Fallback message when the server rejects the token without saying why. */
export const INVALID_TOKEN_MESSAGE = 'That invite code is invalid or has already been used.';

/**
 * Turn a NON-UIA registration failure (i.e. not a 401 challenge we can advance)
 * into a user-facing message. Prefers the server's own errcode/error so we stop
 * mislabelling every 400/403 as a bad token — a taken username, disallowed name,
 * or password-policy failure now surface truthfully. Pure + unit-tested.
 */
export function registrationErrorMessage(
  status: number | undefined,
  data: { errcode?: string; error?: string } | undefined,
  tokenSubmitted: boolean,
): string {
  const errcode = data?.errcode;
  const serverMsg = typeof data?.error === 'string' && data.error.trim() ? data.error.trim() : null;

  if (errcode === 'M_USER_IN_USE') return 'That username is already taken — pick another.';
  if (errcode === 'M_INVALID_USERNAME') return serverMsg ?? 'That username isn’t allowed.';
  if (errcode === 'M_EXCLUSIVE') return 'That username is reserved on this server.';
  if (errcode === 'M_WEAK_PASSWORD') return serverMsg ?? 'That password is too weak.';
  // The token stage rejects with these; trust the server's wording if present.
  if (errcode === 'M_UNAUTHORIZED' || errcode === 'M_FORBIDDEN') return serverMsg ?? INVALID_TOKEN_MESSAGE;
  // Any other server-provided reason beats a generic guess.
  if (serverMsg) return serverMsg;
  // Opaque 400/403 right after presenting the token most likely means the token.
  if (tokenSubmitted && (status === 400 || status === 403)) return INVALID_TOKEN_MESSAGE;
  return `Registration failed${status ? ` (HTTP ${status})` : ''}.`;
}

/**
 * After we've submitted the registration token, a fresh UIA challenge whose
 * `completed` list still does NOT include the token stage means the server
 * rejected the token (invalid / already used). Used to fail fast instead of
 * looping the UIA flow until a bridge timeout.
 */
export function registrationTokenRejected(uia: UiaData, tokenSubmitted: boolean): boolean {
  if (!tokenSubmitted) return false;
  const completed = uia.completed ?? [];
  const tokenDone = completed.some((s) => s.includes('registration_token'));
  return !tokenDone;
}
