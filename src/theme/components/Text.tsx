import React from 'react';
import { Text as RNText, useWindowDimensions, type TextProps } from 'react-native';
import { colors } from '../colors';
import { type TypeVariant } from '../typography';
import { scaleTypography } from '../typeScale';

// Themed text. Pick a type-scale `variant`; defaults to body + primary colour. The
// variant is scaled by the OS font-size setting (Dynamic Type) — fontSize AND lineHeight
// together — so larger accessibility sizes enlarge Bread Chat's text without clipping.
// We scale explicitly and disable RN's implicit `allowFontScaling` to avoid double-scaling.
export function Text({
  variant = 'body',
  color,
  style,
  ...props
}: TextProps & { variant?: TypeVariant; color?: string }) {
  const { fontScale } = useWindowDimensions();
  return (
    <RNText
      allowFontScaling={false}
      {...props}
      style={[scaleTypography(variant, fontScale), { color: color ?? colors.text.primary }, style]}
    />
  );
}
