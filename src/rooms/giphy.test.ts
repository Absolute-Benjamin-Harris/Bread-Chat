import { giphyApiKey, parseGifs, searchUrl, trendingUrl } from './giphy';

describe('giphyApiKey', () => {
  const original = process.env.EXPO_PUBLIC_GIPHY_API_KEY;
  afterEach(() => {
    if (original === undefined) delete process.env.EXPO_PUBLIC_GIPHY_API_KEY;
    else process.env.EXPO_PUBLIC_GIPHY_API_KEY = original;
  });

  it('returns the key when set', () => {
    process.env.EXPO_PUBLIC_GIPHY_API_KEY = 'abc123';
    expect(giphyApiKey()).toBe('abc123');
  });

  it('returns null when unset or empty', () => {
    delete process.env.EXPO_PUBLIC_GIPHY_API_KEY;
    expect(giphyApiKey()).toBeNull();
    process.env.EXPO_PUBLIC_GIPHY_API_KEY = '';
    expect(giphyApiKey()).toBeNull();
  });
});

describe('endpoint URLs', () => {
  it('builds a trending URL with paging + safety params', () => {
    const url = trendingUrl('KEY', { limit: 10, offset: 20 });
    expect(url).toContain('https://api.giphy.com/v1/gifs/trending?');
    expect(url).toContain('api_key=KEY');
    expect(url).toContain('limit=10');
    expect(url).toContain('offset=20');
    expect(url).toContain('rating=pg-13');
    expect(url).toContain('bundle=messaging_non_clips');
  });

  it('defaults paging when omitted', () => {
    const url = trendingUrl('KEY');
    expect(url).toContain('limit=24');
    expect(url).toContain('offset=0');
  });

  it('builds a search URL and encodes the query', () => {
    const url = searchUrl('KEY', 'happy dog', { offset: 24 });
    expect(url).toContain('https://api.giphy.com/v1/gifs/search?');
    expect(url).toContain('q=happy%20dog');
    expect(url).toContain('offset=24');
  });
});

describe('parseGifs', () => {
  const item = (over: Record<string, unknown> = {}) => ({
    id: 'gif1',
    title: 'A happy dog',
    images: {
      fixed_width: { url: 'https://cdn/fixed_width.gif', width: '200', height: '150' },
      downsized: { url: 'https://cdn/downsized.gif', width: '480', height: '360' },
      original: { url: 'https://cdn/original.gif', width: '800', height: '600' },
    },
    ...over,
  });

  it('maps preview to fixed_width and send to downsized', () => {
    const [gif] = parseGifs({ data: [item()] });
    expect(gif).toEqual({
      id: 'gif1',
      title: 'A happy dog',
      previewUrl: 'https://cdn/fixed_width.gif',
      previewWidth: 200,
      previewHeight: 150,
      sendUrl: 'https://cdn/downsized.gif',
      sendWidth: 480,
      sendHeight: 360,
    });
  });

  it('falls back to fixed_width for send when downsized is missing', () => {
    const [gif] = parseGifs({ data: [item({ images: {
      fixed_width: { url: 'https://cdn/fw.gif', width: '200', height: '150' },
    } })] });
    expect(gif.sendUrl).toBe('https://cdn/fw.gif');
  });

  it('skips entries with no usable renditions or no id', () => {
    const gifs = parseGifs({ data: [
      item(),
      { id: 'noimg', title: 'x', images: {} },
      { title: 'no id', images: { fixed_width: { url: 'u', width: '1', height: '1' } } },
    ] });
    expect(gifs.map((g) => g.id)).toEqual(['gif1']);
  });

  it('defaults a blank title to "GIF"', () => {
    const [gif] = parseGifs({ data: [item({ title: '' })] });
    expect(gif.title).toBe('GIF');
  });

  it('returns [] for malformed payloads', () => {
    expect(parseGifs(null)).toEqual([]);
    expect(parseGifs({})).toEqual([]);
    expect(parseGifs({ data: 'nope' })).toEqual([]);
  });
});
