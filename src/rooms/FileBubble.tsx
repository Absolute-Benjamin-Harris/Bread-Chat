import React from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { colors, Icon, radius, spacing, Text, withAlpha } from '../theme';
import { fileIconName, formatFileSize } from './fileMeta';

/**
 * A shared-file (m.file) bubble: an icon, the filename and size. Presentational only — the tap
 * (resolve + decrypt the bytes to a temp file and open the OS preview/share sheet for view +
 * download) is handled by the enclosing message bubble in ChatScreen, because its outer
 * TouchableOpacity would otherwise swallow an inner Pressable's tap. `busy` shows the spinner
 * while that resolve is in flight.
 */
export function FileBubble({
  file,
  mine,
  tint,
  busy = false,
  fallbackName,
}: {
  file: { name: string; size: number; mimetype: string };
  mine: boolean;
  // Fill for my own bubble (the message's gradient shade / accent).
  tint: string;
  busy?: boolean;
  // The message body — for an m.file this is the filename, so it backs up file.name
  // if the core didn't populate the display name.
  fallbackName?: string;
}) {
  const size = formatFileSize(file.size);
  const displayName = file.name || fallbackName || 'File';
  const textColor = mine ? colors.text.onAccent : colors.text.primary;
  const subColor = mine ? withAlpha(colors.text.onAccent, 0.75) : colors.text.secondary;

  return (
    <View
      style={[styles.card, mine ? { backgroundColor: tint } : styles.cardTheirs]}
      accessibilityRole="button"
      accessibilityLabel={`Open file ${file.name}`}
    >
      <View style={[styles.iconBox, { backgroundColor: mine ? withAlpha('#000000', 0.15) : colors.bg.elevated }]}>
        {busy ? (
          <ActivityIndicator color={textColor} />
        ) : (
          <Icon name={fileIconName(file.mimetype) as never} size={22} color={textColor} />
        )}
      </View>
      <View style={styles.meta}>
        <Text variant="body" color={textColor} numberOfLines={2} style={styles.name}>
          {displayName}
        </Text>
        <Text variant="meta" color={subColor}>
          {[size, 'Tap to open'].filter(Boolean).join(' · ')}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.lg,
    maxWidth: 280,
  },
  cardTheirs: { backgroundColor: colors.bg.secondary },
  iconBox: {
    width: 42,
    height: 42,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Size to the text (not flex:1) — the enclosing message bubble shrinks to fit its
  // content, so a flex child would collapse to zero width and hide the name/size. maxWidth
  // lets a long filename wrap (up to 2 lines) instead of pushing the card past its cap.
  meta: { gap: 2, maxWidth: 190, flexShrink: 1 },
  name: { fontWeight: '600' },
});
