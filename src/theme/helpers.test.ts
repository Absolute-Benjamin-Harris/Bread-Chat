import { withAlpha, messageStatusColor, lerpHex, sampleGradient, readableTextOn } from './helpers';
import { colors, palette } from './colors';

describe('withAlpha', () => {
  it('converts 6-digit hex (with or without #) to rgba', () => {
    expect(withAlpha('#FF7A59', 0.5)).toBe('rgba(255, 122, 89, 0.5)');
    expect(withAlpha('121418', 1)).toBe('rgba(18, 20, 24, 1)');
  });

  it('clamps alpha to [0,1]', () => {
    expect(withAlpha('#000000', -1)).toBe('rgba(0, 0, 0, 0)');
    expect(withAlpha('#000000', 5)).toBe('rgba(0, 0, 0, 1)');
  });

  it('returns unparseable input unchanged', () => {
    expect(withAlpha('rgb(1,2,3)', 0.5)).toBe('rgb(1,2,3)');
    expect(withAlpha('#abc', 0.5)).toBe('#abc'); // 3-digit not supported
  });
});

describe('messageStatusColor', () => {
  it('maps each send status to its semantic token', () => {
    expect(messageStatusColor('sending')).toBe(colors.semantic.sending);
    expect(messageStatusColor('sent')).toBe(colors.semantic.sent);
    expect(messageStatusColor('failed')).toBe(colors.semantic.error);
  });
});

describe('lerpHex', () => {
  it('returns each endpoint at t=0 and t=1', () => {
    expect(lerpHex('#000000', '#ffffff', 0)).toBe('#000000');
    expect(lerpHex('#000000', '#ffffff', 1)).toBe('#ffffff');
  });

  it('blends the midpoint', () => {
    expect(lerpHex('#000000', '#ffffff', 0.5)).toBe('#808080');
  });

  it('clamps t and passes through non-hex input', () => {
    expect(lerpHex('#000000', '#ffffff', 2)).toBe('#ffffff');
    expect(lerpHex('#000000', '#ffffff', -1)).toBe('#000000');
    expect(lerpHex('rgb(0,0,0)', '#ffffff', 0.5)).toBe('rgb(0,0,0)');
  });
});

describe('sampleGradient', () => {
  const stops = ['#000000', '#ff0000', '#ffffff'];

  it('hits the first and last stop at the extremes', () => {
    expect(sampleGradient(stops, 0)).toBe('#000000');
    expect(sampleGradient(stops, 1)).toBe('#ffffff');
  });

  it('lands on an interior stop', () => {
    expect(sampleGradient(stops, 0.5)).toBe('#ff0000');
  });

  it('interpolates within a segment', () => {
    // Quarter of the way = halfway through the first segment (black → red).
    expect(sampleGradient(stops, 0.25)).toBe('#800000');
  });

  it('handles single-stop lists', () => {
    expect(sampleGradient(['#123456'], 0.7)).toBe('#123456');
  });
});

describe('readableTextOn', () => {
  it('uses dark text on light backgrounds (pastels, neons)', () => {
    expect(readableTextOn('#F8C8DC')).toBe(palette.bg0);
    expect(readableTextOn('#FFF700')).toBe(palette.bg0);
  });

  it('uses light text on dark/saturated backgrounds', () => {
    expect(readableTextOn('#2563EB')).toBe(colors.text.primary);
    expect(readableTextOn('#166534')).toBe(colors.text.primary);
  });

  it('falls back to primary text on unparseable input', () => {
    expect(readableTextOn('nope')).toBe(colors.text.primary);
  });
});
