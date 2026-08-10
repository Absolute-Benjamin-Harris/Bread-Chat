import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Dimensions,
  FlatList,
  Linking,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
// expo-image (not RN's <Image>) — its iOS loader resolves `ph://` photo-library
// URIs, which RN's built-in loader can't.
import { Image } from 'expo-image';
import { PanGestureHandler, State } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as MediaLibrary from 'expo-media-library/legacy';
import { colors, Icon, radius, spacing, Text } from '../theme';
import {
  assetMatchesTab,
  isGifFilename,
  MediaTab,
  snapHeight,
  SnapState,
  toggleSelection,
} from './photoTrayState';
import { formatDuration } from './videoMeta';

// A tight photo-grid gutter — deliberately smaller than the spacing tokens (which
// are tuned for UI chrome, not a Photos-style mosaic).
const GRID_GAP = 2;
const COLUMNS = 3;
const PAGE_SIZE = 60;
const DEFAULT_PEEK = 320; // fallback tray height before we've learned a keyboard height

const SCREEN = Dimensions.get('window');
// Width available to a single square cell: the row is `COLUMNS` cells with a gutter
// on both outer edges and between each column.
const CELL = Math.floor((SCREEN.width - GRID_GAP * (COLUMNS + 1)) / COLUMNS);

type Asset = MediaLibrary.Asset;

const TABS: { key: MediaTab; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'photos', label: 'Photos' },
  { key: 'videos', label: 'Videos' },
  { key: 'gifs', label: 'GIFs' },
];

export function PhotoTray({
  visible,
  initialHeight,
  accent,
  onClose,
  onSend,
  onEdit,
}: {
  visible: boolean;
  /** Last known keyboard height, so the tray opens where the keyboard was. */
  initialHeight: number;
  accent: string;
  onClose: () => void;
  /** Fired with the picked assets (in tap order) when the send button is tapped. */
  onSend: (assets: Asset[]) => void;
  /** Fired to edit a single picked photo before sending (Edit button, 1 photo only). */
  onEdit?: (asset: Asset) => void;
}) {
  const insets = useSafeAreaInsets();
  const peek = initialHeight > 0 ? initialHeight : DEFAULT_PEEK;
  // Full = grow up to just under the header/composer, leaving them visible as a bar.
  const full = Math.max(peek, SCREEN.height - insets.top - 132);
  const closeBelow = peek * 0.6;

  const [permission, requestPermission] = MediaLibrary.usePermissions();
  const granted = permission?.status === MediaLibrary.PermissionStatus.GRANTED;

  const [assets, setAssets] = useState<Asset[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<MediaTab>('all');
  const cursor = useRef<{ after?: string; hasNext: boolean }>({ hasNext: true });

  // Filter the loaded library by the active tab. Selection state is by id, so it
  // survives switching tabs — you can pick photos, gifs, and videos and send them
  // together. GIFs are their own slice (excluded from Photos).
  const isVideo = (a: Asset) => a.mediaType === MediaLibrary.MediaType.video;
  const isGif = (a: Asset) => isGifFilename(a.filename);
  const visibleAssets = assets.filter((a) =>
    assetMatchesTab(tab, { isVideo: isVideo(a), isGif: isGif(a) }),
  );

  // The animated tray height, plus a mirror ref we can read synchronously mid-drag.
  const height = useRef(new Animated.Value(peek)).current;
  const heightNow = useRef(peek);
  const dragStart = useRef(peek);
  useEffect(() => {
    const id = height.addListener(({ value }) => (heightNow.current = value));
    return () => height.removeListener(id);
  }, [height]);

  // Ask for permission the first time the tray is opened.
  useEffect(() => {
    if (visible && permission && !granted && permission.canAskAgain) {
      requestPermission();
    }
  }, [visible, permission, granted, requestPermission]);

  // Keep the tray mounted through its close animation: `visible` flipping false
  // (tapping the icon again, or tapping the conversation to dismiss) would
  // otherwise unmount it instantly with no exit transition. We stay rendered
  // until the collapse finishes.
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
    // `mounted` is intentionally not a dependency — it's set here, and including
    // it would re-fire the open animation on the render that mounts the tray.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, peek, height]);

  const loadMore = useCallback(async () => {
    if (loading || !cursor.current.hasNext) return;
    setLoading(true);
    try {
      const page = await MediaLibrary.getAssetsAsync({
        first: PAGE_SIZE,
        after: cursor.current.after,
        mediaType: [MediaLibrary.MediaType.photo, MediaLibrary.MediaType.video],
        sortBy: MediaLibrary.SortBy.creationTime,
      });
      cursor.current = { after: page.endCursor, hasNext: page.hasNextPage };
      // iOS can return the same asset across pages; dedupe by id so the grid's
      // FlatList keys stay unique.
      setAssets((prev) => {
        const seen = new Set(prev.map((a) => a.id));
        return [...prev, ...page.assets.filter((a) => !seen.has(a.id))];
      });
    } finally {
      setLoading(false);
    }
  }, [loading]);

  // Load the first page once access is granted.
  useEffect(() => {
    if (granted && assets.length === 0 && cursor.current.hasNext) void loadMore();
  }, [granted, assets.length, loadMore]);

  // A tab can be empty while its media sit deeper in the library (e.g. no videos in
  // the first page). Keep paging until the active tab has something or we run out,
  // so we never show a false "No videos"/"No photos".
  useEffect(() => {
    if (granted && !loading && visibleAssets.length === 0 && cursor.current.hasNext) {
      void loadMore();
    }
  }, [granted, loading, visibleAssets.length, tab, loadMore]);

  // Gather the picked assets in tap order and hand them to the parent to send.
  const handleSend = useCallback(() => {
    if (selected.length === 0) return;
    const byId = new Map(assets.map((a) => [a.id, a]));
    const picked = selected.map((id) => byId.get(id)).filter((a): a is Asset => !!a);
    onSend(picked);
    setSelected([]);
    onClose();
  }, [selected, assets, onSend, onClose]);

  // The single photo eligible for editing (exactly one selected; not a video, and not a
  // GIF — the editor captures a static frame, which would flatten an animation).
  const single = selected.length === 1 ? assets.find((a) => a.id === selected[0]) : undefined;
  const editable = single && !isVideo(single) && !isGif(single) ? single : undefined;

  const settle = useCallback(
    (target: SnapState) => {
      if (target === 'closed') {
        Animated.timing(height, {
          toValue: 0,
          duration: 160,
          useNativeDriver: false,
        }).start(() => onClose());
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
    // Typed structurally so the one handler satisfies both onGestureEvent (ACTIVE
    // frames) and onHandlerStateChange (BEGAN/END/CANCELLED).
    (e: { nativeEvent: { state: number; translationY: number; velocityY: number } }) => {
      const { state, translationY, velocityY } = e.nativeEvent;
      if (state === State.BEGAN) {
        dragStart.current = heightNow.current;
        return;
      }
      if (state === State.ACTIVE) {
        const next = Math.min(full, Math.max(0, dragStart.current - translationY));
        height.setValue(next);
        return;
      }
      if (state === State.END || state === State.CANCELLED) {
        settle(snapHeight({ height: heightNow.current, velocity: velocityY / 1000 }, { peek, full, closeBelow }));
      }
    },
    [height, full, peek, closeBelow, settle],
  );

  if (!mounted) return null;

  return (
    <Animated.View style={[styles.tray, { height }]}>
      {/* Drag handle — grab and pull up for full screen, down to dismiss. */}
      <PanGestureHandler onGestureEvent={onDrag} onHandlerStateChange={onDrag}>
        <View style={styles.handleZone}>
          <View style={styles.grabber} />
        </View>
      </PanGestureHandler>

      {!granted ? (
        <PermissionPrompt
          permission={permission}
          accent={accent}
          onRequest={requestPermission}
        />
      ) : (
        <>
        <View style={styles.tabs}>
          {TABS.map(({ key, label }) => {
            const active = tab === key;
            return (
              <TouchableOpacity
                key={key}
                onPress={() => setTab(key)}
                activeOpacity={0.7}
                style={[styles.tab, active && { borderBottomColor: accent }]}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
              >
                <Text
                  variant={active ? 'bodyStrong' : 'body'}
                  color={active ? accent : colors.text.tertiary}
                >
                  {label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <FlatList
          data={visibleAssets}
          keyExtractor={(a) => a.id}
          numColumns={COLUMNS}
          contentContainerStyle={styles.grid}
          columnWrapperStyle={styles.gridRow}
          onEndReached={() => void loadMore()}
          onEndReachedThreshold={0.6}
          ListFooterComponent={
            loading ? <ActivityIndicator style={styles.footer} color={colors.text.tertiary} /> : null
          }
          ListEmptyComponent={
            loading ? null : (
              <Text variant="meta" color={colors.text.tertiary} style={styles.emptyTab}>
                {tab === 'videos'
                  ? 'No videos'
                  : tab === 'photos'
                    ? 'No photos'
                    : tab === 'gifs'
                      ? 'No GIFs'
                      : 'No media'}
              </Text>
            )
          }
          renderItem={({ item }) => (
            <PhotoCell
              uri={item.uri}
              isVideo={item.mediaType === MediaLibrary.MediaType.video}
              durationMs={item.duration * 1000}
              selected={selected.includes(item.id)}
              order={selected.indexOf(item.id) + 1}
              accent={accent}
              onPress={() => setSelected((prev) => toggleSelection(prev, item.id))}
            />
          )}
        />
        </>
      )}

      {granted && permission?.accessPrivileges === 'limited' && (
        <TouchableOpacity
          style={styles.manage}
          onPress={() => void MediaLibrary.presentPermissionsPickerAsync()}
          accessibilityRole="button"
          accessibilityLabel="Manage which photos are shared"
        >
          <Text variant="meta" color={accent}>Manage</Text>
        </TouchableOpacity>
      )}

      {/* Edit is offered only for a single picked photo (not videos, not albums). */}
      {onEdit && editable && (
        <TouchableOpacity
          style={styles.editBtn}
          activeOpacity={0.85}
          onPress={() => {
            onEdit(editable);
            setSelected([]);
            onClose();
          }}
          accessibilityRole="button"
          accessibilityLabel="Edit photo"
        >
          <Icon name="edit-2" size={18} color={colors.text.primary} />
          <Text style={styles.editText} color={colors.text.primary}>
            Edit
          </Text>
        </TouchableOpacity>
      )}

      {selected.length > 0 && (
        <TouchableOpacity
          style={[styles.send, { backgroundColor: accent }]}
          activeOpacity={0.85}
          onPress={handleSend}
          accessibilityRole="button"
          accessibilityLabel={`Send ${selected.length} photo${selected.length > 1 ? 's' : ''}`}
        >
          <Icon name="arrow-up" size={24} color={colors.text.onAccent} />
          <View style={[styles.countBadge, { borderColor: accent }]}>
            <Text style={styles.countText} color={accent}>{selected.length}</Text>
          </View>
        </TouchableOpacity>
      )}
    </Animated.View>
  );
}

function PhotoCell({
  uri,
  isVideo,
  durationMs,
  selected,
  order,
  accent,
  onPress,
}: {
  uri: string;
  isVideo: boolean;
  durationMs: number;
  selected: boolean;
  order: number;
  accent: string;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity activeOpacity={0.8} onPress={onPress} style={styles.cell}>
      <Image source={{ uri }} style={styles.thumb} contentFit="cover" recyclingKey={uri} />
      {isVideo && (
        <View style={styles.durationBadge}>
          <Icon name="play" size={9} color={colors.text.primary} />
          <Text style={styles.durationText} color={colors.text.primary}>
            {formatDuration(durationMs)}
          </Text>
        </View>
      )}
      {selected && <View style={styles.selectedOverlay} />}
      <View style={[styles.tick, selected ? { backgroundColor: accent, borderColor: accent } : styles.tickEmpty]}>
        {selected && <Text style={styles.tickNum} color={colors.text.onAccent}>{order}</Text>}
      </View>
    </TouchableOpacity>
  );
}

function PermissionPrompt({
  permission,
  accent,
  onRequest,
}: {
  permission: MediaLibrary.PermissionResponse | null;
  accent: string;
  onRequest: () => void;
}) {
  const blocked = permission != null && !permission.canAskAgain;
  return (
    <View style={styles.prompt}>
      <Icon name="image" size={32} color={colors.text.tertiary} />
      <Text variant="body" color={colors.text.secondary} style={styles.promptText}>
        {blocked
          ? 'Photo access is off. Enable it in Settings to share photos.'
          : 'Allow access to your photos to share them here.'}
      </Text>
      <TouchableOpacity
        style={[styles.promptBtn, { borderColor: accent }]}
        onPress={() => (blocked ? void Linking.openSettings() : onRequest())}
        accessibilityRole="button"
      >
        <Text variant="bodyStrong" color={accent}>{blocked ? 'Open Settings' : 'Allow access'}</Text>
      </TouchableOpacity>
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
  tabs: {
    flexDirection: 'row',
    paddingHorizontal: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.bg.divider,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: spacing.sm,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  emptyTab: { textAlign: 'center', paddingVertical: spacing.xxl },
  grabber: {
    width: 40,
    height: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.bg.divider,
  },
  grid: { paddingHorizontal: GRID_GAP, paddingBottom: spacing.xxl },
  gridRow: { gap: GRID_GAP, marginBottom: GRID_GAP },
  cell: {
    width: CELL,
    height: CELL,
    backgroundColor: colors.bg.secondary,
  },
  thumb: { width: '100%', height: '100%' },
  selectedOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.28)',
  },
  tick: {
    position: 'absolute',
    top: spacing.xs,
    right: spacing.xs,
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tickEmpty: { borderColor: colors.text.primary, backgroundColor: 'rgba(0, 0, 0, 0.25)' },
  tickNum: { fontSize: 12, lineHeight: 15 },
  durationBadge: {
    position: 'absolute',
    left: spacing.xs,
    bottom: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: radius.sm,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
  },
  durationText: { fontSize: 10, lineHeight: 13 },
  footer: { paddingVertical: spacing.md },
  manage: {
    position: 'absolute',
    top: spacing.xs,
    right: spacing.md,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
  },
  prompt: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, gap: spacing.md },
  promptText: { textAlign: 'center' },
  promptBtn: {
    borderWidth: 1.5,
    borderRadius: radius.pill,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
  send: {
    position: 'absolute',
    right: spacing.lg,
    bottom: spacing.lg,
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editBtn: {
    position: 'absolute',
    right: spacing.lg + 52 + spacing.sm,
    bottom: spacing.lg,
    height: 52,
    paddingHorizontal: spacing.lg,
    borderRadius: 26,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.bg.elevated,
  },
  editText: { fontSize: 15 },
  countBadge: {
    position: 'absolute',
    top: -2,
    right: -2,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg.primary,
  },
  countText: { fontSize: 11, lineHeight: 14 },
});
