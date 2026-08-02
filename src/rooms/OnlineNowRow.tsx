import React from 'react';
import { ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { MatrixBridge } from '../bridge/MatrixBridge';
import { colors, Icon, spacing, Text } from '../theme';
import { UserAvatar } from '../profile/UserAvatar';
import { OnlineEntry, PresenceStatus } from './presence';

// Colour of the filled status dot per bucket (away is a crossed circle instead).
const DOT_COLOR: Record<Exclude<PresenceStatus, 'away'>, string> = {
  active: colors.semantic.online, // green
  recent: colors.secondary.honey, // yellow
  idle: colors.text.tertiary, // grey
};

// A horizontal "Online now" strip at the top of the Chats screen: the people you have
// direct chats with, each avatar tagged with a message-recency status. Tapping opens
// that chat. Renders nothing when there are no DMs.
export function OnlineNowRow({
  bridge,
  entries,
  onOpen,
}: {
  bridge: MatrixBridge;
  entries: OnlineEntry[];
  onOpen: (roomId: string, name: string) => void;
}) {
  if (entries.length === 0) return null;
  return (
    <View style={styles.section}>
      <Text variant="title" style={styles.heading}>
        Who&apos;s Around
      </Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.scroll}
      >
        {entries.map((e) => (
          <TouchableOpacity
            key={e.roomId}
            style={styles.item}
            activeOpacity={0.7}
            onPress={() => onOpen(e.roomId, e.name)}
            accessibilityLabel={`${e.name}, ${e.status}`}
          >
            <View>
              <UserAvatar bridge={bridge} userId={e.userId} name={e.name} avatarUrl={e.avatarMxc} size={64} />
              <StatusBadge status={e.status} />
            </View>
            <Text variant="meta" numberOfLines={1} style={styles.name}>
              {firstName(e.name)}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
    </View>
  );
}

function StatusBadge({ status }: { status: PresenceStatus }) {
  if (status === 'away') {
    return (
      <View style={[styles.badge, styles.badgeAway]}>
        <Icon name="x" size={12} color={colors.text.tertiary} />
      </View>
    );
  }
  return <View style={[styles.badge, styles.badgeDot, { backgroundColor: DOT_COLOR[status] }]} />;
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

const styles = StyleSheet.create({
  section: {
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
  },
  heading: { paddingHorizontal: spacing.xl, paddingBottom: spacing.sm },
  scroll: { paddingHorizontal: spacing.xl, gap: spacing.lg },
  item: { alignItems: 'center', width: 72 },
  name: { marginTop: spacing.xs, maxWidth: 68, textAlign: 'center' },
  // Status marker, bottom-right of the avatar, ringed in the app background so it reads.
  badge: {
    position: 'absolute',
    right: 2,
    bottom: 2,
    borderWidth: 2,
    borderColor: colors.bg.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeDot: { width: 18, height: 18, borderRadius: 9 },
  // Away: an empty grey circle carrying a cross.
  badgeAway: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: colors.bg.elevated,
  },
});
