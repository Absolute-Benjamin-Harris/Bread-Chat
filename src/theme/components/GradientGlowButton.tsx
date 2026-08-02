import React from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { brandGradient, colors } from '../colors';
import { radius, spacing } from '../tokens';
import { Text } from './Text';

const GLOW_PURPLE = brandGradient[0];
const GLOW_BLUE = brandGradient[brandGradient.length - 1];

// How far the Android glow spreads beyond the pill (px). Android has no coloured blur
// shadow, so we stand in with a real SVG radial gradient (see below). Wide + strong so it
// reads as a glow even though a radial gets squished on a wide-short pill.
const GLOW_SPREAD = 52;

// The rectangular sibling of GradientGlowDisc: a pill filled with the brand
// purple → blue gradient and wrapped in the same twin-halo glow (purple biased
// top-left, blue bottom-right). Use it for the app's signature primary actions so
// they read as the same brand object as the new-chat FAB and selected nav tab.
export function GradientGlowButton({
  title,
  onPress,
  busy,
  disabled,
  testID,
  style,
}: {
  title: string;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
  testID?: string;
  style?: ViewStyle;
}) {
  const off = !!busy || !!disabled;
  const glow = { shadowOpacity: off ? 0 : 0.75, shadowRadius: 14 };
  const off3 = 3;
  const glowId = React.useId();
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={off}
      style={({ pressed }) => [styles.wrap, { opacity: pressed && !off ? 0.85 : 1 }, style]}
    >
      {/* Soft Android glow: a real radial gradient fading to transparent. Rendered in an
          absolutely-inset wrapper (pill + spread on every side) with a percentage-sized SVG,
          so it needs no onLayout measurement. iOS uses the coloured shadows below. */}
      {Platform.OS === 'android' && !off && (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: -GLOW_SPREAD,
            left: -GLOW_SPREAD,
            right: -GLOW_SPREAD,
            bottom: -GLOW_SPREAD,
          }}
        >
          <Svg width="100%" height="100%">
            <Defs>
              <RadialGradient id={glowId} cx="50%" cy="50%" r="50%">
                <Stop offset="0" stopColor={GLOW_PURPLE} stopOpacity={0.7} />
                <Stop offset="0.55" stopColor={GLOW_BLUE} stopOpacity={0.4} />
                <Stop offset="1" stopColor={GLOW_BLUE} stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Rect width="100%" height="100%" fill={`url(#${glowId})`} />
          </Svg>
        </View>
      )}
      {/* Halo layers sit exactly behind the opaque gradient fill, so only their
          coloured shadow spills out along the fill's diagonal. */}
      <View
        pointerEvents="none"
        style={[
          styles.halo,
          glow,
          { backgroundColor: GLOW_PURPLE, shadowColor: GLOW_PURPLE, shadowOffset: { width: -off3, height: -off3 } },
        ]}
      />
      <View
        pointerEvents="none"
        style={[
          styles.halo,
          glow,
          { backgroundColor: GLOW_BLUE, shadowColor: GLOW_BLUE, shadowOffset: { width: off3, height: off3 } },
        ]}
      />
      <View style={[styles.content, off && styles.contentOff]}>
        <LinearGradient
          colors={brandGradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.fill}
          pointerEvents="none"
        />
        {busy ? (
          <ActivityIndicator color={colors.text.onAccent} />
        ) : (
          <Text variant="button" color={colors.text.onAccent}>
            {title}
          </Text>
        )}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { minHeight: 50 },
  halo: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderRadius: radius.pill },
  content: {
    flex: 1,
    minHeight: 50,
    borderRadius: radius.pill,
    overflow: 'hidden', // clip the gradient to the pill
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent.coral, // base fill until the gradient paints
  },
  contentOff: { opacity: 0.6 },
  fill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
});
