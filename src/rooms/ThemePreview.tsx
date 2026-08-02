import React, { useState } from 'react';
import { ActivityIndicator, Modal, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import {
  initialWindowMetrics,
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import {
  ChatBackground,
  chatGradientStops,
  colors,
  radius,
  readableTextOn,
  resolveChatAccent,
  sampleGradient,
  spacing,
  Text,
} from '../theme';

// A live preview of a pending colour or background choice, shown before it's applied
// (which syncs to everyone + leaves a notice). Renders a small mock conversation on
// the candidate wallpaper with candidate bubbles, then Cancel / Use buttons. Both the
// colour and background are passed so the preview is realistic whichever one is being
// changed — the other stays at the chat's current value.

const SAMPLE: { mine: boolean; text: string }[] = [
  { mine: false, text: 'Hey! Trying out a new look 👀' },
  { mine: true, text: 'Ooh what did you pick?' },
  { mine: false, text: 'A fresh colour + background' },
  { mine: true, text: 'Love how the bubbles pop' },
  { mine: true, text: 'Reckon we keep it?' },
];

export function ThemePreview({
  visible,
  color,
  background,
  imageUri,
  onConfirm,
  onCancel,
}: {
  visible: boolean;
  // Raw stored values: colour is a hex or `gradient:<id>`; background is a bg token.
  color: string;
  background: string;
  // Resolved image URI when `background` is a photo (mxc or local), else null.
  imageUri?: string | null;
  // May be async (e.g. an upload runs on confirm); the button shows a spinner until
  // it resolves, then the parent closes the preview.
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}) {
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onCancel}>
      {/* A RN Modal renders in its own native view tree, outside the app's root
          SafeAreaProvider — so the safe-area insets read zero on first open and the
          header slides under the status-bar clock. A nested provider seeded with
          initialWindowMetrics gives the correct insets on the very first frame. */}
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <PreviewBody
          color={color}
          background={background}
          imageUri={imageUri}
          onConfirm={onConfirm}
          onCancel={onCancel}
        />
      </SafeAreaProvider>
    </Modal>
  );
}

function PreviewBody({
  color,
  background,
  imageUri,
  onConfirm,
  onCancel,
}: {
  color: string;
  background: string;
  imageUri?: string | null;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}) {
  const insets = useSafeAreaInsets();
  const accent = resolveChatAccent(color);
  const stops = chatGradientStops(color);
  const [submitting, setSubmitting] = useState(false);
  const confirm = async () => {
    setSubmitting(true);
    try {
      await onConfirm();
    } finally {
      setSubmitting(false);
    }
  };

  return (
      <View style={styles.flex}>
        <ChatBackground
          value={background}
          imageUri={imageUri}
          topFade={insets.top + 60}
          bottomFade={insets.bottom + 68}
        />
        <View style={[styles.insetCover, { top: 0, height: insets.top }]} pointerEvents="none" />
        <SafeAreaView style={styles.flex} edges={['top', 'bottom']}>
          <View style={styles.header}>
            <Text variant="heading">Preview</Text>
            <Text variant="meta" color={colors.text.tertiary} style={styles.headerHint}>
              This is how the chat will look
            </Text>
          </View>

          <ScrollView contentContainerStyle={styles.body}>
            {SAMPLE.map((m, i) => {
              // Mirror the real chat: for a gradient theme each of my bubbles takes a
              // solid shade sampled by its position, so a run fades through the gradient.
              const t = SAMPLE.length > 1 ? i / (SAMPLE.length - 1) : 1;
              const fill = m.mine ? (stops ? sampleGradient(stops, t) : accent) : colors.bg.elevated;
              const textColor = m.mine ? readableTextOn(fill) : colors.text.primary;
              return (
                <View key={i} style={[styles.row, m.mine ? styles.rowMine : styles.rowTheirs]}>
                  <View
                    style={[
                      styles.bubble,
                      m.mine ? styles.bubbleMine : styles.bubbleTheirs,
                      { backgroundColor: fill },
                    ]}
                  >
                    <Text variant="body" color={textColor}>
                      {m.text}
                    </Text>
                  </View>
                </View>
              );
            })}
          </ScrollView>

          <View style={styles.footer}>
            <TouchableOpacity
              onPress={onCancel}
              style={[styles.btn, styles.cancelBtn]}
              activeOpacity={0.8}
              accessibilityRole="button"
              disabled={submitting}
            >
              <Text variant="bodyStrong" color={colors.text.secondary}>
                Cancel
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={confirm}
              style={[styles.btn, { backgroundColor: accent }]}
              activeOpacity={0.85}
              accessibilityRole="button"
              disabled={submitting}
              testID="preview-confirm"
            >
              {submitting ? (
                <ActivityIndicator color={readableTextOn(accent)} />
              ) : (
                <Text variant="bodyStrong" color={readableTextOn(accent)}>
                  Use this
                </Text>
              )}
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  insetCover: { position: 'absolute', left: 0, right: 0, backgroundColor: colors.bg.primary },
  header: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.bg.divider,
    backgroundColor: colors.bg.primary,
  },
  headerHint: { marginTop: 2 },
  body: { padding: spacing.md, flexGrow: 1, justifyContent: 'flex-end', gap: 2 },
  row: { flexDirection: 'row', marginTop: 2 },
  rowMine: { justifyContent: 'flex-end' },
  rowTheirs: { justifyContent: 'flex-start' },
  bubble: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.md, maxWidth: '80%' },
  bubbleMine: { borderBottomRightRadius: 4 },
  bubbleTheirs: { borderBottomLeftRadius: 4 },
  footer: {
    flexDirection: 'row',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.bg.divider,
    backgroundColor: colors.bg.primary,
  },
  btn: {
    flex: 1,
    height: 48,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtn: { backgroundColor: colors.bg.elevated },
});
