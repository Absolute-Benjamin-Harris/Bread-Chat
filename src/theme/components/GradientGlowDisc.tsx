import React from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { brandGradient, colors } from '../colors';
import { radius } from '../tokens';

const GLOW_PURPLE = brandGradient[0];
const GLOW_BLUE = brandGradient[brandGradient.length - 1];

// A circular disc filled with the brand purple → blue gradient and wrapped in a soft
// gradient glow — two coloured halos (purple biased top-left, blue bottom-right) that
// spill from behind the disc, following the same diagonal as the fill. Shared by the
// new-chat FAB and the selected nav tab so they read as the same object. The glow
// (iOS colored shadow) scales with `size`; Android colored shadows are weaker.
export function GradientGlowDisc({
  size,
  children,
}: {
  size: number;
  children?: React.ReactNode;
}) {
  const circle = { width: size, height: size, borderRadius: radius.pill };
  const glowShadow = { shadowOpacity: 0.75, shadowRadius: size * 0.28 };
  const off = Math.round(size * 0.06);
  // Android soft glow: a real SVG radial gradient (brand colours fading to transparent) —
  // a continuous falloff, not stacked rings. Android has no coloured blur shadow, so this
  // stands in for the iOS coloured shadow. Extends ~50% of `size` beyond the disc.
  const glowId = React.useId();
  const glowSize = Math.round(size * 2);
  const glowOffset = -(glowSize - size) / 2;
  return (
    <View style={[styles.wrap, { width: size, height: size }]}>
      {/* Soft Android glow: a real radial gradient fading to transparent. */}
      {Platform.OS === 'android' && (
        <Svg
          width={glowSize}
          height={glowSize}
          pointerEvents="none"
          style={[styles.abs, { top: glowOffset, left: glowOffset }]}
        >
          <Defs>
            <RadialGradient id={glowId} cx="50%" cy="50%" r="50%">
              <Stop offset="0" stopColor={GLOW_PURPLE} stopOpacity={0.55} />
              <Stop offset="0.4" stopColor={GLOW_BLUE} stopOpacity={0.35} />
              <Stop offset="1" stopColor={GLOW_BLUE} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Rect width={glowSize} height={glowSize} fill={`url(#${glowId})`} />
        </Svg>
      )}
      {/* Halo discs sit exactly behind the opaque gradient disc, so only their coloured
          shadow shows. */}
      <View
        pointerEvents="none"
        style={[
          styles.abs,
          circle,
          glowShadow,
          { backgroundColor: GLOW_PURPLE, shadowColor: GLOW_PURPLE, shadowOffset: { width: -off, height: -off } },
        ]}
      />
      <View
        pointerEvents="none"
        style={[
          styles.abs,
          circle,
          glowShadow,
          { backgroundColor: GLOW_BLUE, shadowColor: GLOW_BLUE, shadowOffset: { width: off, height: off } },
        ]}
      />
      <View style={[styles.disc, circle]}>
        <LinearGradient
          colors={brandGradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.fill}
          pointerEvents="none"
        />
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', justifyContent: 'center' },
  abs: { position: 'absolute' },
  disc: {
    overflow: 'hidden', // clip the gradient to the circle
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent.coral, // base fill until the gradient paints
  },
  fill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
});
