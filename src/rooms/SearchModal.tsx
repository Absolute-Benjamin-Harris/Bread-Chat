import React, { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, StyleSheet, TextInput, TouchableOpacity, View } from 'react-native';
import { initialWindowMetrics, SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { colors, fonts, Icon, radius, spacing, Text } from '../theme';
import { MatrixBridge } from '../bridge/MatrixBridge';
import { formatMessageTime } from './messageTime';

type SearchResult = { eventId: string; ts: number; sender: string; body: string };

// Search this chat's text messages for a phrase and jump to a result. Client-side
// search (E2EE bodies aren't server-searchable): the host paginates history back and
// matches locally, so the first search of a long chat can take a moment.
export function SearchModal({
  visible,
  bridge,
  roomId,
  accent,
  nameForUser,
  onClose,
  onSelect,
}: {
  visible: boolean;
  bridge: MatrixBridge;
  roomId: string;
  accent: string;
  nameForUser: (userId: string) => string;
  onClose: () => void;
  onSelect: (eventId: string) => void;
}) {
  const searchBridge = bridge;
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);

  // Reset when the sheet is closed so it opens fresh next time.
  useEffect(() => {
    if (!visible) {
      setQuery('');
      setResults([]);
      setSearched(false);
      setLoading(false);
    }
  }, [visible]);

  // Debounced search as you type.
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setResults([]);
      setSearched(false);
      setLoading(false);
      return;
    }
    setLoading(true);
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const r = await searchBridge.call<{ results: SearchResult[] }>('searchMessages', { roomId, query: q }, 60000);
        if (alive) setResults(r?.results ?? []);
      } catch {
        if (alive) setResults([]);
      } finally {
        if (alive) {
          setLoading(false);
          setSearched(true);
        }
      }
    }, 350);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [query, searchBridge, roomId]);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
          <View style={styles.header}>
            <TouchableOpacity onPress={onClose} hitSlop={12} style={styles.headerSide}>
              <Text variant="body" color={accent}>
                ‹ Back
              </Text>
            </TouchableOpacity>
            <Text variant="heading" style={styles.headerTitle}>
              Search
            </Text>
            <View style={styles.headerSide} />
          </View>

          <View style={styles.searchRow}>
            <Icon name="search" size={16} color={colors.text.tertiary} />
            <TextInput
              style={styles.searchInput}
              placeholder="Search messages"
              placeholderTextColor={colors.text.tertiary}
              value={query}
              onChangeText={setQuery}
              autoFocus
              autoCorrect={false}
              returnKeyType="search"
            />
            {query.length > 0 && (
              <TouchableOpacity onPress={() => setQuery('')} hitSlop={8} accessibilityLabel="Clear search">
                <Icon name="x" size={16} color={colors.text.tertiary} />
              </TouchableOpacity>
            )}
          </View>

          {loading ? (
            <ActivityIndicator style={styles.loading} color={accent} />
          ) : (
            <FlatList
              data={results}
              keyExtractor={(r) => r.eventId}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.listContent}
              renderItem={({ item }) => (
                <TouchableOpacity
                  style={styles.result}
                  activeOpacity={0.7}
                  onPress={() => onSelect(item.eventId)}
                  testID={`search-result-${item.eventId}`}
                >
                  <View style={styles.resultTop}>
                    <Text variant="label" color={accent} numberOfLines={1} style={styles.resultName}>
                      {nameForUser(item.sender)}
                    </Text>
                    <Text variant="meta" color={colors.text.tertiary}>
                      {formatMessageTime(item.ts)}
                    </Text>
                  </View>
                  <Text variant="body" color={colors.text.secondary} numberOfLines={2}>
                    {item.body}
                  </Text>
                </TouchableOpacity>
              )}
              ListEmptyComponent={
                query.trim() && searched ? (
                  <Text variant="body" color={colors.text.tertiary} style={styles.empty}>
                    No messages found
                  </Text>
                ) : null
              }
            />
          )}
        </SafeAreaView>
      </SafeAreaProvider>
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
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.bg.secondary,
  },
  searchInput: { flex: 1, paddingVertical: spacing.sm, color: colors.text.primary, fontSize: 16 },
  loading: { marginTop: spacing.xl },
  listContent: { paddingBottom: spacing.xl },
  result: {
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.bg.divider,
    gap: spacing.xs,
  },
  resultTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  resultName: { flexShrink: 1, fontFamily: fonts.semibold },
  empty: { textAlign: 'center', paddingTop: spacing.xl },
});
