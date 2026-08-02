import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { FontAwesome5 } from '@expo/vector-icons';
import { useApp } from '../app/AppContext';
import { UserAvatar } from '../profile/UserAvatar';
import { colors, DEFAULT_CHAT_THEME, Icon, radius, resolveChatAccent, spacing, Text, withAlpha } from '../theme';
import { displayNameWithNickname } from './nicknames';
import { CameraCapture } from './CameraCapture';
import { renderPhotoJpeg } from './photoRender';
import { nextMidnightMs } from './meteor';
import { useRoom } from './useRoom';
import { useRoomMembers } from './useRoomMembers';
import { useMeteorMessages } from './useMeteorMessages';

const AVATAR = 104;
const METEOR_MAX_EDGE = 1600;

// The Meteor Messages shelf: a panel that slides UP over the chat (not its own page),
// opened by the header's meteor icon. Each member is a large profile-pic bubble; one
// with a viewable meteor glows in the chat theme colour. Tap your own bubble to add /
// view / replace / delete yours; tap someone else's glowing bubble to view theirs.
// The chat stays mounted behind the scrim. `onClose` unmounts us once we've slid away.
export function MeteorShelf({ roomId, onClose }: { roomId: string; onClose: () => void }) {
  const { bridge } = useApp();
  const meteorBridge = bridge;
  const insets = useSafeAreaInsets();
  const { height: screenH } = useWindowDimensions();

  const { nicknames, themeColor } = useRoom(bridge, roomId);
  // Resolve to a single displayable colour — a gradient theme (`gradient:<id>`) is not a
  // valid colour string, so without this the glow border/shadow + badge silently break.
  const themeAccent = resolveChatAccent(themeColor || DEFAULT_CHAT_THEME);
  const members = useRoomMembers(bridge, roomId);
  const { meteors, refresh } = useMeteorMessages(bridge, roomId);

  const [camera, setCamera] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [viewing, setViewing] = useState<{ userId: string; name: string; uri: string | null } | null>(null);

  // Slide in on mount; `close` slides back down, then unmounts via onClose.
  const slide = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.spring(slide, { toValue: 1, useNativeDriver: true, friction: 10, tension: 65 }).start();
  }, [slide]);
  const close = () => {
    Animated.timing(slide, { toValue: 0, duration: 220, useNativeDriver: true }).start(({ finished }) => {
      if (finished) onClose();
    });
  };
  const translateY = slide.interpolate({ inputRange: [0, 1], outputRange: [screenH, 0] });
  const scrimOpacity = slide.interpolate({ inputRange: [0, 1], outputRange: [0, 1] });

  const nameOf = (userId: string) => displayNameWithNickname(nicknames[userId], userId);
  const sorted = [...members].sort((a, b) => {
    if (a.isSelf !== b.isSelf) return a.isSelf ? -1 : 1; // you first
    return nameOf(a.userId).localeCompare(nameOf(b.userId));
  });

  // A capture/pick came back: downscale + hand to the host to encrypt + post as a
  // meteor that expires at my next local midnight, then refresh the glow set.
  const onCapture = async (uri: string) => {
    setCamera(false);
    setUploading(true);
    try {
      const out = await renderPhotoJpeg(uri, METEOR_MAX_EDGE);
      await meteorBridge.call(
        'setMeteorMessage',
        {
          roomId,
          base64: out.base64,
          mimetype: 'image/jpeg',
          width: out.width,
          height: out.height,
          expiresAt: nextMidnightMs(Date.now()),
        },
        60000,
      );
      await refresh();
    } catch (e) {
      Alert.alert('Could not upload meteor message', String(e));
    } finally {
      setUploading(false);
    }
  };

  const viewMeteor = (userId: string) => {
    setViewing({ userId, name: nameOf(userId), uri: null });
    meteorBridge
      .call<{ dataUri: string }>('resolveMeteorMessage', { roomId, userId }, 60000)
      .then((r) => setViewing((v) => (v && v.userId === userId ? { ...v, uri: r.dataUri } : v)))
      .catch(() => {
        setViewing(null);
        Alert.alert('Meteor message unavailable', 'It may have expired or not synced yet.');
      });
  };

  const pickFromLibrary = async () => {
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: 'images', quality: 1 });
    if (res.canceled || !res.assets?.[0]) return;
    await onCapture(res.assets[0].uri);
  };

  const chooseSource = () => {
    Alert.alert('Meteor message', 'Add a photo', [
      { text: 'Take photo', onPress: () => setCamera(true) },
      { text: 'Choose from library', onPress: () => void pickFromLibrary() },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const deleteOwn = () => {
    Alert.alert('Delete meteor message?', 'It will disappear for everyone right away.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await meteorBridge.call('clearMeteorMessage', { roomId });
            await refresh();
          } catch (e) {
            Alert.alert('Could not delete', String(e));
          }
        },
      },
    ]);
  };

  const onOwnPress = (userId: string) => {
    if (!meteors[userId]) {
      chooseSource();
      return;
    }
    Alert.alert('Your meteor message', undefined, [
      { text: 'View', onPress: () => viewMeteor(userId) },
      { text: 'Replace', onPress: () => chooseSource() },
      { text: 'Delete', style: 'destructive', onPress: () => deleteOwn() },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const onBubblePress = (userId: string, isSelf: boolean) => {
    if (isSelf) return onOwnPress(userId);
    if (!meteors[userId]) return;
    viewMeteor(userId);
  };

  return (
    <View style={StyleSheet.absoluteFill}>
      <Animated.View style={[styles.scrim, { opacity: scrimOpacity }]}>
        <Pressable style={styles.scrimFill} onPress={close} accessibilityLabel="Close meteor messages" />
      </Animated.View>

      <Animated.View
        style={[
          styles.shelf,
          // Size to content, but never taller than the space above the status bar —
          // so it opens just enough to show everyone (no big empty gap), and scrolls
          // only when there are too many members to fit.
          { maxHeight: screenH - insets.top - spacing.xxl, paddingBottom: insets.bottom, transform: [{ translateY }] },
        ]}
      >
        <View style={styles.handle} />
        <View style={styles.header}>
          <Text variant="title" style={styles.headerTitle}>
            Meteor Messages
          </Text>
          <TouchableOpacity onPress={close} hitSlop={12} style={styles.close} accessibilityLabel="Close">
            <Icon name="x" size={22} color={colors.text.secondary} />
          </TouchableOpacity>
        </View>

        <Text variant="meta" color={colors.text.tertiary} style={styles.subtitle}>
          Meteors are erased at Midnight
        </Text>

        <ScrollView style={styles.scroll} contentContainerStyle={styles.grid}>
          {sorted.map((m) => {
            const glows = !!meteors[m.userId];
            return (
              <TouchableOpacity
                key={m.userId}
                style={styles.cell}
                activeOpacity={m.isSelf || glows ? 0.7 : 1}
                onPress={() => onBubblePress(m.userId, m.isSelf)}
                accessibilityRole="button"
                accessibilityLabel={
                  m.isSelf
                    ? glows
                      ? 'Your meteor message'
                      : 'Add a meteor message'
                    : glows
                      ? `View ${nameOf(m.userId)}'s meteor message`
                      : nameOf(m.userId)
                }
              >
                <View
                  style={[
                    styles.ring,
                    { borderColor: glows ? themeAccent : 'transparent', backgroundColor: withAlpha(themeAccent, 0.1) },
                    glows && { shadowColor: themeAccent, ...styles.glow },
                  ]}
                >
                  <UserAvatar
                    bridge={bridge}
                    userId={m.userId}
                    name={nameOf(m.userId)}
                    avatarUrl={m.avatarUrl}
                    size={AVATAR}
                  />
                  {m.isSelf && (
                    <View style={[styles.addBadge, { backgroundColor: themeAccent }]}>
                      <Icon name="camera" size={16} color={colors.text.onAccent} filled />
                    </View>
                  )}
                </View>
                <Text variant="bodyStrong" numberOfLines={1} style={styles.cellName}>
                  {nameOf(m.userId)}
                  {m.isSelf ? ' (You)' : ''}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </Animated.View>

      {uploading && (
        <View style={styles.uploading} pointerEvents="none">
          <View style={styles.uploadingCard}>
            <ActivityIndicator color={colors.text.primary} />
            <Text variant="body" color={colors.text.primary}>
              Launching meteor…
            </Text>
          </View>
        </View>
      )}

      {camera && (
        <CameraCapture
          visible
          photoOnly
          accent={themeAccent}
          initialFacing="front"
          onCapture={onCapture}
          onClose={() => setCamera(false)}
        />
      )}

      {viewing && (
        <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={() => setViewing(null)}>
          <Pressable style={styles.viewer} onPress={() => setViewing(null)}>
            {viewing.uri ? (
              <Image source={{ uri: viewing.uri }} style={styles.viewerImage} contentFit="contain" />
            ) : (
              <ActivityIndicator size="large" color={colors.text.primary} />
            )}
            <View style={[styles.viewerCaption, { backgroundColor: withAlpha(themeAccent, 0.9) }]}>
              <FontAwesome5 name="meteor" size={13} color={colors.text.onAccent} solid />
              <Text variant="label" color={colors.text.onAccent}>
                {viewing.name}
              </Text>
            </View>
          </Pressable>
        </Modal>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.bg.scrim },
  scrimFill: { flex: 1 },
  shelf: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.bg.primary,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: colors.bg.divider,
    overflow: 'hidden',
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.bg.divider,
    marginTop: spacing.sm,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  headerTitle: { flex: 1, textAlign: 'center' },
  subtitle: { textAlign: 'center', marginTop: -spacing.sm, marginBottom: spacing.xs },
  close: { position: 'absolute', right: spacing.md },
  // flexGrow 0 so it never pads the sheet with empty space; flexShrink 1 so it caps
  // at the sheet's maxHeight (and scrolls) when there are lots of members.
  scroll: { flexGrow: 0, flexShrink: 1 },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    rowGap: spacing.xl,
    columnGap: spacing.xl,
    paddingVertical: spacing.xl,
    paddingHorizontal: spacing.lg,
  },
  cell: { alignItems: 'center', width: AVATAR + spacing.md, gap: spacing.sm },
  ring: { padding: 4, borderRadius: radius.pill, borderWidth: 3 },
  glow: { shadowOpacity: 0.9, shadowRadius: 16, shadowOffset: { width: 0, height: 0 }, elevation: 12 },
  addBadge: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 34,
    height: 34,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.bg.primary,
  },
  cellName: { textAlign: 'center' },
  uploading: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  uploadingCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.bg.elevated,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.lg,
    borderRadius: radius.md,
  },
  viewer: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', alignItems: 'center', justifyContent: 'center' },
  viewerImage: { width: '100%', height: '100%' },
  viewerCaption: {
    position: 'absolute',
    bottom: spacing.xxl,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
  },
});
