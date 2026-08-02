import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../colors';
import { spacing } from '../tokens';
import { BOTTOM_NAV_SPACE } from './BottomNav';
import { GradientGlowDisc } from './GradientGlowDisc';
import { Icon } from './Icon';

const FAB_SIZE = 58;

// The signature new-chat action: a bread icon on the brand gradient-glow disc,
// floating at the bottom-right, clear above the docked BottomNav.
export function NewChatButton({ onPress }: { onPress: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.wrap, { bottom: insets.bottom + BOTTOM_NAV_SPACE + spacing.sm }]}>
      <TouchableOpacity
        testID="new-chat-fab"
        onPress={onPress}
        activeOpacity={0.85}
        accessibilityRole="button"
        accessibilityLabel="New chat"
      >
        <GradientGlowDisc size={FAB_SIZE}>
          <Icon name="bread-slice-outline" set="material" size={30} color={colors.text.onAccent} />
        </GradientGlowDisc>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    right: spacing.xl,
    width: FAB_SIZE,
    height: FAB_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
