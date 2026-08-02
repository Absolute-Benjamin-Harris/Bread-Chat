import React, { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import { Gallery, fitContainer } from 'react-native-zoom-toolkit';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, Icon, spacing, Text } from '../theme';
import { useMedia } from './useMedia';

// Stable keyExtractor identity (avoids churning the Gallery on every render).
const keyOf = (id: string) => id;

// Full-screen, swipeable viewer for a cluster of images. Zoom/pan/paging are
// handled natively by react-native-zoom-toolkit's Gallery (Reanimated + Gesture
// Handler on the UI thread): pinch-to-zoom about the fingers, double-tap, pan
// while zoomed, horizontal paging, and swipe-down / tap to dismiss. Mounted only
// while open (the parent renders it conditionally), so `initialIndex` lands on the
// tapped image. We layer our own header (counter, save, close) on top.
export function ImageViewer({
  roomId,
  eventIds,
  initialIndex,
  onSave,
  onEdit,
  onClose,
}: {
  roomId: string;
  eventIds: string[];
  initialIndex: number;
  /** Save the given image to the photo library; resolves true on success. */
  onSave: (eventId: string) => Promise<boolean>;
  /** Open the photo editor on the given image (closes the viewer first). Omitted
   *  for viewers where editing doesn't apply (e.g. reaction cutouts). */
  onEdit?: (eventId: string) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const start = Math.min(Math.max(initialIndex, 0), Math.max(eventIds.length - 1, 0));
  const [index, setIndex] = useState(start);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'done'>('idle');

  // Reset the save affordance when swiping to another photo.
  const onIndexChange = useCallback((i: number) => {
    setIndex(i);
    setSaveState('idle');
  }, []);
  const handleSave = async () => {
    if (saveState !== 'idle') return;
    setSaveState('saving');
    const ok = await onSave(eventIds[index]);
    setSaveState(ok ? 'done' : 'idle');
  };

  const closingRef = useRef(false);

  // ONE close path for everything (tap / × / back / swipe-down), so a swipe dismisses
  // exactly the way the × button does — the reliable path. Idempotent + deferred one
  // frame so it never fires synchronously inside a gesture callback.
  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    requestAnimationFrame(onClose);
  }, [onClose]);

  // Gesture callbacks keep stable identities: the Gallery's gesture handler is
  // memoized on these refs. We dismiss ONLY via onTap and onSwipe — both fire once,
  // on the JS thread (the library marshals them with scheduleOnRN). We deliberately
  // do NOT use onVerticalPull: the library invokes it every frame from a UI-thread
  // useAnimatedReaction, and firing runOnJS from there repeatedly mid-animation is
  // what crashed the app. A downward swipe/flick is the dismiss gesture.
  const onTapClose = useCallback(() => {
    runOnJS(requestClose)();
  }, [requestClose]);
  const onSwipeDown = useCallback(
    (direction: 'up' | 'down' | 'left' | 'right') => {
      if (direction === 'down') runOnJS(requestClose)();
    },
    [requestClose],
  );

  const renderItem = useCallback(
    (eventId: string) => <ViewerPage roomId={roomId} eventId={eventId} />,
    [roomId],
  );

  return (
    <Modal visible transparent animationType="fade" onRequestClose={requestClose} statusBarTranslucent>
      <GestureHandlerRootView style={styles.root}>
        <Gallery
          data={eventIds}
          keyExtractor={keyOf}
          initialIndex={start}
          renderItem={renderItem}
          onIndexChange={onIndexChange}
          onTap={onTapClose}
          onSwipe={onSwipeDown}
          tapOnEdgeToItem={false}
          maxScale={6}
        />

        <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]} pointerEvents="box-none">
          <View style={styles.headerSide}>
            {eventIds.length > 1 && (
              <Text variant="bodyStrong" color={colors.text.primary} style={styles.shadowed}>
                {index + 1} / {eventIds.length}
              </Text>
            )}
          </View>
          <View style={styles.headerSide}>
            {onEdit && (
              <TouchableOpacity
                style={styles.headerBtn}
                onPress={() => onEdit(eventIds[index])}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Edit photo"
              >
                <Icon name="edit-2" size={22} color={colors.text.primary} />
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={styles.headerBtn}
              onPress={handleSave}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Save to photos"
            >
              {saveState === 'saving' ? (
                <ActivityIndicator color={colors.text.primary} />
              ) : (
                <Icon name={saveState === 'done' ? 'check' : 'download'} size={24} color={colors.text.primary} />
              )}
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.headerBtn}
              onPress={requestClose}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Close"
            >
              <Icon name="x" size={26} color={colors.text.primary} />
            </TouchableOpacity>
          </View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

// One image sized to fit the screen while preserving aspect ratio (the Gallery
// derives its zoom/pan bounds from these dimensions). The decrypted bytes are
// resolved lazily by eventId via the WebView; until then a spinner holds the page.
function ViewerPage({ roomId, eventId }: { roomId: string; eventId: string }) {
  const uri = useMedia(roomId, eventId);
  const { width, height } = useWindowDimensions();
  const [resolution, setResolution] = useState<{ width: number; height: number } | null>(null);

  if (!uri) {
    return (
      <View style={[styles.page, { width, height }]}>
        <ActivityIndicator color={colors.text.tertiary} />
      </View>
    );
  }

  const size = resolution
    ? fitContainer(resolution.width / resolution.height, { width, height })
    : { width, height };

  return (
    <Image
      source={{ uri }}
      style={size}
      contentFit="contain"
      onLoad={(e) => setResolution({ width: e.source.width, height: e.source.height })}
    />
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  page: { alignItems: 'center', justifyContent: 'center' },
  header: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  headerSide: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  // Translucent dark pill behind each icon so it stays legible over bright images.
  headerBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.4)',
  },
  shadowed: { textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 4 },
});
