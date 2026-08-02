import { snapHeight, toggleSelection } from './photoTrayState';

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
