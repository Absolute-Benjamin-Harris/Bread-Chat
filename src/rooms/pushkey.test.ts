import { apnsPushkeyFromToken } from './pushkey';

// Independent base64 → hex decoder (no Buffer/atob) so we can prove the round-trip
// without pulling in Node types.
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function b64ToHex(b64: string): string {
  let bits = '';
  for (const ch of b64.replace(/=+$/, '')) bits += B64.indexOf(ch).toString(2).padStart(6, '0');
  let hex = '';
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    hex += parseInt(bits.slice(i, i + 8), 2).toString(16).padStart(2, '0');
  }
  return hex;
}

describe('apnsPushkeyFromToken', () => {
  it('converts a real 32-byte APNs hex token to the base64 Sygnal expects', () => {
    // The exact token/base64 pair that fixed BadDeviceToken on-device.
    const hex = 'c7639357d3758cda414a67f8605d5238a79247bba94e91626d836a2c9d037ad7';
    expect(apnsPushkeyFromToken(hex)).toBe('x2OTV9N1jNpBSmf4YF1SOKeSR7upTpFibYNqLJ0Detc=');
  });

  it('round-trips: base64-decoding the result recovers the original token bytes', () => {
    const hex = 'c7639357d3758cda414a67f8605d5238a79247bba94e91626d836a2c9d037ad7';
    expect(b64ToHex(apnsPushkeyFromToken(hex))).toBe(hex);
  });

  it('handles hex lengths that need base64 padding', () => {
    expect(apnsPushkeyFromToken('00')).toBe('AA=='); // 1 byte  -> 2 pad chars
    expect(apnsPushkeyFromToken('0000')).toBe('AAA='); // 2 bytes -> 1 pad char
    expect(apnsPushkeyFromToken('000000')).toBe('AAAA'); // 3 bytes -> no padding
  });

  it('round-trips arbitrary bytes', () => {
    const hex = 'deadbeef0102030405';
    expect(b64ToHex(apnsPushkeyFromToken(hex))).toBe(hex);
  });

  it('is case-insensitive on hex input', () => {
    expect(apnsPushkeyFromToken('ABCDEF')).toBe(apnsPushkeyFromToken('abcdef'));
  });

  it('leaves non-hex input unchanged (already base64 / FCM token)', () => {
    const alreadyB64 = 'x2OTV9N1jNpBSmf4YF1SOKeSR7upTpFibYNqLJ0Detc=';
    expect(apnsPushkeyFromToken(alreadyB64)).toBe(alreadyB64);
    expect(apnsPushkeyFromToken('fcm-token_with-dashes')).toBe('fcm-token_with-dashes');
  });

  it('leaves odd-length hex unchanged (not a valid byte string)', () => {
    expect(apnsPushkeyFromToken('abc')).toBe('abc');
  });
});

import { gatewayUrlForPlatform } from './pushkey';

describe('gatewayUrlForPlatform', () => {
  const IOS = 'https://sygnal.example/_matrix/push/v1/notify';
  const AND = 'https://fcm-fwd.example/_matrix/push/v1/notify';

  it('iOS always uses the shared (Sygnal) URL, ignoring the Android override', () => {
    expect(gatewayUrlForPlatform('ios', IOS, AND)).toBe(IOS);
    expect(gatewayUrlForPlatform('ios', IOS, undefined)).toBe(IOS);
  });

  it('Android prefers its own gateway when set (routes FCM away from Sygnal)', () => {
    expect(gatewayUrlForPlatform('android', IOS, AND)).toBe(AND);
  });

  it('Android falls back to the shared URL when no override (single-gateway setup)', () => {
    expect(gatewayUrlForPlatform('android', IOS, undefined)).toBe(IOS);
  });

  it('returns undefined when the relevant URL is unset (no pusher registered)', () => {
    expect(gatewayUrlForPlatform('ios', undefined, AND)).toBeUndefined();
    expect(gatewayUrlForPlatform('android', undefined, undefined)).toBeUndefined();
  });
});

import { pusherForToken, IOS_APP_ID, ANDROID_APP_ID } from './pushkey';

describe('pusherForToken', () => {
  it('maps an iOS token to the APNs pushkin app_id', () => {
    expect(pusherForToken('ios', 'c7639357')).toEqual({
      pushkey: 'c7639357',
      appId: IOS_APP_ID,
      platform: 'ios',
    });
  });

  it('maps an Android token to a DISTINCT FCM pushkin app_id', () => {
    expect(pusherForToken('android', 'fcm-token_abc')).toEqual({
      pushkey: 'fcm-token_abc',
      appId: ANDROID_APP_ID,
      platform: 'android',
    });
  });

  it('keeps the two app_ids distinct so Sygnal routes each to its own pushkin', () => {
    expect(IOS_APP_ID).not.toBe(ANDROID_APP_ID);
  });

  it('passes the pushkey through raw (native applies transport encoding)', () => {
    expect(pusherForToken('ios', 'RAW')?.pushkey).toBe('RAW');
    expect(pusherForToken('android', 'RAW')?.pushkey).toBe('RAW');
  });

  it('returns null for a token type we do not push through (e.g. web)', () => {
    expect(pusherForToken('web', 'x')).toBeNull();
  });
});
