import {
  classifyLink,
  extractFirstUrl,
  extractUrls,
  isOnlyUrl,
  oembedEndpoint,
  parseOpenGraph,
  providerLabel,
} from './linkPreview';

describe('extractFirstUrl', () => {
  it('finds a URL embedded in text', () => {
    expect(extractFirstUrl('look at https://youtu.be/abc123 nice')).toBe('https://youtu.be/abc123');
  });
  it('trims trailing sentence punctuation', () => {
    expect(extractFirstUrl('see https://example.com/a.')).toBe('https://example.com/a');
    expect(extractFirstUrl('(https://example.com/x)')).toBe('https://example.com/x');
  });
  it('returns null when there is no URL', () => {
    expect(extractFirstUrl('just some words')).toBeNull();
  });
  it('extractUrls returns them all in order', () => {
    expect(extractUrls('a https://one.com b http://two.com/x c')).toEqual([
      'https://one.com',
      'http://two.com/x',
    ]);
  });
});

describe('isOnlyUrl', () => {
  it('is true when the body is nothing but a URL', () => {
    expect(isOnlyUrl('https://youtu.be/abc123')).toBe(true);
    expect(isOnlyUrl('  https://example.com/x  ')).toBe(true); // surrounding whitespace only
  });
  it('is false when there is other text (anything introducing whitespace)', () => {
    expect(isOnlyUrl('look at https://youtu.be/abc123')).toBe(false);
    expect(isOnlyUrl('https://youtu.be/abc123 nice')).toBe(false);
    expect(isOnlyUrl('two https://a.com https://b.com')).toBe(false);
  });
  it('still treats a lone URL with trailing punctuation as link-only', () => {
    expect(isOnlyUrl('https://example.com.')).toBe(true);
  });
  it('is false when there is no URL', () => {
    expect(isOnlyUrl('just words')).toBe(false);
    expect(isOnlyUrl('')).toBe(false);
  });
});

describe('classifyLink — YouTube', () => {
  const cases = [
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ',
    'https://youtube.com/embed/dQw4w9WgXcQ',
    'https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=10s',
  ];
  it.each(cases)('parses the id + builds embed/thumbnail: %s', (url) => {
    const l = classifyLink(url);
    expect(l.provider).toBe('youtube');
    expect(l.id).toBe('dQw4w9WgXcQ');
    expect(l.isVideo).toBe(true);
    expect(l.embedUrl).toContain('/embed/dQw4w9WgXcQ');
    expect(l.staticThumbnail).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
    expect(l.aspect).toBeCloseTo(16 / 9);
  });
  it('marks shorts as portrait', () => {
    const l = classifyLink('https://www.youtube.com/shorts/abcDEF12345');
    expect(l.provider).toBe('youtube');
    expect(l.id).toBe('abcDEF12345');
    expect(l.aspect).toBeCloseTo(9 / 16);
  });
});

describe('classifyLink — TikTok', () => {
  it('parses a full video URL for inline play', () => {
    const l = classifyLink('https://www.tiktok.com/@user/video/7212345678901234567');
    expect(l.provider).toBe('tiktok');
    expect(l.id).toBe('7212345678901234567');
    expect(l.embedUrl).toBe('https://www.tiktok.com/embed/v2/7212345678901234567');
    expect(l.isVideo).toBe(true);
    expect(l.aspect).toBeCloseTo(9 / 16);
  });
  it('a short vm link has no id, so it opens externally', () => {
    const l = classifyLink('https://vm.tiktok.com/ZMabc123/');
    expect(l.provider).toBe('tiktok');
    expect(l.isVideo).toBe(false);
    expect(l.embedUrl).toBeUndefined();
  });
});

describe('classifyLink — Instagram', () => {
  it('parses a reel for inline play (portrait)', () => {
    const l = classifyLink('https://www.instagram.com/reel/CxYz-123_ab/');
    expect(l.provider).toBe('instagram');
    expect(l.id).toBe('CxYz-123_ab');
    expect(l.embedUrl).toBe('https://www.instagram.com/reel/CxYz-123_ab/embed');
    expect(l.isVideo).toBe(true);
    expect(l.aspect).toBeCloseTo(9 / 16);
  });
  it('parses a photo post as square', () => {
    const l = classifyLink('https://instagram.com/p/CxYz123/');
    expect(l.aspect).toBe(1);
    expect(l.embedUrl).toBe('https://www.instagram.com/p/CxYz123/embed');
  });
});

describe('classifyLink — reddit / maps / generic', () => {
  it('classifies reddit (card only)', () => {
    const l = classifyLink('https://www.reddit.com/r/aww/comments/abc/title/');
    expect(l.provider).toBe('reddit');
    expect(l.isVideo).toBe(false);
  });
  it('classifies google + apple maps', () => {
    expect(classifyLink('https://www.google.com/maps/place/Eiffel+Tower').provider).toBe('maps');
    expect(classifyLink('https://maps.app.goo.gl/abc123').provider).toBe('maps');
    expect(classifyLink('https://maps.apple.com/?q=Big+Ben').provider).toBe('maps');
  });
  it('a google non-maps URL is generic, not maps', () => {
    expect(classifyLink('https://www.google.com/search?q=cats').provider).toBe('generic');
  });
  it('falls back to generic', () => {
    const l = classifyLink('https://example.com/article/1');
    expect(l.provider).toBe('generic');
    expect(l.isVideo).toBe(false);
  });
});

describe('oembedEndpoint', () => {
  it('builds encoded endpoints for youtube + tiktok, null otherwise', () => {
    const yt = classifyLink('https://youtu.be/abc');
    expect(oembedEndpoint(yt)).toBe('https://www.youtube.com/oembed?format=json&url=https%3A%2F%2Fyoutu.be%2Fabc');
    const tt = classifyLink('https://www.tiktok.com/@u/video/123');
    expect(oembedEndpoint(tt)).toContain('tiktok.com/oembed?url=');
    expect(oembedEndpoint(classifyLink('https://example.com'))).toBeNull();
    expect(oembedEndpoint(classifyLink('https://reddit.com/r/x'))).toBeNull();
  });
});

describe('parseOpenGraph', () => {
  it('reads og tags, decoding entities', () => {
    const html = `
      <meta property="og:title" content="Cats &amp; Dogs" />
      <meta name="og:description" content="A great post">
      <meta content="https://cdn.example.com/i.jpg" property="og:image">
      <meta property="og:site_name" content="Example">
    `;
    expect(parseOpenGraph(html)).toEqual({
      title: 'Cats & Dogs',
      description: 'A great post',
      image: 'https://cdn.example.com/i.jpg',
      siteName: 'Example',
    });
  });
  it('falls back to the <title> element', () => {
    expect(parseOpenGraph('<title>Just a title</title>').title).toBe('Just a title');
  });
  it('falls back to twitter card tags', () => {
    const html = '<meta name="twitter:title" content="Tweet title"><meta name="twitter:image" content="x.jpg">';
    const meta = parseOpenGraph(html);
    expect(meta.title).toBe('Tweet title');
    expect(meta.image).toBe('x.jpg');
  });
});

describe('providerLabel', () => {
  it('names known providers and hosts for generic', () => {
    expect(providerLabel(classifyLink('https://youtu.be/x'))).toBe('YouTube');
    expect(providerLabel(classifyLink('https://www.reddit.com/r/x'))).toBe('Reddit');
    expect(providerLabel(classifyLink('https://blog.example.com/x'))).toBe('blog.example.com');
  });
});
