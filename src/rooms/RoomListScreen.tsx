import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, FlatList, StyleSheet, Text as RNText, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from 'react-native-gesture-handler/ReanimatedSwipeable';
import Reanimated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { MatrixBridge } from '../bridge/MatrixBridge';
import { Badge, BOTTOM_NAV_SPACE, BottomNav, colors, Icon, LoadingState, NewChatButton, radius, spacing, Text } from '../theme';
import { useRooms } from './useRooms';
import { roomListState } from './loadingState';
import { RoomSnapshot } from './types';
import { RoomAction, roomActionSpec } from './roomActions';
import { roomTitleWithNickname } from './nicknames';
import { inviteListTitle, isDmRoom } from './directMessages';
import { resyncRoomState } from './roomStateOverrides';
import { UserAvatar } from '../profile/UserAvatar';
import { isUnread, unreadChatCount } from './unread';
import { formatListTime } from './messageTime';
import { onlineNowEntries } from './presence';
import { OnlineNowRow } from './OnlineNowRow';

export function RoomListScreen({
  bridge,
  onNewChat,
  onOpenRoom,
  onOpenProfile,
}: {
  bridge: MatrixBridge;
  onNewChat: () => void;
  onOpenRoom: (roomId: string, name: string) => void;
  onOpenProfile: () => void;
}) {
  const { rooms, syncState, loaded, refresh } = useRooms(bridge);
  const writeBridge = bridge;
  const unread = unreadChatCount(rooms);

  // "Online now" statuses are time-relative, so tick a clock each minute to age them
  // (green → yellow → grey) even without a new message arriving.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  const onlineEntries = useMemo(() => onlineNowEntries(rooms, now), [rooms, now]);

  // Toggle the pin (Matrix m.favourite tag). Best-effort: the host re-pulls on the
  // Tags change and emits 'rooms-changed'; we also refresh in case that's delayed.
  const togglePin = async (room: RoomSnapshot) => {
    try {
      await writeBridge.call('setRoomPinned', { roomId: room.roomId, pinned: !room.pinned });
    } catch {
      // ignore: transient; the list stays as-is and the user can retry
    }
    void refresh();
  };

  const connecting = syncState !== 'PREPARED' && syncState !== 'SYNCING' && syncState !== 'CATCHUP';
  // Safety net against an indefinite loading screen: a quiet new account may emit its first
  // (and only) sync before this screen mounts to hear it, so `connecting` would never clear
  // and an empty list would spin forever. Once the room pull has resolved, give the sync a
  // brief grace, then treat it as settled so "No chats yet" can show.
  const [syncGraceOver, setSyncGraceOver] = useState(false);
  useEffect(() => {
    if (!loaded) return;
    const t = setTimeout(() => setSyncGraceOver(true), 2000);
    return () => clearTimeout(t);
  }, [loaded]);
  const listState = roomListState({
    itemCount: rooms.length,
    loaded,
    connecting: connecting && !syncGraceOver,
  });

  const openOrJoin = async (room: RoomSnapshot) => {
    if (room.membership === 'invite') {
      try {
        await writeBridge.call('joinRoom', { roomId: room.roomId });
      } catch {
        // joining failed; leave it in the list to retry
        return;
      }
      // Accepting an invite: pull the chat's state (background/theme/nickname set before we
      // joined) directly from the server, since the homeserver's /sync doesn't deliver pre-join
      // custom state. Fire-and-forget with retries — the join needs a moment to propagate — so
      // opening the room isn't blocked; the override surfaces the info once it lands.
      void resyncRoomState(writeBridge, room.roomId, 3).catch(() => {});
    }
    onOpenRoom(room.roomId, roomTitleWithNickname(room, room.nicknames));
  };

  // Confirm a destructive action, then run the matching host RPC and re-pull.
  const confirmAction = (room: RoomSnapshot, action: RoomAction) => {
    const spec = roomActionSpec(action, roomTitleWithNickname(room, room.nicknames));
    Alert.alert(spec.title, spec.message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: spec.confirmLabel,
        style: 'destructive',
        onPress: async () => {
          try {
            await writeBridge.call(spec.method, { roomId: room.roomId });
          } catch {
            // best-effort; the next 'rooms-changed' / manual refresh reconciles
          }
          void refresh();
        },
      },
    ]);
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          {/* The app's Bread mark stands in for the screen title. Plain RN Text — the
              themed one forces Commissioner, which has no emoji glyph. */}
          <RNText style={styles.breadTitle} allowFontScaling={false}>
            🍞
          </RNText>
          {unread > 0 && <Badge count={unread} />}
        </View>
      </View>

      <FlatList
        style={styles.list}
        data={rooms}
        keyExtractor={(r) => r.roomId}
        onRefresh={refresh}
        refreshing={false}
        contentContainerStyle={[styles.listContent, rooms.length === 0 && styles.emptyContainer]}
        ListHeaderComponent={
          <>
            <OnlineNowRow bridge={bridge} entries={onlineEntries} onOpen={onOpenRoom} />
            <Text variant="title" style={styles.sectionHeading}>
              Chats
            </Text>
          </>
        }
        ListEmptyComponent={
          listState === 'loading' ? (
            <LoadingState label="Loading chats…" />
          ) : (
            <Text variant="body" color={colors.text.tertiary} style={styles.empty}>
              No chats yet. Tap the 🍞 below to start one.
            </Text>
          )
        }
        renderItem={({ item }) => (
          <SwipeableRoomRow
            room={item}
            bridge={bridge}
            unread={isUnread(item)}
            onPress={() => openOrJoin(item)}
            onTogglePin={() => togglePin(item)}
            onDelete={() => confirmAction(item, 'delete')}
          />
        )}
      />

      <NewChatButton onPress={onNewChat} />

      <BottomNav active="chats" onProfile={onOpenProfile} />
    </SafeAreaView>
  );
}

// Width of each swipe action and the full revealed strip (two actions).
const ACTION_WIDTH = 72;
const ACTIONS_WIDTH = ACTION_WIDTH * 2;

// A room row with right-swipe reveal: pin/unpin and a trash shortcut.
function SwipeableRoomRow({
  room,
  bridge,
  unread,
  onPress,
  onTogglePin,
  onDelete,
}: {
  room: RoomSnapshot;
  bridge: MatrixBridge;
  unread: boolean;
  onPress: () => void;
  onTogglePin: () => void;
  onDelete: () => void;
}) {
  const ref = useRef<SwipeableMethods>(null);
  const close = () => ref.current?.close();

  // Slide the actions in/out with the drag: the container is `ACTIONS_WIDTH`
  // wide and sits off-screen to the right (translateX = ACTIONS_WIDTH) when
  // closed. `drag` is negative while revealing right actions, so it settles at
  // 0 (fully open) and animates back out on close.
  const renderRightActions = (
    _progress: SharedValue<number>,
    drag: SharedValue<number>,
  ) => {
    const animatedStyle = useAnimatedStyle(() => ({
      transform: [{ translateX: drag.value + ACTIONS_WIDTH }],
    }));

    return (
      <Reanimated.View style={[styles.actions, animatedStyle]}>
        <TouchableOpacity
          style={[styles.action, styles.actionPin]}
          onPress={() => {
            close();
            onTogglePin();
          }}
          accessibilityLabel={room.pinned ? 'Unpin chat' : 'Pin chat to top'}
          testID={`room-pin-${room.roomId}`}
        >
          <Icon
            name={room.pinned ? 'pin-off' : 'pin'}
            set="material"
            size={22}
            color={colors.text.onAccent}
          />
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.action, styles.actionDelete]}
          onPress={() => {
            close();
            onDelete();
          }}
          accessibilityLabel="Delete chat"
          testID={`room-delete-${room.roomId}`}
        >
          <Icon name="trash-2" size={20} color={colors.text.onAccent} />
        </TouchableOpacity>
      </Reanimated.View>
    );
  };

  return (
    <ReanimatedSwipeable
      ref={ref}
      renderRightActions={renderRightActions}
      overshootRight={false}
      rightThreshold={40}
    >
      <RoomRow room={room} bridge={bridge} unread={unread} onPress={onPress} />
    </ReanimatedSwipeable>
  );
}

function RoomRow({
  room,
  bridge,
  unread,
  onPress,
}: {
  room: RoomSnapshot;
  bridge: MatrixBridge;
  unread: boolean;
  onPress: () => void;
}) {
  // A 1:1 chat shows the counterpart's profile photo (falling back to their pastel
  // initial); a group shows a deterministic pastel initial keyed off the room.
  const dmCounterpart = isDmRoom(room) ? (room.otherMembers[0] ?? null) : null;
  // A DM shows the counterpart's profile pic; a group shows its own picture (if set).
  const avatarMxc = dmCounterpart ? room.avatars[dmCounterpart] : room.roomAvatar;
  const isInvite = room.membership === 'invite';
  // A nameless group invite shows "<inviter> invited you to a group" instead of just the
  // inviter's name (we only have the inviter in the invite's stripped state).
  const displayTitle = inviteListTitle(room, roomTitleWithNickname(room, room.nicknames));
  return (
    <TouchableOpacity style={styles.row} onPress={onPress} activeOpacity={0.6}>
      <UserAvatar
        bridge={bridge}
        userId={dmCounterpart ?? room.roomId}
        name={roomTitleWithNickname(room, room.nicknames)}
        avatarUrl={avatarMxc}
        size={52}
      />
      <View style={styles.rowBody}>
        <View style={styles.nameRow}>
          {room.pinned && (
            <View style={styles.metaIcon}>
              <Icon name="pin" set="material" size={13} color={colors.text.tertiary} />
            </View>
          )}
          {room.encrypted && (
            <View style={styles.metaIcon}>
              <Icon name="lock" size={12} color={colors.semantic.encrypted} />
            </View>
          )}
          <Text variant="bodyStrong" numberOfLines={1} style={styles.flexShrink}>
            {displayTitle}
          </Text>
        </View>
        <Text
          variant="meta"
          color={unread ? colors.text.primary : colors.text.secondary}
          numberOfLines={1}
          style={styles.preview}
        >
          {isInvite
            ? 'Invitation — tap to join'
            : room.lastMessage
              ? room.lastMessage.body
              : 'No messages yet'}
        </Text>
      </View>

      <View style={styles.rowMeta}>
        {isInvite ? (
          <View style={styles.invitePill}>
            <Text variant="meta" color={colors.text.onAccent}>
              Invite
            </Text>
          </View>
        ) : (
          <>
            {room.lastMessage && (
              <Text variant="meta" color={unread ? colors.accent.coral : colors.text.tertiary}>
                {formatListTime(room.lastMessage.ts)}
              </Text>
            )}
            {unread && <Badge dot />}
          </>
        )}
      </View>
    </TouchableOpacity>
  );
}


const styles = StyleSheet.create({
  safe: { flex: 1 }, // transparent — the app-root texture shows through
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  breadTitle: { fontSize: 30, lineHeight: 36 },
  sectionHeading: { paddingHorizontal: spacing.xl, paddingTop: spacing.sm, paddingBottom: spacing.sm },
  list: { flex: 1 },
  listContent: { paddingTop: spacing.xs, paddingBottom: BOTTOM_NAV_SPACE },
  emptyContainer: { flexGrow: 1, justifyContent: 'center' },
  empty: { textAlign: 'center', marginHorizontal: spacing.xxl },
  // A hairline divider between rows, inset to start under the text (past the avatar),
  // so the list reads as one clean surface rather than a stack of gray cards.
  separator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.bg.divider,
    marginLeft: spacing.xl + 52 + spacing.md,
  },
  // Flat, transparent rows sit directly on the textured background — no card fill,
  // border, or shadow. The dot pattern shows through, and there's nothing gray to
  // read as cheap. Full-bleed with generous padding.
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    gap: spacing.md,
  },
  // Full-height, flush swipe actions (no rounded pill, since rows are full-bleed now).
  actions: { flexDirection: 'row', width: ACTIONS_WIDTH },
  action: { width: ACTION_WIDTH, alignItems: 'center', justifyContent: 'center' },
  actionPin: { backgroundColor: colors.accent.coral },
  actionDelete: { backgroundColor: colors.semantic.destructive },
  rowBody: { flex: 1 },
  nameRow: { flexDirection: 'row', alignItems: 'center' },
  metaIcon: { marginRight: spacing.xs + 2 },
  flexShrink: { flexShrink: 1 },
  preview: { marginTop: spacing.xs / 2 },
  // Trailing column: last-message time above, unread dot below, right-aligned.
  rowMeta: { alignItems: 'flex-end', justifyContent: 'center', gap: spacing.xs, minWidth: 40 },
  invitePill: {
    backgroundColor: colors.accent.coral,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
  },
});
