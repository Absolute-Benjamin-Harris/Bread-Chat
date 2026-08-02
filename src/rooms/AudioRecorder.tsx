import React, { useEffect, useRef, useState } from 'react';
import { Animated, Modal, Pressable, StyleSheet, View } from 'react-native';
import {
  useAudioRecorder,
  useAudioRecorderState,
  useAudioPlayer,
  useAudioPlayerStatus,
  RecordingPresets,
  AudioModule,
  setAudioModeAsync,
} from 'expo-audio';
import * as FileSystem from 'expo-file-system/legacy';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, Icon, radius, spacing, Text } from '../theme';
import { formatDuration } from './videoMeta';
import { AUDIO_MAX_MS } from './audioMeta';

// A recorded voice message is always AAC-in-MPEG4 (expo-audio's HIGH_QUALITY preset).
const AUDIO_MIME = 'audio/mp4';

// Bottom-sheet voice recorder. Opens straight into recording (mic tap = start), then
// on stop switches to a review step where the clip can be played back before it's
// sent. `onSend` hands back the local file URI + length; the caller uploads + deletes
// it. Cancelling (or a denied mic permission) discards the clip and closes.
export function AudioRecorder({
  visible,
  accent,
  onSend,
  onClose,
}: {
  visible: boolean;
  accent: string;
  onSend: (uri: string, durationMs: number, mimetype: string) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const state = useAudioRecorderState(recorder, 200);
  // 'recording' = live capture; 'review' = a finished clip ready to play + send.
  const [phase, setPhase] = useState<'recording' | 'review'>('recording');
  const [review, setReview] = useState<{ uri: string; durationMs: number } | null>(null);
  // Whether the current clip has been handed off (sent) — gates the discard-on-unmount.
  const sentRef = useRef(false);
  const startingRef = useRef(false);
  // True once record() is running for the current 'recording' session — stops the
  // start effect from re-preparing when unrelated props (e.g. onClose) change identity.
  const startedRef = useRef(false);
  // onClose is an inline arrow in the parent, so its identity changes on every parent
  // render. Hold it in a ref and keep it OUT of the start effect's deps: otherwise a
  // re-render mid-start re-runs the effect, whose cleanup cancels the in-flight start
  // before record() fires — the recorder then sticks at 0:00. (This surfaced once the
  // native session began re-rendering ChatScreen frequently via live sync events.)
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  // Last known recording length; captured live because stop() resets the state.
  const durationRef = useRef(0);
  if (state.isRecording) durationRef.current = state.durationMillis;

  // Enter the recording phase: (re)prepare the recorder and start capturing. Runs on
  // open and again whenever we return to 'recording' from a re-record.
  useEffect(() => {
    if (!visible || phase !== 'recording' || startedRef.current || startingRef.current) return;
    startingRef.current = true;
    let cancelled = false;
    (async () => {
      const perm = await AudioModule.requestRecordingPermissionsAsync();
      if (!perm.granted) {
        startingRef.current = false;
        if (!cancelled) onCloseRef.current();
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      if (cancelled) return;
      durationRef.current = 0;
      recorder.record();
      startedRef.current = true;
      startingRef.current = false;
    })().catch(() => {
      startingRef.current = false;
      if (!cancelled) onCloseRef.current();
    });
    return () => {
      cancelled = true;
    };
  }, [visible, phase, recorder]);

  // Auto-stop at the length cap so a clip can't run away.
  useEffect(() => {
    if (phase === 'recording' && state.isRecording && state.durationMillis >= AUDIO_MAX_MS) {
      void stopToReview();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.durationMillis, state.isRecording, phase]);

  // Discard a not-yet-sent clip if the sheet unmounts (backgrounded, cancelled, etc).
  useEffect(
    () => () => {
      if (!sentRef.current && review?.uri) {
        FileSystem.deleteAsync(review.uri, { idempotent: true }).catch(() => {});
      }
    },
    [review],
  );

  const stopToReview = async () => {
    startedRef.current = false; // leaving the recording session
    const ms = durationRef.current;
    try {
      await recorder.stop();
    } catch {
      /* stop can throw if it never started; fall through with whatever URI exists */
    }
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
    const uri = recorder.uri;
    if (!uri) {
      onClose();
      return;
    }
    setReview({ uri, durationMs: ms });
    setPhase('review');
  };

  const cancel = async () => {
    if (state.isRecording) {
      try {
        await recorder.stop();
      } catch {
        /* ignore */
      }
    }
    if (review?.uri) FileSystem.deleteAsync(review.uri, { idempotent: true }).catch(() => {});
    onClose();
  };

  const reRecord = () => {
    if (review?.uri) FileSystem.deleteAsync(review.uri, { idempotent: true }).catch(() => {});
    setReview(null);
    setPhase('recording');
  };

  const send = () => {
    if (!review) return;
    sentRef.current = true; // caller owns the file now — don't discard it on unmount
    onSend(review.uri, review.durationMs, AUDIO_MIME);
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="slide" statusBarTranslucent onRequestClose={cancel}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
          {phase === 'recording' ? (
            <>
              <View style={styles.header}>
                <RecordingDot />
                <Text variant="heading" color={colors.text.primary}>
                  Recording
                </Text>
              </View>
              <Text variant="display" color={colors.text.primary} style={styles.time}>
                {formatDuration(state.durationMillis)}
              </Text>
              <Text variant="meta" color={colors.text.tertiary} style={styles.hint}>
                Tap stop when you’re done, then listen back before sending.
              </Text>
              <View style={styles.controls}>
                <RoundButton
                  icon="x"
                  label="Cancel recording"
                  bg={colors.bg.elevated}
                  fg={colors.text.secondary}
                  onPress={cancel}
                />
                <RoundButton
                  icon="square"
                  label="Stop recording"
                  bg={accent}
                  fg={colors.text.onAccent}
                  large
                  onPress={() => void stopToReview()}
                />
                <View style={styles.spacer} />
              </View>
            </>
          ) : review ? (
            <>
              <View style={styles.header}>
                <Icon name="mic" size={18} color={accent} />
                <Text variant="heading" color={colors.text.primary}>
                  Voice message
                </Text>
              </View>
              <ReviewPlayer uri={review.uri} accent={accent} fallbackMs={review.durationMs} />
              <View style={styles.controls}>
                <RoundButton
                  icon="rotate-ccw"
                  label="Record again"
                  bg={colors.bg.elevated}
                  fg={colors.text.secondary}
                  onPress={reRecord}
                />
                <RoundButton
                  icon="send"
                  label="Send voice message"
                  bg={accent}
                  fg={colors.text.onAccent}
                  large
                  onPress={send}
                />
                <View style={styles.spacer} />
              </View>
            </>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

// Play/pause + a tap-to-seek scrubber for the recorded clip. Kept as its own child so
// the expo-audio player is only ever created with a real file URI (mounted in review).
function ReviewPlayer({ uri, accent, fallbackMs }: { uri: string; accent: string; fallbackMs: number }) {
  const player = useAudioPlayer({ uri });
  const status = useAudioPlayerStatus(player);
  const [trackWidth, setTrackWidth] = useState(0);

  // expo-audio reports seconds; fall back to the recorder's measured length until the
  // player has loaded its own (more accurate) duration.
  const totalMs = status.duration > 0 ? status.duration * 1000 : fallbackMs;
  const positionMs = Math.min(status.currentTime * 1000, totalMs || 0);
  const pct = totalMs > 0 ? Math.min(1, positionMs / totalMs) : 0;

  const toggle = () => {
    if (status.playing) {
      player.pause();
    } else {
      // Restart from the top once it has played through.
      if (totalMs > 0 && positionMs >= totalMs - 50) player.seekTo(0);
      player.play();
    }
  };

  const seek = (x: number) => {
    if (trackWidth <= 0 || totalMs <= 0) return;
    const ratio = Math.max(0, Math.min(1, x / trackWidth));
    player.seekTo((ratio * totalMs) / 1000);
  };

  return (
    <View style={styles.player}>
      <Pressable
        onPress={toggle}
        style={[styles.playBtn, { backgroundColor: accent }]}
        accessibilityRole="button"
        accessibilityLabel={status.playing ? 'Pause' : 'Play'}
      >
        <Icon name={status.playing ? 'pause' : 'play'} size={22} color={colors.text.onAccent} />
      </Pressable>
      <View style={styles.playerRight}>
        <Pressable
          style={styles.track}
          onLayout={(e) => setTrackWidth(e.nativeEvent.layout.width)}
          onPress={(e) => seek(e.nativeEvent.locationX)}
          accessibilityRole="adjustable"
          accessibilityLabel="Seek"
        >
          <View style={styles.trackBase} />
          <View style={[styles.trackFill, { width: `${pct * 100}%`, backgroundColor: accent }]} />
          <View style={[styles.trackThumb, { left: `${pct * 100}%`, backgroundColor: accent }]} />
        </Pressable>
        <View style={styles.timeRow}>
          <Text variant="meta" color={colors.text.secondary}>
            {formatDuration(positionMs)}
          </Text>
          <Text variant="meta" color={colors.text.tertiary}>
            {formatDuration(totalMs)}
          </Text>
        </View>
      </View>
    </View>
  );
}

// A softly pulsing red dot, so the recording state reads as live.
function RecordingDot() {
  const pulse = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.3, duration: 600, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: 600, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);
  return <Animated.View style={[styles.dot, { opacity: pulse }]} />;
}

function RoundButton({
  icon,
  label,
  bg,
  fg,
  large,
  onPress,
}: {
  icon: React.ComponentProps<typeof Icon>['name'];
  label: string;
  bg: string;
  fg: string;
  large?: boolean;
  onPress: () => void;
}) {
  const size = large ? 72 : 52;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.roundBtn,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: bg, opacity: pressed ? 0.85 : 1 },
      ]}
    >
      <Icon name={icon} size={large ? 30 : 22} color={fg} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: {
    backgroundColor: colors.bg.secondary,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.xl,
    gap: spacing.lg,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: '#FF453A' },
  time: { textAlign: 'center', fontVariant: ['tabular-nums'] },
  hint: { textAlign: 'center', paddingHorizontal: spacing.lg },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  spacer: { width: 52 }, // balances the cancel/re-record button so stop stays centred
  roundBtn: { alignItems: 'center', justifyContent: 'center' },
  player: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.bg.elevated,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  playBtn: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  playerRight: { flex: 1, gap: spacing.xs },
  track: { height: 24, justifyContent: 'center' },
  trackBase: { height: 4, borderRadius: 2, backgroundColor: colors.bg.divider },
  trackFill: { position: 'absolute', left: 0, height: 4, borderRadius: 2 },
  trackThumb: {
    position: 'absolute',
    width: 14,
    height: 14,
    borderRadius: 7,
    marginLeft: -7,
    top: 5,
  },
  timeRow: { flexDirection: 'row', justifyContent: 'space-between' },
});
