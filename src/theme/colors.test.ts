import {
  chatBackgroundImageRef,
  chatBgGradients,
  chatGradients,
  chatGradientStops,
  chatThemeGroups,
  chatThemes,
  CHAT_GRADIENT_PREFIX,
  DEFAULT_CHAT_THEME,
  parseChatBackground,
  resolveChatAccent,
} from './colors';

describe('chat themes', () => {
  it('defaults to blue (the first Classic swatch)', () => {
    expect(DEFAULT_CHAT_THEME).toBe('#2563EB');
    expect(chatThemeGroups[0].colors[0]).toBe(DEFAULT_CHAT_THEME);
  });

  it('flattens every group into chatThemes, default first', () => {
    expect(chatThemes[0]).toBe(DEFAULT_CHAT_THEME);
    const total = chatThemeGroups.reduce((n, g) => n + g.colors.length, 0);
    expect(chatThemes).toHaveLength(total);
  });
});

describe('chatGradientStops', () => {
  it('returns the stops for a known gradient token', () => {
    expect(chatGradientStops(`${CHAT_GRADIENT_PREFIX}ocean`)).toEqual(
      chatGradients.find((g) => g.id === 'ocean')!.stops,
    );
  });

  it('returns null for solid colours and unknown gradients', () => {
    expect(chatGradientStops('#2563EB')).toBeNull();
    expect(chatGradientStops(`${CHAT_GRADIENT_PREFIX}nope`)).toBeNull();
    expect(chatGradientStops('')).toBeNull();
  });
});

describe('resolveChatAccent', () => {
  it('passes a solid colour through', () => {
    expect(resolveChatAccent('#2563EB')).toBe('#2563EB');
  });

  it('falls back to the default for an empty value', () => {
    expect(resolveChatAccent('')).toBe(DEFAULT_CHAT_THEME);
  });

  it('resolves a gradient to its middle stop', () => {
    const ocean = chatGradients.find((g) => g.id === 'ocean')!;
    expect(resolveChatAccent(`${CHAT_GRADIENT_PREFIX}ocean`)).toBe(ocean.stops[1]);
  });
});

describe('parseChatBackground', () => {
  it('treats empty / "default" / junk as the default', () => {
    expect(parseChatBackground('')).toEqual({ kind: 'default' });
    expect(parseChatBackground('default')).toEqual({ kind: 'default' });
    expect(parseChatBackground('garbage')).toEqual({ kind: 'default' });
  });

  it('decodes a solid tint', () => {
    expect(parseChatBackground('tint:#141A24')).toEqual({ kind: 'tint', color: '#141A24' });
  });

  it('decodes a known pattern and rejects an unknown one', () => {
    expect(parseChatBackground('pattern:waves')).toEqual({ kind: 'pattern', id: 'waves' });
    expect(parseChatBackground('pattern:halftone')).toEqual({ kind: 'pattern', id: 'halftone' });
    expect(parseChatBackground('pattern:nope')).toEqual({ kind: 'default' });
  });

  it('decodes pure white/black solid tints', () => {
    expect(parseChatBackground('tint:#FFFFFF')).toEqual({ kind: 'tint', color: '#FFFFFF' });
    expect(parseChatBackground('tint:#000000')).toEqual({ kind: 'tint', color: '#000000' });
  });

  it('decodes a known gradient backdrop to its stops and rejects an unknown one', () => {
    const dusk = chatBgGradients.find((g) => g.id === 'dusk')!;
    expect(parseChatBackground('bggrad:dusk')).toEqual({ kind: 'gradient', stops: dusk.stops });
    expect(parseChatBackground('bggrad:nope')).toEqual({ kind: 'default' });
  });

  it('decodes an image ref (mxc or local uri), empty ref falls back to default', () => {
    expect(parseChatBackground('image:mxc://s/abc')).toEqual({ kind: 'image', ref: 'mxc://s/abc' });
    expect(parseChatBackground('image:file:///tmp/x.jpg')).toEqual({ kind: 'image', ref: 'file:///tmp/x.jpg' });
    expect(parseChatBackground('image:')).toEqual({ kind: 'default' });
  });
});

describe('chatBackgroundImageRef', () => {
  it('returns the ref for an image background, else null', () => {
    expect(chatBackgroundImageRef('image:mxc://s/abc')).toBe('mxc://s/abc');
    expect(chatBackgroundImageRef('tint:#000000')).toBeNull();
    expect(chatBackgroundImageRef('')).toBeNull();
  });
});
