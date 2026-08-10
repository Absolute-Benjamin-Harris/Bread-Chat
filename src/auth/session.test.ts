// expo-secure-store is a native module; mock it so importing session.ts is safe
// in the Node test env. We only unit-test the pure parseSession logic here.
jest.mock('expo-secure-store', () => ({
  setItemAsync: jest.fn(),
  getItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

import { parseSession } from './session';

const valid = {
  baseUrl: 'https://hs.example.com',
  userId: '@sam:hs.example.com',
  deviceId: 'ABCDEF',
  accessToken: 'secret_token',
};

describe('parseSession', () => {
  it('parses a valid stored session', () => {
    expect(parseSession(JSON.stringify(valid))).toEqual(valid);
  });

  it('returns null for null/empty input', () => {
    expect(parseSession(null)).toBeNull();
    expect(parseSession('')).toBeNull();
  });

  it('returns null for invalid JSON', () => {
    expect(parseSession('{not json')).toBeNull();
  });

  it('returns null when a required field is missing', () => {
    const { accessToken, ...missing } = valid;
    expect(parseSession(JSON.stringify(missing))).toBeNull();
  });

  it('returns null when a field has the wrong type', () => {
    expect(parseSession(JSON.stringify({ ...valid, accessToken: 123 }))).toBeNull();
  });

  it('ignores extra fields and returns only the known shape', () => {
    expect(parseSession(JSON.stringify({ ...valid, extra: 'x' }))).toEqual(valid);
  });

  it('keeps a refreshToken when present', () => {
    const withRefresh = { ...valid, refreshToken: 'r3fr3sh' };
    expect(parseSession(JSON.stringify(withRefresh))).toEqual(withRefresh);
  });

  it('omits refreshToken when absent or wrong type (still parses)', () => {
    expect(parseSession(JSON.stringify(valid))).toEqual(valid);
    expect(parseSession(JSON.stringify({ ...valid, refreshToken: 123 }))).toEqual(valid);
  });
});
