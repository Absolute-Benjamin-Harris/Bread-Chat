import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { MatrixBridge } from '../bridge/MatrixBridge';
import { UserAvatar } from '../profile/UserAvatar';
import { colors, radius, spacing, withAlpha } from '../theme';
import { typingLabel } from './typing';

export type TypingUser = { userId: string; name: string; avatarUrl: string | null };

const AVATAR = 30;

// A playful "someone's typing" cue: the typing person's profile photo bouncing
// excitedly beside a little bubble of pulsing dots. For a group, up to two avatars
// overlap; the rest fall back to the spoken label for screen readers. Rendered only
// while someone's typing, so the loops live with its visibility.
export function TypingIndicator({
  bridge,
  users,
  accent,
}: {
  bridge: MatrixBridge;
  users: TypingUser[];
  accent: string;
}) {
  // Whole-cue entrance: pop up + fade in when typing starts.
  const enter = useRef(new Animated.Value(0)).current;
  // The excited hop the avatar(s) ride — up quickly, bouncy landing, brief rest.
  const hop = useRef(new Animated.Value(0)).current;
  // Three dots, each a 0→1 driver interpolated into opacity + a small hop.
  const dots = [
    useRef(new Animated.Value(0)).current,
    useRef(new Animated.Value(0)).current,
    useRef(new Animated.Value(0)).current,
  ];

  useEffect(() => {
    const entrance = Animated.spring(enter, {
      toValue: 1,
      friction: 6,
      tension: 120,
      useNativeDriver: true,
    });
    const bounce = Animated.loop(
      Animated.sequence([
        Animated.timing(hop, {
          toValue: 1,
          duration: 240,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(hop, {
          toValue: 0,
          duration: 380,
          easing: Easing.bounce,
          useNativeDriver: true,
        }),
        Animated.delay(420),
      ]),
    );
    const pulse = (v: Animated.Value, delay: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(v, { toValue: 1, duration: 320, useNativeDriver: true }),
          Animated.timing(v, { toValue: 0, duration: 320, useNativeDriver: true }),
          Animated.delay(480 - delay),
        ]),
      );
    const anims = [entrance, bounce, pulse(dots[0], 0), pulse(dots[1], 120), pulse(dots[2], 240)];
    anims.forEach((a) => a.start());
    return () => anims.forEach((a) => a.stop());
    // Values are stable refs; run once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const shown = users.slice(0, 2);
  const bubbleFill = withAlpha(accent, 0.16);
  // A modest hop with a hint of squash-and-stretch at the top for excitement.
  const hopY = hop.interpolate({ inputRange: [0, 1], outputRange: [0, -7] });
  const hopScale = hop.interpolate({ inputRange: [0, 1], outputRange: [1, 1.06] });

  return (
    <View
      style={styles.row}
      accessibilityRole="text"
      accessibilityLabel={typingLabel(users.map((u) => u.name))}
    >
      <Animated.View
        style={{
          opacity: enter,
          transform: [
            { scale: enter.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1] }) },
            { translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) },
          ],
        }}
      >
        <View style={styles.cue}>
          {/* Avatar stack, bouncing. A second typer peeks out behind the first. */}
          <Animated.View
            style={[styles.avatarStack, { transform: [{ translateY: hopY }, { scale: hopScale }] }]}
          >
            {shown.map((u, i) => (
              <View key={u.userId} style={i > 0 ? styles.avatarBehind : undefined}>
                <View style={[styles.avatarRing, { borderColor: colors.bg.primary }]}>
                  <UserAvatar
                    bridge={bridge}
                    userId={u.userId}
                    name={u.name}
                    avatarUrl={u.avatarUrl}
                    size={AVATAR}
                  />
                </View>
              </View>
            ))}
          </Animated.View>

          {/* The dots bubble. */}
          <View style={[styles.cloud, { backgroundColor: bubbleFill }]}>
            {dots.map((v, i) => (
              <Animated.View
                key={i}
                style={[
                  styles.dot,
                  {
                    backgroundColor: accent,
                    opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] }),
                    transform: [
                      { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [0, -3] }) },
                    ],
                  },
                ]}
              />
            ))}
          </View>
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.xs,
  },
  cue: { flexDirection: 'row', alignItems: 'center' },
  avatarStack: { flexDirection: 'row', alignItems: 'center' },
  avatarBehind: { marginLeft: -AVATAR * 0.45 },
  avatarRing: { borderRadius: radius.pill, borderWidth: 2 },
  cloud: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginLeft: spacing.sm,
    paddingHorizontal: spacing.md,
    height: AVATAR,
    borderRadius: radius.pill,
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
});
