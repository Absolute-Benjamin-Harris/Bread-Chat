import React from 'react';
import { Modal, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Image } from 'expo-image';
import { colors, Icon, radius, spacing, Text } from '../theme';
import { confirmCircleDiameter } from './cameraCircle';

// A circular "keep this photo?" confirm sheet for a freshly-captured shot — the same
// round framing photo reactions use, reused for group + profile pictures. The image is
// clipped to a circle (cover-fit) so what you framed in the camera's round mask is what
// you get. Retake re-opens the camera; Confirm commits; tapping the backdrop cancels.
export function CirclePhotoConfirm({
  uri,
  accent,
  confirmLabel,
  confirmIcon = 'check',
  busy = false,
  onRetake,
  onConfirm,
  onCancel,
}: {
  uri: string;
  accent: string;
  confirmLabel: string;
  confirmIcon?: React.ComponentProps<typeof Icon>['name'];
  busy?: boolean;
  onRetake: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { width, height } = useWindowDimensions();
  const preview = confirmCircleDiameter(width, height); // bigger on iPad, unchanged on phones
  return (
    <Modal transparent visible animationType="fade" statusBarTranslucent onRequestClose={onCancel}>
      <Pressable style={styles.backdrop} onPress={onCancel}>
        <Pressable style={styles.card} onPress={() => {}}>
          <View style={[styles.ring, { width: preview, height: preview, borderRadius: preview / 2 }]}>
            <Image source={{ uri }} style={styles.image} contentFit="cover" />
          </View>
          <View style={styles.buttons}>
            <Pressable
              onPress={onRetake}
              disabled={busy}
              style={[styles.btn, styles.btnGhost]}
              accessibilityRole="button"
              accessibilityLabel="Retake photo"
            >
              <Icon name="rotate-ccw" size={18} color={colors.text.primary} />
              <Text variant="body" color={colors.text.primary}>
                Retake
              </Text>
            </Pressable>
            <Pressable
              onPress={onConfirm}
              disabled={busy}
              style={[styles.btn, { backgroundColor: accent, opacity: busy ? 0.6 : 1 }]}
              accessibilityRole="button"
              accessibilityLabel={confirmLabel}
            >
              <Icon name={confirmIcon} size={18} color={colors.text.onAccent} />
              <Text variant="body" color={colors.text.onAccent}>
                {confirmLabel}
              </Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg.scrim },
  card: {
    alignItems: 'center',
    gap: spacing.lg,
    padding: spacing.xl,
    borderRadius: radius.lg,
    backgroundColor: colors.bg.elevated,
  },
  // width/height/borderRadius are applied inline per-device (bigger on iPad).
  ring: {
    borderWidth: 3,
    borderColor: colors.bg.secondary,
    overflow: 'hidden',
  },
  image: { width: '100%', height: '100%' },
  buttons: { flexDirection: 'row', gap: spacing.md },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
  },
  btnGhost: { backgroundColor: colors.bg.secondary },
});
