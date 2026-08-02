import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Modal, StyleSheet, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { colors, spacing, radius, Text } from '../theme';
import { computeCrop, coverScale, maxTranslation, clamp, MIN_SCALE, MAX_SCALE } from './photoCrop';

// Longest edge of the cropped output — plenty for an avatar without a huge payload.
const OUT_EDGE = 1024;

// A confirm screen for a picked/taken photo: drag + pinch to frame it inside a circular
// crop, then "Use photo" produces a square JPEG (base64) via ImageManipulator. Used to
// adjust a group picture before it's uploaded. The transform runs on Animated values;
// plain refs mirror them for clamping and the final crop (see photoAdjust.ts).
export function PhotoAdjust({
  uri,
  accent,
  onCancel,
  onConfirm,
}: {
  uri: string;
  accent: string;
  onCancel: () => void;
  onConfirm: (base64: string) => void;
}) {
  const insets = useSafeAreaInsets();
  const { width: screenW, height: screenH } = useWindowDimensions();
  const frame = Math.min(screenW - spacing.xl * 2, screenH * 0.6);

  const [img, setImg] = useState<{ uri: string; w: number; h: number } | null>(null);
  const [busy, setBusy] = useState(false);

  // Bake EXIF orientation into pixels up front so display + crop share coordinates.
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const rendered = await ImageManipulator.manipulate(uri).renderAsync();
        const saved = await rendered.saveAsync({ format: SaveFormat.JPEG });
        if (alive) setImg({ uri: saved.uri, w: saved.width, h: saved.height });
      } catch {
        if (alive) onCancel();
      }
    })();
    return () => {
      alive = false;
    };
  }, [uri, onCancel]);

  const scaleV = useRef(new Animated.Value(1)).current;
  const transV = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const s = useRef(1);
  const tx = useRef(0);
  const ty = useRef(0);
  const startS = useRef(1);
  const startTx = useRef(0);
  const startTy = useRef(0);

  const clampTranslation = () => {
    if (!img) return;
    const cover = coverScale(img.w, img.h, frame);
    const maxX = maxTranslation(img.w, cover, s.current, frame);
    const maxY = maxTranslation(img.h, cover, s.current, frame);
    tx.current = clamp(tx.current, -maxX, maxX);
    ty.current = clamp(ty.current, -maxY, maxY);
    transV.setValue({ x: tx.current, y: ty.current });
  };

  const pinch = Gesture.Pinch()
    .runOnJS(true)
    .onStart(() => {
      startS.current = s.current;
    })
    .onUpdate((e) => {
      s.current = clamp(startS.current * e.scale, MIN_SCALE, MAX_SCALE);
      scaleV.setValue(s.current);
      clampTranslation();
    });
  const pan = Gesture.Pan()
    .runOnJS(true)
    .averageTouches(true)
    .onStart(() => {
      startTx.current = tx.current;
      startTy.current = ty.current;
    })
    .onUpdate((e) => {
      tx.current = startTx.current + e.translationX;
      ty.current = startTy.current + e.translationY;
      clampTranslation();
    });
  const gesture = Gesture.Simultaneous(pan, pinch);

  const confirm = async () => {
    if (!img || busy) return;
    setBusy(true);
    try {
      const crop = computeCrop({ imgW: img.w, imgH: img.h, frame, scale: s.current, tx: tx.current, ty: ty.current });
      const ctx = ImageManipulator.manipulate(img.uri).crop(crop);
      if (crop.width > OUT_EDGE) ctx.resize({ width: OUT_EDGE });
      const out = await (await ctx.renderAsync()).saveAsync({ compress: 0.9, format: SaveFormat.JPEG, base64: true });
      onConfirm(out.base64 ?? '');
    } catch {
      setBusy(false);
    }
  };

  const cover = img ? coverScale(img.w, img.h, frame) : 1;
  const baseW = img ? img.w * cover : frame;
  const baseH = img ? img.h * cover : frame;
  // Shared by both image layers (dimmed context + bright crop window), so they track
  // the same pan/zoom and stay perfectly aligned.
  const imgStyle = {
    width: baseW,
    height: baseH,
    transform: [{ translateX: transV.x }, { translateY: transV.y }, { scale: scaleV }],
  };

  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={onCancel}>
      <GestureHandlerRootView style={styles.root}>
        <View style={[styles.top, { paddingTop: insets.top + spacing.lg }]}>
          <Text variant="body" color={colors.text.secondary}>
            Drag and pinch to adjust
          </Text>
        </View>

        <GestureDetector gesture={gesture}>
          <View style={styles.center}>
            {img ? (
              <>
                {/* Dimmed full image, so the parts being cropped out stay visible
                    (rather than a pure-black surround). */}
                <View style={styles.dimLayer} pointerEvents="none">
                  <Animated.Image source={{ uri: img.uri }} style={[imgStyle, styles.dim]} />
                </View>
                {/* The kept region at full opacity, clipped to the circular window. */}
                <View style={[styles.window, { width: frame, height: frame, borderRadius: frame / 2, borderColor: accent }]}>
                  <Animated.Image source={{ uri: img.uri }} style={imgStyle} />
                </View>
              </>
            ) : (
              <ActivityIndicator color={colors.text.primary} />
            )}
          </View>
        </GestureDetector>

        <View style={[styles.bottom, { paddingBottom: insets.bottom + spacing.xl }]}>
          <TouchableOpacity onPress={onCancel} hitSlop={8} accessibilityLabel="Cancel">
            <Text variant="button" color={colors.text.secondary}>
              Cancel
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={confirm}
            disabled={!img || busy}
            style={[styles.use, { backgroundColor: accent, opacity: !img || busy ? 0.6 : 1 }]}
            accessibilityLabel="Use photo"
          >
            {busy ? (
              <ActivityIndicator color={colors.text.onAccent} />
            ) : (
              <Text variant="button" color={colors.text.onAccent}>
                Use photo
              </Text>
            )}
          </TouchableOpacity>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  top: { alignItems: 'center', paddingHorizontal: spacing.xl },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  // The dimmed context layer fills the crop area and centres the full image behind the
  // window, so it lines up with the bright copy.
  dimLayer: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  dim: { opacity: 0.4 },
  window: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
  },
  bottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xl,
  },
  use: {
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    borderRadius: radius.pill,
    minWidth: 120,
    alignItems: 'center',
  },
});
