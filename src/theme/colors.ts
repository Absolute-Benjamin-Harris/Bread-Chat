// Canonical colour palette + semantic tokens for Bread Chat.
// Nothing in the app should hardcode a colour — read from `colors` (or the
// aggregated `theme`) instead. Raw hex lives here only.

export const palette = {
  // Backgrounds — dark charcoal, not pure black.
  bg0: '#121418', // app background
  bg1: '#181C22', // secondary surface
  bg2: '#20252D', // elevated cards
  divider: '#2A3038',
  black: '#000000', // pure black — the default chat wallpaper (OLED)

  // Text — warm greys, not pure white.
  textPrimary: '#F6F5F3',
  textSecondary: '#B6BDC8',
  textTertiary: '#808895',

  // Brand/UI accent. Historically "Bread Coral", later a soft purple; now blue — the
  // app's highlight colour. (Token keys keep the `coral` name to avoid a churny rename
  // across every call site — it's just the brand-accent slot.)
  coral: '#2563EB',
  coralHover: '#3B82F6',
  coralPressed: '#1D4ED8',
  disabled: '#555A64',

  // Secondary accents (use sparingly).
  sky: '#58B8FF',
  mint: '#53D9A3',
  honey: '#FFC857',
  peach: '#FF9E7A',
  lavender: '#9E8CFF',

  // Status.
  error: '#FF5C5C', // failed / destructive / error (warm red)

  // Soft pastel fills for decorative emoji avatars — light on the dark theme so
  // a colourful emoji reads clearly on top.
  pastelRose: '#F7C8D0',
  pastelPeach: '#F6C9A8',
  pastelButter: '#F7E2A0',
  pastelMint: '#BFE6C4',
  pastelSky: '#B7DEEC',
  pastelLavender: '#CFC6EF',
  pastelSage: '#D3E4A8',
  pastelBlush: '#EFC7D9',
} as const;

export const colors = {
  bg: {
    primary: palette.black, // pure black (OLED) — the app background, behind the dot-grid texture
    secondary: palette.bg1,
    elevated: palette.bg2,
    divider: palette.divider,
    scrim: 'rgba(0, 0, 0, 0.6)', // modal backdrop overlay
  },
  text: {
    primary: palette.textPrimary,
    secondary: palette.textSecondary,
    tertiary: palette.textTertiary,
    onAccent: palette.textPrimary, // light label, legible on the blue accent
  },
  accent: {
    coral: palette.coral,
    coralHover: palette.coralHover,
    coralPressed: palette.coralPressed,
    disabled: palette.disabled,
  },
  secondary: {
    sky: palette.sky,
    mint: palette.mint,
    honey: palette.honey,
    peach: palette.peach,
    lavender: palette.lavender,
  },
  // Semantic mappings (confirmed): encrypted/online/success = mint, unread = sky,
  // mention/reaction = peach, sending = secondary text, sent = tertiary text,
  // error/failed/destructive = warm red.
  semantic: {
    encrypted: palette.mint,
    online: palette.mint,
    success: palette.mint,
    unread: palette.sky,
    mention: palette.peach,
    sending: palette.textSecondary,
    sent: palette.textTertiary,
    error: palette.error,
    destructive: palette.error,
  },
  // Ordered pastel fills for emoji avatars — pick one deterministically per emoji.
  avatarPastels: [
    palette.pastelRose,
    palette.pastelPeach,
    palette.pastelButter,
    palette.pastelMint,
    palette.pastelSky,
    palette.pastelLavender,
    palette.pastelSage,
    palette.pastelBlush,
  ],
} as const;

// Per-chat accent colours (the "theme"). Bubbles no longer assume white text —
// each bubble picks a dark or light label for legibility (see `readableTextOn`),
// so light pastels and bright neons are fair game. Grouped into families for the
// picker; the chats list and app chrome stay coral — this only themes a chat's
// own view. Blue leads (the default).
export const chatThemeGroups = [
  {
    name: 'Classic',
    colors: [
      '#2563EB', // blue (default)
      '#4F46E5', // indigo
      '#0C4A6E', // deep ocean
      '#0E7490', // cyan
      '#0F766E', // teal
      '#166534', // green
      '#3F6212', // olive
      '#B45309', // bronze
      '#C2410C', // burnt orange
      '#7C2D12', // umber
      '#BE185D', // pink
      '#9D174D', // maroon
      '#7C3AED', // violet
      '#475569', // slate
    ],
  },
  {
    name: 'Pastel',
    colors: [
      '#A7C7E7', // powder blue
      '#AED9E0', // pale cyan
      '#B5EAD7', // mint
      '#C1E1C1', // sage
      '#C7CEEA', // periwinkle
      '#FFB7B2', // coral
      '#FCD5CE', // blush
      '#FFDAC1', // peach
      '#F3E5AB', // butter
      '#FFF1BA', // pale lemon
      '#E2B6E8', // lilac
      '#CDB4DB', // wisteria
      '#D5A6BD', // mauve
      '#F8C8DC', // blossom
    ],
  },
  {
    name: 'Vibrant',
    colors: [
      '#0EA5E9', // sky
      '#3B82F6', // blue
      '#06B6D4', // cyan
      '#22C55E', // green
      '#84CC16', // lime
      '#F59E0B', // amber
      '#FACC15', // yellow
      '#F97316', // orange
      '#EF4444', // red
      '#F43F5E', // rose
      '#EC4899', // pink
      '#A855F7', // purple
      '#8B5CF6', // violet
      '#14B8A6', // teal
    ],
  },
  {
    name: 'Neon',
    colors: [
      '#39FF14', // neon green
      '#CCFF00', // neon chartreuse
      '#00FF9F', // neon aqua-green
      '#00E5FF', // electric cyan
      '#08F7FE', // electric blue
      '#1F51FF', // neon blue
      '#FFF700', // neon yellow
      '#FF5F1F', // neon orange
      '#FF073A', // neon red
      '#FF10F0', // magenta
      '#FE019A', // neon fuchsia
      '#FF6EC7', // hot pink
      '#FE53BB', // neon rose
      '#BC13FE', // neon purple
    ],
  },
] as const;

// Flat list of every solid theme (default first) — kept for call sites that just
// want the swatches without their grouping.
export const chatThemes = chatThemeGroups.flatMap((g) => g.colors);

export const DEFAULT_CHAT_THEME = chatThemeGroups[0].colors[0]; // blue

// The brand gradient — a purple → blue sweep (violet → indigo → blue) used for the
// new-chat (Bread) button. Kept here with the other raw stops so nothing hardcodes it.
export const brandGradient = ['#7C3AED', '#4F46E5', '#2563EB'] as const;

// Gradient themes. A gradient doesn't paint one bubble — instead each message
// takes a slightly different SOLID shade sampled along the stops, so a run of
// messages fades through the gradient. Stored as `gradient:<id>`.
export const CHAT_GRADIENT_PREFIX = 'gradient:';

export const chatGradients = [
  { id: 'ocean', name: 'Ocean', stops: ['#0EA5E9', '#2563EB', '#4F46E5'] },
  { id: 'sunset', name: 'Sunset', stops: ['#F97316', '#EF4444', '#BE185D'] },
  { id: 'aurora', name: 'Aurora', stops: ['#22C55E', '#14B8A6', '#4F46E5'] },
  { id: 'candy', name: 'Candy', stops: ['#F8C8DC', '#E2B6E8', '#8B5CF6'] },
  { id: 'fire', name: 'Fire', stops: ['#F3E5AB', '#F59E0B', '#EF4444'] },
  { id: 'mint', name: 'Mint', stops: ['#B5EAD7', '#14B8A6', '#0E7490'] },
  { id: 'twilight', name: 'Twilight', stops: ['#7C3AED', '#BE185D', '#2563EB'] },
  // Brighter, more saturated blends — the vivid end of the range.
  { id: 'iris', name: 'Iris', stops: ['#3B82F6', '#6366F1', '#9333EA'] }, // blue → purple
  { id: 'bubblegum', name: 'Bubblegum', stops: ['#3B82F6', '#A855F7', '#EC4899'] }, // blue → pink
  { id: 'electric', name: 'Electric', stops: ['#22D3EE', '#3B82F6', '#8B5CF6'] }, // cyan → violet
  { id: 'flamingo', name: 'Flamingo', stops: ['#FB7185', '#EC4899', '#A855F7'] }, // pink → purple
  { id: 'tropic', name: 'Tropic', stops: ['#2DD4BF', '#22C55E', '#A3E635'] }, // teal → lime
  { id: 'grape', name: 'Grape', stops: ['#8B5CF6', '#C026D3', '#DB2777'] }, // violet → magenta
  { id: 'lagoon', name: 'Lagoon', stops: ['#06B6D4', '#3B82F6', '#2563EB'] }, // aqua → blue
] as const;

// If `value` names a gradient theme, return its ordered stops; otherwise null (a
// plain solid colour). Unknown gradient ids resolve to null so callers fall back.
export function chatGradientStops(value: string): readonly string[] | null {
  if (!value || !value.startsWith(CHAT_GRADIENT_PREFIX)) return null;
  const id = value.slice(CHAT_GRADIENT_PREFIX.length);
  return chatGradients.find((g) => g.id === id)?.stops ?? null;
}

// A single representative accent for a theme value — drives every non-bubble
// accent (icons, sender names, reply bars). For a gradient it's the middle stop.
export function resolveChatAccent(value: string): string {
  const stops = chatGradientStops(value);
  if (stops && stops.length > 0) return stops[Math.floor((stops.length - 1) / 2)];
  return value || DEFAULT_CHAT_THEME;
}

// ── Per-chat BACKGROUND (the wallpaper behind the messages) ──────────────────
// A separate synced field from the theme colour. Its stored string is one of:
//   ''                the DEFAULT — pure black (OLED)
//   'tint:#RRGGBB'    a solid dark-friendly fill
//   'pattern:<id>'    a tiled texture (dots/grid/diagonal/waves/cross)
//   'bggrad:<id>'     a soft full-screen gradient backdrop
//   'image:<ref>'     an uploaded photo — `ref` is an mxc:// (synced) or, only for
//                     the local preview before upload, a file:// uri
// Backgrounds sit BEHIND light text + opaque bubbles, so every option is dark.
export const CHAT_BG_TINT_PREFIX = 'tint:';
export const CHAT_BG_PATTERN_PREFIX = 'pattern:';
export const CHAT_BG_GRADIENT_PREFIX = 'bggrad:';
export const CHAT_BG_IMAGE_PREFIX = 'image:';
export const DEFAULT_CHAT_BACKGROUND = '';

// Neutral solid fills — pure white plus muted darks close to the app background.
// (Pure black is omitted here since it's the DEFAULT.) White/bright fills sit behind
// light system text, so they trade some legibility for looks — an intentional choice.
export const chatBackgroundTints = [
  '#FFFFFF', // pure white
  '#121418', // charcoal (app bg)
  '#0E1116', // near-black
  '#141A24', // navy slate
  '#101C18', // deep green
  '#1A1526', // deep violet
  '#201217', // wine
  '#12201F', // teal night
  '#1E1A12', // umber
] as const;

// Brighter, saturated solid fills for a bolder wallpaper.
export const chatBackgroundBrights = [
  '#2563EB', // blue
  '#0EA5E9', // sky
  '#22C55E', // green
  '#F59E0B', // amber
  '#EF4444', // red
  '#EC4899', // pink
  '#8B5CF6', // violet
  '#14B8A6', // teal
  '#F97316', // orange
] as const;

// Tiled textures — `id` maps to a PNG in assets/textures (resolved in ChatBackground).
export const chatBackgroundPatterns = [
  { id: 'dots', name: 'Dots' },
  { id: 'halftone', name: 'Halftone' },
  { id: 'grid', name: 'Grid' },
  { id: 'diagonal', name: 'Diagonal' },
  { id: 'waves', name: 'Waves' },
  { id: 'cross', name: 'Cross' },
] as const;

// Full-screen gradient backdrops — dark, low-key so they don't fight the content.
export const chatBgGradients = [
  { id: 'dusk', name: 'Dusk', stops: ['#1A1526', '#141A24', '#0E1116'] },
  { id: 'ember', name: 'Ember', stops: ['#201217', '#141013', '#0E1116'] },
  { id: 'forest', name: 'Forest', stops: ['#101C18', '#12201F', '#0E1116'] },
  { id: 'ocean', name: 'Ocean', stops: ['#0E1B2A', '#141A24', '#0E1116'] },
  { id: 'aurora', name: 'Aurora', stops: ['#0E2420', '#141A2E', '#1A1526'] },
] as const;

export type ParsedChatBackground =
  | { kind: 'default' }
  | { kind: 'tint'; color: string }
  | { kind: 'pattern'; id: string }
  | { kind: 'gradient'; stops: readonly string[] }
  | { kind: 'image'; ref: string };

// Decode a stored background string into a discriminated union the renderer +
// picker share. Anything unrecognised falls back to the default (dot-grid).
export function parseChatBackground(value: string): ParsedChatBackground {
  if (!value || value === 'default') return { kind: 'default' };
  if (value.startsWith(CHAT_BG_TINT_PREFIX)) {
    return { kind: 'tint', color: value.slice(CHAT_BG_TINT_PREFIX.length) };
  }
  if (value.startsWith(CHAT_BG_PATTERN_PREFIX)) {
    const id = value.slice(CHAT_BG_PATTERN_PREFIX.length);
    if (chatBackgroundPatterns.some((p) => p.id === id)) return { kind: 'pattern', id };
    return { kind: 'default' };
  }
  if (value.startsWith(CHAT_BG_GRADIENT_PREFIX)) {
    const id = value.slice(CHAT_BG_GRADIENT_PREFIX.length);
    const g = chatBgGradients.find((x) => x.id === id);
    return g ? { kind: 'gradient', stops: g.stops } : { kind: 'default' };
  }
  if (value.startsWith(CHAT_BG_IMAGE_PREFIX)) {
    const ref = value.slice(CHAT_BG_IMAGE_PREFIX.length);
    return ref ? { kind: 'image', ref } : { kind: 'default' };
  }
  return { kind: 'default' };
}

// The image reference (mxc:// or local uri) for an `image:` background, else null.
export function chatBackgroundImageRef(value: string): string | null {
  const bg = parseChatBackground(value);
  return bg.kind === 'image' ? bg.ref : null;
}
