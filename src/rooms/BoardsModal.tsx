import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { colors, elevation, fonts, Icon, radius, readableTextOn, spacing, Text, withAlpha } from '../theme';
import { BoardCard } from './BoardCard';
import { BoardWire } from './boards';

/**
 * The Boards menu, opened from chat info. Lists the room's boards (each a BoardCard you can read,
 * add a message to, or delete) and a form to create a new one (title + optional description).
 * Creating posts the board announcement into the chat; adding a message goes through the same
 * pipeline as the in-chat card.
 */
export function BoardsModal({
  visible,
  onClose,
  accent,
  nameFor,
  createBoard,
  addBoardMessage,
  deleteBoard,
  getBoards,
}: {
  visible: boolean;
  onClose: () => void;
  accent: string;
  nameFor: (userId: string) => string;
  createBoard: (title: string, description: string) => Promise<{ eventId: string }>;
  addBoardMessage: (boardId: string, body: string) => Promise<void>;
  deleteBoard: (eventId: string) => Promise<void>;
  getBoards: () => Promise<BoardWire[]>;
}) {
  const [boards, setBoards] = useState<BoardWire[]>([]);
  const [loading, setLoading] = useState(false);
  const [composing, setComposing] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  // The board being viewed (its id), or null at the list. Kept as an id so a refresh (after
  // adding a message) re-derives the card with the new message.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = boards.find((b) => b.eventId === selectedId) ?? null;

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setBoards(await getBoards());
    } catch {
      /* leave the current list; the menu is best-effort */
    } finally {
      setLoading(false);
    }
  }, [getBoards]);

  useEffect(() => {
    if (visible) {
      setSelectedId(null);
      setComposing(false);
      void refresh();
    }
  }, [visible, refresh]);

  const resetForm = () => {
    setComposing(false);
    setTitle('');
    setDescription('');
  };

  const submit = async () => {
    if (!title.trim() || busy) return;
    setBusy(true);
    try {
      await createBoard(title.trim(), description.trim());
      resetForm();
      await refresh();
      // The new board is still syncing back; re-pull shortly so the menu reflects it.
      setTimeout(() => void refresh(), 700);
    } catch {
      /* keep the form so it can be retried */
    } finally {
      setBusy(false);
    }
  };

  // Add a message, then re-pull so it appears in the card (the event round-trips through sync).
  const addMessage = (boardId: string, body: string) => {
    void addBoardMessage(boardId, body).catch(() => {});
    setTimeout(() => void refresh(), 600);
  };

  const confirmDelete = (b: BoardWire) => {
    Alert.alert('Delete board', `Delete “${b.title || 'this board'}”? This can’t be undone.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteBoard(b.eventId);
            await refresh();
          } catch {
            /* best-effort */
          }
        },
      },
    ]);
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.backdrop} behavior="padding">
        <Pressable style={styles.backdropTop} onPress={onClose} accessibilityLabel="Close" />
        <View style={styles.card}>
          <View style={styles.grabber} />
          <View style={styles.cardHeader}>
            {selected ? (
              <TouchableOpacity
                onPress={() => setSelectedId(null)}
                hitSlop={8}
                accessibilityLabel="Back to boards"
              >
                <Icon name="chevron-left" size={24} color={colors.text.secondary} />
              </TouchableOpacity>
            ) : (
              <View style={styles.headerSide} />
            )}
            <Text variant="title" numberOfLines={1} style={styles.headerTitle}>
              {selected ? selected.title || 'Board' : 'Boards'}
            </Text>
            <TouchableOpacity onPress={onClose} hitSlop={8} accessibilityLabel="Close">
              <Icon name="x" size={22} color={colors.text.secondary} />
            </TouchableOpacity>
          </View>

          {selected ? (
            // Detail: the picked board with its messages + a box to leave one.
            <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
              <BoardCard
                eventId={selected.eventId}
                title={selected.title}
                description={selected.description}
                messages={selected.messages}
                nameFor={nameFor}
                accent={accent}
                onAddMessage={addMessage}
                onDelete={() => confirmDelete(selected)}
              />
            </ScrollView>
          ) : composing ? (
            <View style={styles.form}>
              <TextInput
                style={styles.input}
                placeholder="Board title"
                placeholderTextColor={colors.text.tertiary}
                value={title}
                onChangeText={setTitle}
                testID="board-title"
              />
              <TextInput
                style={[styles.input, styles.inputMultiline]}
                placeholder="Description (optional)"
                placeholderTextColor={colors.text.tertiary}
                value={description}
                onChangeText={setDescription}
                multiline
                testID="board-description"
              />
              <View style={styles.formActions}>
                <TouchableOpacity style={styles.cancelBtn} onPress={resetForm} disabled={busy}>
                  <Text variant="button" color={colors.text.secondary}>
                    Cancel
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.createBtn, { backgroundColor: accent }, !title.trim() && styles.createBtnOff]}
                  onPress={submit}
                  disabled={!title.trim() || busy}
                  testID="board-create"
                >
                  {busy ? (
                    <ActivityIndicator color={readableTextOn(accent)} />
                  ) : (
                    <Text variant="button" color={readableTextOn(accent)}>
                      Create board
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            <TouchableOpacity
              style={[styles.newBtn, { backgroundColor: accent }]}
              onPress={() => setComposing(true)}
              activeOpacity={0.8}
              testID="board-new"
            >
              <Icon name="plus" size={16} color={readableTextOn(accent)} />
              <Text variant="bodyStrong" color={readableTextOn(accent)}>
                New board
              </Text>
            </TouchableOpacity>
          )}

          {loading && boards.length === 0 ? (
            <ActivityIndicator style={styles.loading} color={colors.text.tertiary} />
          ) : boards.length === 0 ? (
            <View style={styles.emptyState}>
              <View style={[styles.emptyDisc, { backgroundColor: withAlpha(accent, 0.15) }]}>
                <Icon name="clipboard" size={26} color={accent} />
              </View>
              <Text variant="body" color={colors.text.secondary} style={styles.emptyTitle}>
                No boards yet
              </Text>
              <Text variant="meta" color={colors.text.tertiary} style={styles.emptyHint}>
                Tap “New board” to start one — a place for everyone to leave a message.
              </Text>
            </View>
          ) : (
            <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
              {boards.map((b) => (
                <TouchableOpacity
                  key={b.eventId}
                  style={styles.row}
                  onPress={() => setSelectedId(b.eventId)}
                  activeOpacity={0.7}
                  testID={`board-row-${b.eventId}`}
                >
                  <View style={[styles.rowDisc, { backgroundColor: withAlpha(accent, 0.15) }]}>
                    <Icon name="clipboard" size={18} color={accent} />
                  </View>
                  <View style={styles.rowText}>
                    <Text variant="bodyStrong" color={colors.text.primary} numberOfLines={1}>
                      {b.title || 'Board'}
                    </Text>
                    {!!b.description.trim() && (
                      <Text variant="meta" color={colors.text.secondary} numberOfLines={1}>
                        {b.description.trim()}
                      </Text>
                    )}
                    <Text variant="meta" color={colors.text.tertiary}>
                      {b.messages.length === 1 ? '1 message' : `${b.messages.length} messages`}
                    </Text>
                  </View>
                  <Icon name="chevron-right" size={20} color={colors.text.tertiary} />
                </TouchableOpacity>
              ))}
            </ScrollView>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: colors.bg.scrim },
  backdropTop: { flex: 1 },
  card: {
    backgroundColor: colors.bg.primary,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xl,
    maxHeight: '85%',
  },
  grabber: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.bg.divider,
    marginTop: spacing.sm,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.md,
  },
  headerSide: { width: 24 },
  headerTitle: { flex: 1, textAlign: 'center', marginHorizontal: spacing.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.bg.divider,
    backgroundColor: colors.bg.secondary,
    marginBottom: spacing.sm,
  },
  rowDisc: { width: 36, height: 36, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  rowText: { flex: 1, gap: 2 },
  newBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    marginBottom: spacing.md,
    ...elevation.card,
  },
  emptyState: { alignItems: 'center', marginVertical: spacing.xl, paddingHorizontal: spacing.lg, gap: spacing.sm },
  emptyDisc: { width: 56, height: 56, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { marginTop: spacing.xs },
  form: { marginBottom: spacing.md, gap: spacing.md },
  input: {
    borderWidth: 1,
    borderColor: colors.bg.divider,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    fontFamily: fonts.regular,
    fontSize: 16,
    color: colors.text.primary,
    backgroundColor: colors.bg.secondary,
  },
  inputMultiline: { minHeight: 72, textAlignVertical: 'top' },
  formActions: { flexDirection: 'row', gap: spacing.sm },
  cancelBtn: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: spacing.md },
  createBtn: {
    flex: 2,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    minHeight: 48,
  },
  createBtnOff: { opacity: 0.5 },
  list: { marginTop: spacing.xs },
  loading: { marginVertical: spacing.xl },
  emptyHint: { textAlign: 'center' },
});
