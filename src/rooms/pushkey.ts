// APNs pushkey encoding.
//
// expo-notifications' getDevicePushTokenAsync() returns the iOS APNs device token as
// a HEX string. The Matrix push-gateway convention (what Element registers, what
// Sygnal expects) is the *base64-encoded raw token bytes*. Sygnal base64-DECODES the
// pushkey before handing the token to APNs — so a hex pushkey decodes to garbage bytes
// and APNs rejects the push with 400 BadDeviceToken (even though the token is valid).
//
// This converts hex → base64 so Sygnal recovers the real token. Input that isn't a
// plain hex string (already base64, or an FCM token) is returned unchanged. Kept
// dependency-free (no btoa/Buffer) so it behaves identically in the WebView host and
// under Jest/Node.

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

// The Matrix app_id a pusher registers under. Sygnal maps ONE app_id to ONE pushkin
// (an APNs pushkin OR an FCM pushkin), so iOS and Android must register under DISTINCT
// app_ids that the gateway routes to the right transport. These must match the
// `app_id`s configured on the Sygnal server.
export const IOS_APP_ID = 'chat.bread.app';
export const ANDROID_APP_ID = 'chat.bread.app.android';

export interface PusherRegistration {
  pushkey: string;
  appId: string;
  platform: 'ios' | 'android';
}

// Map an expo-notifications device push token to the pusher params for its transport:
// iOS -> APNs pushkin (the hex token; native base64-encodes it), Android -> FCM pushkin
// (the raw FCM registration token). `pushkey` stays the raw token — the native core
// applies the hex->base64 conversion for APNs and passes FCM tokens through unchanged.
// Returns null for a token type we don't register a server pusher for.
export function pusherForToken(type: string, data: string): PusherRegistration | null {
  if (type === 'ios') return { pushkey: data, appId: IOS_APP_ID, platform: 'ios' };
  if (type === 'android') return { pushkey: data, appId: ANDROID_APP_ID, platform: 'android' };
  return null;
}

export function apnsPushkeyFromToken(token: string): string {
  if (!/^[0-9a-fA-F]+$/.test(token) || token.length % 2 !== 0) return token;

  const bytes = (token.match(/.{2}/g) ?? []).map((b) => parseInt(b, 16));
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : undefined;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : undefined;
    out += B64[b0 >> 2];
    out += B64[((b0 & 0x03) << 4) | (b1 !== undefined ? b1 >> 4 : 0)];
    out += b1 !== undefined ? B64[((b1 & 0x0f) << 2) | (b2 !== undefined ? b2 >> 6 : 0)] : '=';
    out += b2 !== undefined ? B64[b2 & 0x3f] : '=';
  }
  return out;
}

// Which notify URL a platform's pusher registers against. Android may point at a
// SEPARATE gateway from iOS: on some homeservers Sygnal can deliver APNs fine but
// cannot reach FCM (Twisted TLS "ConnectionLost"), so Android is routed to a small
// standalone FCM forwarder instead. `androidUrl` falls back to the shared iOS/Sygnal
// URL when unset, so single-gateway deployments keep working unchanged.
export function gatewayUrlForPlatform(
  platform: 'ios' | 'android',
  iosUrl: string | undefined,
  androidUrl: string | undefined,
): string | undefined {
  return platform === 'android' ? androidUrl || iosUrl : iosUrl;
}
