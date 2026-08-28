import React, { useState } from 'react';
import { StyleSheet, TextInput, TouchableOpacity, View } from 'react-native';
import { colors, elevation, fonts, Icon, radius, readableTextOn, spacing, Text, withAlpha } from '../theme';
import { BoardMessage } from './types';

/**
 * A board announcement card: a title, an optional description, the messages members have left
 * underneath, and a box to add your own. Used both as the in-chat board bubble and inside the
 * Boards menu, so it takes plain fields rather than a Message. Adding a message is optimistic —
 * it clears the input immediately; the real event arrives via sync (timeline / re-scan).
 */
export function BoardCard({
  eventId,
  title,
  description,
  messages,
  nameFor,
  accent,
  onAddMessage,
  onDelete,
}: {
  eventId: string;
  title: string;
  description: string;
  messages: BoardMessage[];
  nameFor: (userId: string) => string;
  accent: string;
  // Post a message onto this board. Omit to render read-only.
  onAddMessage?: (eventId: string, body: string) => void;
  // Delete affordance (menu only — the in-chat bubble omits it).
  onDelete?: () => void;
}) {
  const [draft, setDraft] = useState('');
  const tint = withAlpha(accent, 0.12);

  const send = () => {
    const body = draft.trim();
    if (!body || !onAddMessage) return;
    onAddMessage(eventId, body);
    setDraft(''); // optimistic — the message appears when the event syncs back in
  };

  const count = messages.length;

  return (
    <View style={[styles.card, { borderColor: withAlpha(accent, 0.35) }]}>
      <View style={[styles.header, { backgroundColor: tint }]}>
        <View style={[styles.disc, { backgroundColor: withAlpha(accent, 0.22) }]}>
          <Icon name="clipboard" size={20} color={accent} />
        </View>
        <View style={styles.headerText}>
          <Text variant="bodyStrong" color={colors.text.primary} numberOfLines={2}>
            {title || 'Board'}
          </Text>
          {!!description.trim() && (
            <Text variant="meta" color={colors.text.secondary} style={styles.description}>
              {description.trim()}
            </Text>
          )}
          <Text variant="meta" color={colors.text.tertiary} style={styles.countLine}>
            {count === 0 ? 'No messages yet' : count === 1 ? '1 message' : `${count} messages`}
          </Text>
        </View>
        {onDelete && (
          <TouchableOpacity onPress={onDelete} hitSlop={8} style={styles.deleteBtn} accessibilityLabel="Delete board">
            <Icon name="trash-2" size={16} color={colors.text.tertiary} />
          </TouchableOpacity>
        )}
      </View>

      <View style={styles.messages}>
        {count === 0 ? (
          <View style={styles.empty}>
            <Icon name="edit-3" size={18} color={colors.text.tertiary} />
            <Text variant="meta" color={colors.text.tertiary} style={styles.emptyText}>
              Be the first to leave a message.
            </Text>
          </View>
        ) : (
          messages.map((m) => (
            <View
              key={m.eventId}
              style={[
                styles.message,
                m.mine && { backgroundColor: withAlpha(accent, 0.1), borderColor: withAlpha(accent, 0.25) },
              ]}
            >
              <Text variant="label" color={m.mine ? accent : colors.text.secondary} style={styles.messageAuthor}>
                {m.mine ? 'You' : nameFor(m.sender)}
              </Text>
              <Text variant="body" color={colors.text.primary}>
                {m.body}
              </Text>
            </View>
          ))
        )}
      </View>

      {onAddMessage && (
        <View style={styles.composer}>
          <TextInput
            style={styles.input}
            placeholder="Leave a message…"
            placeholderTextColor={colors.text.tertiary}
            value={draft}
            onChangeText={setDraft}
            multiline
            testID={`board-message-input-${eventId}`}
          />
          <TouchableOpacity
            style={[styles.sendBtn, { backgroundColor: accent }, !draft.trim() && styles.sendBtnOff]}
            onPress={send}
            disabled={!draft.trim()}
            accessibilityLabel="Add message"
            testID={`board-message-send-${eventId}`}
          >
            <Icon name="send" size={16} color={readableTextOn(accent)} />
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: colors.bg.secondary,
    marginVertical: spacing.xs,
    ...elevation.card,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  disc: { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  headerText: { flex: 1, gap: 2 },
  description: { lineHeight: 18 },
  countLine: { marginTop: spacing.xs },
  deleteBtn: { padding: spacing.xs },
  messages: { paddingHorizontal: spacing.md, paddingTop: spacing.sm, gap: spacing.sm },
  empty: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
  emptyText: {},
  message: {
    gap: 2,
    padding: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.bg.divider,
    backgroundColor: colors.bg.elevated,
  },
  messageAuthor: {},
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.sm,
    padding: spacing.md,
  },
  input: {
    flex: 1,
    minHeight: 40,
    maxHeight: 120,
    borderWidth: 1,
    borderColor: colors.bg.divider,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontFamily: fonts.regular,
    fontSize: 15,
    color: colors.text.primary,
    backgroundColor: colors.bg.primary,
  },
  sendBtn: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnOff: { opacity: 0.5 },
});
