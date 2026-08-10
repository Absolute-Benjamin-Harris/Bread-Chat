import {
  assetMatchesTab,
  isGifFilename,
  snapHeight,
  toggleSelection,
} from './photoTrayState';

describe('isGifFilename', () => {
  it('detects a .gif extension case-insensitively', () => {
    expect(isGifFilename('reaction.gif')).toBe(true);
    expect(isGifFilename('REACTION.GIF')).toBe(true);
    expect(isGifFilename('  spaced.Gif  ')).toBe(true);
  });

  it('is false for non-gifs, missing names, and "gif" elsewhere', () => {
    expect(isGifFilename('photo.jpg')).toBe(false);
    expect(isGifFilename('clip.mov')).toBe(false);
    expect(isGifFilename('gif.png')).toBe(false); // "gif" in the stem, not the ext
    expect(isGifFilename(undefined)).toBe(false);
    expect(isGifFilename(null)).toBe(false);
    expect(isGifFilename('')).toBe(false);
  });
});

describe('assetMatchesTab', () => {
  const photo = { isVideo: false, isGif: false };
  const gif = { isVideo: false, isGif: true };
  const video = { isVideo: true, isGif: false };

  it('all shows everything', () => {
    expect(assetMatchesTab('all', photo)).toBe(true);
    expect(assetMatchesTab('all', gif)).toBe(true);
    expect(assetMatchesTab('all', video)).toBe(true);
  });

  it('photos excludes gifs and videos', () => {
    expect(assetMatchesTab('photos', photo)).toBe(true);
    expect(assetMatchesTab('photos', gif)).toBe(false);
    expect(assetMatchesTab('photos', video)).toBe(false);
  });

  it('gifs shows only gifs; videos shows only videos', () => {
    expect(assetMatchesTab('gifs', gif)).toBe(true);
    expect(assetMatchesTab('gifs', photo)).toBe(false);
    expect(assetMatchesTab('videos', video)).toBe(true);
    expect(assetMatchesTab('videos', gif)).toBe(false);
  });
});

describe('toggleSelection', () => {
  it('appends new ids in tap order', () => {
    expect(toggleSelection(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleSelection(['a', 'b'], 'c')).toEqual(['a', 'b', 'c']);
  });

  it('removes an already-selected id', () => {
    expect(toggleSelection(['a', 'b', 'c'], 'b')).toEqual(['a', 'c']);
  });

  it('never duplicates and does not mutate the input', () => {
    const input = ['a', 'b'];
    const out = toggleSelection(input, 'a'); // toggles off
    expect(out).toEqual(['b']);
    expect(toggleSelection(['a'], 'a')).toEqual([]);
    expect(input).toEqual(['a', 'b']); // unchanged
  });
});

describe('snapHeight', () => {
  const bounds = { peek: 300, full: 600, closeBelow: 150 };

  it('snaps to the nearer of peek / full when barely moving', () => {
    expect(snapHeight({ height: 320, velocity: 0 }, bounds)).toBe('peek');
    expect(snapHeight({ height: 500, velocity: 0 }, bounds)).toBe('full');
  });

  it('closes when dragged below closeBelow with no fling', () => {
    expect(snapHeight({ height: 120, velocity: 0 }, bounds)).toBe('closed');
  });

  it('expands to full on an upward fling regardless of height', () => {
    expect(snapHeight({ height: 310, velocity: -1.2 }, bounds)).toBe('full');
  });

  it('collapses to peek on a downward fling from above peek', () => {
    expect(snapHeight({ height: 560, velocity: 1.2 }, bounds)).toBe('peek');
  });

  it('closes on a downward fling at or below peek', () => {
    expect(snapHeight({ height: 300, velocity: 1.2 }, bounds)).toBe('closed');
    expect(snapHeight({ height: 220, velocity: 0.8 }, bounds)).toBe('closed');
  });
});
