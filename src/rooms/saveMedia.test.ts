import { base64FromDataUri } from './saveMedia';

describe('base64FromDataUri', () => {
  it('splits a jpeg data URI', () => {
    expect(base64FromDataUri('data:image/jpeg;base64,AAAB')).toEqual({ base64: 'AAAB', ext: 'jpeg' });
  });

  it('derives png / heic extensions from the mime type', () => {
    expect(base64FromDataUri('data:image/png;base64,zzzz').ext).toBe('png');
    expect(base64FromDataUri('data:image/heic;base64,zzzz').ext).toBe('heic');
  });

  it('strips the +suffix for structured types (svg+xml → svg)', () => {
    expect(base64FromDataUri('data:image/svg+xml;base64,zzzz').ext).toBe('svg');
  });

  it('throws on a non-base64 or non-data URI', () => {
    expect(() => base64FromDataUri('https://example.com/a.jpg')).toThrow();
    expect(() => base64FromDataUri('data:image/png,notbase64')).toThrow();
  });
});
