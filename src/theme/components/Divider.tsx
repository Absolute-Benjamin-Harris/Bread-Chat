import React from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import { colors } from '../colors';

// Hairline divider in the theme's divider colour.
export function Divider({ style }: { style?: ViewStyle }) {
  return <View style={[styles.line, style]} />;
}

const styles = StyleSheet.create({
  line: { height: StyleSheet.hairlineWidth, backgroundColor: colors.bg.divider },
});
