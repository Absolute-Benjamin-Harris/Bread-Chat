import React from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import { GradientSpinner } from './GradientSpinner';
import { Text } from './Text';
import { colors } from '../colors';
import { spacing } from '../tokens';

// Centred brand spinner + optional caption, for the "still loading" slot of a list or
// screen (chat list, room timeline). Reuses GradientSpinner so a loading list reads as
// the same brand object as the app-open splash.
//
// `flip` counter-mirrors the whole block for use inside an inverted FlatList's
// ListEmptyComponent (which the list does NOT auto-counter-flip), so the caption reads
// the right way up.
export function LoadingState({
  label,
  flip = false,
  style,
}: {
  label?: string;
  flip?: boolean;
  style?: ViewStyle;
}) {
  return (
    <View style={[styles.container, flip && styles.flip, style]}>
      <GradientSpinner size={40} />
      {label ? (
        <Text variant="body" color={colors.text.tertiary} style={styles.label}>
          {label}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.xxl,
  },
  flip: { transform: [{ scaleY: -1 }] },
  label: { textAlign: 'center', marginTop: spacing.md },
});
