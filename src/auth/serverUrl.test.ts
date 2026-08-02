import { normalizeServerUrl } from './serverUrl';

describe('normalizeServerUrl', () => {
  it('adds https:// when no scheme is given', () => {
    expect(normalizeServerUrl('matrix.example.com')).toEqual({
      ok: true,
      url: 'https://matrix.example.com',
    });
  });

  it('keeps an explicit https scheme', () => {
    expect(normalizeServerUrl('https://matrix.example.com')).toEqual({
      ok: true,
      url: 'https://matrix.example.com',
    });
  });

  it('accepts the friend-group homeserver', () => {
    expect(normalizeServerUrl('https://homeserver.example.com')).toEqual({
      ok: true,
      url: 'https://homeserver.example.com',
    });
  });

  it('strips a trailing slash', () => {
    expect(normalizeServerUrl('https://matrix.example.com/')).toEqual({
      ok: true,
      url: 'https://matrix.example.com',
    });
  });

  it('preserves a non-default port', () => {
    expect(normalizeServerUrl('matrix.example.com:8448')).toEqual({
      ok: true,
      url: 'https://matrix.example.com:8448',
    });
  });

  it('allows http://localhost for local dev', () => {
    expect(normalizeServerUrl('http://localhost:8008')).toEqual({
      ok: true,
      url: 'http://localhost:8008',
    });
  });

  it('trims surrounding whitespace', () => {
    expect(normalizeServerUrl('  matrix.example.com  ')).toEqual({
      ok: true,
      url: 'https://matrix.example.com',
    });
  });

  it('rejects empty input', () => {
    const r = normalizeServerUrl('   ');
    expect(r.ok).toBe(false);
  });

  it('rejects a bare hostname with no dot', () => {
    const r = normalizeServerUrl('matrix');
    expect(r.ok).toBe(false);
  });

  it('rejects a non-http(s) scheme', () => {
    const r = normalizeServerUrl('ftp://matrix.example.com');
    expect(r.ok).toBe(false);
  });
});
