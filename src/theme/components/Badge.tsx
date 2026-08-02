import React from 'react';
import { StyleSheet, View } from 'react-native';
import { colors } from '../colors';
import { radius } from '../tokens';
import { Text } from './Text';

// Unread / status badge. `dot` renders a small marker; otherwise a count pill
// (hidden when count <= 0). Defaults to the unread (sky) colour.
export function Badge({
  count,
  dot,
  color = colors.semantic.unread,
}: {
  count?: number;
  dot?: boolean;
  color?: string;
}) {
  if (dot) return <View style={[styles.dot, { backgroundColor: color }]} />;
  if (count == null || count <= 0) return null;
  return (
    <View style={[styles.pill, { backgroundColor: color }]}>
      <Text variant="meta" color={colors.text.onAccent}>
        {count > 99 ? '99+' : String(count)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  dot: { width: 10, height: 10, borderRadius: radius.pill },
  pill: {
    minWidth: 20,
    height: 20,
    borderRadius: radius.pill,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
