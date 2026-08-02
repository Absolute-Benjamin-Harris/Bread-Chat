import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { colors, Icon, spacing, Text } from '../theme';

// The back-header shared by Profile's pushed sub-pages (Settings, Server info).
// A centred title flanked by a back chevron; the right side is an equal-width
// spacer so the title stays optically centred.
export function ScreenHeader({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <View style={styles.header}>
      <TouchableOpacity onPress={onBack} hitSlop={12} style={styles.side} accessibilityLabel="Back">
        <Icon name="chevron-left" size={28} color={colors.text.primary} />
      </TouchableOpacity>
      <Text variant="heading" style={styles.title}>
        {title}
      </Text>
      <View style={styles.side} />
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
  },
  side: { width: 40 },
  title: { flex: 1, textAlign: 'center' },
});
