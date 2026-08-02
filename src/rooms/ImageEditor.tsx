import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Keyboard,
  LayoutChangeEvent,
  Platform,
  Pressable,
  StyleSheet,
  Text as RNText,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withSpring, type SharedValue } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { captureRef } from 'react-native-view-shot';
import { colors, Icon, radius, spacing, Text } from '../theme';

const PALETTE = [
  '#FFFFFF',
  '#000000',
  '#FF3B30',
  '#FF9500',
  '#FFD60A',
  '#34C759',
  '#00C7BE',
  '#0A84FF',
  '#5E5CE6',
  '#FF2D55',
];
const WIDTHS = [4, 9, 16];
const TEXT_SIZE = 30;

interface Stroke {
  d: string;
  color: string;
  width: number;
}
interface TextItem {
  id: string;
  text: string;
  color: string;
  x: number; // drop position (canvas coords); live transform lives in `tf`
  y: number;
}
// Per-text live transform: [translateX, translateY, scale, rotationRad].
type TF = Record<string, [number, number, number, number]>;
type Layouts = Record<string, { x: number; y: number; w: number; h: number }>;
type ComposeTarget = { kind: 'new'; x: number; y: number } | { kind: 'edit'; id: string };

// A photo editor rendered as an in-tree overlay (NOT a Modal — a Modal opens a separate
// iOS window that suspends the crypto WebView). Draw freehand strokes, tap the photo to
// add text, and manipulate text with drag / pinch / twist. ALL touch handling lives on
// the canvas (with manual hit-testing) so a pinch works even when the second finger is
// off the word — the pen only draws when the touch doesn't land on any text.
export function ImageEditor({
  uri,
  accent,
  onCancel,
  onSend,
}: {
  uri: string;
  accent: string;
  onCancel: () => void;
  onSend: (uri: string) => void; // the flattened JPEG's local file uri
}) {
  const insets = useSafeAreaInsets();
  const { width: screenW, height: screenH } = useWindowDimensions();
  const shotRef = useRef<View>(null);

  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [color, setColor] = useState(PALETTE[0]);
  const [penWidth, setPenWidth] = useState(WIDTHS[1]);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [texts, setTexts] = useState<TextItem[]>([]);
  const [history, setHistory] = useState<('stroke' | 'text')[]>([]);
  const [current, setCurrent] = useState<string>('');
  const [composing, setComposing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const composeTarget = useRef<ComposeTarget | null>(null);
  const nextId = useRef(0);
  const drawRef = useRef({ color, penWidth });
  drawRef.current = { color, penWidth };
  const strokePts = useRef<string[]>([]);

  // Shared (UI-thread) state the canvas gestures read/write: live transforms, the text
  // rects for hit-testing, the id list, and the currently-manipulated text.
  const tf = useSharedValue<TF>({});
  const layouts = useSharedValue<Layouts>({});
  const ids = useSharedValue<string[]>([]);
  const activeId = useSharedValue<string>('');
  const mode = useSharedValue<0 | 1 | 2>(0); // 0 idle, 1 drawing, 2 dragging text
  const dragId = useSharedValue<string>('');
  const baseX = useSharedValue(0);
  const baseY = useSharedValue(0);
  const baseScale = useSharedValue(1);
  const baseRot = useSharedValue(0);

  useEffect(() => {
    Image.getSize(
      uri,
      (w, h) => setDims({ w, h }),
      () => setDims({ w: 1, h: 1 }),
    );
  }, [uri]);

  // Keep the UI-thread id list + transform map in step with the text list.
  useEffect(() => {
    ids.value = texts.map((t) => t.id);
    const cur: TF = { ...tf.value };
    let changed = false;
    for (const t of texts) if (!cur[t.id]) ((cur[t.id] = [0, 0, 1, 0]), (changed = true));
    for (const k of Object.keys(cur)) if (!texts.find((t) => t.id === k)) (delete cur[k], (changed = true));
    if (changed) tf.value = cur;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [texts]);

  const areaW = screenW;
  const areaH = screenH - insets.top - insets.bottom - 210;
  const rect = useMemo(() => {
    if (!dims) return null;
    const scale = Math.min(areaW / dims.w, areaH / dims.h);
    return { w: Math.round(dims.w * scale), h: Math.round(dims.h * scale) };
  }, [dims, areaW, areaH]);

  // The topmost text under a point (base rect + live translate/scale, ignoring rotation).
  const hitTest = (px: number, py: number): string => {
    'worklet';
    let best = '';
    let bestD = 1e9;
    for (const id of ids.value) {
      const L = layouts.value[id];
      if (!L) continue;
      const T = tf.value[id] ?? [0, 0, 1, 0];
      const cx = L.x + T[0] + L.w / 2;
      const cy = L.y + T[1] + L.h / 2;
      const r = (Math.max(L.w, L.h) * T[2]) / 2 + 24;
      const d = Math.sqrt((px - cx) ** 2 + (py - cy) ** 2);
      if (d < r && d < bestD) {
        bestD = d;
        best = id;
      }
    }
    return best;
  };

  const startStroke = (x: number, y: number) => {
    strokePts.current = [`M ${x.toFixed(1)} ${y.toFixed(1)}`];
    setCurrent(strokePts.current.join(' '));
  };
  const extendStroke = (x: number, y: number) => {
    strokePts.current.push(`L ${x.toFixed(1)} ${y.toFixed(1)}`);
    setCurrent(strokePts.current.join(' '));
  };
  const finishStroke = () => {
    if (strokePts.current.length > 1) {
      const d = strokePts.current.join(' ');
      const { color: c, penWidth: w } = drawRef.current;
      setStrokes((s) => [...s, { d, color: c, width: w }]);
      setHistory((h) => [...h, 'stroke']);
    }
    strokePts.current = [];
    setCurrent('');
  };
  const openComposeAt = (x: number, y: number) => {
    if (!rect) return;
    const px = Math.max(4, Math.min(rect.w - 40, x - 40));
    const py = Math.max(4, Math.min(rect.h - 40, y - TEXT_SIZE / 2));
    composeTarget.current = { kind: 'new', x: px, y: py };
    setComposing('');
  };
  const editText = (id: string) => {
    const item = texts.find((t) => t.id === id);
    if (!item) return;
    composeTarget.current = { kind: 'edit', id };
    setColor(item.color); // reflect the text's current colour in the palette + input
    setComposing(item.text);
  };
  const commitComposedText = () => {
    const target = composeTarget.current;
    composeTarget.current = null; // consume once — dedupes the blur + Done double-fire
    const t = (composing ?? '').trim();
    setComposing(null);
    // Android keeps the keyboard up when the focused TextInput unmounts — dismiss it
    // explicitly so the tick/Done actually closes it.
    Keyboard.dismiss();
    if (!target) return;
    if (target.kind === 'new') {
      if (!t) return;
      const id = `t${nextId.current++}`;
      activeId.value = id;
      setTexts((prev) => [...prev, { id, text: t, color, x: target.x, y: target.y }]);
      setHistory((h) => [...h, 'text']);
    } else if (!t) {
      setTexts((prev) => prev.filter((p) => p.id !== target.id));
    } else {
      setTexts((prev) => prev.map((p) => (p.id === target.id ? { ...p, text: t, color } : p)));
    }
  };

  const undo = () => {
    const last = history[history.length - 1];
    if (!last) return;
    if (last === 'stroke') setStrokes((s) => s.slice(0, -1));
    else setTexts((t) => t.slice(0, -1));
    setHistory((h) => h.slice(0, -1));
  };

  const send = async () => {
    if (!rect || busy) return;
    setBusy(true);
    try {
      const out = await captureRef(shotRef, { format: 'jpg', quality: 0.92, result: 'tmpfile' });
      onSend(out);
    } catch {
      setBusy(false);
    }
  };

  const reportLayout = (id: string, x: number, y: number, w: number, h: number) => {
    layouts.value = { ...layouts.value, [id]: { x, y, w, h } };
  };

  const lastId = () => {
    'worklet';
    return ids.value.length ? ids.value[ids.value.length - 1] : '';
  };

  // One-finger: drag a text if the touch lands on one, else draw. Pinch/twist (two
  // fingers, anywhere) transform the active text — set by the drag, or the last added.
  const pan = Gesture.Pan()
    .maxPointers(1)
    .onStart((e) => {
      const id = hitTest(e.x, e.y);
      if (id) {
        mode.value = 2;
        dragId.value = id;
        activeId.value = id;
        const T = tf.value[id] ?? [0, 0, 1, 0];
        baseX.value = T[0];
        baseY.value = T[1];
      } else {
        mode.value = 1;
        runOnJS(startStroke)(e.x, e.y);
      }
    })
    .onUpdate((e) => {
      if (mode.value === 2) {
        const id = dragId.value;
        const T = tf.value[id] ?? [0, 0, 1, 0];
        tf.value = { ...tf.value, [id]: [baseX.value + e.translationX, baseY.value + e.translationY, T[2], T[3]] };
      } else if (mode.value === 1) {
        runOnJS(extendStroke)(e.x, e.y);
      }
    })
    .onFinalize(() => {
      if (mode.value === 1) runOnJS(finishStroke)();
      mode.value = 0;
    });
  const pinch = Gesture.Pinch()
    .onStart(() => {
      const id = activeId.value || lastId();
      activeId.value = id;
      baseScale.value = id ? (tf.value[id]?.[2] ?? 1) : 1;
    })
    .onUpdate((e) => {
      const id = activeId.value;
      if (!id) return;
      const T = tf.value[id] ?? [0, 0, 1, 0];
      const s = Math.max(0.4, Math.min(6, baseScale.value * e.scale));
      tf.value = { ...tf.value, [id]: [T[0], T[1], s, T[3]] };
    });
  const rotation = Gesture.Rotation()
    .onStart(() => {
      const id = activeId.value || lastId();
      activeId.value = id;
      baseRot.value = id ? (tf.value[id]?.[3] ?? 0) : 0;
    })
    .onUpdate((e) => {
      const id = activeId.value;
      if (!id) return;
      const T = tf.value[id] ?? [0, 0, 1, 0];
      tf.value = { ...tf.value, [id]: [T[0], T[1], T[2], baseRot.value + e.rotation] };
    });
  const tap = Gesture.Tap()
    .maxDistance(12)
    .onEnd((e) => {
      const id = hitTest(e.x, e.y);
      if (id) runOnJS(editText)(id);
      else runOnJS(openComposeAt)(e.x, e.y);
    });
  const canvasGesture = Gesture.Exclusive(Gesture.Simultaneous(pan, pinch, rotation), tap);

  return (
    <GestureHandlerRootView style={[styles.root, { paddingTop: insets.top }]}>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={onCancel} hitSlop={10} accessibilityLabel="Cancel">
          <Icon name="x" size={26} color={colors.text.primary} />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={undo}
          disabled={history.length === 0}
          hitSlop={10}
          accessibilityLabel="Undo"
          accessibilityState={{ disabled: history.length === 0 }}
        >
          <Icon
            name="rotate-ccw"
            size={22}
            color={history.length ? colors.text.primary : colors.text.tertiary}
          />
        </TouchableOpacity>
      </View>

      <View style={styles.canvas}>
        {rect ? (
          <View ref={shotRef} collapsable={false} style={{ width: rect.w, height: rect.h }}>
            <GestureDetector gesture={canvasGesture}>
              <View style={StyleSheet.absoluteFill}>
                <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
                <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
                  {strokes.map((s, i) => (
                    <Path
                      key={i}
                      d={s.d}
                      stroke={s.color}
                      strokeWidth={s.width}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      fill="none"
                    />
                  ))}
                  {!!current && (
                    <Path
                      d={current}
                      stroke={color}
                      strokeWidth={penWidth}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      fill="none"
                    />
                  )}
                </Svg>
              </View>
            </GestureDetector>
            {/* Non-interactive: all touches pass through to the canvas gestures above. */}
            {texts.map((t) => (
              <TextSticker key={t.id} item={t} tf={tf} onReportLayout={reportLayout} />
            ))}
          </View>
        ) : (
          <ActivityIndicator color={colors.text.tertiary} />
        )}
      </View>

      <Text variant="meta" color={colors.text.tertiary} style={styles.hint}>
        Drag to Draw · Tap to Add Text
      </Text>

      <View style={styles.palette}>
        {PALETTE.map((c) => (
          <TouchableOpacity
            key={c}
            onPress={() => setColor(c)}
            accessibilityLabel={`Colour ${c}`}
            style={[styles.swatch, { backgroundColor: c }, color === c && styles.swatchOn]}
          />
        ))}
      </View>

      <View style={[styles.toolbar, { paddingBottom: Math.max(insets.bottom, spacing.md) }]}>
        {WIDTHS.map((w) => (
          <TouchableOpacity
            key={w}
            onPress={() => setPenWidth(w)}
            style={styles.widthBtn}
            accessibilityLabel={`Pen width ${w}`}
          >
            <View
              style={{
                width: w + 6,
                height: w + 6,
                borderRadius: (w + 6) / 2,
                backgroundColor: penWidth === w ? accent : colors.text.tertiary,
              }}
            />
          </TouchableOpacity>
        ))}

        <View style={{ flex: 1 }} />

        <TouchableOpacity
          onPress={send}
          disabled={busy}
          style={[styles.sendBtn, { backgroundColor: accent }]}
          accessibilityLabel="Send edited photo"
          testID="image-editor-send"
        >
          {busy ? (
            <ActivityIndicator color={colors.text.onAccent} />
          ) : (
            <Icon name="send" size={22} color={colors.text.onAccent} filled />
          )}
        </TouchableOpacity>
      </View>

      {composing !== null && (
        <View style={styles.composeOverlay}>
          {/* Tap anywhere off the text to dismiss the keyboard; any typed text is
              committed + placed (empty just closes). Lowest layer so the palette,
              Done and the input above it still take their own touches. */}
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={commitComposedText}
            accessibilityLabel="Dismiss text editor"
          />
          <View
            style={[styles.composeTop, { paddingTop: insets.top + spacing.sm }]}
            pointerEvents="box-none"
          >
            <View style={styles.composeTopRow}>
              {/* Confirm the text. The keyboard's return key now inserts a line break
                  (so the user controls wrapping), so this tick is how you finish. */}
              <TouchableOpacity
                onPress={commitComposedText}
                style={[styles.composeConfirm, { backgroundColor: accent }]}
                hitSlop={10}
                accessibilityLabel="Confirm text"
              >
                <Icon name="check" size={24} color={colors.text.onAccent} />
              </TouchableOpacity>
            </View>
            {/* Colour bubbles while typing: picking one recolours the live text (the
                input is bound to `color`) and the placed word on commit. */}
            <View style={styles.composePalette}>
              {PALETTE.map((c) => (
                <TouchableOpacity
                  key={c}
                  onPress={() => setColor(c)}
                  accessibilityLabel={`Colour ${c}`}
                  style={[styles.swatch, { backgroundColor: c }, color === c && styles.swatchOn]}
                />
              ))}
            </View>
          </View>
          <TextInput
            style={[styles.composeInput, { color }]}
            value={composing}
            onChangeText={setComposing}
            placeholder="Type…"
            placeholderTextColor={colors.text.tertiary}
            autoFocus
            multiline
            onBlur={commitComposedText}
            // Return inserts a newline (manual line breaks) instead of confirming; the
            // tick button (or tapping away) commits. blurOnSubmit=false keeps the
            // keyboard open so a line break doesn't dismiss it.
            blurOnSubmit={false}
          />
        </View>
      )}
    </GestureHandlerRootView>
  );
}

// Presentational text sticker: renders at its drop point with the live transform from
// `tf`, and reports its measured rect for hit-testing. No gestures of its own.
function TextSticker({
  item,
  tf,
  onReportLayout,
}: {
  item: TextItem;
  tf: SharedValue<TF>;
  onReportLayout: (id: string, x: number, y: number, w: number, h: number) => void;
}) {
  // Pop the sticker in on mount (a freshly confirmed text) so it doesn't just appear
  // abruptly. Runs once; editing an existing text reuses the same sticker (no remount),
  // so it won't re-animate. The mount scale folds into the user's live pinch scale.
  const enter = useSharedValue(0);
  useEffect(() => {
    enter.value = withSpring(1, { damping: 13, stiffness: 200, mass: 0.5 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const style = useAnimatedStyle(() => {
    const T = tf.value[item.id] ?? [0, 0, 1, 0];
    const e = enter.value;
    return {
      opacity: e,
      transform: [
        { translateX: T[0] },
        { translateY: T[1] },
        { scale: T[2] * (0.5 + 0.5 * e) }, // 0.5×→1× pop (slight spring overshoot)
        { rotateZ: `${T[3]}rad` },
      ],
    };
  });
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    onReportLayout(item.id, item.x, item.y, width, height);
  };
  return (
    <Animated.View
      pointerEvents="none"
      onLayout={onLayout}
      style={[styles.textItem, { left: item.x, top: item.y }, style]}
    >
      <RNText style={[styles.textLabel, { color: item.color }]} allowFontScaling={false}>
        {item.text}
      </RNText>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 1000,
    elevation: 1000,
    backgroundColor: '#000',
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  canvas: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  hint: { textAlign: 'center', paddingHorizontal: spacing.lg, paddingBottom: spacing.xs },
  palette: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  swatch: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: 'transparent' },
  swatchOn: { borderColor: '#FFFFFF' },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
  },
  widthBtn: { width: 32, height: 44, alignItems: 'center', justifyContent: 'center' },
  sendBtn: {
    width: 52,
    height: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textItem: { position: 'absolute', padding: 6 },
  textLabel: {
    fontSize: TEXT_SIZE,
    fontWeight: '700',
    textAlign: 'center', // centre multi-line (manually broken) stickers
    textShadowColor: 'rgba(0,0,0,0.5)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  composeOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
  },
  composeInput: {
    fontSize: TEXT_SIZE,
    fontWeight: '700',
    textAlign: 'center',
    // Full width so a line runs edge-to-edge before it must wrap; the user breaks
    // lines manually with return, so text isn't forced into a narrow wrapping column.
    alignSelf: 'stretch',
    ...(Platform.OS === 'android' ? { textAlignVertical: 'center' } : null),
  },
  composeTop: { position: 'absolute', top: 0, left: 0, right: 0, gap: spacing.sm },
  composeTopRow: { alignItems: 'flex-end', paddingHorizontal: spacing.lg },
  composeConfirm: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  composePalette: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
});
