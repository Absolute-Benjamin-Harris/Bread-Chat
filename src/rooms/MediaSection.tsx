import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  FlatList,
  Modal,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { initialWindowMetrics, SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import * as MediaLibrary from 'expo-media-library/legacy';
import { colors, Icon, radius, spacing, Surface, Text } from '../theme';
import { useApp } from '../app/AppContext';
import { resolveMedia, useMedia, useThumbnail } from './useMedia';
import { saveDataUriToLibrary } from './saveMedia';
import { ImageViewer } from './ImageViewer';
import { VideoPlayer } from './VideoPlayer';
import { formatDuration } from './videoMeta';

/** One image/video in the room's media list (see the WebView `collectRoomMedia`). */
export interface MediaItem {
  eventId: string;
  kind: 'image' | 'video';
  durationMs: number;
  hasThumbnail: boolean;
}

// How many thumbnails to show inline before offering "View more".
const PREVIEW_COUNT = 12;
const COLS = 4;

const { width: SCREEN_W } = Dimensions.get('window');
// Inline grid tile size: card is inset by xl each side and padded by md each side,
// with sm gaps between COLS tiles.
const CARD_INNER = SCREEN_W - spacing.xl * 2 - spacing.md * 2;
const TILE = Math.floor((CARD_INNER - spacing.sm * (COLS - 1)) / COLS);
// Full-screen gallery grid (3 columns across the screen with sm gaps + md padding).
const GALLERY_COLS = 3;
const GALLERY_TILE = Math.floor(
  (SCREEN_W - spacing.md * 2 - spacing.sm * (GALLERY_COLS - 1)) / GALLERY_COLS,
);

// Safety cap on how far back the media scan walks (pages of ~100 events). Well
// beyond a multi-year chat, but bounds a pathological room so it can't loop forever.
const MAX_SCAN_PAGES = 600;

/**
 * All image + video items in this room, newest first. Starts from whatever history
 * is already loaded, then walks the full timeline backwards in the background so
 * even a chat spanning years lists every item (filling in as pagination proceeds).
 * Also refreshes when new media arrive.
 */
export function useRoomMedia(roomId: string): MediaItem[] {
  const { bridge: appBridge } = useApp();
  const bridge = appBridge;
  const [media, setMedia] = useState<MediaItem[]>([]);
  useEffect(() => {
    let alive = true;
    const apply = (items: MediaItem[]) => {
      if (alive) setMedia(items);
    };

    // Show what's already loaded immediately, then page back to the room's start,
    // updating after each page so the grid/gallery fill in progressively.
    (async () => {
      try {
        apply((await bridge.call<{ media: MediaItem[] }>('listRoomMedia', { roomId })).media);
      } catch {
        /* keep going — pagination will populate it */
      }
      for (let i = 0; i < MAX_SCAN_PAGES && alive; i++) {
        try {
          const r = await bridge.call<{ media: MediaItem[]; done: boolean }>(
            'paginateRoomMedia',
            { roomId },
            30000,
          );
          if (!alive) return;
          apply(r.media);
          if (r.done) break;
        } catch {
          break; // network hiccup — stop; reopening the screen retries
        }
      }
    })();

    // New media (or newly paged-in history) should appear without leaving.
    const off = bridge.on('timeline-changed', (d) => {
      if ((d as any)?.roomId === roomId) {
        bridge
          .call<{ media: MediaItem[] }>('listRoomMedia', { roomId })
          .then((r) => apply(r.media))
          .catch(() => {});
      }
    });
    return () => {
      alive = false;
      off();
    };
  }, [bridge, roomId]);
  return media;
}

// A single decrypted thumbnail; a neutral placeholder holds the space until the
// bytes resolve (or if the decrypt fails). Videos show their poster (or a dark tile
// when none) with a play badge + duration overlay.
function MediaThumb({
  roomId,
  item,
  size,
  onPress,
}: {
  roomId: string;
  item: MediaItem;
  size: number;
  onPress: () => void;
}) {
  const isVideo = item.kind === 'video';
  // Both hooks always run (stable order); each resolves only for a non-null id.
  const imageUri = useMedia(roomId, isVideo ? null : item.eventId);
  const posterUri = useThumbnail(roomId, isVideo && item.hasThumbnail ? item.eventId : null);
  const uri = isVideo ? posterUri : imageUri;
  return (
    <TouchableOpacity
      activeOpacity={0.8}
      onPress={onPress}
      style={[styles.tile, { width: size, height: size }]}
      accessibilityRole="imagebutton"
      accessibilityLabel={isVideo ? 'Video' : 'Photo'}
    >
      {uri ? (
        <Image source={{ uri }} style={{ width: size, height: size }} contentFit="cover" />
      ) : (
        !isVideo && <ActivityIndicator color={colors.text.tertiary} />
      )}
      {isVideo && (
        <>
          <View style={styles.tilePlay}>
            <Icon name="play" size={16} color={colors.text.primary} />
          </View>
          <View style={styles.tileDuration}>
            <Text style={styles.tileDurationText} color={colors.text.primary}>
              {formatDuration(item.durationMs)}
            </Text>
          </View>
        </>
      )}
    </TouchableOpacity>
  );
}

// The "Media" block on the chat details screen: a grid of the most recent photos,
// a "View more" button into a full scrollable gallery, and the shared full-screen
// viewer. Owns its own viewer + gallery state so the parent stays simple.
export function MediaSection({ roomId, accent }: { roomId: string; accent: string }) {
  const { bridge } = useApp();
  const media = useRoomMedia(roomId);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [videoId, setVideoId] = useState<string | null>(null);
  const [galleryOpen, setGalleryOpen] = useState(false);

  const preview = media.slice(0, PREVIEW_COUNT);
  const hasMore = media.length > PREVIEW_COUNT;
  // The full-screen image viewer swipes across photos only, so it needs the image
  // ids (a tapped photo maps to its index within them); videos open the player.
  const imageIds = useMemo(() => media.filter((m) => m.kind === 'image').map((m) => m.eventId), [media]);
  const openItem = (item: MediaItem) => {
    if (item.kind === 'video') setVideoId(item.eventId);
    else setViewerIndex(imageIds.indexOf(item.eventId));
  };

  // Decrypt (cached) and add to the device library; the viewer awaits the result.
  const saveImage = async (eventId: string): Promise<boolean> => {
    try {
      const perm = await MediaLibrary.requestPermissionsAsync();
      if (perm.status !== 'granted') {
        Alert.alert('Photo access needed', 'Enable photo access in Settings to save photos.');
        return false;
      }
      await saveDataUriToLibrary(await resolveMedia(bridge, roomId, eventId));
      return true;
    } catch (e) {
      Alert.alert('Could not save', String(e));
      return false;
    }
  };

  return (
    <>
      <Text variant="label" color={colors.text.tertiary} style={styles.sectionLabel}>
        Media
      </Text>
      <Surface variant="elevated" style={styles.card}>
        {media.length === 0 ? (
          <Text variant="meta" color={colors.text.tertiary} style={styles.empty}>
            No media yet
          </Text>
        ) : (
          <>
            <View style={styles.grid}>
              {preview.map((item) => (
                <MediaThumb
                  key={item.eventId}
                  roomId={roomId}
                  item={item}
                  size={TILE}
                  onPress={() => openItem(item)}
                />
              ))}
            </View>
            {hasMore && (
              <TouchableOpacity
                style={styles.viewMore}
                activeOpacity={0.7}
                onPress={() => setGalleryOpen(true)}
                testID="media-view-more"
              >
                <Text variant="bodyStrong" color={accent}>
                  View more
                </Text>
                <Icon name="chevron-right" size={18} color={accent} />
              </TouchableOpacity>
            )}
          </>
        )}
      </Surface>

      {/* Only ever mount one top-level Modal at a time — two sibling RN Modals
          won't both present on iOS, which is why tapping a thumbnail did nothing
          while the (invisible) gallery Modal was also mounted. The gallery renders
          its own viewer/player as a descendant, which presents fine above it. */}
      {galleryOpen && (
        <MediaGallery
          roomId={roomId}
          media={media}
          imageIds={imageIds}
          accent={accent}
          onSave={saveImage}
          onClose={() => setGalleryOpen(false)}
        />
      )}

      {!galleryOpen && viewerIndex !== null && (
        <ImageViewer
          roomId={roomId}
          eventIds={imageIds}
          initialIndex={viewerIndex}
          onSave={saveImage}
          onClose={() => setViewerIndex(null)}
        />
      )}

      {!galleryOpen && videoId && (
        <VideoPlayer roomId={roomId} eventId={videoId} onClose={() => setVideoId(null)} />
      )}
    </>
  );
}

// Full-screen scrollable grid of every photo in the chat; tapping one opens the
// viewer (a descendant Modal, so it presents above this one) at that index. A
// RN Modal renders outside the root SafeAreaProvider, so a nested provider seeded
// with initialWindowMetrics is needed or the header sits under the status bar.
function MediaGallery({
  roomId,
  media,
  imageIds,
  accent,
  onSave,
  onClose,
}: {
  roomId: string;
  media: MediaItem[];
  imageIds: string[];
  accent: string;
  onSave: (eventId: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [videoId, setVideoId] = useState<string | null>(null);
  const openItem = (item: MediaItem) => {
    if (item.kind === 'video') setVideoId(item.eventId);
    else setViewerIndex(imageIds.indexOf(item.eventId));
  };
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <SafeAreaView style={styles.gallerySafe} edges={['top', 'bottom']}>
          <View style={styles.galleryHeader}>
            <TouchableOpacity onPress={onClose} hitSlop={12} style={styles.galleryHeaderSide}>
              <Text variant="body" color={accent}>
                ‹ Back
              </Text>
            </TouchableOpacity>
            <Text variant="heading" style={styles.galleryTitle}>
              Media
            </Text>
            <View style={styles.galleryHeaderSide} />
          </View>
          <FlatList
            data={media}
            keyExtractor={(m) => m.eventId}
            numColumns={GALLERY_COLS}
            contentContainerStyle={styles.galleryContent}
            columnWrapperStyle={styles.galleryRow}
            renderItem={({ item }) => (
              <MediaThumb roomId={roomId} item={item} size={GALLERY_TILE} onPress={() => openItem(item)} />
            )}
          />
        </SafeAreaView>

        {viewerIndex !== null && (
          <ImageViewer
            roomId={roomId}
            eventIds={imageIds}
            initialIndex={viewerIndex}
            onSave={onSave}
            onClose={() => setViewerIndex(null)}
          />
        )}

        {videoId && (
          <VideoPlayer roomId={roomId} eventId={videoId} onClose={() => setVideoId(null)} />
        )}
      </SafeAreaProvider>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sectionLabel: {
    textTransform: 'uppercase',
    marginHorizontal: spacing.xl,
    marginBottom: spacing.sm,
    marginTop: spacing.sm,
  },
  card: { marginHorizontal: spacing.xl, padding: spacing.md, marginBottom: spacing.md },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  tile: {
    borderRadius: radius.sm,
    overflow: 'hidden',
    backgroundColor: colors.bg.secondary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tilePlay: {
    position: 'absolute',
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 2,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
  },
  tileDuration: {
    position: 'absolute',
    right: 4,
    bottom: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: radius.sm,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
  },
  tileDurationText: { fontSize: 9, lineHeight: 12 },
  empty: { textAlign: 'center', paddingVertical: spacing.sm },
  viewMore: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingTop: spacing.md,
    marginTop: spacing.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.bg.divider,
  },
  gallerySafe: { flex: 1, backgroundColor: colors.bg.primary },
  galleryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.bg.divider,
  },
  galleryHeaderSide: { width: 70 },
  galleryTitle: { flex: 1, textAlign: 'center' },
  galleryContent: { padding: spacing.md, gap: spacing.sm },
  galleryRow: { gap: spacing.sm },
});
