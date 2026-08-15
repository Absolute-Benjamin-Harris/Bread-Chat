import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Animated, Dimensions, Modal, Pressable, StyleSheet, TouchableOpacity, View } from 'react-native';
import {
  GestureHandlerRootView,
  PanGestureHandler,
  type PanGestureHandlerStateChangeEvent,
  State,
} from 'react-native-gesture-handler';
import { useVideoPlayer, VideoView } from 'expo-video';
import * as MediaLibrary from 'expo-media-library/legacy';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, Icon, spacing, Text } from '../theme';
import { useApp } from '../app/AppContext';
import { resolveVideoToFile } from './useMedia';
import { saveVideoFileToLibrary } from './saveMedia';
import { formatDuration } from './videoMeta';

// Drag the player down past this far (or flick it) to dismiss.
const DISMISS_DISTANCE = 120;
const DISMISS_VELOCITY = 800;
const { height: SCREEN_H } = Dimensions.get('window');

// Full-screen player for one encrypted video. On mount it downloads + decrypts the
// clip to a temp file (spinner meanwhile), then plays it with expo-video's native
// controls (play/pause, a scrub bar, seeking, fullscreen). Mounted only while open,
// so the player tears down — and stops audio — when the parent unmounts it.
export function VideoPlayer({
  roomId,
  eventId,
  onClose,
}: {
  roomId: string;
  eventId: string;
  onClose: () => void;
}) {
  const { bridge: appBridge } = useApp();
  const bridge = appBridge;
  const insets = useSafeAreaInsets();
  const [fileUri, setFileUri] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'done'>('idle');

  useEffect(() => {
    let alive = true;
    resolveVideoToFile(bridge, roomId, eventId)
      .then((u) => alive && setFileUri(u))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [bridge, roomId, eventId]);

  // Drag-down-to-dismiss, matching the image viewer. `activeOffsetY` only claims
  // downward drags, so the native video controls (tap, horizontal scrub) still work.
  // The player follows the finger and the black backdrop fades; releasing past the
  // threshold (or with a flick) dismisses, otherwise it springs back.
  const dragY = useRef(new Animated.Value(0)).current;
  const translateY = dragY.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 1],
    extrapolateLeft: 'clamp', // ignore upward drag
  });
  const backdropOpacity = dragY.interpolate({
    inputRange: [0, SCREEN_H * 0.6],
    outputRange: [1, 0.15],
    extrapolate: 'clamp',
  });
  const onPan = Animated.event([{ nativeEvent: { translationY: dragY } }], {
    useNativeDriver: true,
  });
  const onPanState = (e: PanGestureHandlerStateChangeEvent) => {
    const { state, translationY, velocityY } = e.nativeEvent;
    if (state === State.END || state === State.CANCELLED || state === State.FAILED) {
      if (state === State.END && (translationY > DISMISS_DISTANCE || velocityY > DISMISS_VELOCITY)) {
        Animated.timing(dragY, { toValue: SCREEN_H, duration: 200, useNativeDriver: true }).start(onClose);
      } else {
        Animated.spring(dragY, { toValue: 0, useNativeDriver: true, friction: 8, tension: 120 }).start();
      }
    }
  };

  const handleSave = async () => {
    if (saveState !== 'idle' || !fileUri) return;
    setSaveState('saving');
    try {
      const perm = await MediaLibrary.requestPermissionsAsync();
      if (perm.status !== 'granted') {
        Alert.alert('Photo access needed', 'Enable photo access in Settings to save videos.');
        setSaveState('idle');
        return;
      }
      await saveVideoFileToLibrary(fileUri);
      setSaveState('done');
    } catch (e) {
      Alert.alert('Could not save', String(e));
      setSaveState('idle');
    }
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <GestureHandlerRootView style={styles.root}>
        <Animated.View style={[styles.backdropFill, { opacity: backdropOpacity }]} />
        <PanGestureHandler activeOffsetY={12} onGestureEvent={onPan} onHandlerStateChange={onPanState}>
          <Animated.View style={[styles.content, { transform: [{ translateY }] }]}>
        {failed ? (
          <Text variant="body" color={colors.text.secondary} style={styles.message}>
            Couldn&apos;t load this video.
          </Text>
        ) : fileUri ? (
          <PlayerSurface uri={fileUri} />
        ) : (
          <ActivityIndicator color={colors.text.tertiary} size="large" />
        )}

        <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]} pointerEvents="box-none">
          <TouchableOpacity
            style={styles.headerBtn}
            onPress={onClose}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Close"
          >
            <Icon name="x" size={26} color={colors.text.primary} />
          </TouchableOpacity>
          {fileUri && (
            <TouchableOpacity
              style={styles.headerBtn}
              onPress={handleSave}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Save to library"
            >
              {saveState === 'saving' ? (
                <ActivityIndicator color={colors.text.primary} />
              ) : (
                <Icon name={saveState === 'done' ? 'check' : 'download'} size={24} color={colors.text.primary} />
              )}
            </TouchableOpacity>
          )}
        </View>
          </Animated.View>
        </PanGestureHandler>
      </GestureHandlerRootView>
    </Modal>
  );
}

// Split out so the `useVideoPlayer` hook only runs once we have a real file source
// (the hook can't take a null source and be given one later here). Custom controls (no
// native ones) so there's no volume slider cluttering the frame — volume is the phone's
// hardware buttons; we keep just play/pause (tap) and a tap-to-seek scrub bar.
function PlayerSurface({ uri }: { uri: string }) {
  const insets = useSafeAreaInsets();
  const player = useVideoPlayer(uri, (p) => {
    p.loop = false;
    p.play();
  });
  const [pos, setPos] = useState(0);
  const [dur, setDur] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [trackW, setTrackW] = useState(0);

  // Poll the player rather than wiring the timeUpdate event — simpler and enough for a
  // 4fps progress bar.
  useEffect(() => {
    const id = setInterval(() => {
      setPos(player.currentTime);
      setDur(player.duration || 0);
      setPlaying(player.playing);
    }, 250);
    return () => clearInterval(id);
  }, [player]);

  const togglePlay = () => {
    if (player.playing) player.pause();
    else player.play();
    setPlaying(!player.playing);
  };
  const seekTo = (x: number) => {
    if (dur > 0 && trackW > 0) player.currentTime = Math.max(0, Math.min(dur, (x / trackW) * dur));
  };
  const progress = dur > 0 ? Math.min(1, pos / dur) : 0;

  return (
    <View style={styles.playerWrap}>
      <VideoView style={styles.video} player={player} nativeControls={false} contentFit="contain" />
      {/* Tap anywhere to play/pause; a big glyph shows while paused. */}
      <Pressable style={styles.tapLayer} onPress={togglePlay}>
        {!playing && (
          <View style={styles.centerPlay}>
            <Icon name="play" size={38} color={colors.text.primary} filled />
          </View>
        )}
      </Pressable>
      <View style={[styles.scrubRow, { bottom: insets.bottom + spacing.lg }]} pointerEvents="box-none">
        <Text variant="meta" color={colors.text.primary} style={styles.scrubTime}>
          {formatDuration(pos * 1000)}
        </Text>
        <Pressable
          style={styles.scrubTrack}
          onLayout={(e) => setTrackW(e.nativeEvent.layout.width)}
          onPress={(e) => seekTo(e.nativeEvent.locationX)}
          hitSlop={10}
        >
          <View style={styles.scrubBg} />
          <View style={[styles.scrubFill, { width: `${progress * 100}%` }]} />
        </Pressable>
        <Text variant="meta" color={colors.text.primary} style={styles.scrubTime}>
          {formatDuration(dur * 1000)}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  // Black backdrop behind the video; fades as the player is dragged down to dismiss.
  backdropFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#000' },
  content: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  playerWrap: { flex: 1, width: '100%' },
  video: { width: '100%', height: '100%' },
  tapLayer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerPlay: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrubRow: {
    position: 'absolute',
    left: spacing.lg,
    right: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  scrubTime: { minWidth: 38, textAlign: 'center', fontVariant: ['tabular-nums'] },
  scrubTrack: { flex: 1, height: 24, justifyContent: 'center' },
  scrubBg: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.3)',
  },
  scrubFill: { position: 'absolute', left: 0, height: 3, borderRadius: 2, backgroundColor: colors.text.primary },
  message: { textAlign: 'center', paddingHorizontal: spacing.xl },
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
  headerBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
});
