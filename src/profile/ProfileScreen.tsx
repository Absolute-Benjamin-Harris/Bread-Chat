import React, { useEffect, useState } from 'react';
import {
  Alert,
  Dimensions,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Session } from '../auth/session';
import { MatrixBridge } from '../bridge/MatrixBridge';
import {
  BOTTOM_NAV_SPACE,
  BottomNav,
  Button,
  colors,
  Divider,
  GradientGlowButton,
  Icon,
  radius,
  spacing,
  Surface,
  Text,
} from '../theme';
import { profileFromSession } from './profile';
import { UserAvatar } from './UserAvatar';
import { CameraCapture } from '../rooms/CameraCapture';
import { CirclePhotoConfirm } from '../rooms/CirclePhotoConfirm';
import { renderSquareJpeg } from '../rooms/photoRender';

// A generous hero avatar dominates the screen — capped so it stays a sensible size
// on tablets/large phones.
const HERO = Math.min(Dimensions.get('window').width * 0.7, 300);

export function ProfileScreen({
  bridge,
  session,
  onNavChats,
  onOpenSettings,
  onOpenServerInfo,
  onOpenChangePassword,
  onLogout,
}: {
  bridge: MatrixBridge;
  session: Session;
  onNavChats: () => void;
  onOpenSettings: () => void;
  onOpenServerInfo: () => void;
  onOpenChangePassword: () => void;
  onLogout: () => void;
}) {
  const profile = profileFromSession(session);
  const routedBridge = bridge;
  const insets = useSafeAreaInsets();
  const [avatarMxc, setAvatarMxc] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    let alive = true;
    // The server-synced profile picture (mxc); falls back to the initial when unset.
    routedBridge
      .call<{ mxc: string | null }>('getMyAvatar')
      .then((r) => alive && setAvatarMxc(r?.mxc ?? null))
      .catch(() => {
        /* no avatar / offline — fall back to the initial */
      });
    return () => {
      alive = false;
    };
  }, [routedBridge]);

  const displayName = profile.displayName; // derived from the account name (localpart)

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        <Text variant="display">Profile</Text>
      </View>

      <ScrollView
        style={styles.body}
        // The docked BottomNav is absolute and adds the bottom safe-area inset
        // beneath its content, so clear both here or the last row hides behind it.
        contentContainerStyle={[
          styles.bodyContent,
          { paddingBottom: BOTTOM_NAV_SPACE + insets.bottom + spacing.lg },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.identity}>
          <TouchableOpacity
            onPress={() => setEditing(true)}
            activeOpacity={0.85}
            testID="profile-avatar"
            style={styles.avatarTouch}
          >
            <UserAvatar
              bridge={bridge}
              userId={profile.userId}
              name={displayName}
              avatarUrl={avatarMxc}
              size={HERO}
            />
            <View style={styles.editBadge}>
              <Icon name="camera" size={20} color={colors.text.onAccent} />
            </View>
          </TouchableOpacity>
          <Text variant="display" style={styles.name}>
            {displayName}
          </Text>
          <Text variant="meta" color={colors.text.secondary}>
            {profile.userId}
          </Text>
        </View>

        <Surface variant="elevated" style={styles.card}>
          <MenuRow
            icon="server"
            label="Server Info"
            onPress={onOpenServerInfo}
            testID="profile-server-info"
          />
          <Divider />
          <MenuRow icon="settings" label="Settings" onPress={onOpenSettings} testID="profile-settings" />
          <Divider />
          <MenuRow
            icon="lock"
            label="Change Password"
            onPress={onOpenChangePassword}
            testID="profile-change-password"
          />
        </Surface>

        <View style={styles.spacer} />

        <Button title="Log Out" variant="destructive" onPress={onLogout} testID="profile-logout" />
      </ScrollView>

      <BottomNav active="profile" onChats={onNavChats} />

      <EditPhotoSheet
        visible={editing}
        bridge={bridge}
        userId={profile.userId}
        displayName={displayName}
        avatarMxc={avatarMxc}
        onClose={() => setEditing(false)}
        onAvatarChanged={setAvatarMxc}
      />
    </SafeAreaView>
  );
}

// A tappable settings-style row: icon, label, and a trailing chevron.
function MenuRow({
  icon,
  label,
  onPress,
  testID,
}: {
  icon: React.ComponentProps<typeof Icon>['name'];
  label: string;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <TouchableOpacity style={styles.row} onPress={onPress} activeOpacity={0.6} testID={testID}>
      <Icon name={icon} size={20} color={colors.text.secondary} />
      <Text variant="bodyStrong" style={styles.rowLabel}>
        {label}
      </Text>
      <Icon name="chevron-right" size={20} color={colors.text.tertiary} />
    </TouchableOpacity>
  );
}

// Avatars target a 512px square — plenty for any display size, small on the wire.
const AVATAR_MAX_EDGE = 512;

// A slide-up sheet to manage the profile photo: a grabber, a large centred preview,
// and change/remove actions — styled to match the app's other bottom sheets.
function EditPhotoSheet({
  visible,
  bridge,
  userId,
  displayName,
  avatarMxc,
  onClose,
  onAvatarChanged,
}: {
  visible: boolean;
  bridge: MatrixBridge;
  userId: string;
  displayName: string;
  avatarMxc: string | null;
  onClose: () => void;
  onAvatarChanged: (mxc: string | null) => void;
}) {
  const routedBridge = bridge;
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  // The photo flow renders exactly ONE modal at a time — sheet, then camera, then the
  // circular confirm. iOS freezes if a second modal is presented while another stays
  // mounted, so we swap between them rather than stack.
  const [mode, setMode] = useState<'sheet' | 'camera' | 'confirm'>('sheet');
  const [shotUri, setShotUri] = useState<string | null>(null);
  // Reset to the plain sheet each time it (re)opens, so a prior camera/confirm never
  // lingers into the next open.
  useEffect(() => {
    if (visible) {
      setMode('sheet');
      setShotUri(null);
    }
  }, [visible]);

  // Upload a base64 JPEG as the profile avatar via the native SDK (sets avatar_url),
  // then reflect the new mxc and close. Shared by the library + camera paths.
  const uploadAvatar = async (base64: string) => {
    const r = await routedBridge.call<{ mxc: string | null }>(
      'setAvatar',
      { base64, mimetype: 'image/jpeg' },
      60000,
    );
    onAvatarChanged(r?.mxc ?? null);
    onClose();
  };

  // Pick a photo (with the OS square-crop UI), downscale + JPEG-compress it, then upload.
  const pickPhoto = async () => {
    try {
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: 'images',
        allowsEditing: true,
        aspect: [1, 1],
        quality: 1,
      });
      if (res.canceled || !res.assets?.[0]) return;
      const asset = res.assets[0];
      setBusy(true);
      const ctx = ImageManipulator.manipulate(asset.uri);
      if ((asset.width ?? 0) > AVATAR_MAX_EDGE) ctx.resize({ width: AVATAR_MAX_EDGE });
      const rendered = await ctx.renderAsync();
      const out = await rendered.saveAsync({ compress: 0.85, format: SaveFormat.JPEG, base64: true });
      await uploadAvatar(out.base64!);
    } catch (e) {
      Alert.alert('Could not update photo', String((e as Error)?.message ?? e));
    } finally {
      setBusy(false);
    }
  };

  // Camera path: confirm the round shot → centre-crop to a square avatar and upload.
  // Keep the confirm on-screen (busy) through the upload so the sheet can't flash back
  // underneath; uploadAvatar closes the whole sheet on success.
  const confirmShot = async () => {
    if (!shotUri) return;
    setBusy(true);
    try {
      const out = await renderSquareJpeg(shotUri, AVATAR_MAX_EDGE);
      await uploadAvatar(out.base64!);
      setShotUri(null);
      setMode('sheet');
    } catch (e) {
      Alert.alert('Could not update photo', String((e as Error)?.message ?? e));
    } finally {
      setBusy(false);
    }
  };

  // Clear the server avatar (empty setAvatar) — reverts to the initial fallback.
  const removePhoto = async () => {
    setBusy(true);
    try {
      await routedBridge.call('setAvatar', {}, 30000);
      onAvatarChanged(null);
    } catch (e) {
      Alert.alert('Could not remove photo', String((e as Error)?.message ?? e));
    } finally {
      setBusy(false);
    }
  };

  // The round camera — the sole modal while shooting (sheet unmounted).
  if (visible && mode === 'camera') {
    return (
      <CameraCapture
        visible
        circle
        accent={colors.accent.coral}
        initialFacing="front"
        onCapture={(uri) => {
          setShotUri(uri);
          setMode('confirm');
        }}
        onClose={() => setMode('sheet')}
      />
    );
  }
  // The circular confirm — the sole modal while reviewing the shot.
  if (visible && mode === 'confirm' && shotUri) {
    return (
      <CirclePhotoConfirm
        uri={shotUri}
        accent={colors.accent.coral}
        confirmLabel="Use photo"
        busy={busy}
        onRetake={() => {
          setShotUri(null);
          setMode('camera');
        }}
        onConfirm={confirmShot}
        onCancel={() => {
          setShotUri(null);
          setMode('sheet');
        }}
      />
    );
  }

  return (
    <Modal
      visible={visible && mode === 'sheet'}
      animationType="slide"
      transparent
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <Pressable style={styles.sheetBackdrop} onPress={onClose}>
        {/* Absorb taps so pressing the sheet itself doesn't dismiss it. */}
        <Pressable
          style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, spacing.lg) }]}
          onPress={() => {}}
        >
          <View style={styles.handleZone}>
            <View style={styles.grabber} />
          </View>
          <Text variant="heading" style={styles.sheetTitle}>
            Profile photo
          </Text>

          <View style={styles.previewWrap}>
            <UserAvatar bridge={bridge} userId={userId} name={displayName} avatarUrl={avatarMxc} size={120} />
          </View>

          <GradientGlowButton
            title="Take photo"
            onPress={() => setMode('camera')}
            disabled={busy}
            style={styles.sheetBtn}
            testID="avatar-camera"
          />
          <Button
            title={avatarMxc ? 'Choose from library' : 'Upload a photo'}
            variant="secondary"
            onPress={pickPhoto}
            busy={busy}
            style={styles.sheetBtn}
            testID="avatar-upload"
          />
          {avatarMxc && (
            <TouchableOpacity
              onPress={removePhoto}
              hitSlop={8}
              disabled={busy}
              style={styles.removeBtn}
              testID="avatar-remove"
            >
              <Text variant="bodyStrong" color={colors.semantic.destructive}>
                Remove photo
              </Text>
            </TouchableOpacity>
          )}

          {/* Profile avatars are public Matrix profile data — anyone who can look up
              your username can see it, including people on other homeservers. */}
          <View style={styles.note}>
            <Icon name="globe" size={14} color={colors.text.tertiary} />
            <Text variant="meta" color={colors.text.tertiary} style={styles.noteText}>
              Your profile photo is public — anyone who can find your username, including people
              on other servers, can see it.
            </Text>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 }, // transparent — the app-root texture shows through
  header: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
  },
  body: { flex: 1 },
  bodyContent: { flexGrow: 1, paddingHorizontal: spacing.xl },
  identity: { alignItems: 'center', paddingTop: spacing.sm, paddingBottom: spacing.xxl },
  avatarTouch: { marginBottom: spacing.lg },
  editBadge: {
    position: 'absolute',
    // Tucked just inside the circle's lower-right (≈45°), scaled to the hero.
    right: HERO * 0.06,
    bottom: HERO * 0.06,
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: colors.accent.coral,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 3,
    borderColor: colors.bg.primary,
  },
  name: { marginBottom: spacing.xs },
  card: { paddingHorizontal: spacing.lg },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.lg,
    gap: spacing.md,
  },
  rowLabel: { flex: 1 },
  spacer: { flex: 1, minHeight: spacing.xl },

  // Profile-photo sheet
  sheetBackdrop: { flex: 1, backgroundColor: colors.bg.scrim, justifyContent: 'flex-end' },
  sheet: {
    // True black to match the app background — a top hairline separates it from
    // the scrim, like the docked BottomNav and other sheets.
    backgroundColor: colors.bg.primary,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.bg.divider,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingHorizontal: spacing.xl,
  },
  handleZone: { height: 24, alignItems: 'center', justifyContent: 'center' },
  grabber: { width: 40, height: 5, borderRadius: radius.pill, backgroundColor: colors.bg.divider },
  sheetTitle: { textAlign: 'center', marginBottom: spacing.xl },
  previewWrap: { alignItems: 'center', marginBottom: spacing.xl },
  sheetBtn: { alignSelf: 'stretch', marginBottom: spacing.md },
  removeBtn: { alignSelf: 'center', paddingVertical: spacing.sm },
  note: {
    flexDirection: 'row',
    gap: spacing.sm,
    alignItems: 'flex-start',
    marginTop: spacing.xl,
    paddingHorizontal: spacing.sm,
  },
  noteText: { flex: 1, lineHeight: 18 },
});
