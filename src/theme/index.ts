// Single entry point for the design system. Import tokens + primitives from here.
export {
  colors,
  palette,
  chatThemes,
  chatThemeGroups,
  chatGradients,
  chatGradientStops,
  resolveChatAccent,
  CHAT_GRADIENT_PREFIX,
  DEFAULT_CHAT_THEME,
  brandGradient,
  chatBackgroundTints,
  chatBackgroundBrights,
  chatBackgroundPatterns,
  chatBgGradients,
  parseChatBackground,
  chatBackgroundImageRef,
  CHAT_BG_TINT_PREFIX,
  CHAT_BG_PATTERN_PREFIX,
  CHAT_BG_GRADIENT_PREFIX,
  CHAT_BG_IMAGE_PREFIX,
  DEFAULT_CHAT_BACKGROUND,
  type ParsedChatBackground,
} from './colors';
export { typography, fonts, type TypeVariant } from './typography';
export {
  scaleTypography,
  scaleFont,
  clampFontScale,
  MIN_FONT_SCALE,
  MAX_FONT_SCALE,
} from './typeScale';
export { useFontScale } from './useFontScale';
export { spacing, radius, elevation } from './tokens';
export {
  withAlpha,
  messageStatusColor,
  lerpHex,
  sampleGradient,
  readableTextOn,
} from './helpers';

export { Text } from './components/Text';
export { Button } from './components/Button';
export { Icon } from './components/Icon';
export { Surface } from './components/Surface';
export { Badge } from './components/Badge';
export { Divider } from './components/Divider';
export { BottomNav, BOTTOM_NAV_SPACE } from './components/BottomNav';
export { NewChatButton } from './components/NewChatButton';
export { GradientGlowDisc } from './components/GradientGlowDisc';
export { GradientGlowButton } from './components/GradientGlowButton';
export { GradientSpinner } from './components/GradientSpinner';
export { LoadingState } from './components/LoadingState';
export { TextureBackground } from './components/TextureBackground';
export { ChatBackground } from './components/ChatBackground';
export { patternSource, PATTERN_SOURCES } from './backgroundAssets';

import { colors } from './colors';
import { typography } from './typography';
import { spacing, radius, elevation } from './tokens';

// Aggregated theme for convenience.
export const theme = { colors, typography, spacing, radius, elevation } as const;
