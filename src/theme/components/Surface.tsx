import React from 'react';
import { View, type ViewProps } from 'react-native';
import { colors } from '../colors';
import { elevation, radius } from '../tokens';

// A themed surface/card. `elevated` lifts it with a soft shadow over the bg.
export function Surface({
  variant = 'secondary',
  style,
  children,
  ...rest
}: ViewProps & { variant?: 'secondary' | 'elevated' }) {
  return (
    <View
      {...rest}
      style={[
        {
          backgroundColor: variant === 'elevated' ? colors.bg.elevated : colors.bg.secondary,
          borderRadius: radius.md,
        },
        variant === 'elevated' && elevation.card,
        style,
      ]}
    >
      {children}
    </View>
  );
}
