import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, type ViewStyle } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Stop } from 'react-native-svg';
import { brandGradient } from '../colors';

// Each instance needs its own gradient id so multiple spinners on screen don't clash.
let idCounter = 0;

// A loading spinner drawn as a rotating arc filled with the brand purple → blue
// gradient — the same gradient as GradientGlowButton / the new-chat FAB, so the
// app's loading state reads as the same brand object instead of a flat blue ring.
// Uses RN's Animated (not Reanimated) so it needs no worklets and stays test-safe.
export function GradientSpinner({
  size = 44,
  strokeWidth = 4,
  style,
}: {
  size?: number;
  strokeWidth?: number;
  style?: ViewStyle;
}) {
  const spin = useRef(new Animated.Value(0)).current;
  const gradientId = useMemo(() => `brandSpinner${idCounter++}`, []);

  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: 900,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [spin]);

  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });

  const r = (size - strokeWidth) / 2;
  const c = size / 2;
  const circumference = 2 * Math.PI * r;
  // ~72% arc + 28% gap → a comet-tail spinner that shows the gradient sweeping round.
  const arc = circumference * 0.72;

  return (
    <Animated.View style={[{ width: size, height: size, transform: [{ rotate }] }, style]}>
      <Svg width={size} height={size}>
        <Defs>
          <LinearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
            {brandGradient.map((color, i) => (
              <Stop key={color} offset={i / (brandGradient.length - 1)} stopColor={color} />
            ))}
          </LinearGradient>
        </Defs>
        <Circle
          cx={c}
          cy={c}
          r={r}
          stroke={`url(#${gradientId})`}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          fill="none"
          strokeDasharray={`${arc} ${circumference - arc}`}
        />
      </Svg>
    </Animated.View>
  );
}
