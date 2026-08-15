import { parseSharedContent, hasSendableContent } from './shareIntent';

describe('parseSharedContent', () => {
  it('reads shared text', () => {
    expect(parseSharedContent({ text: 'hello' })).toEqual({ text: 'hello', images: [], files: [] });
  });

  it('reads a shared URL as text', () => {
    expect(parseSharedContent({ text: 'https://example.com' })).toEqual({
      text: 'https://example.com',
      images: [],
      files: [],
    });
  });

  it('reads shared images', () => {
    expect(parseSharedContent({ images: ['file:///a.jpg', 'file:///b.jpg'] })).toEqual({
      text: '',
      images: ['file:///a.jpg', 'file:///b.jpg'],
      files: [],
    });
  });

  it('reads shared files with name + mimetype, defaulting missing fields', () => {
    expect(
      parseSharedContent({
        files: [
          { uri: 'file:///doc.pdf', name: 'doc.pdf', mimetype: 'application/pdf' },
          { uri: 'file:///x.bin' }, // missing name/mimetype → defaults
          { name: 'no-uri' }, // no uri → dropped
          { uri: 'file:///doc.pdf', name: 'dup' }, // duplicate uri → dropped
        ],
      }),
    ).toEqual({
      text: '',
      images: [],
      files: [
        { uri: 'file:///doc.pdf', name: 'doc.pdf', mimetype: 'application/pdf' },
        { uri: 'file:///x.bin', name: 'file', mimetype: 'application/octet-stream' },
      ],
    });
  });

  it('reads text + images + files together', () => {
    expect(
      parseSharedContent({ text: ' hi ', images: ['file:///a.jpg'], files: [{ uri: 'file:///d.pdf', name: 'd.pdf' }] }),
    ).toEqual({
      text: 'hi',
      images: ['file:///a.jpg'],
      files: [{ uri: 'file:///d.pdf', name: 'd.pdf', mimetype: 'application/octet-stream' }],
    });
  });

  it('returns null when there is nothing shareable', () => {
    expect(parseSharedContent({ text: '   ', images: [], files: [] })).toBeNull();
    expect(parseSharedContent({})).toBeNull();
    expect(parseSharedContent(null)).toBeNull();
    expect(parseSharedContent('nope')).toBeNull();
  });
});

describe('hasSendableContent', () => {
  const empty = { text: '', images: [], files: [] };

  it('true when a shared item exists (text, image, or file)', () => {
    expect(hasSendableContent({ ...empty, text: 'hi' }, '')).toBe(true);
    expect(hasSendableContent({ ...empty, images: ['file:///a.jpg'] }, '')).toBe(true);
    expect(hasSendableContent({ ...empty, files: [{ uri: 'file:///d', name: 'd', mimetype: 'x' }] }, '')).toBe(true);
  });

  it('true when the user typed a message even with no shared item', () => {
    expect(hasSendableContent(null, 'typed')).toBe(true);
    expect(hasSendableContent(empty, 'typed')).toBe(true);
  });

  it('false when nothing shared and nothing typed', () => {
    expect(hasSendableContent(null, '   ')).toBe(false);
    expect(hasSendableContent(empty, '')).toBe(false);
  });
});
