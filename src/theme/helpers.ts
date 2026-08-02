// Pure colour/theme helpers. Unit-tested in Node.
import { colors, palette } from './colors';
import type { SendStatus } from '../rooms/sendStatus';

const SIX_HEX = /^#?([0-9a-fA-F]{6})$/;

function parseHex(hex: string): [number, number, number] | null {
  const m = SIX_HEX.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex(r: number, g: number, b: number): string {
  const h = (v: number) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

// Linearly blend two hex colours (`t` in [0,1]). Non-hex input falls back to `a`.
export function lerpHex(a: string, b: string, t: number): string {
  const ca = parseHex(a);
  const cb = parseHex(b);
  if (!ca || !cb) return a;
  const k = Math.max(0, Math.min(1, t));
  return toHex(
    ca[0] + (cb[0] - ca[0]) * k,
    ca[1] + (cb[1] - ca[1]) * k,
    ca[2] + (cb[2] - ca[2]) * k,
  );
}

// Sample a solid colour at position `t` (0..1) along an ordered list of gradient
// stops. Used to give each message a slightly different shade of a gradient theme.
export function sampleGradient(stops: readonly string[], t: number): string {
  if (stops.length === 0) return palette.coral;
  if (stops.length === 1) return stops[0];
  const k = Math.max(0, Math.min(1, t));
  const scaled = k * (stops.length - 1);
  const i = Math.min(Math.floor(scaled), stops.length - 2);
  return lerpHex(stops[i], stops[i + 1], scaled - i);
}

// Pick a dark or light label so text stays legible on `hex` (a themed bubble).
// Uses perceived luminance; light pastels/neons get dark text, dark accents white.
export function readableTextOn(hex: string): string {
  const rgb = parseHex(hex);
  if (!rgb) return colors.text.primary;
  const [r, g, b] = rgb;
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.6 ? palette.bg0 : colors.text.primary;
}

// Convert a 6-digit hex to an `rgba(...)` string with the given alpha. Used for
// soft elevation shadows, modal backdrops, and subtle gradients. Unparseable
// input is returned unchanged so callers can pass through non-hex colours safely.
export function withAlpha(hex: string, alpha: number): string {
  const m = SIX_HEX.exec(hex.trim());
  if (!m) return hex;
  const a = Math.max(0, Math.min(1, alpha));
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

// Colour for an outgoing message's send-status label.
export function messageStatusColor(status: SendStatus): string {
  switch (status) {
    case 'sending':
      return colors.semantic.sending;
    case 'failed':
      return colors.semantic.error;
    case 'sent':
    default:
      return colors.semantic.sent;
  }
}
