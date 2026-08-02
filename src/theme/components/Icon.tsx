import React from 'react';
import type { StyleProp, TextStyle } from 'react-native';
import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { colors } from '../colors';

type FeatherName = React.ComponentProps<typeof Feather>['name'];
type MaterialName = React.ComponentProps<typeof MaterialCommunityIcons>['name'];

// Filled (solid) equivalents for our Feather glyphs, drawn from MaterialCommunityIcons.
// Used when `filled` is set — e.g. the chat wants solid glyphs rather than outlines.
// Only enclosed-shape icons have a meaningful fill; line-only icons (chevrons, arrows,
// x, plus, …) are intentionally absent and fall back to the Feather outline.
const FILLED: Partial<Record<string, MaterialName>> = {
  play: 'play',
  pause: 'pause',
  camera: 'camera',
  mic: 'microphone',
  image: 'image',
  video: 'video',
  send: 'send',
  copy: 'content-copy',
  download: 'download',
  'trash-2': 'trash-can',
  'edit-3': 'pencil',
  'edit-2': 'pencil',
  'corner-up-left': 'reply',
};

// Vector icon — crisp and tintable, unlike emoji. Use this for UI glyphs (the
// themed `Text` forces Commissioner, which has no emoji/icon glyphs). Feather is
// the default set; pass set="material" for the handful of glyphs Feather lacks
// (e.g. a real pushpin), keeping a single icon primitive across the app. Pass
// `filled` for a solid variant (maps to MaterialCommunityIcons; falls back to the
// Feather outline for line-only glyphs with no filled form).
export function Icon({
  name,
  size = 18,
  color = colors.text.secondary,
  set = 'feather',
  filled = false,
  style,
}: {
  name: FeatherName | MaterialName;
  size?: number;
  color?: string;
  set?: 'feather' | 'material';
  filled?: boolean;
  // Optional text style pass-through — e.g. a textShadow for a glyph-shaped glow.
  style?: StyleProp<TextStyle>;
}) {
  if (set === 'material') {
    return <MaterialCommunityIcons name={name as MaterialName} size={size} color={color} style={style} />;
  }
  if (filled) {
    const solid = FILLED[name as string];
    if (solid) return <MaterialCommunityIcons name={solid} size={size} color={color} style={style} />;
  }
  return <Feather name={name as FeatherName} size={size} color={color} style={style} />;
}
