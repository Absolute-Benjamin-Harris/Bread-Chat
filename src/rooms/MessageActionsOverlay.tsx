import React from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { BlurView } from 'expo-blur';
import { Image } from 'expo-image';
import { colors, DEFAULT_CHAT_THEME, Icon, radius, spacing, Text } from '../theme';
import { Message } from './types';
import { isEmojiOnly } from './emoji';
import { useMedia, useThumbnail } from './useMedia';

// The message frame in window coordinates, captured on long-press so we can float
// the focused bubble back over the blurred timeline in roughly its own place.
export type MessageFrame = { x: number; y: number; width: number; height: number };

// iMessage-style long-press menu: blur everything, lift the pressed bubble, and
// offer a reaction row above + an action sheet below. Copy hits the clipboard,
// Reply arms the composer, Edit (own recent text only) re-opens it for editing,
// Bump re-surfaces the message at the bottom, Remove redacts it, and the reaction
// row reacts. Tapping the backdrop — or the bubble itself — dismisses.

const REACTION_BAR_H = 56;
const REACTION_BTN = 38; // emoji button width (matches styles.reaction)
const CONTROL_BTN = 36; // "+" more button width (matches styles.reactionPlus)
// The photo-react + edit-quick-reacts controls float as small satellites just above
// the pill (out of the scrolling row) so a long emoji list doesn't crowd them.
const FLOAT_BTN = 40; // photo-react + edit-quick-reacts share one size
const FLOAT_H = FLOAT_BTN; // row height tracks the button size
const FLOAT_GAP = 6; // gap between the float row and the pill below it
const GAP = spacing.sm;
const MENU_W = 240;
const MENU_ROW_H = 52;
const TOP_SAFE = 64; // keep the cluster clear of the status bar / notch
const BOTTOM_SAFE = 48; // ...and the home indicator

type Action = {
  key: string;
  label: string;
  icon: React.ComponentProps<typeof Icon>['name'];
  destructive?: boolean;
};

const ACTIONS: Action[] = [
  { key: 'reply', label: 'Reply', icon: 'corner-up-left' },
  { key: 'copy', label: 'Copy', icon: 'copy' },
  { key: 'bump', label: 'Bump', icon: 'chevrons-up' },
  { key: 'remove', label: 'Remove', icon: 'trash-2', destructive: true },
];

export function MessageActionsOverlay({
  message,
  roomId,
  frame,
  accent = DEFAULT_CHAT_THEME,
  quickReactions,
  onReact,
  onReactImage,
  onMore,
  onEdit,
  onCopy,
  onReply,
  onBump,
  onRemove,
  onEditMessage,
  canEdit = false,
  onEditImage,
  onSaveAll,
  onClose,
}: {
  message: Message;
  roomId: string;
  frame: MessageFrame;
  accent?: string;
  quickReactions: string[];
  onReact: (key: string) => void;
  // Camera button in the reaction bar: prompts to take or upload a photo to react with
  // (a circular cutout). The parent drives the take-vs-upload choice.
  onReactImage: () => void;
  onMore: () => void;
  // Edit the personal quick-reaction bar (the pencil above the reactions).
  onEdit: () => void;
  onCopy: () => void;
  onReply: () => void;
  onBump: () => void;
  onRemove: () => void;
  // Edit this message's text; only offered when `canEdit` (my recent text message).
  onEditMessage: () => void;
  canEdit?: boolean;
  // Edit + resend a photo: opens it in the image editor (draw/text). Image messages only.
  onEditImage?: () => void;
  // Present only for a photo album — adds a "Save all" action.
  onSaveAll?: () => void;
  onClose: () => void;
}) {
  const { width: screenW, height: screenH } = useWindowDimensions();
  const mine = message.mine;
  const emojiOnly = !message.image && !message.video && isEmojiOnly(message.body);
  // For a media message the body is just a filename — echo the actual thumbnail
  // instead (image bytes / video poster resolved by event id), so the floated
  // bubble matches the timeline rather than showing "photo.jpg".
  const imageUri = useMedia(roomId, message.image ? message.eventId : null);
  const posterUri = useThumbnail(roomId, message.video ? message.eventId : null);
  const mediaUri = message.image ? imageUri : message.video ? posterUri : null;
  // Insert "Edit" right after "Reply" when this is an editable message.
  const withEdit: Action[] = canEdit
    ? [ACTIONS[0], { key: 'edit', label: 'Edit', icon: 'edit-3' }, ...ACTIONS.slice(1)]
    : message.image && onEditImage
      ? [ACTIONS[0], { key: 'editimage', label: 'Edit', icon: 'edit-2' }, ...ACTIONS.slice(1)]
      : ACTIONS;
  const actions: Action[] = onSaveAll
    ? [{ key: 'saveall', label: 'Save all', icon: 'download' }, ...withEdit]
    : withEdit;
  const menuH = actions.length * MENU_ROW_H;

  // Anchor the cluster to the bubble, then nudge it vertically so the reaction bar
  // and the menu both stay on screen. The float row sits above the pill, so include
  // its height when clamping to the top so it never slips under the notch.
  const bubbleTop = frame.y;
  const clusterTop = bubbleTop - REACTION_BAR_H - GAP - FLOAT_H - FLOAT_GAP;
  const clusterBottom = bubbleTop + frame.height + GAP + menuH;
  let shift = 0;
  if (clusterTop < TOP_SAFE) shift = TOP_SAFE - clusterTop;
  else if (clusterBottom > screenH - BOTTOM_SAFE) shift = screenH - BOTTOM_SAFE - clusterBottom;

  const bubbleY = bubbleTop + shift;
  const reactionY = bubbleY - REACTION_BAR_H - GAP;
  const floatY = reactionY - FLOAT_GAP - FLOAT_H;
  const menuY = bubbleY + frame.height + GAP;

  // Align the menu to the bubble's side.
  const sideStyle = mine
    ? { right: Math.max(spacing.md, screenW - (frame.x + frame.width)) }
    : { left: Math.max(spacing.md, frame.x) };

  // The reaction bar is wide (a full row of emoji + "+"), so anchor it to the
  // screen margin on the message's side rather than the bubble's x — otherwise a
  // message near an edge pushes the bar off-screen. Cap its width to the viewport.
  const barSideStyle = mine ? { right: spacing.md } : { left: spacing.md };
  const barMaxWidth = screenW - 2 * spacing.md;

  // Size the pill to its content (emoji + the trailing "+" more control), capped to
  // the viewport. Below the cap the row scrolls horizontally, so nothing is ever
  // pushed off-screen on a narrow device.
  const CONTROL_COUNT = 1;
  const itemCount = quickReactions.length + CONTROL_COUNT;
  const barContentWidth =
    quickReactions.length * REACTION_BTN +
    CONTROL_COUNT * CONTROL_BTN +
    Math.max(0, itemCount - 1) * spacing.xs +
    2 * spacing.sm;
  const barWidth = Math.min(barMaxWidth, barContentWidth);

  const handleAction = (key: string) => {
    if (key === 'copy') onCopy();
    else if (key === 'reply') {
      onReply();
      onClose();
    } else if (key === 'edit') {
      onEditMessage();
      onClose();
    } else if (key === 'editimage') {
      onEditImage?.();
      onClose();
    } else if (key === 'bump') {
      onBump();
      onClose();
    } else if (key === 'remove') {
      onRemove();
      onClose();
    } else if (key === 'saveall') {
      onSaveAll?.();
      onClose();
    } else onClose();
  };

  // Reactions I've already made — highlighted in the bar so tapping again removes.
  const mineKeys = new Set((message.reactions ?? []).filter((r) => r.mine).map((r) => r.key));
  const react = (key: string) => {
    onReact(key);
    onClose();
  };

  return (
    <Modal transparent visible animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} testID="actions-backdrop">
        <BlurView intensity={32} tint="dark" style={StyleSheet.absoluteFill} />
        <View style={styles.scrim} />
      </Pressable>

      {/* Floating cluster. box-none lets taps between the pieces fall through to the
          backdrop; each piece opts back in with pointerEvents="auto". */}
      <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
        <View
          style={[styles.reactionBar, { top: reactionY, width: barWidth }, barSideStyle]}
          pointerEvents="auto"
        >
          <ScrollView
            horizontal
            bounces={false}
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.reactionBarContent}
          >
          {quickReactions.map((e) => (
            <Pressable
              key={e}
              onPress={() => react(e)}
              hitSlop={4}
              style={[styles.reaction, mineKeys.has(e) && { backgroundColor: accent }]}
              accessibilityRole="button"
              accessibilityState={{ selected: mineKeys.has(e) }}
              accessibilityLabel={`React ${e}`}
            >
              <Text style={styles.reactionEmoji}>{e}</Text>
            </Pressable>
          ))}
          <Pressable
            onPress={onMore}
            hitSlop={4}
            style={styles.reactionPlus}
            accessibilityRole="button"
            accessibilityLabel="More reactions"
          >
            <Icon name="plus" size={20} color={colors.text.secondary} />
          </Pressable>
          </ScrollView>
        </View>

        {/* Photo-react + edit-quick-reacts, floated as subtle satellites just above
            the pill (aligned to the message's side) so they stay out of the emoji row. */}
        <View style={[styles.floatRow, { top: floatY }, barSideStyle]} pointerEvents="auto">
          <Pressable
            onPress={onReactImage}
            hitSlop={6}
            style={[styles.floatBtn, styles.floatBtnPrimary]}
            accessibilityRole="button"
            accessibilityLabel="React with a photo"
          >
            <Icon name="camera" size={20} color={accent} filled />
          </Pressable>
          <Pressable
            onPress={onEdit}
            hitSlop={6}
            style={styles.floatBtn}
            accessibilityRole="button"
            accessibilityLabel="Edit quick reactions"
          >
            <Icon name="edit-2" size={15} color={colors.text.secondary} filled />
          </Pressable>
        </View>

        {/* The focused bubble, non-interactive so tapping it dismisses too. */}
        <View
          style={[styles.bubbleWrap, { top: bubbleY, left: frame.x, width: frame.width }]}
          pointerEvents="none"
        >
          {emojiOnly ? (
            <Text style={styles.emojiMessage}>{message.body}</Text>
          ) : message.image || message.video ? (
            <View style={[styles.mediaEcho, { width: frame.width, height: frame.height }]}>
              {mediaUri ? (
                <Image source={{ uri: mediaUri }} style={styles.mediaEchoImage} contentFit="cover" />
              ) : (
                // Not resolved yet (or unavailable): a neutral placeholder labelled
                // so it never falls back to the filename.
                <View style={styles.mediaEchoPlaceholder}>
                  <Icon
                    name={message.video ? 'video' : 'image'}
                    size={22}
                    color={colors.text.secondary}
                    filled
                  />
                  <Text variant="meta" color={colors.text.secondary}>
                    {message.video ? 'Video' : 'Image'}
                  </Text>
                </View>
              )}
            </View>
          ) : (
            <View
              style={[
                styles.bubble,
                mine ? [styles.bubbleMine, { backgroundColor: accent }] : styles.bubbleTheirs,
              ]}
            >
              <Text variant="body" color={colors.text.primary}>
                {message.body}
              </Text>
            </View>
          )}
        </View>

        <View style={[styles.menu, { top: menuY }, sideStyle]} pointerEvents="auto">
          {actions.map((a, i) => (
            <Pressable
              key={a.key}
              onPress={() => handleAction(a.key)}
              style={({ pressed }) => [
                styles.menuRow,
                i > 0 && styles.menuDivider,
                pressed && styles.menuRowPressed,
              ]}
              testID={`action-${a.key}`}
              accessibilityRole="button"
              accessibilityLabel={a.label}
            >
              <Text
                variant="body"
                color={a.destructive ? colors.semantic.destructive : colors.text.primary}
              >
                {a.label}
              </Text>
              <Icon
                name={a.icon}
                size={20}
                color={a.destructive ? colors.semantic.destructive : colors.text.primary}
                filled
              />
            </Pressable>
          ))}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.bg.scrim },
  reactionBar: {
    position: 'absolute',
    height: REACTION_BAR_H,
    backgroundColor: colors.bg.elevated,
    borderRadius: radius.pill,
    overflow: 'hidden', // clip the scrolling row to the rounded pill
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  // The scrolling row inside the pill: emoji + trailing controls.
  reactionBarContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
  },
  // Fixed square so the active highlight is a circle centred on the glyph. The
  // emoji's lineHeight matches the circle so the glyph centres by its own metrics
  // (a shorter lineHeight leaves it floating high inside the circle).
  reaction: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  reactionEmoji: { fontSize: 25, lineHeight: 38, textAlign: 'center', includeFontPadding: false },
  reactionPlus: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.bg.secondary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Satellite controls above the pill: a small row of subtle circular buttons,
  // lighter than the pill so they read as secondary and "float" alongside it.
  floatRow: {
    position: 'absolute',
    height: FLOAT_H,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  floatBtn: {
    width: FLOAT_BTN,
    height: FLOAT_BTN,
    borderRadius: FLOAT_BTN / 2,
    backgroundColor: colors.bg.elevated,
    alignItems: 'center',
    justifyContent: 'center',
    opacity: 0.9,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  // The photo-react button: fully opaque, stronger shadow — paired with the
  // accent-coloured icon so this niche action reads as the primary satellite.
  floatBtnPrimary: {
    opacity: 1,
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 6,
  },
  bubbleWrap: { position: 'absolute' },
  bubble: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.md },
  bubbleMine: { borderBottomRightRadius: 4 },
  bubbleTheirs: { backgroundColor: colors.bg.elevated, borderBottomLeftRadius: 4 },
  emojiMessage: { fontSize: 44, lineHeight: 52, marginVertical: 2 },
  mediaEcho: { borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.bg.elevated },
  mediaEchoImage: { width: '100%', height: '100%' },
  mediaEchoPlaceholder: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.xs },
  menu: {
    position: 'absolute',
    width: MENU_W,
    backgroundColor: colors.bg.elevated,
    borderRadius: radius.md,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  menuRow: {
    height: MENU_ROW_H,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
  },
  menuRowPressed: { backgroundColor: colors.bg.secondary },
  menuDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.bg.divider },
});
