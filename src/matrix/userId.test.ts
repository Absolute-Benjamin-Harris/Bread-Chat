import { normalizeUsername, parseInvites, serverNameFromUserId, toUserId } from './userId';

describe('normalizeUsername', () => {
  it('trims surrounding whitespace', () => {
    expect(normalizeUsername('  Sam ')).toBe('Sam');
    expect(normalizeUsername('sam\n')).toBe('sam');
  });
  it('preserves case so usernames with capitals work', () => {
    expect(normalizeUsername('HARRIS')).toBe('HARRIS');
    expect(normalizeUsername('@Sam:Example')).toBe('@Sam:Example');
  });
});

describe('serverNameFromUserId', () => {
  it('extracts the server name', () => {
    expect(serverNameFromUserId('@sam:example.com')).toBe('example.com');
  });
  it('handles server names with ports/colons', () => {
    expect(serverNameFromUserId('@a:example.com:8448')).toBe('example.com:8448');
  });
});

describe('toUserId', () => {
  it('appends the server to a bare localpart', () => {
    expect(toUserId('sarah', 'example.com')).toBe('@sarah:example.com');
  });
  it('passes through an already-full MXID', () => {
    expect(toUserId('@bob:other.org', 'example.com')).toBe('@bob:other.org');
  });
  it('trims whitespace and a stray leading @', () => {
    expect(toUserId('  sarah ', 'example.com')).toBe('@sarah:example.com');
  });
  it('returns empty for blank input', () => {
    expect(toUserId('   ', 'example.com')).toBe('');
  });
});

describe('parseInvites', () => {
  it('splits on commas/spaces and builds MXIDs', () => {
    expect(parseInvites('sarah, @bob:other.org  travis', 'example.com')).toEqual([
      '@sarah:example.com',
      '@bob:other.org',
      '@travis:example.com',
    ]);
  });
  it('dedupes and drops empties', () => {
    expect(parseInvites('sarah, sarah, ,', 'example.com')).toEqual(['@sarah:example.com']);
  });
  it('returns [] for empty input', () => {
    expect(parseInvites('', 'example.com')).toEqual([]);
  });
});
