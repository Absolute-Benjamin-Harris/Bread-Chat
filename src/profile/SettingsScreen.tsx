import React from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { AppStackParamList } from '../app/AppNavigator';
import { colors, Icon, spacing, Text } from '../theme';
import { ScreenHeader } from './ScreenHeader';

type Props = NativeStackScreenProps<AppStackParamList, 'Settings'>;

// Settings, pushed from Profile. Intentionally empty for now — a placeholder the
// real preferences will grow into.
export function SettingsScreen({ navigation }: Props) {
  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScreenHeader title="Settings" onBack={() => navigation.goBack()} />
      <View style={styles.empty}>
        <Icon name="settings" size={40} color={colors.text.tertiary} />
        <Text variant="body" color={colors.text.secondary} style={styles.emptyText}>
          Nothing here yet.
        </Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 }, // transparent — the app-root texture shows through
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md },
  emptyText: { marginTop: spacing.xs },
});
