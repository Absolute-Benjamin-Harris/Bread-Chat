import { useWindowDimensions } from 'react-native';
import { clampFontScale } from './typeScale';

/**
 * The live OS font scale (Dynamic Type), clamped to our supported range. Use in
 * components that size text with raw StyleSheet values instead of the themed `Text`
 * variant, e.g. `fontSize: scaleFont(16, useFontScale())`.
 */
export function useFontScale(): number {
  return clampFontScale(useWindowDimensions().fontScale);
}
