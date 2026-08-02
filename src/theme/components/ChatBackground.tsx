import React from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { colors, palette, parseChatBackground } from '../colors';
import { patternSource, FADE_GRADIENT } from '../backgroundAssets';

// The per-chat wallpaper, rendered as a full-bleed layer BEHIND the chat's header
// + message list (the ChatScreen itself is transparent). A `default` background
// renders nothing, so the app-root dot-grid texture shows through unchanged.
//
// Pattern tiles are white-on-transparent PNGs tiled with resizeMode="repeat" over
// a dark base and tinted subtly. Gradient backdrops are a real vertical LinearGradient.
// An uploaded photo (`image`) fills to cover, with top/bottom fades that dissolve
// it into the opaque header + composer chrome.

// How far (pt) the photo dissolves in from each chrome edge. A single bg0 alpha
// gradient PNG (opaque top → transparent bottom, baked with a dark-biased curve) is
// STRETCHED over this region, so the blend is truly smooth — no banding — with no
// native gradient dependency. bg0 IS the chrome colour, so it meets the header /
// composer seamlessly; the PNG is flipped vertically for the bottom edge.
const FADE_LEN = 240;

function FadeEdge({ edge, start }: { edge: 'top' | 'bottom'; start: number }) {
  return (
    <Image
      source={FADE_GRADIENT}
      resizeMode="stretch"
      style={[
        styles.fadeEdge,
        edge === 'top' ? { top: start } : { bottom: start, transform: [{ scaleY: -1 }] },
      ]}
    />
  );
}

export function ChatBackground({
  value,
  imageUri,
  topFade = 0,
  bottomFade = 0,
}: {
  value: string;
  imageUri?: string | null;
  // Distance (pt) from the top/bottom screen edge at which the photo fade begins —
  // i.e. the inner edge of the header / composer. Only used for photo backgrounds.
  topFade?: number;
  bottomFade?: number;
}) {
  const bg = parseChatBackground(value);

  // The default (unset) chat wallpaper is pure black (OLED), not the app dot-grid.
  if (bg.kind === 'default') {
    return <View style={[styles.fill, styles.defaultFill]} pointerEvents="none" />;
  }

  if (bg.kind === 'tint') {
    return <View style={[styles.fill, { backgroundColor: bg.color }]} pointerEvents="none" />;
  }

  if (bg.kind === 'pattern') {
    return (
      <View style={[styles.fill, styles.patternBase]} pointerEvents="none">
        <Image source={patternSource(bg.id)} resizeMode="repeat" style={styles.patternImage} />
      </View>
    );
  }

  if (bg.kind === 'image') {
    // Dark base shows through until the photo resolves (mxc fetch), so it never
    // flashes the app dot-grid or blank.
    return (
      <View style={[styles.fill, styles.imageBase]} pointerEvents="none">
        {imageUri ? <Image source={{ uri: imageUri }} resizeMode="cover" style={styles.image} /> : null}
        <FadeEdge edge="top" start={topFade} />
        <FadeEdge edge="bottom" start={bottomFade} />
      </View>
    );
  }

  // Gradient: a smooth vertical gradient through the stops, top → bottom.
  return (
    <LinearGradient
      colors={bg.stops as readonly [string, string, ...string[]]}
      start={{ x: 0, y: 0 }}
      end={{ x: 0, y: 1 }}
      style={styles.fill}
      pointerEvents="none"
    />
  );
}

const styles = StyleSheet.create({
  fill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  defaultFill: { backgroundColor: palette.black },
  patternBase: { backgroundColor: palette.black },
  // A gentle white tint over the dark base so the tiled shapes read as texture.
  patternImage: { width: '100%', height: '100%', tintColor: colors.text.primary, opacity: 0.5 },
  imageBase: { backgroundColor: palette.bg0 },
  image: { width: '100%', height: '100%' },
  fadeEdge: { position: 'absolute', left: 0, right: 0, width: '100%', height: FADE_LEN },
});
