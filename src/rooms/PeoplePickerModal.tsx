import React, { useEffect, useState } from 'react';
import { Modal, Platform, Pressable, StyleSheet, TouchableOpacity, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { MatrixBridge } from '../bridge/MatrixBridge';
import { Session } from '../auth/session';
import { colors, Icon, radius, spacing, Text } from '../theme';
import { DirectoryUser } from './directMessages';
import { PeoplePicker } from './PeoplePicker';

// A bottom-sheet wrapper around PeoplePicker, used for adding members to an
// existing group (ChatDetailsScreen). New chats use the pushed PeoplePickerScreen
// instead — a modal there stuttered on present/dismiss.
export function PeoplePickerModal({
  visible,
  bridge,
  session,
  title,
  onClose,
  onSubmit,
  submitLabel,
  excludeUserIds = [],
  emptyHint = 'Search by username to find someone on your server.',
  nicknames = {},
}: {
  visible: boolean;
  bridge: MatrixBridge;
  session: Session;
  title: string;
  onClose: () => void;
  onSubmit: (users: DirectoryUser[]) => Promise<void>;
  submitLabel: (count: number) => string;
  excludeUserIds?: string[];
  emptyHint?: string;
  nicknames?: Record<string, string>;
}) {
  // The KeyboardAvoidingView does a measure-and-adjust pass on mount; inside a
  // sliding Modal that runs mid-animation and jumps the sheet a frame. Keep it inert
  // until the slide-in finishes (onShow) — with no keyboard up yet, that's invisible.
  const [presented, setPresented] = useState(false);
  useEffect(() => {
    if (!visible) setPresented(false);
  }, [visible]);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}
      onShow={() => setPresented(true)}
    >
      <KeyboardAvoidingView
        style={styles.modalBackdrop}
        behavior="padding"
        enabled={presented}
      >
        {/* Tap-away layer: the dimmed area above the sheet dismisses on tap. */}
        <Pressable style={styles.backdropTop} onPress={onClose} accessibilityLabel="Close" />
        <View style={styles.pickerCard}>
          <View style={styles.grabber} />
          <View style={styles.pickerHeader}>
            <Text variant="heading">{title}</Text>
            <TouchableOpacity onPress={onClose} hitSlop={8} accessibilityLabel="Close">
              <Icon name="x" size={22} color={colors.text.secondary} />
            </TouchableOpacity>
          </View>

          <PeoplePicker
            bridge={bridge}
            session={session}
            active={visible}
            onSubmit={onSubmit}
            submitLabel={submitLabel}
            excludeUserIds={excludeUserIds}
            emptyHint={emptyHint}
            nicknames={nicknames}
          />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalBackdrop: { flex: 1, backgroundColor: colors.bg.scrim },
  // Fills the dimmed space above the sheet; tapping it dismisses.
  backdropTop: { flex: 1 },
  // Pure-black sheet to match the app UI (not a grey card); a grabber + rounded top
  // give it definition against the dimmed backdrop. Content-sized (grows with the list
  // up to a cap) so it stays compact instead of dominating the screen.
  pickerCard: {
    backgroundColor: colors.bg.primary,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: colors.bg.divider,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xxl + spacing.sm,
    maxHeight: '70%',
  },
  grabber: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.bg.divider,
    marginBottom: spacing.md,
  },
  pickerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xl,
    marginBottom: spacing.md,
  },
});
