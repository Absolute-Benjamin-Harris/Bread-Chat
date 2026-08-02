import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Dimensions,
  FlatList,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { PanGestureHandler, State } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, Icon, radius, spacing, Text } from '../theme';
import { snapHeight, SnapState } from './photoTrayState';
import { GifItem, giphyApiKey, parseGifs, searchUrl, trendingUrl } from './giphy';

const GRID_GAP = 4;
const COLUMNS = 2;
const PAGE_SIZE = 24;
const DEFAULT_PEEK = 320;

const SCREEN = Dimensions.get('window');
const CELL_W = Math.floor((SCREEN.width - GRID_GAP * (COLUMNS + 1)) / COLUMNS);

export function GifTray({
  visible,
  initialHeight,
  accent,
  onClose,
  onSelect,
}: {
  visible: boolean;
  /** Last known keyboard height, so the tray opens where the keyboard was. */
  initialHeight: number;
  accent: string;
  onClose: () => void;
  /** Fired with the chosen GIF; the parent downloads, encrypts and sends it. */
  onSelect: (gif: GifItem) => void;
}) {
  const insets = useSafeAreaInsets();
  const peek = initialHeight > 0 ? initialHeight : DEFAULT_PEEK;
  const full = Math.max(peek, SCREEN.height - insets.top - 132);
  const closeBelow = peek * 0.6;

  const apiKey = useMemo(() => giphyApiKey(), []);
  const [queryText, setQueryText] = useState('');
  const [gifs, setGifs] = useState<GifItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Bumped on each new search so a slow in-flight request can't overwrite a newer one.
  const reqId = useRef(0);

  const height = useRef(new Animated.Value(peek)).current;
  const heightNow = useRef(peek);
  const dragStart = useRef(peek);
  useEffect(() => {
    const id = height.addListener(({ value }) => (heightNow.current = value));
    return () => height.removeListener(id);
  }, [height]);

  const load = useCallback(
    async (q: string, reset: boolean) => {
      if (!apiKey) {
        setError('nokey');
        return;
      }
      if (loading) return;
      const mine = ++reqId.current;
      setLoading(true);
      setError(null);
      try {
        const offset = reset ? 0 : gifs.length;
        const trimmed = q.trim();
        const url = trimmed
          ? searchUrl(apiKey, trimmed, { limit: PAGE_SIZE, offset })
          : trendingUrl(apiKey, { limit: PAGE_SIZE, offset });
        const res = await fetch(url);
        if (!res.ok) throw new Error(`GIPHY ${res.status}`);
        const items = parseGifs(await res.json());
        // A newer search superseded this one mid-flight — drop the stale result.
        if (mine !== reqId.current) return;
        setGifs((prev) => {
          if (reset) return items;
          const seen = new Set(prev.map((g) => g.id));
          return [...prev, ...items.filter((g) => !seen.has(g.id))];
        });
      } catch {
        if (mine === reqId.current) setError('fetch');
      } finally {
        if (mine === reqId.current) setLoading(false);
      }
    },
    [apiKey, gifs.length, loading],
  );

  // Debounce keystrokes into one request; also drives the initial trending load
  // (empty query) the first time the tray opens.
  useEffect(() => {
    if (!visible) return;
    const t = setTimeout(() => void load(queryText, true), 300);
    return () => clearTimeout(t);
    // `load` is intentionally omitted — it changes as results grow (gifs.length),
    // which would re-fire the search; we only want to react to the query/visibility.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryText, visible]);

  // Mount through the close animation (see PhotoTray for the same pattern).
  const [mounted, setMounted] = useState(visible);
  useEffect(() => {
    if (visible) {
      setMounted(true);
      height.setValue(0);
      Animated.timing(height, { toValue: peek, duration: 180, useNativeDriver: false }).start();
    } else {
      Animated.timing(height, { toValue: 0, duration: 160, useNativeDriver: false }).start(({ finished }) => {
        if (finished) setMounted(false);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, peek, height]);

  const settle = useCallback(
    (target: SnapState) => {
      if (target === 'closed') {
        Animated.timing(height, { toValue: 0, duration: 160, useNativeDriver: false }).start(() => onClose());
        return;
      }
      Animated.spring(height, {
        toValue: target === 'full' ? full : peek,
        useNativeDriver: false,
        bounciness: 4,
      }).start();
    },
    [height, full, peek, onClose],
  );

  const onDrag = useCallback(
    (e: { nativeEvent: { state: number; translationY: number; velocityY: number } }) => {
      const { state, translationY, velocityY } = e.nativeEvent;
      if (state === State.BEGAN) {
        dragStart.current = heightNow.current;
        return;
      }
      if (state === State.ACTIVE) {
        height.setValue(Math.min(full, Math.max(0, dragStart.current - translationY)));
        return;
      }
      if (state === State.END || state === State.CANCELLED) {
        settle(snapHeight({ height: heightNow.current, velocity: velocityY / 1000 }, { peek, full, closeBelow }));
      }
    },
    [height, full, peek, closeBelow, settle],
  );

  const handlePick = useCallback(
    (gif: GifItem) => {
      onSelect(gif);
      onClose();
    },
    [onSelect, onClose],
  );

  if (!mounted) return null;

  return (
    <Animated.View style={[styles.tray, { height }]}>
      {/* The whole top chrome (grabber + search bar) is the drag surface, so a
          pull-up anywhere in the header grows the tray to full screen — the grid
          below keeps its own scroll. Taps fall through to the search input; only a
          deliberate vertical drag engages the pan handler. */}
      <PanGestureHandler
        onGestureEvent={onDrag}
        onHandlerStateChange={onDrag}
        activeOffsetY={[-10, 10]}
      >
        <View>
          <View style={styles.handleZone}>
            <View style={styles.grabber} />
          </View>
          <View style={styles.searchBar}>
            <Icon name="search" size={18} color={colors.text.tertiary} />
            <TextInput
              style={styles.searchInput}
              placeholder="Search GIPHY"
              placeholderTextColor={colors.text.tertiary}
              value={queryText}
              onChangeText={setQueryText}
              autoCorrect={false}
              returnKeyType="search"
              accessibilityLabel="Search GIFs"
            />
            {queryText.length > 0 && (
              <TouchableOpacity onPress={() => setQueryText('')} hitSlop={8} accessibilityLabel="Clear search">
                <Icon name="x" size={16} color={colors.text.tertiary} />
              </TouchableOpacity>
            )}
          </View>
        </View>
      </PanGestureHandler>

      {error === 'nokey' ? (
        <Message text="GIF search isn't set up — add a GIPHY API key to enable it." />
      ) : error === 'fetch' && gifs.length === 0 ? (
        <Message
          text="Couldn't load GIFs. Check your connection and try again."
          action={{ label: 'Retry', onPress: () => void load(queryText, true), accent }}
        />
      ) : (
        <FlatList
          data={gifs}
          keyExtractor={(g) => g.id}
          numColumns={COLUMNS}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.grid}
          columnWrapperStyle={styles.gridRow}
          onEndReached={() => void load(queryText, false)}
          onEndReachedThreshold={0.6}
          ListEmptyComponent={
            loading ? null : (
              <Message text={queryText.trim() ? 'No GIFs found.' : 'No trending GIFs right now.'} />
            )
          }
          ListFooterComponent={
            <View style={styles.footer}>
              {loading && <ActivityIndicator color={colors.text.tertiary} />}
              <Text variant="meta" color={colors.text.tertiary} style={styles.attribution}>
                Powered by GIPHY
              </Text>
            </View>
          }
          renderItem={({ item }) => <GifCell gif={item} onPress={() => handlePick(item)} />}
        />
      )}
    </Animated.View>
  );
}

function GifCell({ gif, onPress }: { gif: GifItem; onPress: () => void }) {
  const ratio = gif.previewWidth > 0 && gif.previewHeight > 0 ? gif.previewWidth / gif.previewHeight : 1;
  // Clamp so extreme aspect ratios don't produce a one-pixel-tall or huge cell.
  const h = Math.round(CELL_W / Math.min(Math.max(ratio, 0.6), 2.2));
  return (
    <TouchableOpacity activeOpacity={0.8} onPress={onPress} style={[styles.cell, { height: h }]}>
      <Image
        source={{ uri: gif.previewUrl }}
        style={styles.thumb}
        contentFit="cover"
        recyclingKey={gif.id}
        accessibilityLabel={gif.title}
      />
    </TouchableOpacity>
  );
}

function Message({
  text,
  action,
}: {
  text: string;
  action?: { label: string; onPress: () => void; accent: string };
}) {
  return (
    <View style={styles.message}>
      <Text variant="body" color={colors.text.secondary} style={styles.messageText}>
        {text}
      </Text>
      {action && (
        <TouchableOpacity
          style={[styles.retry, { borderColor: action.accent }]}
          onPress={action.onPress}
          accessibilityRole="button"
        >
          <Text variant="bodyStrong" color={action.accent}>
            {action.label}
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  tray: {
    backgroundColor: colors.bg.primary,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.bg.divider,
    overflow: 'hidden',
  },
  handleZone: { height: 24, alignItems: 'center', justifyContent: 'center' },
  grabber: { width: 40, height: 5, borderRadius: radius.pill, backgroundColor: colors.bg.divider },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.md,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    height: 40,
    borderRadius: radius.pill,
    backgroundColor: colors.bg.secondary,
  },
  searchInput: { flex: 1, color: colors.text.primary, fontSize: 15, padding: 0 },
  grid: { paddingHorizontal: GRID_GAP, paddingBottom: spacing.xxl },
  gridRow: { gap: GRID_GAP, marginBottom: GRID_GAP },
  cell: { width: CELL_W, backgroundColor: colors.bg.secondary, borderRadius: radius.sm, overflow: 'hidden' },
  thumb: { width: '100%', height: '100%' },
  footer: { paddingVertical: spacing.md, alignItems: 'center', gap: spacing.sm },
  attribution: { letterSpacing: 0.5 },
  message: { padding: spacing.xl, alignItems: 'center', gap: spacing.md },
  messageText: { textAlign: 'center' },
  retry: { borderWidth: 1.5, borderRadius: radius.pill, paddingVertical: spacing.sm, paddingHorizontal: spacing.lg },
});
