import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  type StyleProp,
  TextInput,
  TouchableOpacity,
  View,
  type ViewStyle,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { MatrixBridge } from '../bridge/MatrixBridge';
import { useApp } from '../app/AppContext';
import { UserAvatar } from '../profile/UserAvatar';
import { CameraCapture } from './CameraCapture';
import { CirclePhotoConfirm } from './CirclePhotoConfirm';
import { PhotoAdjust } from './PhotoAdjust';
import { renderSquareJpeg } from './photoRender';
import { AppStackParamList } from '../app/AppNavigator';
import {
  Button,
  ChatBackground,
  colors,
  DEFAULT_CHAT_THEME,
  Divider,
  fonts,
  Icon,
  radius,
  readableTextOn,
  resolveChatAccent,
  spacing,
  Text,
} from '../theme';
import { displayNameForUser, isDmRoom, membersTitle, roomTitle } from './directMessages';
import { roomActionSpec } from './roomActions';
import { isMuted, MUTE_OPTIONS, muteStatusLabel } from './mute';
import { muteRoom, unmuteRoom, useRoomMute } from './muteStore';
import { displayNameWithNickname } from './nicknames';
import { PeoplePickerModal } from './PeoplePickerModal';
import { globalNicknames } from './pickerResults';
import { CustomiseScreen } from './CustomiseScreen';
import { SearchModal } from './SearchModal';
import { MediaSection } from './MediaSection';
import { SubgroupsModal } from './Subgroups';
import { EventsModal } from './EventsModal';
import { BoardsModal } from './BoardsModal';
import { resyncRoomState } from './roomStateOverrides';
import { requestRekey, rekeyResultMessage } from './rekey';
import { RoomMember, useRoomMembers } from './useRoomMembers';
import { useRoom } from './useRoom';
import { useChatBackgroundImage } from './useChatBackgroundImage';
import { useRooms } from './useRooms';

type Props = NativeStackScreenProps<AppStackParamList, 'ChatDetails'>;

// Longest edge (px) of an uploaded group avatar — plenty for the circular display.
const GROUP_AVATAR_MAX_EDGE = 512;

// Chat details, reached by tapping the title in a chat. Lists the real members;
// the photo, media strip and the action buttons are cosmetic placeholders for now.
// Reads bridge/session from context and subscribes to the room itself (nicknames,
// quick-reaction and theme + their setters) rather than receiving them as props.
export function ChatDetailsScreen({ navigation, route }: Props) {
  const { bridge, session } = useApp();
  const writeBridge = bridge;
  const { roomId } = route.params;
  const onBack = () => navigation.goBack();

  const {
    nicknames,
    quickReaction,
    themeColor,
    background,
    subgroups,
    setSubgroups,
    setQuickReaction,
    setChatTheme,
    setChatBackground,
    setChatBackgroundImage,
    createEvent,
    editEvent,
    deleteEvent,
    getEvents,
    createBoard,
    addBoardMessage,
    deleteBoard,
    getBoards,
    toggleReaction,
    // Seed with the theme ChatScreen passed so the page opens on the right theme
    // instead of flashing the default until this screen's own load resolves.
  } = useRoom(bridge, roomId, {
    themeColor: route.params.themeColor,
    background: route.params.background,
  });
  const backgroundImageUri = useChatBackgroundImage(bridge, background);
  const quickReactionEmoji = quickReaction || '🍞';
  // Every accent on this page follows the chat's own theme (matching ChatScreen),
  // not the app-wide coral UI accent. `theme` is the raw stored value (a solid hex
  // or `gradient:<id>`); `themeAccent` resolves it to a single displayable colour.
  const theme = themeColor || DEFAULT_CHAT_THEME;
  const themeAccent = resolveChatAccent(theme);
  // The chat's wallpaper shows behind this page too (matching the chat view); the
  // header stays opaque chrome, its background running up through the status-bar inset.
  const insets = useSafeAreaInsets();

  // Live title, matching the chat header (roomTitle from the synced room snapshot).
  const { rooms } = useRooms(bridge);
  const room = rooms.find((r) => r.roomId === roomId);
  const title = room ? roomTitle(room) : '';
  // Label add-people rows by any nickname you've given someone across your chats.
  const pickerNicknames = useMemo(() => globalNicknames(rooms), [rooms]);

  // Setting a nickname sends an event everyone in the chat sees + applies.
  const onSaveNicknames = async (updates: Record<string, string>) => {
    for (const [userId, name] of Object.entries(updates)) {
      await writeBridge.call('setNickname', { roomId, userId, name });
    }
  };

  const members = useRoomMembers(bridge, roomId);
  // DM vs group by the room's is_direct flag (not member count), so a group that has
  // dropped to two people stays a group — you can still add people, set a group photo, etc.
  const isGroup = room ? !isDmRoom(room) : members.length > 2;
  // A DM's 4 actions sit in one 1×4 row (25% columns); a group's 6 form a 3×2 grid
  // (the default 33% columns).
  // Balance the action grid so the last row is never a lone orphan: a group's 7 actions lay
  // out 4 + 3 (4-up), a DM's 5 lay out 3 + 2 (3-up), and partial rows centre (see `actions`).
  const actionWidth = isGroup ? styles.actionQuarter : undefined;
  // For a DM, the identity photo is the other person's profile pic (falling back
  // to their pastel + initial inside UserAvatar). Groups keep the letter + badge.
  const dmCounterpart = !isGroup ? members.find((m) => !m.isSelf) : undefined;
  const [adding, setAdding] = useState(false);
  const [editingNicknames, setEditingNicknames] = useState(false);
  const [customising, setCustomising] = useState(false);
  const [searching, setSearching] = useState(false);
  const [groupCamera, setGroupCamera] = useState(false);
  // The "Sub-groups" sheet: lists this group's sub-groups (create/edit/delete inside).
  const [subgroupsOpen, setSubgroupsOpen] = useState(false);
  // The "Events" sheet: lists this chat's events + a create form; RSVP inside.
  const [eventsOpen, setEventsOpen] = useState(false);
  // The "Boards" sheet: lists this chat's boards + a create form; leave messages inside.
  const [boardsOpen, setBoardsOpen] = useState(false);
  // A photo shot with the round camera, awaiting the circular confirm before upload.
  const [groupShotUri, setGroupShotUri] = useState<string | null>(null);
  const [savingGroupShot, setSavingGroupShot] = useState(false);
  // A library photo waiting to be framed in the adjust screen before upload.
  const [adjustUri, setAdjustUri] = useState<string | null>(null);

  // Upload a group picture (any member may): base64 JPEG → m.room.avatar; the snapshot
  // updates on sync. Shared by the library (adjust screen) and camera (circle) paths.
  const uploadGroupAvatar = async (base64: string) => {
    try {
      await writeBridge.call('setRoomAvatar', { roomId, base64, mimetype: 'image/jpeg' }, 60000);
    } catch (e) {
      Alert.alert('Could not set group picture', String(e));
    }
  };
  // Library path: the adjust screen (crop + zoom) hands back cropped base64.
  const onAdjustConfirm = async (base64: string) => {
    setAdjustUri(null);
    await uploadGroupAvatar(base64);
  };
  // Camera path: confirm the round shot → centre-crop to a square avatar and upload.
  const confirmGroupShot = async () => {
    if (!groupShotUri) return;
    setSavingGroupShot(true);
    try {
      const out = await renderSquareJpeg(groupShotUri, GROUP_AVATAR_MAX_EDGE);
      setGroupShotUri(null);
      await uploadGroupAvatar(out.base64!);
    } catch (e) {
      Alert.alert('Could not set group picture', String(e));
    } finally {
      setSavingGroupShot(false);
    }
  };
  const pickGroupFromLibrary = async () => {
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: 'images', quality: 1 });
    if (res.canceled || !res.assets?.[0]) return;
    setAdjustUri(res.assets[0].uri);
  };
  const editGroupPhoto = () => {
    const opts: { text: string; style?: 'cancel' | 'destructive'; onPress?: () => void }[] = [
      { text: 'Take photo', onPress: () => setGroupCamera(true) },
      { text: 'Choose from library', onPress: () => void pickGroupFromLibrary() },
    ];
    if (room?.roomAvatar) {
      opts.push({
        text: 'Remove photo',
        style: 'destructive',
        onPress: () => void writeBridge.call('setRoomAvatar', { roomId }).catch(() => {}),
      });
    }
    opts.push({ text: 'Cancel', style: 'cancel' });
    Alert.alert('Group picture', undefined, opts);
  };

  const nameOf = (m: RoomMember) => displayNameWithNickname(nicknames[m.userId], m.userId);

  const sorted = [...members].sort((a, b) => {
    if (a.isSelf !== b.isSelf) return a.isSelf ? -1 : 1; // you first
    return nameOf(a).localeCompare(nameOf(b));
  });

  // Live title so a rename shows immediately (the passed-in title is a snapshot).
  const [displayTitle, setDisplayTitle] = useState(title);
  useEffect(() => setDisplayTitle(title), [title]);
  const [renaming, setRenaming] = useState(false);

  const onRenamed = (next: string) => {
    // Empty reverts to the auto per-device roster; reflect that locally too.
    const others = members.filter((m) => !m.isSelf).map((m) => m.userId);
    setDisplayTitle(next || membersTitle(others) || title);
    setRenaming(false);
  };

  const removeMember = (m: RoomMember) => {
    const name = nameOf(m);
    Alert.alert('Remove member', `Remove ${name} from the group?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => void writeBridge.call('kickFromRoom', { roomId, userId: m.userId }).catch(() => {}),
      },
    ]);
  };

  // Per-device mute for this chat's notifications (1h / 8h / always). `mutedUntil`
  // is the raw stored value (undefined = on, null = always, number = epoch expiry).
  const mutedUntil = useRoomMute(roomId);
  const muted = isMuted(mutedUntil, Date.now());
  const openMuteMenu = () => {
    const durations = MUTE_OPTIONS.map((o) => ({
      text: o.label,
      onPress: () => void muteRoom(roomId, o.duration),
    }));
    if (muted) {
      Alert.alert('Notifications', muteStatusLabel(mutedUntil, Date.now()) ?? undefined, [
        { text: 'Unmute', onPress: () => void unmuteRoom(roomId) },
        ...durations,
        { text: 'Cancel', style: 'cancel' },
      ]);
    } else {
      Alert.alert('Mute notifications', 'You won’t be notified about messages in this chat.', [
        ...durations,
        { text: 'Cancel', style: 'cancel' },
      ]);
    }
  };

  // Force-resync this room's members + state from the server, then let the emitted
  // 'rooms-changed'/'timeline-changed' rebuild the title, group pic, nicknames and member
  // list. Fixes stale info after someone's added or when you joined after it was set —
  // lazy member loading otherwise leaves it missing until those members send a message.
  const [resyncing, setResyncing] = useState(false);
  const onResync = async () => {
    if (resyncing) return;
    setResyncing(true);
    try {
      // Reads the room's state directly from the server (bypassing the flaky /sync delivery)
      // and stashes it as a shared override so the background/theme/nickname show across every
      // screen. 0 state events means it didn't land (a room always has core state) — retry.
      const count = await resyncRoomState(writeBridge, roomId);
      if (count === 0) {
        Alert.alert('Couldn’t reach the server', 'Chat info didn’t load — try Resync again in a moment.');
      }
    } catch {
      // best-effort; the live sync still reconciles on its own eventually
    } finally {
      setResyncing(false);
    }
  };

  // Ask the other members to re-share this room's key. Needed when a sender's client has
  // recorded the key as already sent to us but we never got it — nothing in Matrix retries
  // that on its own (see internal notes). The automatic half runs on chat open;
  // this is the manual nudge for someone staring at a 🔒 placeholder.
  const [rekeying, setRekeying] = useState(false);
  const onRekey = async () => {
    if (rekeying) return;
    setRekeying(true);
    try {
      const asked = await requestRekey(writeBridge, roomId);
      Alert.alert('Keys requested', rekeyResultMessage(asked));
    } catch {
      Alert.alert(
        'Couldn’t reach the server',
        'The key request didn’t send — try again in a moment.',
      );
    } finally {
      setRekeying(false);
    }
  };

  // Leave the group: same confirm copy + `leaveRoom` RPC the room list uses (via
  // roomActionSpec), then return to the chats list since this room is now gone.
  const confirmLeave = () => {
    const spec = roomActionSpec('leave', displayTitle);
    Alert.alert(spec.title, spec.message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: spec.confirmLabel,
        style: 'destructive',
        onPress: async () => {
          try {
            await writeBridge.call(spec.method, { roomId });
          } catch {
            // best-effort; the list reconciles on the next sync
          }
          navigation.popToTop();
        },
      },
    ]);
  };

  return (
    <View style={styles.flex}>
      {/* Per-chat wallpaper behind the page. `default` renders nothing, so the
          app-root dot-grid shows through unchanged. */}
      <ChatBackground
        value={background}
        imageUri={backgroundImageUri}
        topFade={insets.top + 56}
        bottomFade={insets.bottom}
      />
      {/* Solid chrome behind the status-bar inset, so the header runs edge-to-edge
          and the wallpaper never shows through the top bar. */}
      <View style={[styles.insetCover, { top: 0, height: insets.top }]} pointerEvents="none" />
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} hitSlop={12} style={styles.headerSide}>
          <Text variant="body" color={themeAccent}>
            ‹ Back
          </Text>
        </TouchableOpacity>
        <Text variant="heading" style={styles.headerTitle}>
          {isGroup ? 'Group info' : 'Chat info'}
        </Text>
        <View style={styles.headerSide} />
      </View>

      <ScrollView contentContainerStyle={styles.body}>
        <View style={styles.identity}>
          <TouchableOpacity
            style={styles.photo}
            activeOpacity={isGroup ? 0.8 : 1}
            disabled={!isGroup}
            onPress={editGroupPhoto}
            accessibilityRole={isGroup ? 'button' : undefined}
            accessibilityLabel={isGroup ? 'Change group picture' : undefined}
          >
            {/* A DM shows the counterpart's picture, a group its own (falling back to a
                pastel + initial). Until members/room load, use the mxc ChatScreen passed
                so the real photo shows on the first frame instead of flashing a fallback. */}
            <UserAvatar
              bridge={bridge}
              userId={dmCounterpart?.userId ?? roomId}
              name={dmCounterpart ? nameOf(dmCounterpart) : title || displayTitle}
              avatarUrl={
                (dmCounterpart ? dmCounterpart.avatarUrl : room?.roomAvatar) ?? route.params.avatarUrl ?? null
              }
              size={PHOTO}
            />
            {isGroup && (
              <View style={[styles.photoBadge, { backgroundColor: themeAccent }]}>
                <Icon name="camera" size={14} color={colors.text.onAccent} filled />
              </View>
            )}
          </TouchableOpacity>
          {isGroup ? (
            <TouchableOpacity
              style={styles.nameRow}
              onPress={() => setRenaming(true)}
              activeOpacity={0.7}
              testID="rename-group"
            >
              <Text variant="title" numberOfLines={2} style={styles.nameEditable}>
                {displayTitle}
              </Text>
              <Icon name="edit-2" size={16} color={colors.text.secondary} />
            </TouchableOpacity>
          ) : (
            <Text variant="title" numberOfLines={2} style={styles.name}>
              {displayTitle}
            </Text>
          )}
          <Text variant="meta" color={colors.text.secondary}>
            {isGroup ? `${members.length} members` : 'Direct message'}
          </Text>
        </View>

        <View style={styles.actions}>
          {/* Groups have 6 actions → a 3×2 grid (default 33% columns); a DM has 4 →
              a single 1×4 row (25% columns). */}
          {/* Add only makes sense for groups — inviting into a DM would leak its
              history and turn the 1:1 into a group. */}
          {isGroup && (
            <ActionButton icon="user-plus" label="Add" accent={themeAccent} style={actionWidth} onPress={() => setAdding(true)} />
          )}
          {isGroup && (
            <ActionButton
              icon="users"
              label="Sub-groups"
              accent={themeAccent}
              style={actionWidth}
              onPress={() => setSubgroupsOpen(true)}
            />
          )}
          <ActionButton icon="tag" label="Nicknames" accent={themeAccent} style={actionWidth} onPress={() => setEditingNicknames(true)} />
          <ActionButton icon="droplet" label="Customise" accent={themeAccent} style={actionWidth} onPress={() => setCustomising(true)} />
          <ActionButton icon="search" label="Search" accent={themeAccent} style={actionWidth} onPress={() => setSearching(true)} />
          <ActionButton icon="calendar" label="Events" accent={themeAccent} style={actionWidth} onPress={() => setEventsOpen(true)} />
          <ActionButton icon="clipboard" label="Boards" accent={themeAccent} style={actionWidth} onPress={() => setBoardsOpen(true)} />
          <ActionButton
            icon={muted ? 'bell-off' : 'bell'}
            label={muted ? 'Muted' : 'Mute'}
            accent={themeAccent}
            style={actionWidth}
            onPress={openMuteMenu}
          />
        </View>

        <MediaSection roomId={roomId} accent={themeAccent} />

        <Text variant="title" style={styles.sectionHeading}>
          {`Members · ${members.length}`}
        </Text>
        <View style={styles.membersList}>
          {sorted.map((m, i) => (
            <React.Fragment key={m.userId}>
              {i > 0 && <Divider style={styles.memberDivider} />}
              <MemberRow
                member={m}
                name={nameOf(m)}
                accent={themeAccent}
                bridge={bridge}
                onRemove={m.canRemove ? () => removeMember(m) : undefined}
              />
            </React.Fragment>
          ))}
        </View>

        {/* Pull the latest names, group picture and nicknames from the server — useful when
            someone was just added or you joined after the details were set. */}
        <Button
          title="Resync Chat Info"
          variant="secondary"
          onPress={onResync}
          busy={resyncing}
          style={styles.resyncBtn}
          testID="resync-chat-info"
        />
        <Text variant="meta" color={colors.text.tertiary} style={styles.resyncHint}>
          Refresh names, group photo and nicknames if they’re missing or out of date.
        </Text>

        {/* Ask the other members to resend this chat's encryption keys. The app does this
            by itself when it spots a message it can't read; this is the manual nudge. */}
        <Button
          title="Fix missing messages"
          variant="secondary"
          onPress={onRekey}
          busy={rekeying}
          style={styles.resyncBtn}
          testID="fix-missing-messages"
        />
        <Text variant="meta" color={colors.text.tertiary} style={styles.resyncHint}>
          Use this if messages show a 🔒 “waiting for this message” placeholder.
        </Text>

        {/* Leave works for any chat — a group or a 1:1 DM; the copy just adapts. */}
        <Button
          title={isGroup ? 'Leave group' : 'Leave chat'}
          variant="destructive"
          onPress={confirmLeave}
          style={styles.leaveBtn}
          testID="leave-chat"
        />
      </ScrollView>

      <RenameModal
        visible={renaming}
        bridge={bridge}
        roomId={roomId}
        onClose={() => setRenaming(false)}
        onRenamed={onRenamed}
      />

      <PeoplePickerModal
        visible={adding}
        bridge={bridge}
        session={session}
        title="Add people"
        submitLabel={(n) => (n === 1 ? 'Add' : `Add · ${n}`)}
        emptyHint="Search for someone to add to this chat."
        excludeUserIds={members.map((m) => m.userId)}
        nicknames={pickerNicknames}
        onClose={() => setAdding(false)}
        onSubmit={async (users) => {
          await writeBridge.call('inviteToRoom', { roomId, userIds: users.map((u) => u.userId) });
          setAdding(false);
        }}
      />

      <SubgroupsModal
        visible={subgroupsOpen}
        subgroups={subgroups}
        onChange={setSubgroups}
        members={members}
        nameForMember={nameOf}
        accent={themeAccent}
        bridge={bridge}
        onClose={() => setSubgroupsOpen(false)}
      />

      <EventsModal
        visible={eventsOpen}
        onClose={() => setEventsOpen(false)}
        accent={themeAccent}
        memberIds={members.map((m) => m.userId)}
        me={session.userId}
        nameFor={(userId) => displayNameWithNickname(nicknames[userId], userId)}
        avatarFor={(userId) => members.find((m) => m.userId === userId)?.avatarUrl ?? null}
        bridge={bridge}
        createEvent={createEvent}
        editEvent={editEvent}
        deleteEvent={deleteEvent}
        getEvents={getEvents}
        onRsvp={(eventId, keys) =>
          keys.forEach((k) => void toggleReaction(eventId, k).catch(() => {}))
        }
      />

      <BoardsModal
        visible={boardsOpen}
        onClose={() => setBoardsOpen(false)}
        accent={themeAccent}
        nameFor={(userId) => displayNameWithNickname(nicknames[userId], userId)}
        createBoard={createBoard}
        addBoardMessage={addBoardMessage}
        deleteBoard={deleteBoard}
        getBoards={getBoards}
      />

      <NicknamesModal
        visible={editingNicknames}
        members={sorted}
        nicknames={nicknames}
        accent={themeAccent}
        bridge={bridge}
        onClose={() => setEditingNicknames(false)}
        onSave={onSaveNicknames}
      />

      <SearchModal
        visible={searching}
        bridge={bridge}
        roomId={roomId}
        accent={themeAccent}
        nameForUser={(userId) => displayNameWithNickname(nicknames[userId], userId)}
        onClose={() => setSearching(false)}
        onSelect={(eventId) => {
          setSearching(false);
          navigation.navigate('Chat', { roomId, roomName: displayTitle, focusEventId: eventId });
        }}
      />

      <CustomiseScreen
        visible={customising}
        bridge={bridge}
        currentEmoji={quickReactionEmoji}
        onSelectEmoji={setQuickReaction}
        currentColor={theme}
        onSelectColor={setChatTheme}
        currentBackground={background}
        onSelectBackground={setChatBackground}
        onSelectBackgroundImage={(base64) => setChatBackgroundImage(base64, 'image/jpeg')}
        onClose={() => setCustomising(false)}
      />

      {groupCamera && (
        <CameraCapture
          visible
          circle
          accent={themeAccent}
          initialFacing="back"
          onCapture={(uri) => {
            setGroupCamera(false);
            setGroupShotUri(uri);
          }}
          onClose={() => setGroupCamera(false)}
        />
      )}

      {groupShotUri && (
        <CirclePhotoConfirm
          uri={groupShotUri}
          accent={themeAccent}
          confirmLabel="Use photo"
          busy={savingGroupShot}
          onRetake={() => {
            setGroupShotUri(null);
            setGroupCamera(true);
          }}
          onConfirm={confirmGroupShot}
          onCancel={() => setGroupShotUri(null)}
        />
      )}

      {adjustUri && (
        <PhotoAdjust
          uri={adjustUri}
          accent={themeAccent}
          onCancel={() => setAdjustUri(null)}
          onConfirm={onAdjustConfirm}
        />
      )}
      </SafeAreaView>
    </View>
  );
}

// Per-room nicknames: a list of members with their current nickname; tap a row to
// open a text input and set/change/clear that one. Saving persists just that person.
function NicknamesModal({
  visible,
  members,
  nicknames,
  accent,
  bridge,
  onClose,
  onSave,
}: {
  visible: boolean;
  members: RoomMember[];
  nicknames: Record<string, string>;
  accent: string;
  bridge: MatrixBridge;
  onClose: () => void;
  onSave: (updates: Record<string, string>) => Promise<void>;
}) {
  const [editing, setEditing] = useState<RoomMember | null>(null);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) setEditing(null);
  }, [visible]);

  const openEdit = (m: RoomMember) => {
    setDraft(nicknames[m.userId] ?? '');
    setError(null);
    setEditing(m);
  };
  const saveEdit = async () => {
    if (!editing) return;
    setSaving(true);
    setError(null);
    try {
      await onSave({ [editing.userId]: draft });
      setEditing(null);
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setSaving(false);
    }
  };

  const editingName = editing ? displayNameForUser({ userId: editing.userId, displayName: null }) : '';

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.modalBackdrop}
        behavior="padding"
      >
        <Pressable style={styles.backdropTop} onPress={onClose} accessibilityLabel="Close" />
        <View style={styles.nickCard}>
          <View style={styles.grabber} />
          {editing ? (
            <>
              <View style={styles.nickHeader}>
                <TouchableOpacity onPress={() => setEditing(null)} hitSlop={8}>
                  <Text variant="body" color={accent}>
                    ‹ Back
                  </Text>
                </TouchableOpacity>
                <Text variant="title">Nickname</Text>
                <View style={styles.nickHeaderSide} />
              </View>
              <Text variant="meta" color={colors.text.tertiary} style={styles.nickHint}>
                {`For ${editingName}${editing.isSelf ? ' (You)' : ''} — everyone in this chat sees it.`}
              </Text>
              <TextInput
                style={styles.nickInput}
                placeholder={editingName}
                placeholderTextColor={colors.text.tertiary}
                value={draft}
                onChangeText={setDraft}
                onSubmitEditing={saveEdit}
                autoFocus
                testID={`nickname-input-${editing.userId}`}
              />
              {error && (
                <Text variant="body" color={colors.semantic.error} style={styles.modalError}>
                  {error}
                </Text>
              )}
              <View style={styles.modalActions}>
                <TouchableOpacity onPress={() => setEditing(null)} hitSlop={8} disabled={saving}>
                  <Text variant="bodyStrong" color={colors.text.secondary}>
                    Cancel
                  </Text>
                </TouchableOpacity>
                <Button
                  title="Save"
                  onPress={saveEdit}
                  busy={saving}
                  style={styles.saveBtn}
                  testID="nickname-save"
                />
              </View>
            </>
          ) : (
            <>
              <View style={styles.nickHeader}>
                <View style={styles.nickHeaderSide} />
                <Text variant="title">Nicknames</Text>
                <TouchableOpacity onPress={onClose} hitSlop={8} accessibilityLabel="Close">
                  <Icon name="x" size={22} color={colors.text.secondary} />
                </TouchableOpacity>
              </View>
              <Text variant="meta" color={colors.text.tertiary} style={styles.nickHint}>
                Tap someone to set a nickname everyone in this chat sees.
              </Text>
              <ScrollView style={styles.nickList} keyboardShouldPersistTaps="handled">
                {members.map((m) => {
                  const realName = displayNameForUser({ userId: m.userId, displayName: null });
                  const nick = nicknames[m.userId];
                  return (
                    <TouchableOpacity
                      key={m.userId}
                      style={styles.nickRow}
                      onPress={() => openEdit(m)}
                      activeOpacity={0.7}
                      testID={`nickname-row-${m.userId}`}
                    >
                      <UserAvatar
                        bridge={bridge}
                        userId={m.userId}
                        name={realName}
                        avatarUrl={m.avatarUrl}
                        size={40}
                      />
                      <View style={styles.nickRowBody}>
                        <Text variant="bodyStrong" numberOfLines={1}>
                          {nick || realName}
                          {m.isSelf ? ' (You)' : ''}
                        </Text>
                        <Text variant="meta" color={colors.text.secondary} numberOfLines={1}>
                          {nick ? realName : 'Tap to add a nickname'}
                        </Text>
                      </View>
                      <Icon name="edit-2" size={16} color={colors.text.tertiary} />
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function RenameModal({
  visible,
  bridge,
  roomId,
  onClose,
  onRenamed,
}: {
  visible: boolean;
  bridge: MatrixBridge;
  roomId: string;
  onClose: () => void;
  onRenamed: (name: string) => void;
}) {
  const writeBridge = bridge;
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setDraft('');
      setError(null);
    }
  }, [visible]);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const next = draft.trim();
      await writeBridge.call('renameRoom', { roomId, name: next });
      onRenamed(next);
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.modalBackdrop}
        behavior="padding"
      >
        <Pressable style={styles.backdropTop} onPress={onClose} accessibilityLabel="Close" />
        <View style={styles.modalCard}>
          <View style={styles.grabber} />
          <Text variant="title" style={styles.modalTitle}>
            Group name
          </Text>
          <TextInput
            style={styles.input}
            placeholder="Enter a group name"
            placeholderTextColor={colors.text.tertiary}
            value={draft}
            onChangeText={setDraft}
            autoFocus
            testID="rename-input"
          />
          {error && (
            <Text variant="body" color={colors.semantic.error} style={styles.modalError}>
              {error}
            </Text>
          )}
          <Text variant="meta" color={colors.text.tertiary} style={styles.modalHint}>
            Everyone in the chat sees this name. Leave blank to use members’ names.
          </Text>
          <View style={styles.modalActions}>
            <TouchableOpacity onPress={onClose} hitSlop={8} disabled={saving}>
              <Text variant="bodyStrong" color={colors.text.secondary}>
                Cancel
              </Text>
            </TouchableOpacity>
            <Button title="Save" onPress={save} busy={saving} style={styles.saveBtn} testID="rename-save" />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}


// Circular icon + label, filled with the chat's theme colour (icon picks a readable
// dark/light tint on top).
function ActionButton({
  icon,
  label,
  accent,
  onPress,
  style,
}: {
  icon: React.ComponentProps<typeof Icon>['name'];
  label: string;
  accent: string;
  onPress?: () => void;
  // Column width override — groups use the default 3-up; DMs pass 4-up (see `actions`).
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <TouchableOpacity style={[styles.action, style]} activeOpacity={0.7} onPress={onPress} accessibilityLabel={label}>
      <View style={[styles.actionCircle, { backgroundColor: accent }]}>
        <Icon name={icon} size={20} color={readableTextOn(accent)} />
      </View>
      <Text variant="meta" color={colors.text.secondary} numberOfLines={1}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}

function MemberRow({
  member,
  name,
  accent,
  bridge,
  onRemove,
}: {
  member: RoomMember;
  name: string;
  accent: string;
  bridge: MatrixBridge;
  onRemove?: () => void;
}) {
  return (
    <View style={styles.memberRow}>
      <UserAvatar bridge={bridge} userId={member.userId} name={name} avatarUrl={member.avatarUrl} size={40} />
      <Text variant="bodyStrong" numberOfLines={1} style={styles.memberName}>
        {name}
      </Text>
      {member.isSelf ? (
        <Text variant="meta" color={colors.text.tertiary}>
          You
        </Text>
      ) : (
        <>
          {member.membership === 'invite' && (
            <Text variant="meta" color={colors.text.tertiary}>
              Invited
            </Text>
          )}
          {onRemove && (
            <TouchableOpacity
              onPress={onRemove}
              hitSlop={8}
              style={styles.removeBtn}
              accessibilityLabel={`Remove ${name}`}
              testID={`remove-${member.userId}`}
            >
              <Icon name="user-minus" size={18} color={colors.semantic.destructive} />
            </TouchableOpacity>
          )}
        </>
      )}
    </View>
  );
}

const PHOTO = 96;

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safe: { flex: 1 }, // transparent — the chat wallpaper / app-root texture shows through
  // Solid fill for the status-bar inset (see the header comment in the component).
  insetCover: { position: 'absolute', left: 0, right: 0, backgroundColor: colors.bg.primary },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.bg.divider,
    // Opaque chrome — the chat wallpaper must not show through the top bar.
    backgroundColor: colors.bg.primary,
  },
  headerSide: { width: 70 },
  headerTitle: { flex: 1, textAlign: 'center' },
  body: { paddingBottom: spacing.xxl },
  identity: { alignItems: 'center', paddingVertical: spacing.xl },
  photo: {
    width: PHOTO,
    height: PHOTO,
    borderRadius: radius.pill,
    backgroundColor: colors.bg.elevated,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  photoBadge: {
    position: 'absolute',
    right: 0,
    bottom: spacing.md,
    width: 30,
    height: 30,
    borderRadius: radius.pill,
    backgroundColor: colors.accent.coral,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.bg.primary,
  },
  name: { textAlign: 'center', marginHorizontal: spacing.xl, marginBottom: spacing.xs },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.xl,
    marginBottom: spacing.xs,
  },
  nameEditable: { textAlign: 'center', flexShrink: 1 },
  actions: {
    flexDirection: 'row',
    // A balanced grid: groups go 4-up (7 → 4 + 3), DMs 3-up (5 → 3 + 2). `justifyContent:
    // center` centres a partial last row so it reads as intentional, not a left-hugged orphan.
    flexWrap: 'wrap',
    justifyContent: 'center',
    rowGap: spacing.lg,
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.xl,
  },
  action: { alignItems: 'center', gap: spacing.xs, width: '33.33%' },
  // Group override: 4 actions across.
  actionQuarter: { width: '25%' },
  actionCircle: {
    width: 52,
    height: 52,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionHeading: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
  },
  // Flat member rows on the page (no grey card), with dividers inset past the avatar.
  membersList: {},
  memberDivider: { marginLeft: spacing.xl + 40 + spacing.md, marginRight: spacing.xl },
  resyncBtn: { marginHorizontal: spacing.xl, marginTop: spacing.xl },
  resyncHint: { marginHorizontal: spacing.xl, marginTop: spacing.sm, textAlign: 'center' },
  leaveBtn: { marginHorizontal: spacing.xl, marginTop: spacing.xl },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xl,
  },
  memberAvatar: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    backgroundColor: colors.bg.secondary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  memberName: { flex: 1 },
  removeBtn: { padding: spacing.xs },

  // Bottom-sheet modals (rename + nicknames): pure-black sheets with a grabber + top
  // hairline to match the app UI; tapping the dimmed area above dismisses.
  modalBackdrop: { flex: 1, backgroundColor: colors.bg.scrim },
  backdropTop: { flex: 1 },
  grabber: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.bg.divider,
    marginBottom: spacing.md,
  },
  modalCard: {
    backgroundColor: colors.bg.primary,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: colors.bg.divider,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xxl + spacing.sm,
  },
  modalTitle: { marginBottom: spacing.lg },
  nickCard: {
    backgroundColor: colors.bg.primary,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: colors.bg.divider,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xxl + spacing.sm,
    maxHeight: '80%',
  },
  nickHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  nickHeaderSide: { width: 50 },
  nickHint: { marginBottom: spacing.lg },
  nickList: { flexShrink: 1 },
  nickRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm },
  nickRowBody: { flex: 1, gap: spacing.xs },
  nickInput: {
    borderWidth: 1,
    borderColor: colors.bg.divider,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontFamily: fonts.regular,
    fontSize: 16,
    color: colors.text.primary,
    backgroundColor: colors.bg.secondary,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.bg.divider,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    fontFamily: fonts.regular,
    fontSize: 16,
    color: colors.text.primary,
    backgroundColor: colors.bg.secondary,
  },
  modalError: { marginTop: spacing.sm },
  modalHint: { marginTop: spacing.sm },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: spacing.xl,
    marginTop: spacing.lg,
  },
  saveBtn: { paddingHorizontal: spacing.xl },
});
