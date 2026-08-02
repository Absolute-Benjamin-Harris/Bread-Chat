import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useAudioPlayer, useAudioPlayerStatus, setAudioModeAsync } from 'expo-audio';
import { colors, Icon, radius, spacing, Text, withAlpha } from '../theme';
import { formatDuration } from './videoMeta';
import { waveformHeights } from './audioMeta';
import { useAudioFile } from './useMedia';
import type { Message } from './types';

// Number of waveform bars drawn across the bubble.
const WAVE_BARS = 28;
// Bar height range (px). The waveform sits in a WAVE_H-tall strip, bars centred.
const WAVE_MIN = 6;
const WAVE_MAX = 32;
const WAVE_H = 38;
// The round play/pause control — big enough to be an obvious tap target.
const PLAY_SIZE = 46;

// Inline player for a received voice message (m.audio). Resolves the decrypted clip to
// a local file (behind the crypto WebView), then plays it in place with a play/pause
// button, a tap-to-seek waveform, and a time label. Styled to sit inside a chat bubble:
// coral for my messages (light controls), an elevated surface for others'.
export function AudioBubble({
  roomId,
  eventId,
  audio,
  tint,
  mine,
}: {
  roomId: string;
  eventId: string;
  audio: NonNullable<Message['audio']>;
  tint: string; // the chat accent (coral)
  mine: boolean;
}) {
  const uri = useAudioFile(roomId, eventId);
  const bg = mine ? tint : colors.bg.elevated;
  const fg = mine ? colors.text.onAccent : tint;
  const dim = mine ? withAlpha(colors.text.onAccent, 0.35) : colors.bg.divider;
  // The round button inverts the bubble: a light disc with a tinted glyph on my coral
  // bubble; a tinted disc with a light glyph on the darker received bubble.
  const btnBg = mine ? colors.text.onAccent : tint;
  const btnFg = mine ? tint : colors.text.onAccent;
  const timeColor = mine ? withAlpha(colors.text.onAccent, 0.8) : colors.text.secondary;
  // Stable per-message waveform (we don't have real amplitude data — metering is off).
  const heights = useMemo(() => waveformHeights(eventId, WAVE_BARS), [eventId]);

  return (
    <View style={mine ? styles.wrapMine : styles.wrapTheirs}>
      <View style={[styles.bubble, { backgroundColor: bg }]}>
        {uri ? (
          <AudioControls
            uri={uri}
            fg={fg}
            dim={dim}
            btnBg={btnBg}
            btnFg={btnFg}
            timeColor={timeColor}
            heights={heights}
            fallbackMs={audio.durationMs}
          />
        ) : (
          <PlaceholderControls
            fg={fg}
            dim={dim}
            btnBg={btnBg}
            btnFg={btnFg}
            timeColor={timeColor}
            heights={heights}
            durationMs={audio.durationMs}
          />
        )}
      </View>
    </View>
  );
}

function AudioControls({
  uri,
  fg,
  dim,
  btnBg,
  btnFg,
  timeColor,
  heights,
  fallbackMs,
}: {
  uri: string;
  fg: string;
  dim: string;
  btnBg: string;
  btnFg: string;
  timeColor: string;
  heights: number[];
  fallbackMs: number;
}) {
  const player = useAudioPlayer({ uri });
  const status = useAudioPlayerStatus(player);
  const [waveWidth, setWaveWidth] = useState(0);

  const totalMs = status.duration > 0 ? status.duration * 1000 : fallbackMs;
  const positionMs = Math.min(status.currentTime * 1000, totalMs || 0);
  const pct = totalMs > 0 ? Math.min(1, positionMs / totalMs) : 0;
  // Count elapsed time up while playing/paused mid-clip; show the full length at rest.
  const active = status.playing || (positionMs > 0 && positionMs < totalMs - 50);
  const label = formatDuration(active ? positionMs : totalMs);

  const toggle = async () => {
    if (status.playing) {
      player.pause();
      return;
    }
    // Assert a playback audio session before playing: without this, memos are silent on
    // a phone in ring/silent mode, and a recording session can leave the session in
    // record mode (which mutes/reroutes output) until the next recorder open. Setting
    // it here makes chat playback audible on its own, every time.
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
    if (totalMs > 0 && positionMs >= totalMs - 50) player.seekTo(0);
    player.play();
  };

  const seek = (x: number) => {
    if (waveWidth <= 0 || totalMs <= 0) return;
    const ratio = Math.max(0, Math.min(1, x / waveWidth));
    player.seekTo((ratio * totalMs) / 1000);
  };

  return (
    <>
      <PlayButton
        playing={status.playing}
        bg={btnBg}
        fg={btnFg}
        onPress={toggle}
        accessibilityLabel={status.playing ? 'Pause voice message' : 'Play voice message'}
      />
      <View style={styles.stack}>
        <Pressable
          style={styles.wave}
          onLayout={(e) => setWaveWidth(e.nativeEvent.layout.width)}
          onPress={(e) => seek(e.nativeEvent.locationX)}
          accessibilityRole="adjustable"
          accessibilityLabel="Seek voice message"
        >
          <Waveform heights={heights} pct={pct} fg={fg} dim={dim} />
        </Pressable>
        <Text variant="meta" color={timeColor} style={styles.time}>
          {label}
        </Text>
      </View>
    </>
  );
}

function PlaceholderControls({
  fg,
  dim,
  btnBg,
  btnFg,
  timeColor,
  heights,
  durationMs,
}: {
  fg: string;
  dim: string;
  btnBg: string;
  btnFg: string;
  timeColor: string;
  heights: number[];
  durationMs: number;
}) {
  return (
    <>
      <PlayButton playing={false} bg={btnBg} fg={btnFg} />
      <View style={styles.stack}>
        <View style={styles.wave}>
          <Waveform heights={heights} pct={0} fg={fg} dim={dim} />
        </View>
        <Text variant="meta" color={timeColor} style={styles.time}>
          {formatDuration(durationMs)}
        </Text>
      </View>
    </>
  );
}

// The round play/pause control. A static disc (no onPress) is used for the pre-load
// placeholder; the live control passes onPress.
function PlayButton({
  playing,
  bg,
  fg,
  onPress,
  accessibilityLabel,
}: {
  playing: boolean;
  bg: string;
  fg: string;
  onPress?: () => void;
  accessibilityLabel?: string;
}) {
  const inner = <Icon name={playing ? 'pause' : 'play'} size={22} color={fg} filled />;
  if (!onPress) return <View style={[styles.playBtn, { backgroundColor: bg }]}>{inner}</View>;
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={[styles.playBtn, { backgroundColor: bg }]}
    >
      {inner}
    </Pressable>
  );
}

// The waveform itself: a row of vertical bars. Bars up to the playback point use the
// foreground colour, the rest are dimmed — so the fill reads as progress.
function Waveform({ heights, pct, fg, dim }: { heights: number[]; pct: number; fg: string; dim: string }) {
  return (
    <>
      {heights.map((h, i) => {
        const played = pct > 0 && i / heights.length < pct;
        return (
          <View
            key={i}
            style={[
              styles.waveBar,
              { height: WAVE_MIN + h * (WAVE_MAX - WAVE_MIN), backgroundColor: played ? fg : dim },
            ]}
          />
        );
      })}
    </>
  );
}

// Roughly matches a couple of lines of text — wide enough for the waveform to be usable.
const BUBBLE_WIDTH = 264;

const styles = StyleSheet.create({
  wrapMine: { alignItems: 'flex-end' },
  wrapTheirs: { alignItems: 'flex-start' },
  bubble: {
    width: BUBBLE_WIDTH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: radius.lg,
  },
  playBtn: {
    width: PLAY_SIZE,
    height: PLAY_SIZE,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Waveform above, the time label tucked beneath it.
  stack: { flex: 1, gap: spacing.xs },
  wave: {
    height: WAVE_H,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  waveBar: { width: 3, borderRadius: 1.5 },
  time: { fontVariant: ['tabular-nums'] },
});
