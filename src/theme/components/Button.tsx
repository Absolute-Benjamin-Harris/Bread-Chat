import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, type ViewStyle } from 'react-native';
import { colors } from '../colors';
import { radius, spacing } from '../tokens';
import { Text } from './Text';

export type ButtonVariant = 'primary' | 'secondary' | 'destructive' | 'ghost';

function bg(variant: ButtonVariant, pressed: boolean, off: boolean): string {
  if (off) return variant === 'ghost' ? 'transparent' : colors.accent.disabled;
  switch (variant) {
    case 'primary':
      return pressed ? colors.accent.coralPressed : colors.accent.coral;
    case 'destructive':
      return pressed ? colors.semantic.error : colors.semantic.error;
    case 'secondary':
      return pressed ? colors.bg.divider : colors.bg.elevated;
    case 'ghost':
      return pressed ? colors.bg.elevated : 'transparent';
  }
}

function label(variant: ButtonVariant, off: boolean): string {
  if (off) return colors.text.tertiary;
  switch (variant) {
    case 'primary':
    case 'destructive':
      return colors.text.onAccent;
    case 'secondary':
      return colors.text.primary;
    case 'ghost':
      return colors.accent.coral;
  }
}

export function Button({
  title,
  onPress,
  variant = 'primary',
  busy,
  disabled,
  testID,
  style,
}: {
  title: string;
  onPress: () => void;
  variant?: ButtonVariant;
  busy?: boolean;
  disabled?: boolean;
  testID?: string;
  style?: ViewStyle;
}) {
  const off = !!busy || !!disabled;
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={off}
      style={({ pressed }) => [
        styles.base,
        variant === 'secondary' && styles.bordered,
        { backgroundColor: bg(variant, pressed, off) },
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={label(variant, off)} />
      ) : (
        <Text variant="button" color={label(variant, off)}>
          {title}
        </Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    minHeight: 50,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bordered: { borderWidth: 1, borderColor: colors.bg.divider },
});
