import React, { useMemo, useState } from 'react';
import {
  Dimensions,
  Modal,
  Platform,
  SectionList,
  StyleSheet,
  Text as RNText,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, DEFAULT_CHAT_THEME, Icon, radius, spacing, Text } from '../theme';
import { EmojiEntry, EMOJI_CATEGORIES } from './emojiCatalog';

// A focused single-emoji picker: search + the full native-glyph catalogue in a
// virtualised grid. Used to choose a custom message reaction (the "+" in the
// long-press reaction bar). Picking one calls onPick and closes.

const COLS = 8;
const H_PAD = spacing.md;
const CELL = Math.floor((Dimensions.get('window').width - H_PAD * 2) / COLS);

function chunk<T>(arr: T[], n: number): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < arr.length; i += n) rows.push(arr.slice(i, i + n));
  return rows;
}

// Emoji matching a search query — by name substring or the glyph itself. Empty
// query returns [] (the caller shows the full categorised catalogue instead).
export function emojiMatches(query: string): EmojiEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const matches: EmojiEntry[] = [];
  for (const c of EMOJI_CATEGORIES) {
    for (const e of c.emojis) if (e.n.includes(q) || e.c === q) matches.push(e);
  }
  return matches;
}

export function EmojiPickerModal({
  visible,
  selected = [],
  accent = DEFAULT_CHAT_THEME,
  onPick,
  onClose,
}: {
  visible: boolean;
  // Emoji I've already reacted with — highlighted in the grid.
  selected?: string[];
  accent?: string;
  onPick: (emoji: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const selectedSet = useMemo(() => new Set(selected), [selected]);

  // With a query, collapse to a single filtered "Results" section (match by name or
  // the glyph itself); otherwise show every category with sticky headers.
  const sections = useMemo(() => {
    if (query.trim()) return [{ title: 'Results', data: chunk(emojiMatches(query), COLS) }];
    return EMOJI_CATEGORIES.map((c) => ({ title: c.name, data: chunk(c.emojis, COLS) }));
  }, [query]);

  const pick = (e: string) => {
    onPick(e);
    setQuery('');
    onClose();
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <TouchableOpacity onPress={onClose} hitSlop={12} style={styles.headerSide}>
            <Text variant="body" color={colors.accent.coral}>
              ‹ Back
            </Text>
          </TouchableOpacity>
          <Text variant="heading" style={styles.headerTitle}>
            React
          </Text>
          <View style={styles.headerSide} />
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
                const isSelected = selectedSet.has(e.c);
                return (
                  <TouchableOpacity
                    key={e.c}
                    onPress={() => pick(e.c)}
                    activeOpacity={0.6}
                    accessibilityLabel={e.n}
                    accessibilityState={{ selected: isSelected }}
                    style={[styles.emojiCell, isSelected && [styles.emojiCellOn, { borderColor: accent }]]}
                  >
                    <RNText style={[styles.emojiGlyph, Platform.OS === 'android' && styles.emojiFont]}>
                      {e.c}
                    </RNText>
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
  headerTitle: { flex: 1, textAlign: 'center' },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: H_PAD,
    marginTop: spacing.sm,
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
  emojiGlyph: { fontSize: 28, lineHeight: 34 },
  // Android's system emoji font lacks flags + the newest emojis (blank glyphs); render the
  // single-emoji picker cells with the bundled full Unicode-16 colour font instead.
  emojiFont: { fontFamily: 'NotoColorEmoji' },
});
