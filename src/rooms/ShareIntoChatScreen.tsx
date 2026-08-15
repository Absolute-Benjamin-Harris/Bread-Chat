import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as FileSystem from 'expo-file-system/legacy';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { colors, Icon, radius, spacing, Text } from '../theme';
import { UserAvatar } from '../profile/UserAvatar';
import { useApp } from '../app/AppContext';
import { useRooms } from './useRooms';
import { RoomSnapshot } from './types';
import { roomTitleWithNickname } from './nicknames';
import { isDmRoom } from './directMessages';
import { renderPhotoJpeg } from './photoRender';
import { extractFirstUrl } from './linkPreview';
import { LinkPreviewCard } from './LinkPreviewCard';
import { hasSendableContent, type SharedContent } from './shareIntent';
import type { AppStackParamList } from '../app/AppNavigator';

// Android "Share to Bread Chat" target (the counterpart of the iOS Share Extension). Reached
// when a share intent arrives (see useShareIntent + AppNavigator): shows the shared item, an
// optional message, and a multi-select list of the user's chats, then sends E2EE via the same
// bridge calls the composer uses. Downscale of shared images matches ChatScreen.sendPhotoFromUri.
const MAX_PHOTO_EDGE = 2048;
// Cap a shared file: it crosses the bridge as base64 (~1.33×), so keep it memory-safe.
const MAX_SHARED_FILE_BYTES = 100 * 1024 * 1024;
const MAX_SHARED_FILE_LABEL = '100 MB';

export function ShareIntoChatScreen() {
  const { bridge } = useApp();
  const navigation = useNavigation();
  const { content } = useRoute<RouteProp<AppStackParamList, 'ShareIntoChat'>>().params;
  const { rooms } = useRooms(bridge);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);

  // Only rooms you can actually post to (joined) — invites/left rooms aren't send targets.
  const targets = useMemo(() => rooms.filter((r) => r.membership === 'join'), [rooms]);

  const toggle = (roomId: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(roomId)) next.delete(roomId);
      else next.add(roomId);
      return next;
    });

  const canSend = !sending && selected.size > 0 && hasSendableContent(content, message);

  const close = () => navigation.goBack();

  const send = async () => {
    if (!canSend) return;
    setSending(true);
    const typed = message.trim();
    try {
      for (const roomId of selected) {
        // Shared images first, then the shared text/link, then the user's own message —
        // mirroring the iOS Share Extension's send order.
        for (const uri of content.images) {
          try {
            const out = await renderPhotoJpeg(uri, MAX_PHOTO_EDGE);
            await bridge.call(
              'sendImage',
              {
                roomId,
                base64: out.base64,
                mimetype: 'image/jpeg',
                width: out.width,
                height: out.height,
                filename: 'shared.jpg',
              },
              60000,
            );
          } catch {
            /* skip one unreadable image rather than failing the whole share */
          }
        }
        // Shared non-image files → m.file. Read the copied file as base64 and send with its
        // real mimetype (send_media infers m.file). Skip an oversized file rather than OOM.
        for (const f of content.files) {
          try {
            const info = await FileSystem.getInfoAsync(f.uri);
            if (info.exists && typeof info.size === 'number' && info.size > MAX_SHARED_FILE_BYTES) {
              Alert.alert('File too large', `“${f.name}” is over ${MAX_SHARED_FILE_LABEL}.`);
              continue;
            }
            const base64 = await FileSystem.readAsStringAsync(f.uri, { encoding: 'base64' });
            await bridge.call('sendFile', { roomId, base64, mimetype: f.mimetype, filename: f.name }, 180000);
          } catch {
            /* skip one unreadable file rather than failing the whole share */
          }
        }
        if (content.text) await bridge.call('sendMessage', { roomId, text: content.text });
        if (typed) await bridge.call('sendMessage', { roomId, text: typed });
      }
      close();
    } catch (e) {
      setSending(false);
      Alert.alert('Could not share', String(e));
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <TouchableOpacity onPress={close} hitSlop={8} disabled={sending}>
          <Text variant="body" color={colors.text.secondary}>
            Cancel
          </Text>
        </TouchableOpacity>
        <Text variant="title" color={colors.text.primary}>
          Share to Bread Chat
        </Text>
        <TouchableOpacity onPress={send} hitSlop={8} disabled={!canSend}>
          {sending ? (
            <ActivityIndicator color={colors.accent.coral} />
          ) : (
            <Text variant="body" color={canSend ? colors.accent.coral : colors.text.tertiary}>
              Send
            </Text>
          )}
        </TouchableOpacity>
      </View>

      <SharePreview content={content} />

      <TextInput
        style={styles.messageInput}
        placeholder="Add a message"
        placeholderTextColor={colors.text.tertiary}
        value={message}
        onChangeText={setMessage}
        editable={!sending}
      />

      <Text variant="meta" color={colors.text.secondary} style={styles.sectionLabel}>
        SEND TO
      </Text>
      <FlatList
        data={targets}
        keyExtractor={(r) => r.roomId}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => (
          <ShareRoomRow
            room={item}
            bridge={bridge}
            checked={selected.has(item.roomId)}
            onPress={() => toggle(item.roomId)}
          />
        )}
      />
    </SafeAreaView>
  );
}

// The non-editable preview of what's being shared: image thumbnails, a rich link card for a
// shared URL (unfurled client-side, reusing the chat LinkPreviewCard), and/or the text. When a
// URL is previewed we show only the leftover text as a caption (the URL is in the card), matching
// the iOS Share Extension's linkAndExtra(). The full item is still SENT untouched.
function SharePreview({ content }: { content: SharedContent }) {
  const hasImages = content.images.length > 0;
  const url = hasImages ? null : extractFirstUrl(content.text);
  const caption = url ? content.text.replace(url, '').trim() : content.text;
  return (
    <View style={styles.preview}>
      {hasImages && (
        <View style={styles.thumbRow}>
          {content.images.slice(0, 6).map((uri) => (
            <Image key={uri} source={{ uri }} style={styles.thumb} />
          ))}
        </View>
      )}
      {content.files.map((f) => (
        <View key={f.uri} style={styles.fileRow}>
          <Icon name="file" size={18} color={colors.text.secondary} />
          <Text variant="body" color={colors.text.primary} numberOfLines={1} style={styles.fileName}>
            {f.name}
          </Text>
        </View>
      ))}
      {url && <LinkPreviewCard url={url} accent={colors.accent.coral} fullWidth />}
      {caption.length > 0 && (
        <Text
          variant="body"
          color={url || hasImages ? colors.text.secondary : colors.text.primary}
          numberOfLines={3}
        >
          {caption}
        </Text>
      )}
    </View>
  );
}

// A selectable chat row: avatar + title + a check when selected (mirrors the iOS picker cell).
function ShareRoomRow({
  room,
  bridge,
  checked,
  onPress,
}: {
  room: RoomSnapshot;
  bridge: ReturnType<typeof useApp>['bridge'];
  checked: boolean;
  onPress: () => void;
}) {
  const dmCounterpart = isDmRoom(room) ? (room.otherMembers[0] ?? null) : null;
  const avatarMxc = dmCounterpart ? room.avatars[dmCounterpart] : room.roomAvatar;
  const title = roomTitleWithNickname(room, room.nicknames);
  return (
    <TouchableOpacity style={styles.row} onPress={onPress} activeOpacity={0.6}>
      <UserAvatar
        bridge={bridge}
        userId={dmCounterpart ?? room.roomId}
        name={title}
        avatarUrl={avatarMxc}
        size={44}
      />
      <Text variant="body" color={colors.text.primary} style={styles.rowTitle} numberOfLines={1}>
        {title}
      </Text>
      <Icon
        name={checked ? 'check-circle' : 'circle'}
        size={22}
        color={checked ? colors.accent.coral : colors.bg.divider}
      />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg.primary },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  preview: {
    marginHorizontal: spacing.lg,
    padding: spacing.md,
    backgroundColor: colors.bg.secondary,
    borderRadius: radius.lg,
    gap: spacing.sm,
  },
  thumbRow: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  fileRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  fileName: { flex: 1 },
  thumb: { width: 64, height: 64, borderRadius: radius.sm, backgroundColor: colors.bg.elevated },
  messageInput: {
    marginHorizontal: spacing.lg,
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
    height: 46,
    backgroundColor: colors.bg.elevated,
    borderRadius: radius.md,
    color: colors.text.primary,
    fontSize: 16,
  },
  sectionLabel: { marginHorizontal: spacing.lg, marginTop: spacing.lg, marginBottom: spacing.xs },
  list: { paddingBottom: spacing.xl },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
    gap: spacing.md,
  },
  rowTitle: { flex: 1 },
});
