// Spacing, radius, and elevation tokens.
import type { ViewStyle } from 'react-native';
import { withAlpha } from './helpers';

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

export const radius = { sm: 10, md: 16, lg: 20, pill: 999 } as const;

// Gentle, low-opacity lift for elevated surfaces — soft, not heavy.
export const elevation: Record<'card', ViewStyle> = {
  card: {
    shadowColor: withAlpha('#000000', 1),
    shadowOpacity: 0.22,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
};
