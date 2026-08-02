import { parseSharedContent, hasSendableContent } from './shareIntent';

describe('parseSharedContent', () => {
  it('reads shared text', () => {
    expect(parseSharedContent({ text: 'hello' })).toEqual({ text: 'hello', images: [] });
  });

  it('reads a shared URL as text', () => {
    expect(parseSharedContent({ text: 'https://example.com' })).toEqual({
      text: 'https://example.com',
      images: [],
    });
  });

  it('reads shared images', () => {
    expect(parseSharedContent({ images: ['file:///a.jpg', 'file:///b.jpg'] })).toEqual({
      text: '',
      images: ['file:///a.jpg', 'file:///b.jpg'],
    });
  });

  it('reads text + images together', () => {
    expect(parseSharedContent({ text: ' hi ', images: ['file:///a.jpg'] })).toEqual({
      text: 'hi',
      images: ['file:///a.jpg'],
    });
  });

  it('trims text and drops blank/duplicate image uris', () => {
    expect(
      parseSharedContent({ text: '  spaced  ', images: ['file:///a.jpg', '', 'file:///a.jpg', '  '] }),
    ).toEqual({ text: 'spaced', images: ['file:///a.jpg'] });
  });

  it('ignores non-string values', () => {
    expect(parseSharedContent({ text: 42, images: [1, 'file:///a.jpg', null] })).toEqual({
      text: '',
      images: ['file:///a.jpg'],
    });
  });

  it('returns null when there is nothing shareable', () => {
    expect(parseSharedContent({ text: '   ', images: [] })).toBeNull();
    expect(parseSharedContent({})).toBeNull();
    expect(parseSharedContent(null)).toBeNull();
    expect(parseSharedContent(undefined)).toBeNull();
    expect(parseSharedContent('nope')).toBeNull();
  });
});

describe('hasSendableContent', () => {
  const textOnly = { text: 'hi', images: [] };
  const imagesOnly = { text: '', images: ['file:///a.jpg'] };

  it('true when a shared item exists', () => {
    expect(hasSendableContent(textOnly, '')).toBe(true);
    expect(hasSendableContent(imagesOnly, '')).toBe(true);
  });

  it('true when the user typed a message even with no shared item', () => {
    expect(hasSendableContent(null, 'typed')).toBe(true);
    expect(hasSendableContent({ text: '', images: [] }, 'typed')).toBe(true);
  });

  it('false when nothing shared and nothing typed', () => {
    expect(hasSendableContent(null, '   ')).toBe(false);
    expect(hasSendableContent({ text: '', images: [] }, '')).toBe(false);
  });
});
