import React, { useEffect, useMemo, useState } from 'react';
import {
  Dimensions,
  Modal,
  SectionList,
  StyleSheet,
  Text as RNText,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, DEFAULT_CHAT_THEME, Icon, radius, spacing, Text } from '../theme';
import { EMOJI_CATEGORIES } from './emojiCatalog';
import { emojiMatches } from './EmojiPickerModal';
import {
  DEFAULT_QUICK_REACTIONS,
  MAX_QUICK_REACTIONS,
  toggleQuickReaction,
} from './quickReactions';

// Edit the personal quick-react bar: the current set sits at the top (tap to
// remove), and the full searchable catalogue below toggles membership (tap to add,
// tap an in-list glyph to remove). A single modal — no nested pickers. Changes are
// handed back via onSave when the sheet closes.

const COLS = 8;
const H_PAD = spacing.md;
const CELL = Math.floor((Dimensions.get('window').width - H_PAD * 2) / COLS);

function chunk<T>(arr: T[], n: number): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < arr.length; i += n) rows.push(arr.slice(i, i + n));
  return rows;
}

export function QuickReactionsEditor({
  visible,
  reactions,
  accent = DEFAULT_CHAT_THEME,
  onSave,
  onClose,
}: {
  visible: boolean;
  reactions: string[];
  accent?: string;
  onSave: (list: string[]) => void;
  onClose: () => void;
}) {
  const [list, setList] = useState<string[]>(reactions);
  const [query, setQuery] = useState('');

  // Reset the working copy from the source list each time the editor opens.
  useEffect(() => {
    if (visible) {
      setList(reactions);
      setQuery('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const sections = useMemo(() => {
    if (query.trim()) return [{ title: 'Results', data: chunk(emojiMatches(query), COLS) }];
    return EMOJI_CATEGORIES.map((c) => ({ title: c.name, data: chunk(c.emojis, COLS) }));
  }, [query]);

  const inList = useMemo(() => new Set(list), [list]);
  const full = list.length >= MAX_QUICK_REACTIONS;

  const toggle = (e: string) => setList((cur) => toggleQuickReaction(cur, e));
  const remove = (e: string) => setList((cur) => cur.filter((x) => x !== e));

  // Persist on close; never save an empty bar (fall back to the default set).
  const close = () => {
    onSave(list.length ? list : [...DEFAULT_QUICK_REACTIONS]);
    onClose();
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close}>
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <TouchableOpacity onPress={close} hitSlop={12} style={styles.headerSide}>
            <Text variant="body" color={colors.accent.coral}>
              ‹ Back
            </Text>
          </TouchableOpacity>
          <Text variant="heading" style={styles.headerTitle}>
            Quick Reactions
          </Text>
          <TouchableOpacity
            onPress={() => setList([...DEFAULT_QUICK_REACTIONS])}
            hitSlop={12}
            style={[styles.headerSide, styles.headerRight]}
          >
            <Text variant="body" color={colors.text.secondary}>
              Reset
            </Text>
          </TouchableOpacity>
        </View>

        {/* The current bar. Tap a glyph to drop it. */}
        <View style={styles.currentBlock}>
          <Text variant="label" color={colors.text.tertiary} style={styles.blockLabel}>
            Your reactions ({list.length}/{MAX_QUICK_REACTIONS}) · tap to remove
          </Text>
          <View style={styles.currentRow}>
            {list.map((e) => (
              <TouchableOpacity
                key={e}
                onPress={() => remove(e)}
                activeOpacity={0.6}
                accessibilityLabel={`Remove ${e}`}
                style={[styles.currentChip, { borderColor: accent }]}
              >
                <RNText style={styles.currentGlyph}>{e}</RNText>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        <View style={styles.searchRow}>
          <Icon name="search" size={16} color={colors.text.tertiary} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search emoji"
            placeholderTextColor={colors.text.tertiary}
            value={query}
            onChangeText={setQuery}
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="search"
          />
          {query.length > 0 && (
            <TouchableOpacity onPress={() => setQuery('')} hitSlop={8} accessibilityLabel="Clear search">
              <Icon name="x" size={16} color={colors.text.tertiary} />
            </TouchableOpacity>
          )}
        </View>

        <SectionList
          sections={sections}
          keyExtractor={(_row, i) => String(i)}
          keyboardShouldPersistTaps="handled"
          stickySectionHeadersEnabled
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <Text variant="body" color={colors.text.tertiary} style={styles.empty}>
              No emoji found
            </Text>
          }
          renderSectionHeader={({ section }) => (
            <Text variant="label" color={colors.text.secondary} style={styles.sectionHeader}>
              {section.title}
            </Text>
          )}
          renderItem={({ item: row }) => (
            <View style={styles.emojiRow}>
              {row.map((e) => {
                const selected = inList.has(e.c);
                // Full and not already chosen → can't add; dim it.
                const disabled = full && !selected;
                return (
                  <TouchableOpacity
                    key={e.c}
                    onPress={() => toggle(e.c)}
                    disabled={disabled}
                    activeOpacity={0.6}
                    accessibilityLabel={e.n}
                    accessibilityState={{ selected }}
                    style={[
                      styles.emojiCell,
                      selected && [styles.emojiCellOn, { borderColor: accent }],
                      disabled && styles.emojiCellOff,
                    ]}
                  >
                    <RNText style={styles.emojiGlyph}>{e.c}</RNText>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
          initialNumToRender={12}
          windowSize={9}
          removeClippedSubviews
        />
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg.primary },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.bg.divider,
  },
  headerSide: { width: 70 },
  headerRight: { alignItems: 'flex-end' },
  headerTitle: { flex: 1, textAlign: 'center' },
  currentBlock: { paddingHorizontal: H_PAD, paddingTop: spacing.md },
  blockLabel: { marginBottom: spacing.sm },
  currentRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  currentChip: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    backgroundColor: colors.bg.elevated,
  },
  currentGlyph: { fontSize: 26, lineHeight: 44, textAlign: 'center', includeFontPadding: false },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: H_PAD,
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.bg.secondary,
  },
  searchInput: { flex: 1, paddingVertical: spacing.sm, color: colors.text.primary, fontSize: 16 },
  listContent: { paddingHorizontal: H_PAD, paddingBottom: spacing.xl },
  sectionHeader: {
    backgroundColor: colors.bg.primary,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
  },
  empty: { textAlign: 'center', paddingTop: spacing.xl },
  emojiRow: { flexDirection: 'row' },
  emojiCell: {
    width: CELL,
    height: CELL,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  emojiCellOn: { backgroundColor: colors.bg.elevated },
  emojiCellOff: { opacity: 0.3 },
  emojiGlyph: { fontSize: 28, lineHeight: 34 },
});
