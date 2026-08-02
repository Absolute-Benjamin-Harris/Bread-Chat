import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../colors';
import { spacing } from '../tokens';
import { GradientIcon } from './GradientIcon';
import { Icon } from './Icon';

type Tab = 'chats' | 'profile';
type IconName = React.ComponentProps<typeof Icon>['name'];

// Height of the bar's *content* (icons + labels), excluding the bottom safe-area
// inset the bar adds beneath it. Screens pad their scroll content by this so the
// last row clears the docked bar, and the floating NewChatButton uses it to sit
// clear above the bar. Screens should also drop the 'bottom' safe-area edge — the
// bar owns that space now.
export const BOTTOM_NAV_SPACE = 60 + spacing.md;

// App-level bottom navigation — a docked bar integrated with the screen, flush to
// the bottom edge and full width (content scrolls beneath its translucent glass).
// Two tabs: Chats and Profile. The new-chat action lives in the floating
// NewChatButton, not here. Presentational — all behaviour comes in via callbacks.
export function BottomNav({
  active = 'chats',
  onChats,
  onProfile,
}: {
  active?: Tab;
  onChats?: () => void;
  onProfile?: () => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, spacing.sm) }]}>
      <View style={styles.row}>
        <NavTab
          testID="nav-chats"
          icon="chat"
          label="Chats"
          active={active === 'chats'}
          onPress={onChats}
        />
        <NavTab
          testID="nav-profile"
          icon="account"
          label="Profile"
          active={active === 'profile'}
          onPress={onProfile}
        />
      </View>
    </View>
  );
}

function NavTab({
  testID,
  icon,
  label,
  active,
  onPress,
}: {
  testID: string;
  icon: IconName;
  label: string;
  active: boolean;
  onPress?: () => void;
}) {
  return (
    <TouchableOpacity
      testID={testID}
      onPress={onPress}
      activeOpacity={0.7}
      style={styles.tab}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
    >
      {active ? (
        // Selected tab: the glyph itself takes the Bread button's gradient + glow.
        <GradientIcon name={icon} set="material" size={30} />
      ) : (
        <Icon name={icon} set="material" size={30} color={colors.text.tertiary} />
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  // Docked to the bottom edge, full width. Solid black to match the app background
  // (no grey glass), with just a top hairline to separate it from the content.
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: spacing.sm,
    backgroundColor: colors.bg.primary,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.bg.divider,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingHorizontal: spacing.md,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.sm,
  },
});
