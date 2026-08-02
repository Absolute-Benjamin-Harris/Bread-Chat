import React, { useMemo } from 'react';
import { Platform, StyleSheet, TouchableOpacity, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useApp } from '../app/AppContext';
import { AppStackParamList } from '../app/AppNavigator';
import { colors, spacing, Text } from '../theme';
import { PeoplePicker } from './PeoplePicker';
import { displayNameForUser, membersTitle } from './directMessages';
import { useRooms } from './useRooms';
import { globalNicknames, groupChatItems } from './pickerResults';

type Props = NativeStackScreenProps<AppStackParamList, 'NewChat'>;

// The new-chat people picker as a full stack page (pushed from the Chats list's
// Bread button). A native push slides in smoothly — the modal it replaced stuttered
// on present/dismiss. Owns the DM/group creation and jumps straight into the room.
export function PeoplePickerScreen({ navigation }: Props) {
  const { bridge, session } = useApp();
  // Surface existing group chats as results, and label people by any nickname you
  // gave them — both derived from the joined-room list.
  const { rooms } = useRooms(bridge);
  const nicknames = useMemo(() => globalNicknames(rooms), [rooms]);
  const groups = useMemo(() => groupChatItems(rooms), [rooms]);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} hitSlop={12} style={styles.headerSide}>
          <Text variant="body" color={colors.accent.coral}>
            ‹ Back
          </Text>
        </TouchableOpacity>
        <Text variant="heading" style={styles.headerTitle}>
          New chat
        </Text>
        <View style={styles.headerSide} />
      </View>

      <KeyboardAvoidingView
        style={styles.body}
        behavior="padding"
      >
        <PeoplePicker
          bridge={bridge}
          session={session}
          active
          fill
          nicknames={nicknames}
          groups={groups}
          onOpenGroup={(roomId, title) => navigation.replace('Chat', { roomId, roomName: title })}
          submitLabel={(n) => (n <= 1 ? 'Next' : `Create group · ${n}`)}
          emptyHint="Search by username to start a chat with anyone on your server."
          onSubmit={async (users) => {
            if (users.length === 1) {
              const res = await bridge.call<{ roomId: string }>('startDirectMessage', {
                userId: users[0].userId,
              });
              navigation.replace('Chat', { roomId: res.roomId, roomName: displayNameForUser(users[0]) });
            } else {
              const userIds = users.map((u) => u.userId);
              // Set an explicit name = the FULL roster (incl. me) so invitees, who only
              // get stripped invite state, still see the whole group. Once they join,
              // the title derives per-device (minus their own name). See roomTitle().
              const name = membersTitle([...userIds, session.userId]);
              const res = await bridge.call<{ roomId: string }>('startGroupChat', { userIds, name });
              navigation.replace('Chat', { roomId: res.roomId, roomName: membersTitle(userIds) });
            }
          }}
        />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.bg.divider,
  },
  headerSide: { width: 70 },
  headerTitle: { flex: 1, textAlign: 'center' },
  body: { flex: 1, paddingTop: spacing.sm },
});
