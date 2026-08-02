import React from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useApp } from '../app/AppContext';
import { AppStackParamList } from '../app/AppNavigator';
import { colors, Divider, Icon, spacing, Surface, Text } from '../theme';
import { profileFromSession } from './profile';
import { ScreenHeader } from './ScreenHeader';

type Props = NativeStackScreenProps<AppStackParamList, 'ServerInfo'>;

// The homeserver + account/device details, pushed from Profile. Read-only — the
// account localpart is the effective identity, so there's nothing to edit here.
export function ServerInfoScreen({ navigation }: Props) {
  const { session } = useApp();
  const profile = profileFromSession(session);

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScreenHeader title="Server info" onBack={() => navigation.goBack()} />
      <View style={styles.body}>
        <Surface variant="elevated" style={styles.card}>
          <InfoRow icon="user" label="User ID" value={profile.userId} />
          <Divider />
          <InfoRow icon="server" label="Homeserver" value={profile.serverName} />
          <Divider />
          <InfoRow icon="link" label="Address" value={profile.homeserverUrl} />
          <Divider />
          <InfoRow icon="smartphone" label="Device ID" value={profile.deviceId} />
        </Surface>
      </View>
    </SafeAreaView>
  );
}

function InfoRow({
  icon,
  label,
  value,
}: {
  icon: React.ComponentProps<typeof Icon>['name'];
  label: string;
  value: string;
}) {
  return (
    <View style={styles.row}>
      <Icon name={icon} size={18} color={colors.text.tertiary} style={styles.rowIcon} />
      <View style={styles.rowText}>
        <Text variant="meta" color={colors.text.tertiary}>
          {label}
        </Text>
        <Text variant="bodyStrong" selectable>
          {value}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 }, // transparent — the app-root texture shows through
  body: { flex: 1, paddingHorizontal: spacing.xl, paddingTop: spacing.md },
  card: { paddingHorizontal: spacing.lg },
  row: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: spacing.md, gap: spacing.md },
  rowIcon: { marginTop: 2 },
  rowText: { flex: 1, gap: spacing.xs / 2 },
});
