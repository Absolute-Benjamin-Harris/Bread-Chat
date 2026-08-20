import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Modal,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions, useMicrophonePermissions } from 'expo-camera';
import Reanimated, { runOnJS, useAnimatedProps, useSharedValue } from 'react-native-reanimated';
import { Image } from 'expo-image';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { useVideoPlayer, VideoView } from 'expo-video';
import * as FileSystem from 'expo-file-system/legacy';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, Icon, radius, spacing, Text } from '../theme';
import { framingCircleDiameter, maskRingSize } from './cameraCircle';

// Selectable photo aspect ratios for the composer camera, as long-side/short-side
// multipliers (orientation-agnostic). The 4:3 sensor is uncropped at 4:3; the others
// crop the capture, applied along whichever axis is long — so a landscape shot stays
// landscape (and a portrait shot stays portrait).
const RATIOS = ['4:3', '1:1', '16:9'] as const;
type Ratio = (typeof RATIOS)[number];
const RATIO_MUL: Record<Ratio, number> = { '4:3': 4 / 3, '1:1': 1, '16:9': 16 / 9 };

// Center-crop a captured photo to the target ratio, in the image's own orientation.
// Bakes orientation first (a no-op render) so the crop rect is applied in display
// space, then trims the long or short side as needed.
async function cropToAspect(uri: string, mul: number): Promise<string> {
  const baked = await (await ImageManipulator.manipulate(uri).renderAsync()).saveAsync({
    format: SaveFormat.JPEG,
  });
  const w = baked.width;
  const h = baked.height;
  const landscape = w >= h;
  const longSide = landscape ? w : h;
  const shortSide = landscape ? h : w;
  let cw = w;
  let ch = h;
  let ox = 0;
  let oy = 0;
  if (longSide / shortSide > mul) {
    // Long side overshoots the ratio → trim it.
    const trimmed = Math.round(shortSide * mul);
    if (landscape) {
      cw = trimmed;
      ox = Math.round((w - cw) / 2);
    } else {
      ch = trimmed;
      oy = Math.round((h - ch) / 2);
    }
  } else {
    // Short side overshoots → trim it.
    const trimmed = Math.round(longSide / mul);
    if (landscape) {
      ch = trimmed;
      oy = Math.round((h - ch) / 2);
    } else {
      cw = trimmed;
      ox = Math.round((w - cw) / 2);
    }
  }
  const ctx = ImageManipulator.manipulate(baked.uri);
  ctx.crop({ originX: ox, originY: oy, width: cw, height: ch });
  const out = await (await ctx.renderAsync()).saveAsync({ format: SaveFormat.JPEG });
  return out.uri;
}

// Full-screen in-app camera (expo-camera). Unlike the system picker, we know which
// lens is active, so front-camera shots are mirrored automatically — the `mirror`
// prop flips both the preview and the saved photo — matching how you see yourself
// (no manual flip). `circle` frames a round cutout for photo reactions; otherwise
// it's a plain full-frame camera for the composer, which then shows a review step
// (Retake / Use) before handing back. Reactions skip the inline review — the caller's
// confirm sheet handles that. onCapture returns a local file `uri` (already mirrored
// for the front camera); the caller downscales/crops/sends.
const MAX_VIDEO_SECONDS = 60;
const MIN_VIDEO_MS = 800; // ignore accidental micro-clips from a quick over-hold

// Drive the camera zoom through a reanimated animated prop so the slide-up gesture updates
// it on the UI thread — no React re-render of the (heavy) camera UI per frame, which was
// what made the zoom lag on Android.
const AnimatedCameraView = Reanimated.createAnimatedComponent(CameraView);

export function CameraCapture({
  visible,
  circle = false,
  photoOnly = false,
  initialFacing = 'back',
  accent,
  onCapture,
  onCaptureVideo,
  onClose,
}: {
  visible: boolean;
  circle?: boolean;
  // Disable hold-to-record (a tap always takes a photo), while keeping the full-frame
  // rectangular preview — for callers that only want a still (e.g. meteor messages).
  photoOnly?: boolean;
  initialFacing?: 'front' | 'back';
  accent: string;
  onCapture: (uri: string) => void;
  // Composer only: a recorded clip (hold-to-record) with its duration in ms.
  onCaptureVideo?: (uri: string, durationMs: number) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { width: screenW, height: screenH } = useWindowDimensions();
  // Round framing mask, sized to the device so it isn't tiny on an iPad.
  const circleD = framingCircleDiameter(screenW, screenH);
  const maskD = maskRingSize(screenW, screenH, circleD);
  const [permission, requestPermission] = useCameraPermissions();
  const [micPermission, requestMicPermission] = useMicrophonePermissions();
  const [facing, setFacing] = useState<'front' | 'back'>(initialFacing);
  const [ratio, setRatio] = useState<Ratio>('4:3');
  const [busy, setBusy] = useState(false);
  // The just-taken shot under review (composer camera only); null = live camera.
  const [captured, setCaptured] = useState<string | null>(null);
  // A just-recorded clip under review before sending.
  const [recorded, setRecorded] = useState<{ uri: string; durationMs: number } | null>(null);
  // Hold-to-record: `recording` drives the UI + puts the camera in video mode; refs
  // track the live state across the async record/stop dance without stale closures.
  const [recording, setRecording] = useState(false);
  const zoom = useSharedValue(0); // 0..1, driven by sliding up while recording (UI-thread)
  const zoomProps = useAnimatedProps(() => ({ zoom: zoom.value }));
  const recordingRef = useRef(false);
  const heldRef = useRef(false);
  const holdActivatedRef = useRef(false); // the hold gesture fired (vs a quick tap)
  const startedAtRef = useRef(0);
  const progress = useRef(new Animated.Value(0)).current;
  const camRef = useRef<CameraView>(null);

  // Ask once when opened if we don't already have permission (camera; and mic so
  // recordings have sound — declined just means muted video).
  useEffect(() => {
    if (!visible) return;
    if (permission && !permission.granted && permission.canAskAgain) void requestPermission();
    if (micPermission && !micPermission.granted && micPermission.canAskAgain) void requestMicPermission();
  }, [visible, permission, micPermission, requestPermission, requestMicPermission]);

  // Reset the lens + clear any prior review each time it opens.
  useEffect(() => {
    if (visible) {
      setFacing(initialFacing);
      setCaptured(null);
      setRecorded(null);
      zoom.value = 0;
    }
  }, [visible, initialFacing]);

  // Discard a recorded clip's temp file (retake / cancel — it isn't being sent).
  const discardRecorded = () => {
    if (recorded) FileSystem.deleteAsync(recorded.uri, { idempotent: true }).catch(() => {});
    setRecorded(null);
  };

  const take = async () => {
    if (busy || recordingRef.current || !camRef.current) return;
    setBusy(true);
    try {
      const pic = await camRef.current.takePictureAsync({ quality: 1 });
      if (!pic?.uri) return;
      if (circle) {
        onCapture(pic.uri); // reaction: square framing + confirm sheet handle it
      } else {
        // Composer: crop to the chosen ratio, then review inline before sending.
        const cropped = await cropToAspect(pic.uri, RATIO_MUL[ratio]);
        setCaptured(cropped);
      }
    } catch {
      // swallow — a failed shot just leaves the camera open to try again
    } finally {
      setBusy(false);
    }
  };

  // Once the camera is in video mode (recording=true re-rendered), give the session a
  // beat to reconfigure, then record. Resolves on stopRecording() or the 60s cap.
  useEffect(() => {
    if (!recording || circle) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      if (cancelled || !heldRef.current || !camRef.current) {
        setRecording(false);
        return;
      }
      recordingRef.current = true;
      startedAtRef.current = Date.now();
      progress.setValue(0);
      Animated.timing(progress, {
        toValue: 1,
        duration: MAX_VIDEO_SECONDS * 1000,
        useNativeDriver: false,
      }).start();
      try {
        const res = await camRef.current.recordAsync({ maxDuration: MAX_VIDEO_SECONDS });
        const durationMs = Date.now() - startedAtRef.current;
        if (res?.uri && durationMs >= MIN_VIDEO_MS) setRecorded({ uri: res.uri, durationMs });
      } catch {
        // swallow — nothing to send
      } finally {
        recordingRef.current = false;
        progress.stopAnimation();
        setRecording(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [recording, circle, progress, onCaptureVideo]);

  const startHold = () => {
    if (circle || photoOnly || busy) return; // reactions + meteors are photo-only
    heldRef.current = true;
    setRecording(true);
  };
  const endHold = () => {
    heldRef.current = false;
    zoom.value = 0;
    if (recordingRef.current) {
      camRef.current?.stopRecording();
    } else {
      setRecording(false);
      // Released after the hold activated but before recording actually began (a brief
      // hold): fall through to a photo, so there's no dead zone between tap and record.
      if (holdActivatedRef.current) take();
    }
    holdActivatedRef.current = false;
  };

  // Shutter gesture: a quick tap takes a photo; a hold records video (composer only).
  // Using a Pan gesture (not Pressable) means the touch keeps tracking anywhere on
  // screen — so moving your finger while recording doesn't stop it; only lifting does.
  // Sliding up during the hold zooms in.
  const tap = Gesture.Tap()
    .runOnJS(true)
    .maxDuration(400)
    .onEnd(() => take());
  // The zoom update (onUpdate) runs on the UI thread as a worklet, so it stays smooth even
  // while the JS thread is busy (recording progress etc.) — that JS-thread contention was the
  // remaining zoom lag on Android. Only the start/end hold logic hops back to JS.
  const beginHold = () => {
    holdActivatedRef.current = true;
    startHold();
  };
  const hold = Gesture.Pan()
    .activateAfterLongPress(250)
    .onStart(() => {
      'worklet';
      runOnJS(beginHold)();
    })
    // Slide up to zoom. `zoom` 0..1 maps to the lens's *max* zoom (very large), so
    // cap the reachable range so a full slide is a sensible amount, not 100×.
    .onUpdate((e) => {
      'worklet';
      zoom.value = Math.min(0.5, Math.max(0, -e.translationY / 800));
    })
    .onFinalize(() => {
      'worklet';
      runOnJS(endHold)();
    });
  const shutterGesture = circle || photoOnly ? tap : Gesture.Exclusive(hold, tap);

  // Flip between the front and back lens — shared by the flip button and the preview
  // double-tap.
  const flipCamera = () => setFacing((f) => (f === 'front' ? 'back' : 'front'));
  // Double-tap anywhere on the preview to flip the camera. Disabled mid-recording, matching
  // the flip button (which is hidden then). runOnJS: it only calls setFacing.
  const doubleTapFlip = Gesture.Tap()
    .numberOfTaps(2)
    .maxDuration(300)
    .enabled(!recording)
    .runOnJS(true)
    .onEnd(() => flipCamera());

  const closeAll = () => {
    if (recordingRef.current) camRef.current?.stopRecording();
    if (recorded) FileSystem.deleteAsync(recorded.uri, { idempotent: true }).catch(() => {});
    onClose();
  };

  const granted = permission?.granted;

  return (
    <Modal visible={visible} animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <GestureHandlerRootView style={styles.root}>
      <View style={styles.root}>
        {captured ? (
          // Composer review: the captured shot with Retake / Use before it sends.
          <>
            <Image source={{ uri: captured }} style={StyleSheet.absoluteFill} contentFit="contain" />
            <View style={[styles.reviewBar, { bottom: insets.bottom + spacing.xl }]}>
              <Pressable
                onPress={() => setCaptured(null)}
                style={[styles.reviewBtn, styles.reviewBtnGhost]}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Retake photo"
              >
                <Icon name="rotate-ccw" size={26} color="#fff" />
              </Pressable>
              <Pressable
                onPress={() => onCapture(captured)}
                style={[styles.reviewBtn, { backgroundColor: accent }]}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Use photo"
              >
                <Icon name="check" size={28} color={colors.text.onAccent} />
              </Pressable>
            </View>
          </>
        ) : recorded ? (
          // Composer review: loop the recorded clip with Retake / Use before it sends.
          <>
            <VideoReview uri={recorded.uri} />
            <View style={[styles.reviewBar, { bottom: insets.bottom + spacing.xl }]}>
              <Pressable
                onPress={discardRecorded}
                style={[styles.reviewBtn, styles.reviewBtnGhost]}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Retake video"
              >
                <Icon name="rotate-ccw" size={26} color="#fff" />
              </Pressable>
              <Pressable
                onPress={() => onCaptureVideo?.(recorded.uri, recorded.durationMs)}
                style={[styles.reviewBtn, { backgroundColor: accent }]}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Use video"
              >
                <Icon name="check" size={28} color={colors.text.onAccent} />
              </Pressable>
            </View>
          </>
        ) : (
          <>
            {granted ? (
              circle ? (
                // Reaction: full-bleed feed; the circular mask frames the cutout.
                // Double-tap the feed to flip the camera.
                <GestureDetector gesture={doubleTapFlip}>
                  <View style={StyleSheet.absoluteFill}>
                    <CameraView
                      ref={camRef}
                      style={StyleSheet.absoluteFill}
                      facing={facing}
                      mirror={facing === 'front'}
                      responsiveOrientationWhenOrientationLocked
                    />
                  </View>
                </GestureDetector>
              ) : (
                // Composer: box the feed to the chosen photo ratio (centred on black).
                // The box stays this shape in app space in both orientations — turning
                // the (portrait-locked) phone sideways makes this tall box read as a wide
                // landscape frame, and the capture follows the physical orientation.
                // Double-tap the feed to flip the camera.
                <GestureDetector gesture={doubleTapFlip}>
                  <View style={[styles.ratioWrap, { height: screenW * RATIO_MUL[ratio] }]}>
                    <AnimatedCameraView
                      ref={camRef}
                      style={StyleSheet.absoluteFill}
                      facing={facing}
                      mirror={facing === 'front'}
                      mode={recording ? 'video' : 'picture'}
                      mute={!micPermission?.granted}
                      animatedProps={zoomProps}
                      responsiveOrientationWhenOrientationLocked
                    />
                  </View>
                </GestureDetector>
              )
            ) : (
              <View style={styles.permission}>
                <Icon name="camera-off" size={40} color={colors.text.secondary} />
                <Text variant="body" color={colors.text.secondary} style={styles.permissionText}>
                  {permission && !permission.canAskAgain
                    ? 'Camera access is off. Enable it in Settings to take photos.'
                    : 'Bread Chat needs camera access to take photos.'}
                </Text>
                {permission?.canAskAgain && (
                  <Pressable style={styles.permissionBtn} onPress={() => void requestPermission()}>
                    <Text variant="body" color={colors.text.onAccent}>
                      Allow camera
                    </Text>
                  </Pressable>
                )}
              </View>
            )}

            {/* Round framing mask for reaction cutouts: a huge ring whose thick border
                darkens everything outside a clear centre circle. */}
            {granted && circle && (
              <View style={styles.maskWrap} pointerEvents="none">
                <View
                  style={[
                    styles.maskRing,
                    {
                      width: maskD,
                      height: maskD,
                      borderRadius: maskD / 2,
                      borderWidth: (maskD - circleD) / 2,
                    },
                  ]}
                />
              </View>
            )}

            {/* Recording progress bar (composer): fills over the 60s cap. */}
            {granted && recording && (
              <View style={[styles.progressTrack, { top: insets.top + spacing.sm }]} pointerEvents="none">
                <Animated.View
                  style={[
                    styles.progressFill,
                    { width: progress.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) },
                  ]}
                />
              </View>
            )}

            {/* Bottom controls: shutter centred, flip-camera on the right. Tap the
                shutter for a photo, or hold it to record video (composer only). */}
            {granted && (
              <View
                style={[styles.controls, { bottom: insets.bottom + spacing.xl }]}
                pointerEvents="box-none"
              >
                <View style={styles.controlSide} />
                <GestureDetector gesture={shutterGesture}>
                  <View
                    style={[styles.shutter, recording && styles.shutterRecording]}
                    accessibilityRole="button"
                    accessibilityLabel={circle ? 'Take photo' : 'Take photo, or hold to record video'}
                  >
                    {busy ? (
                      <ActivityIndicator color="#000" />
                    ) : recording ? (
                      <View style={styles.shutterStop} />
                    ) : (
                      <View style={styles.shutterInner} />
                    )}
                  </View>
                </GestureDetector>
                <View style={styles.controlSide}>
                  {!recording && (
                    <Pressable
                      onPress={flipCamera}
                      style={styles.flip}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel="Flip camera"
                    >
                      <Icon name="refresh-cw" size={22} color="#fff" />
                    </Pressable>
                  )}
                </View>
              </View>
            )}

            {/* Aspect-ratio toggle (composer only): tap to cycle 4:3 → 1:1 → 16:9. */}
            {granted && !circle && !recording && (
              <Pressable
                style={[styles.ratioBtn, { top: insets.top + spacing.sm }]}
                onPress={() => setRatio((r) => RATIOS[(RATIOS.indexOf(r) + 1) % RATIOS.length])}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={`Aspect ratio ${ratio}, tap to change`}
              >
                <Text variant="label" color="#fff">
                  {ratio}
                </Text>
              </Pressable>
            )}
          </>
        )}

        {/* Close (top-left) — shared by both the live camera and the review. */}
        <Pressable
          style={[styles.close, { top: insets.top + spacing.sm }]}
          onPress={closeAll}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Close camera"
        >
          <Icon name="x" size={24} color="#fff" />
        </Pressable>
      </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

// Loops a recorded clip full-screen for review. Split out so useVideoPlayer only
// mounts (and holds a real source) while a clip is being reviewed.
function VideoReview({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (p) => {
    p.loop = true;
    p.play();
  });
  return <VideoView style={StyleSheet.absoluteFill} player={player} contentFit="contain" />;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000', justifyContent: 'center' },
  ratioWrap: { width: '100%', overflow: 'hidden' },
  ratioBtn: {
    position: 'absolute',
    right: spacing.md,
    minWidth: 44,
    paddingHorizontal: spacing.sm,
    height: 32,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.4)',
  },
  permission: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, gap: spacing.md },
  permissionText: { textAlign: 'center' },
  permissionBtn: {
    marginTop: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: 999,
    backgroundColor: colors.accent.coral,
  },
  maskWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Size (width/height/borderRadius/borderWidth) is applied inline per-device; only the
  // dimming colour is static here.
  maskRing: {
    borderColor: 'rgba(0,0,0,0.55)',
  },
  close: {
    position: 'absolute',
    left: spacing.md,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.4)',
  },
  controls: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xxl,
  },
  controlSide: { width: 52, alignItems: 'center' },
  shutter: {
    width: 74,
    height: 74,
    borderRadius: 37,
    backgroundColor: 'rgba(255,255,255,0.25)',
    borderWidth: 4,
    borderColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterInner: { width: 58, height: 58, borderRadius: 29, backgroundColor: '#fff' },
  shutterRecording: { borderColor: colors.semantic.error },
  // Rounded red square = the stop affordance while recording.
  shutterStop: { width: 30, height: 30, borderRadius: 8, backgroundColor: colors.semantic.error },
  progressTrack: {
    position: 'absolute',
    left: spacing.xxl,
    right: spacing.xxl,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.25)',
    overflow: 'hidden',
  },
  progressFill: { height: '100%', borderRadius: 2, backgroundColor: colors.semantic.error },
  flip: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.4)',
  },
  reviewBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xxl,
    paddingHorizontal: spacing.lg,
  },
  reviewBtn: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reviewBtnGhost: { backgroundColor: 'rgba(0,0,0,0.5)' },
});
