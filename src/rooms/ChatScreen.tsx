import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  FlatList,
  Keyboard,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text as RNText,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { KeyboardAvoidingView, KeyboardController } from 'react-native-keyboard-controller';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  PanGestureHandler,
  type PanGestureHandlerStateChangeEvent,
  State,
  TapGestureHandler,
  type TapGestureHandlerStateChangeEvent,
} from 'react-native-gesture-handler';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import * as Clipboard from 'expo-clipboard';
import * as ImagePicker from 'expo-image-picker';
import * as MediaLibrary from 'expo-media-library/legacy';
import { imageDims, renderPhotoJpeg } from './photoRender';
import { isGifFilename } from './photoTrayState';
import { utdPlaceholderText } from './utd';
import FontAwesome5 from '@expo/vector-icons/FontAwesome5';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useApp } from '../app/AppContext';
import { MatrixBridge } from '../bridge/MatrixBridge';
import { AppStackParamList } from '../app/AppNavigator';
import {
  ChatBackground,
  chatGradientStops,
  colors,
  DEFAULT_CHAT_THEME,
  fonts,
  Icon,
  LoadingState,
  messageStatusColor,
  radius,
  readableTextOn,
  resolveChatAccent,
  sampleGradient,
  spacing,
  Text,
} from '../theme';
import { Message, Reaction, ReplyPreview } from './types';
import { EventCard } from './EventCard';
import { BoardCard } from './BoardCard';
import { FileBubble } from './FileBubble';
import {
  confirmEcho,
  failEcho,
  isPendingId,
  makeTextEcho,
  PendingSendParams,
  reconcilePending,
  removeEcho,
  retryingEcho,
} from './pendingSend';
import { isAtBottom, showScrollToBottom } from './scrollback';
import { shouldShowJumpToUnread } from './unread';
import { useRoom } from './useRoom';
import { useRooms } from './useRooms';
import { timelineState } from './loadingState';
import { hasKnownAspect, thumbSize } from './mediaLayout';
import { resolveAssetFile as resolveAssetUri } from './mediaAssets';
import { useChatBackgroundImage } from './useChatBackgroundImage';
import {
  avatarNoticeText,
  backgroundNoticeText,
  isDmRoom,
  memberLeftNoticeText,
  memberNoticeText,
  nicknameNoticeText,
  quickReactionNoticeText,
  meteorNoticeText,
  rsvpNoticeText,
  removedNoticeText,
  renameNoticeText,
  subgroupCreatedNoticeText,
  subgroupJoinedNoticeText,
  themeNoticeText,
} from './directMessages';
import { displayNameWithNickname, roomTitleWithNickname } from './nicknames';
import {
  activeMentionQuery,
  buildMentionCandidates,
  extractMentions,
  filterMentionCandidates,
  hasMentions,
  insertMention,
  MentionCandidate,
  splitMentionSpans,
} from './mentions';
import { conversationBreaks, messageGroupFlags } from './messageGroups';
import { albumRows, ALBUM_MAX_TILES, photoGroups } from './photoAlbum';
import { DOUBLE_TAP_MS } from './doubleTap';
import { formatMessageTime } from './messageTime';
import {
  placeReactions,
  reactionEdges,
  stickersFromReactions,
  StickerPlacement,
} from './reactionStickers';
import { composerExpanded } from './composerState';
import { replyPreviewBody, replyStatusText } from './replyPreview';
import { bumpCaption } from './bump';
import { canEditMessage } from './edit';
import { PhotoTray } from './PhotoTray';
import { ImageEditor } from './ImageEditor';
import { GifTray } from './GifTray';
import { GifItem } from './giphy';
import { ImageViewer } from './ImageViewer';
import { CameraCapture } from './CameraCapture';
import { MeteorShelf } from './MeteorShelf';
import { useMeteorMessages } from './useMeteorMessages';
import { AudioRecorder } from './AudioRecorder';
import { AudioBubble } from './AudioBubble';
import { VideoPlayer } from './VideoPlayer';
import {
  extForVideoMimetype,
  formatDuration,
  mimetypeForFilename,
  shouldCompressVideo,
  sizeCapLabel,
  withinSizeCap,
} from './videoMeta';
import { useThumbnail } from './useMedia';
import * as FileSystem from 'expo-file-system/legacy';
import * as VideoThumbnails from 'expo-video-thumbnails';
import { Video as VideoCompressor } from 'react-native-compressor';
import { resolveFileToFile, resolveMedia, resolveVideoToFile, useMedia, useReactionImage } from './useMedia';
import * as Sharing from 'expo-sharing';
import { saveDataUriToLibrary } from './saveMedia';
import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import { isEmojiOnly, CHARGE_HOLD_MS, CHARGE_LARGE_MS, EMOJI_STICKER_LARGE_PX } from './emoji';

// The tier of the hold-to-charge quick reaction preview: 'standard' the moment the
// button is pressed, then 'large' once the hold crosses the threshold. null when not
// charging. Drives ChargePreview (the big emoji shown in the chat log).
type ChargeTier = 'standard' | 'large';
import { MessageActionsOverlay, MessageFrame } from './MessageActionsOverlay';
import { ReactionsSheet } from './ReactionsSheet';
import { EmojiPickerModal } from './EmojiPickerModal';
import { QuickReactionsEditor } from './QuickReactionsEditor';
import { useQuickReactions } from './useQuickReactions';
import { pastelForKey } from '../profile/avatar';
import { UserAvatar } from '../profile/UserAvatar';
import { useRoomMembers } from './useRoomMembers';
import { useTyping, useTypingSender } from './useTyping';
import { TypingIndicator } from './TypingIndicator';
import { extractFirstUrl, isOnlyUrl } from './linkPreview';
import { movedReceipts, receiptPositions } from './readReceipts';
import { LinkPreviewCard } from './LinkPreviewCard';

type Props = NativeStackScreenProps<AppStackParamList, 'Chat'>;

// Re-encode a captured/picked photo to a downscaled JPEG (base64), correcting EXIF
// orientation. expo-image-manipulator flips an image when it resizes *before*
// applying the EXIF orientation — most visible on front-camera selfies (Orientation
// 6) — so we first do a no-op render that bakes the orientation into the pixels,
// then resize the now-upright result. Only downscales when the longest edge exceeds
// `maxEdge`; returns the saved image (with base64 + display dimensions).
// Which video (if any) is currently open in the full-screen player, published module-wide so
// an inline-playing VideoBubble can stop its own player the instant that video is expanded —
// otherwise the inline and full-screen players both play and you hear the audio twice.
// A tiny pub/sub avoids threading the state through the virtualized message list.
const expandedVideoSubs = new Set<(id: string | null) => void>();
let currentExpandedVideoId: string | null = null;
function setExpandedVideoId(id: string | null) {
  currentExpandedVideoId = id;
  expandedVideoSubs.forEach((f) => f(id));
}
function useExpandedVideoId(): string | null {
  const [id, setId] = useState(currentExpandedVideoId);
  useEffect(() => {
    expandedVideoSubs.add(setId);
    return () => {
      expandedVideoSubs.delete(setId);
    };
  }, []);
  return id;
}

export function ChatScreen({ navigation, route }: Props) {
  const { bridge, session, setActiveRoomId } = useApp();
  const { roomId, roomName } = route.params;
  const onBack = () => navigation.goBack();

  // Auto-open the keyboard, but only once the screen's slide-in transition has
  // finished — focusing mid-transition makes the keyboard animate in while the
  // screen is still moving, which looks janky. `closing` is true on the back
  // transition, so we skip those.
  const composerInputRef = useRef<TextInput>(null);
  // A modal overlay (camera, recorder, meteor shelf, viewers, trays) dismissing over
  // this native-stack screen also fires 'transitionEnd' — don't grab composer focus
  // then, or the keyboard pops up over the overlay (e.g. replacing a meteor photo).
  const overlayOpenRef = useRef(false);
  useEffect(() => {
    const unsub = navigation.addListener('transitionEnd', (e) => {
      if (!e.data.closing && !overlayOpenRef.current) composerInputRef.current?.focus();
    });
    return unsub;
  }, [navigation]);

  // Mark this room as the one on screen so incoming-message notifications for it
  // are suppressed (you're already looking at it). Cleared when the screen blurs.
  useFocusEffect(
    React.useCallback(() => {
      setActiveRoomId(roomId);
      return () => setActiveRoomId(null);
    }, [roomId, setActiveRoomId]),
  );
  const {
    messages,
    nicknames,
    quickReaction,
    themeColor,
    background,
    subgroups,
    send,
    edit,
    resend,
    bump,
    cancel,
    remove,
    toggleReaction,
    addBoardMessage,
    deleteBoard,
    openAt,
    loadOlder,
    loadNewer,
    canBack,
    loadingOlder,
    setAtBottom,
    firstUnreadId,
    unreadCount,
    loaded,
  } = useRoom(bridge, roomId);
  // Media send routes to the native session in native-timeline mode.
  const sendBridge = bridge;

  // The group's shared quick-reaction emoji, defaulting to bread until one is set.
  const reaction = quickReaction || DEFAULT_REACTION;
  // The chat's shared theme, defaulting until one is set. `accent` is the single
  // representative colour that drives every non-bubble accent (icons, names, reply
  // bars); the chats list stays coral. For a gradient theme, `gradientStops` is set
  // and each of my bubbles samples a slightly different shade along it (below).
  const theme = themeColor || DEFAULT_CHAT_THEME;
  const accent = resolveChatAccent(theme);
  const gradientStops = chatGradientStops(theme);
  // Resolve a photo background (mxc) to a displayable uri for the wallpaper layer.
  const backgroundImageUri = useChatBackgroundImage(bridge, background);
  // Measured header/composer heights so a photo background's fade starts exactly at
  // each bar's inner edge (the composer grows with a reply/edit banner).
  const [headerH, setHeaderH] = useState(56);
  const [composerH, setComposerH] = useState(64);
  // The header + composer are opaque chrome that must stand out over any wallpaper —
  // so the background never bleeds into them. These solid strips extend that chrome
  // colour up through the status-bar inset and down through the home-indicator inset,
  // so the top/bottom bars read as continuous UI (not floating over the background).
  const insets = useSafeAreaInsets();

  // Live title so a rename (or membership change) reflects without leaving the chat.
  // Falls back to the name we were opened with until the room list loads.
  const { rooms } = useRooms(bridge);
  const room = rooms.find((r) => r.roomId === roomId);
  const title = room ? roomTitleWithNickname(room, nicknames) : roomName;

  // Mark the room read (send a receipt) on open and whenever a new message arrives
  // while it's on screen AND the app is in the foreground. Gating on foreground is
  // essential: a backgrounded app keeps this screen mounted and still syncs, so an
  // ungated effect would send a read receipt for a message the user never saw (it
  // arrives while the app is minimised). Flipping back to 'active' re-runs the effect,
  // so returning to the chat marks it read then — which is when they actually see it.
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setAppActive(s === 'active'));
    return () => sub.remove();
  }, []);
  const lastMessageId = messages.length ? messages[messages.length - 1].eventId : null;
  React.useEffect(() => {
    if (appActive && lastMessageId)
      void sendBridge.call('markRoomRead', { roomId }).catch(() => {});
  }, [sendBridge, roomId, lastMessageId, appActive]);

  // Shared per-room nicknames (from the timeline); applied to sender labels and
  // read-receipt initials. The chat details screen owns setting them.
  const nameFor = (userId: string) => displayNameWithNickname(nicknames[userId], userId);

  // Sender profile pictures: resolve a member's avatar mxc so their photo shows
  // beside their bubbles (and in the header for a DM). Members carry their mxc, so
  // no per-message profile lookup is needed.
  const members = useRoomMembers(bridge, roomId);
  const avatarFor = useMemo(() => {
    const map = new Map(members.map((m) => [m.userId, m.avatarUrl]));
    return (userId: string) => map.get(userId) ?? null;
  }, [members]);
  // DM vs group by the room's is_direct flag (not member count), so a group that shrank
  // to two people stays a group. A DM shows the one counterpart's photo in the header.
  const others = members.filter((m) => !m.isSelf);
  const memberIds = useMemo(() => members.map((m) => m.userId), [members]);
  const isDm = room ? isDmRoom(room) : others.length === 1;
  const dmCounterpart = isDm ? (others[0] ?? null) : null;

  // @-mention candidates for the composer autocomplete: @Everyone, each sub-group, and
  // every other member. `mentionLabels` (their display labels) also drives bolding
  // mentions in the message bubbles. Only groups mention — a DM has just the two of you.
  const isGroup = !isDm;
  const mentionCandidates = useMemo(
    () =>
      isGroup
        ? buildMentionCandidates({
            members,
            subgroups,
            nameForUser: nameFor,
            // A nicknamed member also answers to their real name: the label is the nickname
            // (shown in the popup), the alias is the real name (still matchable + bold), so
            // you can @ either. `displayNameWithNickname(undefined, …)` is the real name.
            aliasesForUser: (id) => [displayNameWithNickname(undefined, id)],
          })
        : [],
    // nameFor closes over nicknames, so re-derive when those change.
    [isGroup, members, subgroups, nicknames], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // Every name a mention can be typed as (labels + aliases) — drives bolding mentions in bubbles.
  const mentionLabels = useMemo(
    () => mentionCandidates.flatMap((c) => [c.label, ...(c.aliases ?? [])]),
    [mentionCandidates],
  );

  // The header meteor icon lights up (chat colour) when someone ELSE has a viewable
  // meteor for me to see; it's grey when there's nothing new to view.
  const { meteors } = useMeteorMessages(bridge, roomId);
  const hasMeteorsToView = others.some((m) => !!meteors[m.userId]);

  // Typing: who else is typing (for the indicator), plus my own outgoing notifier.
  const typingUserIds = useTyping(bridge, roomId);
  const { notify: notifyTyping, stop: stopTyping } = useTypingSender(bridge, roomId);
  const typingUsers = typingUserIds.map((id) => ({
    userId: id,
    name: nameFor(id),
    avatarUrl: avatarFor(id),
  }));

  // A failed message can be resent or discarded. An optimistic text echo (still a local
  // "pending:" id — it never reached the server) retries/discards on the RN side; anything
  // else falls back to the native resend/cancel. Rejections are swallowed so a failed
  // action can't crash the app.
  const handleFailedPress = (eventId: string) => {
    if (isPendingId(eventId)) {
      Alert.alert('Message not sent', 'Send it again or discard it.', [
        { text: 'Retry', onPress: () => void runTextSend(eventId) },
        {
          text: 'Discard',
          style: 'destructive',
          onPress: () => {
            pendingParams.current.delete(eventId);
            setPending((cur) => removeEcho(cur, eventId));
          },
        },
        { text: 'Cancel', style: 'cancel' },
      ]);
      return;
    }
    Alert.alert('Message not sent', 'It is holding up newer messages in this chat.', [
      { text: 'Retry', onPress: () => void resend(eventId).catch(() => {}) },
      { text: 'Discard', style: 'destructive', onPress: () => void cancel(eventId).catch(() => {}) },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  // Fire (or retry) the native send for an optimistic text echo. Marks it 'sending', and on
  // resolve tags it with the real event id so it's de-duplicated once the confirmed event
  // syncs in; on failure flips it to 'failed' for retry/discard.
  const runTextSend = useCallback(
    async (echoId: string) => {
      const p = pendingParams.current.get(echoId);
      if (!p) return;
      setPending((cur) => retryingEcho(cur, echoId));
      try {
        const res = await send(p.body, p.replyToEventId, p.emojiSize, p.mentions);
        pendingParams.current.delete(echoId);
        // Tag with the real id so the echo de-dupes once the confirmed event syncs in. If
        // (defensively) no id came back, just drop the echo and let sync surface the message
        // — better a brief flash than a permanent duplicate.
        setPending((cur) =>
          res?.eventId ? confirmEcho(cur, echoId, res.eventId) : removeEcho(cur, echoId),
        );
      } catch {
        setPending((cur) => failEcho(cur, echoId));
      }
    },
    [send],
  );

  // Once a confirmed echo's real event syncs into the timeline, drop the echo from state so
  // the pending list doesn't grow unbounded. (`reconcilePending` returns the same array
  // reference when nothing changed, so this is a no-op render most of the time.)
  useEffect(() => {
    setPending((cur) => reconcilePending(cur, messages));
  }, [messages]);
  // Long-press a message → an iMessage-style menu: blur the timeline, lift the
  // bubble, and offer reactions + actions. We keep the pressed message and its
  // measured on-screen frame so the overlay can float the bubble back in place.
  const [active, setActive] = useState<{ message: Message; frame: MessageFrame } | null>(null);
  const closeActions = () => setActive(null);
  const copyActive = () => {
    if (active) void Clipboard.setStringAsync(active.message.body);
    closeActions();
  };
  // Fire-and-forget: the host echoes the (un)reaction locally so it shows at once.
  const reactActive = (key: string) => {
    if (active) void toggleReaction(active.message.eventId, key).catch(() => {});
  };

  // The in-app camera (expo-camera): 'main' feeds the composer, 'reaction' targets a
  // message with a circular selfie cutout. Front-camera shots are auto-mirrored by
  // the camera, so there's no manual flip.
  const [camera, setCamera] = useState<{ mode: 'main' } | { mode: 'reaction'; eventId: string } | null>(
    null,
  );
  // Image reaction (a circular photo cutout): after the camera captures, this holds
  // the pending shot while the confirm sheet reviews it.
  const [reactionPhoto, setReactionPhoto] = useState<{ eventId: string; uri: string } | null>(null);
  // Open the in-app camera to shoot a reaction photo for `eventId`.
  const openReactionCamera = (eventId: string) => setCamera({ mode: 'reaction', eventId });
  // Pick a reaction photo from the library. The OS square-crop UI matches the circular
  // cutout; the shot lands in the same confirm sheet + send path as a captured one.
  const pickReactionFromLibrary = (eventId: string) => {
    void (async () => {
      try {
        const res = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: 'images',
          allowsEditing: true,
          aspect: [1, 1],
          quality: 1,
        });
        if (res.canceled || !res.assets?.[0]) return;
        setReactionPhoto({ eventId, uri: res.assets[0].uri });
      } catch (e) {
        Alert.alert('Could not pick photo', String(e));
      }
    })();
  };
  // Ask whether to take a new photo or upload one, then run the chosen source.
  const promptReactionPhoto = (eventId: string) => {
    Alert.alert('React with a photo', undefined, [
      { text: 'Take Photo', onPress: () => openReactionCamera(eventId) },
      { text: 'Choose from Library', onPress: () => pickReactionFromLibrary(eventId) },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };
  // The camera button in the reaction bar: capture the target, tidy the keyboard, prompt.
  const onReactWithPhoto = () => {
    const eventId = active?.message.eventId;
    closeActions();
    // Blur (not just Keyboard.dismiss): the composer input keeps focus otherwise, so
    // iOS restores the keyboard when the camera/confirm modals dismiss — on top of the
    // confirm sheet. Removing focus leaves nothing for it to restore.
    composerInputRef.current?.blur();
    Keyboard.dismiss();
    if (eventId) promptReactionPhoto(eventId);
  };
  // Re-choose a source for the same target (the confirm sheet's "Retake").
  const retakeReactionPhoto = () => {
    const eventId = reactionPhoto?.eventId;
    setReactionPhoto(null);
    if (eventId) promptReactionPhoto(eventId);
  };
  const cancelReactionPhoto = () => setReactionPhoto(null);
  // A shot came back from the camera: the composer sends it straight away; a reaction
  // stages it in the confirm sheet. The front-camera mirror is already baked in.
  const onCameraCapture = (uri: string) => {
    const mode = camera;
    setCamera(null);
    if (!mode) return;
    if (mode.mode === 'main') {
      void (async () => {
        const d = await imageDims(uri);
        const echoId = addImageEcho(uri, d.width, d.height);
        try {
          const res = await sendPhotoFromUri({ uri, filename: `camera-${Date.now()}.jpg` });
          confirmImageEcho(echoId, res?.eventId);
          scrollToBottom();
        } catch (e) {
          removeImageEcho(echoId);
          Alert.alert('Could not send photo', String(e));
        }
      })();
    } else {
      setReactionPhoto({ eventId: mode.eventId, uri });
    }
  };
  // A recorded clip came back from the composer camera (hold-to-record): send it
  // straight to the chat via the shared video pipeline.
  const onCameraCaptureVideo = (uri: string, durationMs: number) => {
    setCamera(null);
    void sendVideoFile({ uri, durationMs, filename: `camera-${Date.now()}.mp4` })
      .then(() => scrollToBottom())
      .catch(() => {});
  };

  // The voice-message recorder (expo-audio). Opened by the composer's mic button; on
  // send it hands back the recorded file, which sendAudioFile uploads as an m.audio.
  const [recorderOpen, setRecorderOpen] = useState(false);
  const openAudioRecorder = () => {
    // Same keyboard/tray housekeeping as the camera so nothing overlaps the sheet.
    composerInputRef.current?.blur();
    Keyboard.dismiss();
    setRecorderOpen(true);
  };
  const onRecordedAudio = (uri: string, durationMs: number, mimetype: string) => {
    setRecorderOpen(false);
    void sendAudioFile({ uri, durationMs, mimetype, filename: `voice-${Date.now()}.m4a` })
      .then(() => scrollToBottom())
      .catch(() => {});
  };
  // Send the confirmed shot as an image reaction: downscale (keeping the plain upload
  // small) and send. The circular clip + cover-fit make the cutout; the camera
  // already baked any front-camera mirror.
  const REACTION_MAX_EDGE = 512;
  const confirmReactionPhoto = async () => {
    if (!reactionPhoto) return;
    const { eventId, uri } = reactionPhoto;
    setReactionPhoto(null);
    try {
      const out = await renderPhotoJpeg(uri, REACTION_MAX_EDGE);
      await sendBridge.call(
        'sendImageReaction',
        { roomId, eventId, base64: out.base64, mimetype: 'image/jpeg' },
        60000,
      );
    } catch (e) {
      Alert.alert('Could not send reaction', String(e));
    }
  };

  // The image reaction whose cutout photo is open full-screen, if any: its mxc url
  // (also the reaction key), the message it's on, and whether it's mine (→ can remove).
  const [reactionImage, setReactionImage] = useState<{
    url: string;
    eventId: string;
    mine: boolean;
  } | null>(null);
  // Bump: re-surface the pressed message at the bottom, then scroll down to it.
  const bumpActive = () => {
    if (!active) return;
    void bump(active.message.eventId)
      .then(() => scrollToBottom())
      .catch(() => {});
  };
  // Remove: redaction is irreversible and applies for everyone, so confirm first.
  const removeActive = () => {
    if (!active) return;
    const eventId = active.message.eventId;
    Alert.alert('Remove message', 'This removes the message for everyone. This can’t be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () =>
          void remove(eventId).catch(() =>
            Alert.alert('Couldn’t remove', 'You may not have permission to remove this message.'),
          ),
      },
    ]);
  };

  // The message whose reactions popup ("who reacted") is open, if any.
  const [reactionsFor, setReactionsFor] = useState<Message | null>(null);

  // "+" in the reaction bar: close the overlay and open the full emoji picker for
  // the pressed message (its eventId), so the pick applies as a custom reaction.
  const [pickerFor, setPickerFor] = useState<string | null>(null);
  const openPicker = () => {
    const eventId = active?.message.eventId;
    closeActions();
    if (eventId) setPickerFor(eventId);
  };

  // The personal quick-react bar list, plus its editor (pencil in the reaction bar).
  const { reactions: quickReacts, setReactions: setQuickReacts } = useQuickReactions();
  const [editingReacts, setEditingReacts] = useState(false);
  const openReactionsEditor = () => {
    closeActions();
    setEditingReacts(true);
  };

  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  // Optimistic image echoes: local previews shown while an image uploads (see sendPhotoFromUri).
  const [pending, setPending] = useState<Message[]>([]);
  // Send params per optimistic text echo, so a failed one can be retried verbatim.
  const pendingParams = useRef<Map<string, PendingSendParams>>(new Map());

  // The message I'm composing a reply to, if any: drives the composer indicator
  // and gets stamped onto the next send. Set by swipe or the long-press menu.
  const [replyingTo, setReplyingTo] = useState<Message | null>(null);
  const startReply = (message: Message) => {
    setEditing(null); // reply and edit are mutually exclusive composer modes
    setReplyingTo(message);
    setAttachOpen(false);
    setGifOpen(false);
  };

  // The message being edited, if any: pre-fills the composer with its text and
  // swaps the send action to commit an edit. Set from the long-press menu.
  const [editing, setEditing] = useState<Message | null>(null);
  const startEdit = (message: Message) => {
    setReplyingTo(null);
    setEditing(message);
    setText(message.body);
    setAttachOpen(false);
    setGifOpen(false);
    composerInputRef.current?.focus();
  };
  const cancelEdit = () => {
    setEditing(null);
    setText('');
  };

  // Tapping a reply's quoted preview jumps to the original and flashes it. If it
  // isn't in the loaded window we can't scroll to it (yet), so it's a no-op.
  const listRef = useRef<FlatList<Message>>(null);
  // Whether the view is pinned to the live edge (offset ~0 in the inverted list),
  // updated on scroll. Gates the new-message entrance animation so paginating or
  // reading history never animates a burst of bubbles.
  const atBottomRef = useRef(true);
  // Live-message entrance: the ids that just arrived at the tail (vs the previous
  // render) get a subtle fade/rise. Computed each render from these refs.
  const prevIdsRef = useRef<string[] | null>(null);
  const enteringRef = useRef<Set<string>>(new Set());
  // Read-receipt movement: where each reader's avatar sat last render (userId →
  // eventId), and the `${eventId}:${userId}` keys whose receipt just advanced to a
  // newer message this render — those slide down into their new spot instead of
  // popping in. Same "capture at the moving render" trick as `entering` above, so
  // scrolling a settled receipt into view never re-animates it.
  const prevReceiptPosRef = useRef<Map<string, string>>(new Map());
  const receiptMovedRef = useRef<Set<string>>(new Set());
  // The room the receipt positions above belong to, so the first fill of a chat (and
  // a room switch) settles receipts in place instead of animating every one.
  const receiptRoomRef = useRef<string | null>(null);
  // Shown once the user has scrolled up a fair bit; tap to jump back to newest.
  const [showScrollDown, setShowScrollDown] = useState(false);
  const scrollToBottom = () => listRef.current?.scrollToOffset({ offset: 0, animated: true });
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (highlightTimer.current) clearTimeout(highlightTimer.current); }, []);
  const scrollToMessage = (eventId: string) => {
    const index = data.findIndex((m) => m.eventId === eventId);
    if (index < 0) return;
    listRef.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true });
    setHighlightId(eventId);
    if (highlightTimer.current) clearTimeout(highlightTimer.current);
    highlightTimer.current = setTimeout(() => setHighlightId(null), 1400);
  };

  // Jump-to-message (e.g. from chat search): re-open the window CENTRED on the target
  // event (pinned host-side so it can't drift), then offer a "Jump to message" pill.
  // We don't auto-scroll — landing the scroll on a freshly-swapped window is flaky;
  // a tap does it reliably once everything's settled + measured.
  const [jumpTarget, setJumpTarget] = useState<string | null>(null);
  const focusEventId = route.params?.focusEventId;
  useEffect(() => {
    if (!focusEventId) return;
    const target = focusEventId;
    navigation.setParams({ focusEventId: undefined });
    atBottomRef.current = false;
    setAtBottom(false); // jumping into history — don't let a live refresh pull us forward
    setUnreadJump(null); // don't stack pills
    void openAt(target).then(() => setJumpTarget(target));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusEventId]);
  const jumpToMessage = () => {
    if (jumpTarget) scrollToMessage(jumpTarget);
    setJumpTarget(null);
  };

  // "Jump to unread": captured ONCE from the first snapshot after opening the
  // room, before markRoomRead moves my receipt to the bottom (which would zero
  // the count). Frozen until I act on it, so the button doesn't vanish mid-read.
  const [unreadJump, setUnreadJump] = useState<{ id: string; count: number } | null>(null);
  const unreadCapturedRef = useRef(false);
  useEffect(() => {
    if (unreadCapturedRef.current) return;
    if (firstUnreadId && shouldShowJumpToUnread(unreadCount)) {
      unreadCapturedRef.current = true;
      setUnreadJump({ id: firstUnreadId, count: unreadCount });
    }
  }, [firstUnreadId, unreadCount]);
  const jumpToUnread = () => {
    if (unreadJump) scrollToMessage(unreadJump.id);
    setUnreadJump(null);
  };

  // Inline photo picker that replaces the keyboard. `kbHeight` is the last keyboard
  // height so the tray opens at the same size the keyboard occupied (no jump).
  const [attachOpen, setAttachOpen] = useState(false);
  // The GIPHY picker, mutually exclusive with the photo tray (both replace the keyboard).
  const [gifOpen, setGifOpen] = useState(false);
  const [kbHeight, setKbHeight] = useState(0);
  // Whether the keyboard is currently up. Drives the composer's bottom inset: we add
  // the home-indicator inset only when the keyboard is DOWN — with it up, the keyboard
  // already covers that area, so adding the inset would float the bar above it (a gap).
  const [keyboardShown, setKeyboardShown] = useState(false);
  // Full-screen image viewer: the tapped image's run of eventIds + start index.
  const [viewer, setViewer] = useState<{ eventIds: string[]; index: number } | null>(null);
  const openImageViewer = (eventId: string) => {
    // Swipe across the photo's album (its send batch); a lone photo is just itself.
    const ids = albums.memberGroup.get(eventId) ?? [eventId];
    setViewer({ eventIds: ids, index: Math.max(0, ids.indexOf(eventId)) });
  };
  // Full-screen video player: the tapped video's eventId (or null when closed).
  const [videoViewer, setVideoViewer] = useState<string | null>(null);
  // True while a picked video is transcoding+uploading, to show a small overlay
  // (compression can take a few seconds and there's no bubble until it's sent).
  const [sendingVideo, setSendingVideo] = useState(false);
  // True while a recorded voice message is uploading (brief; there's no bubble yet).
  const [sendingAudio, setSendingAudio] = useState(false);

  // Decrypt each image (cached) and add it to the device photo library. Returns
  // whether it succeeded so callers can show their own confirmation. Errors alert.
  const saveImagesToLibrary = async (eventIds: string[]): Promise<boolean> => {
    try {
      const perm = await MediaLibrary.requestPermissionsAsync();
      if (perm.status !== 'granted') {
        Alert.alert('Photo access needed', 'Enable photo access in Settings to save photos.');
        return false;
      }
      for (const id of eventIds) {
        await saveDataUriToLibrary(await resolveMedia(bridge, roomId, id));
      }
      return true;
    } catch (e) {
      Alert.alert('Could not save', String(e));
      return false;
    }
  };
  const saveAllInAlbum = async (eventIds: string[]) => {
    if (await saveImagesToLibrary(eventIds)) {
      Alert.alert('Saved', `${eventIds.length} photos saved to your library.`);
    }
  };
  useEffect(() => {
    // On iOS, the `will` events fire as the animation starts, so the spacer collapses
    // in step with the KeyboardAvoidingView (no jump at the end). Android only fires
    // `did` reliably. Either way `endCoordinates.height` is the final keyboard height.
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvt, (e) => {
      setKbHeight(e.endCoordinates.height);
      setKeyboardShown(true);
    });
    const hide = Keyboard.addListener(hideEvt, () => setKeyboardShown(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  // Tapping the image icon toggles the tray; opening it dismisses the keyboard so
  // the two never share the screen.
  const togglePhotoTray = () => {
    if (attachOpen) {
      setAttachOpen(false);
    } else {
      Keyboard.dismiss();
      setGifOpen(false);
      setAttachOpen(true);
    }
  };
  // Same keyboard-swap dance for the GIF picker; opening one closes the other.
  const toggleGifTray = () => {
    if (gifOpen) {
      setGifOpen(false);
    } else {
      Keyboard.dismiss();
      setAttachOpen(false);
      setGifOpen(true);
    }
  };

  // Open the in-app camera for the composer. Capture is handled by onCameraCapture,
  // which sends the shot straight to the chat (front-camera shots auto-mirrored).
  const openCamera = () => {
    setAttachOpen(false);
    setGifOpen(false);
    composerInputRef.current?.blur();
    Keyboard.dismiss();
    setCamera({ mode: 'main' });
  };

  // Downscale + JPEG-compress each picked photo, then hand the base64 to the
  // WebView to encrypt, upload, and send as an m.image — sequentially so the
  // events keep their tap order. Uploads can be slow, hence the longer timeout.
  const sendMedia = async (assets: MediaLibrary.Asset[]) => {
    // One id shared by a burst of photos, so they render as a single album — distinct
    // from photos sent in a separate action moments later. Videos always send
    // individually (each its own bubble), so they don't share the batch.
    const photoCount = assets.filter((a) => a.mediaType !== MediaLibrary.MediaType.video).length;
    const batchId = photoCount > 1 ? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}` : undefined;
    for (const asset of assets) {
      if (asset.mediaType === MediaLibrary.MediaType.video) await sendVideoAsset(asset);
      else await sendPhotoAsset(asset, batchId);
    }
  };

  // Shared core: orientation-correct + downscale + JPEG-compress a photo at `uri`,
  // then hand the base64 to the WebView to encrypt, upload, and send as an m.image.
  // Used by both the library picker and the in-app camera.
  const MAX_PHOTO_EDGE = 2048;
  // Optimistic image echo: add a local preview to the chat NOW (before any copy/process/
  // upload) so the image appears instantly with a progress overlay; drop it when the send
  // resolves (the real event arrives via sync). previewUri displays directly (expo-image
  // handles file://, content://, ph://); width/height set the aspect up front.
  const addImageEcho = (
    previewUri: string,
    width: number,
    height: number,
    batchId?: string,
    mimetype = 'image/jpeg',
  ) => {
    const echoId = `pending:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    const echo: Message = {
      eventId: echoId,
      sender: '',
      body: '',
      ts: Date.now(),
      mine: true,
      status: 'sending',
      image: { width, height, mimetype, batchId },
      pendingUri: previewUri,
    };
    setPending((p) => [...p, echo]);
    return echoId;
  };
  const removeImageEcho = (echoId: string) =>
    setPending((p) => p.filter((m) => m.eventId !== echoId));
  // Send resolved: retag the echo with the real event id and mark it 'sent' (keeping its local
  // preview) so it stays put until the confirmed event syncs in — `reconcilePending` then drops
  // it. Removing the echo the instant the bridge resolves instead left the image blank for the
  // sync round-trip (very visible on a slow link). Falls back to a plain remove if no id came back.
  const confirmImageEcho = (echoId: string, realEventId?: string) =>
    setPending((cur) =>
      realEventId ? confirmEcho(cur, echoId, realEventId) : removeEcho(cur, echoId),
    );

  const sendPhotoFromUri = async ({
    uri,
    filename,
    batchId,
  }: {
    uri: string;
    filename: string;
    batchId?: string;
  }) => {
    // Thread onto the message being replied to (if any), matching text sends; clear the
    // reply indicator only once the send succeeds so a failure leaves it for a retry.
    const replyTarget = replyingTo;
    const out = await renderPhotoJpeg(uri, MAX_PHOTO_EDGE);
    const res = await sendBridge.call<{ eventId?: string }>(
      'sendImage',
      {
        roomId,
        base64: out.base64,
        mimetype: 'image/jpeg',
        width: out.width,
        height: out.height,
        filename,
        batchId,
        replyToEventId: replyTarget?.eventId,
      },
      60000,
    );
    if (replyTarget) setReplyingTo(null);
    return res;
  };

  // Send a GIF byte-for-byte as `image/gif`. Running it through renderPhotoJpeg (like a
  // normal photo) would re-encode it to a single static JPEG frame, killing the
  // animation. expo-image animates the resulting image/gif in the bubble + media grid.
  const sendGifFromUri = async ({
    uri,
    width,
    height,
    filename,
    batchId,
  }: {
    uri: string;
    width: number;
    height: number;
    filename: string;
    batchId?: string;
  }) => {
    const replyTarget = replyingTo;
    const base64 = await FileSystem.readAsStringAsync(uri, { encoding: 'base64' });
    const res = await sendBridge.call<{ eventId?: string }>(
      'sendImage',
      {
        roomId,
        base64,
        mimetype: 'image/gif',
        width,
        height,
        filename,
        batchId,
        replyToEventId: replyTarget?.eventId,
      },
      60000,
    );
    if (replyTarget) setReplyingTo(null);
    return res;
  };

  // Downscale + JPEG-compress one picked (library) photo, then send it as an m.image.
  const sendPhotoAsset = async (asset: MediaLibrary.Asset, batchId: string | undefined) => {
    const isGif = isGifFilename(asset.filename);
    // Instant preview from the asset itself (uri + known dims) — before the copy + upload.
    const echoId = addImageEcho(
      asset.uri,
      asset.width,
      asset.height,
      batchId,
      isGif ? 'image/gif' : 'image/jpeg',
    );
    try {
      const src = await resolveAssetUri(asset);
      const res = isGif
        ? await sendGifFromUri({
            uri: src,
            width: asset.width,
            height: asset.height,
            filename: asset.filename ?? 'image.gif',
            batchId,
          })
        : await sendPhotoFromUri({ uri: src, filename: asset.filename ?? 'photo.jpg', batchId });
      // Keep the local preview up until the confirmed event syncs in (no blank gap).
      confirmImageEcho(echoId, res?.eventId);
    } catch (e) {
      removeImageEcho(echoId);
      Alert.alert('Could not send photo', String(e));
    }
  };

  // The local file uri feeding the full-screen photo editor (draw + text), or null when
  // it's closed. Fed either by the tray's Edit button (a picked photo) or by editing an
  // image already in the chat (resolved from its mxc). Editing always sends a NEW image.
  const [editorUri, setEditorUri] = useState<string | null>(null);

  // Open the editor on a photo picked in the tray (resolve ph:// to a real file first).
  const editPickedPhoto = async (asset: MediaLibrary.Asset) => {
    try {
      // Open straight from the source uri — no pre-downscale. The editor's <Image>
      // downsamples for display (Fresco) and its output is a screen-res captureRef, so a
      // full-res source doesn't cost quality or (meaningful) memory; skipping the 2-pass
      // manipulator render opens the editor instantly. (The old downscale guarded the
      // now-removed crypto WebView's memory.)
      setEditorUri(await resolveAssetUri(asset));
    } catch {
      Alert.alert('Could not open photo');
    }
  };

  // Open the editor on an image already in the chat (decrypt + resolve to a local file).
  const editSentImage = async (eventId: string) => {
    try {
      setEditorUri(await resolveMedia(bridge, roomId, eventId));
    } catch {
      Alert.alert('Could not open photo');
    }
  };

  // Send one picked video: guard its size, grab a poster frame, then hand both the
  // clip and poster (base64) to the WebView to encrypt + upload as an m.video. Small
  // clips are sent byte-for-byte (no re-encode) to preserve quality; only large ones
  // are transcoded down to fit the upload cap.
  const sendVideoAsset = async (asset: MediaLibrary.Asset) => {
    // Copy the clip out of the Photos library into our sandbox first: reading or
    // thumbnailing the library path directly hits iOS "you don't have permission"
    // (NSFileManager can't touch the Photos container — unlike ImageManipulator on
    // the photo path). `copyAsync` uses the granted asset access, so the sandbox
    // copy is fully readable for compression, the poster, and base64.
    const srcMime = mimetypeForFilename(asset.filename, 'video/mp4');
    const srcExt = extForVideoMimetype(srcMime);
    const localCopy = `${FileSystem.cacheDirectory}bread-src-${Date.now()}.${srcExt}`;
    try {
      const source = await resolveAssetUri(asset);
      await FileSystem.copyAsync({ from: source, to: localCopy });
      await sendVideoFile({
        uri: localCopy,
        durationMs: Math.round((asset.duration ?? 0) * 1000),
        width: asset.width,
        height: asset.height,
        filename: asset.filename ?? `video.${srcExt}`,
      });
    } catch (e) {
      Alert.alert('Could not send video', String(e));
    }
  };

  // Shared core: compress (only if large), grab a poster, base64 the clip + poster,
  // and send as an m.video. Used by the library picker (via a sandbox copy) and the
  // in-app camera recording. Deletes the input file when done. Poster dims stand in
  // for the video dimensions when the caller doesn't know them (e.g. a recording).
  const sendVideoFile = async ({
    uri,
    durationMs,
    width = 0,
    height = 0,
    filename,
  }: {
    uri: string;
    durationMs: number;
    width?: number;
    height?: number;
    filename: string;
  }) => {
    // Thread onto the replied-to message (if any); cleared once the send succeeds.
    const replyTarget = replyingTo;
    let compressed: string | null = null;
    try {
      setSendingVideo(true);
      // Only transcode clips over the threshold. Raw clips can be tens of MB (over the
      // homeserver's upload cap and heavy on the encrypted WebView path); `auto` picks a
      // sensible H.264 bitrate/scale, output is always mp4. Smaller clips are sent
      // untouched so their quality is preserved.
      const srcInfo = await FileSystem.getInfoAsync(uri);
      const srcSize = srcInfo.exists ? srcInfo.size : 0;
      let sendPath = uri;
      if (shouldCompressVideo(srcSize)) {
        compressed = await VideoCompressor.compress(uri, { compressionMethod: 'auto' });
        sendPath = compressed;
      }

      const stat = await FileSystem.getInfoAsync(sendPath);
      const size = stat.exists ? stat.size : 0;
      if (!withinSizeCap(size)) {
        Alert.alert('Video too large', `This video is over ${sizeCapLabel()}. Try a shorter clip.`);
        return;
      }
      // The homeserver may cap uploads below our own cap; reject over that here so
      // the user gets the real limit instantly, not a 413 after upload.
      const { limit } = await sendBridge.call<{ limit: number }>('uploadLimit', {}).catch(() => ({ limit: 0 }));
      if (limit > 0 && size > limit) {
        Alert.alert(
          'Video too large',
          `This server accepts videos up to ${Math.floor(limit / (1024 * 1024))}MB — this clip is ${Math.round(size / (1024 * 1024))}MB. Send a shorter one.`,
        );
        return;
      }
      // Poster from ~0.1s in — the very first frame is often black on camera clips.
      const poster = await VideoThumbnails.getThumbnailAsync(sendPath, { time: 100, quality: 0.7 });
      const thumbBase64 = await FileSystem.readAsStringAsync(poster.uri, { encoding: 'base64' });
      const base64 = await FileSystem.readAsStringAsync(sendPath, { encoding: 'base64' });
      await sendBridge.call(
        'sendVideo',
        {
          roomId,
          base64,
          mimetype: 'video/mp4',
          width: width || poster.width,
          height: height || poster.height,
          durationMs,
          filename,
          thumbBase64,
          thumbMimetype: 'image/jpeg',
          thumbWidth: poster.width,
          thumbHeight: poster.height,
          replyToEventId: replyTarget?.eventId,
        },
        120000,
      );
      if (replyTarget) setReplyingTo(null);
      FileSystem.deleteAsync(poster.uri, { idempotent: true }).catch(() => {});
    } catch (e) {
      const msg = String(e);
      if (msg.includes('413')) {
        Alert.alert('Video too large', 'The server rejected this video for being too large. Try a shorter clip.');
      } else {
        Alert.alert('Could not send video', msg);
      }
    } finally {
      setSendingVideo(false);
      FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
      if (compressed) FileSystem.deleteAsync(compressed, { idempotent: true }).catch(() => {});
    }
  };

  // Base64 a recorded voice clip and send it as an encrypted m.audio via the active
  // client (native when its session is up, else the WebView). Threads onto any active
  // reply, matching text/photo sends. Deletes the local recording when done. Clips are
  // small (AAC), so there's no compression step — just an upload-cap guard for safety.
  const sendAudioFile = async ({
    uri,
    durationMs,
    mimetype,
    filename,
  }: {
    uri: string;
    durationMs: number;
    mimetype: string;
    filename: string;
  }) => {
    const replyTarget = replyingTo;
    setReplyingTo(null);
    try {
      setSendingAudio(true);
      const base64 = await FileSystem.readAsStringAsync(uri, { encoding: 'base64' });
      await sendBridge.call(
        'sendAudio',
        {
          roomId,
          base64,
          mimetype,
          durationMs,
          filename,
          replyToEventId: replyTarget?.eventId,
        },
        60000,
      );
    } catch (e) {
      setReplyingTo(replyTarget); // restore the reply indicator on failure
      Alert.alert('Could not send voice message', String(e));
    } finally {
      setSendingAudio(false);
      FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
    }
  };

  // Download the chosen GIPHY rendition to a temp file, base64 it, and hand it to
  // the WebView to encrypt + upload + send as an m.image (image/gif). We deliberately
  // skip ImageManipulator here — re-encoding would flatten the animation. expo-image
  // plays the animated gif on both ends. Downloading + encrypting (rather than
  // sending GIPHY's URL) keeps the room E2EE and leaks nothing to GIPHY.
  const sendGif = async (gif: GifItem) => {
    // Thread the GIF onto the message being replied to (if any), matching text
    // sends. Clear the indicator optimistically and restore it if the send fails.
    const replyTarget = replyingTo;
    setReplyingTo(null);
    // Optimistic echo: show the GIF instantly (expo-image renders the remote preview rendition
    // directly) while it downloads + uploads, so it appears the moment you pick it rather than
    // after the round-trip. previewUrl is the small, fast GIPHY rendition; dims match the send one.
    const echoId = addImageEcho(gif.previewUrl, gif.sendWidth, gif.sendHeight, undefined, 'image/gif');
    scrollToBottom();
    const tmp = `${FileSystem.cacheDirectory}gif-${Date.now()}.gif`;
    try {
      const dl = await FileSystem.downloadAsync(gif.sendUrl, tmp);
      if (dl.status !== 200) throw new Error(`Download failed (${dl.status})`);
      const base64 = await FileSystem.readAsStringAsync(tmp, { encoding: 'base64' });
      const res = await sendBridge.call<{ eventId?: string }>(
        'sendImage',
        {
          roomId,
          base64,
          mimetype: 'image/gif',
          width: gif.sendWidth,
          height: gif.sendHeight,
          filename: `${gif.title || 'gif'}.gif`,
          replyToEventId: replyTarget?.eventId,
        },
        60000,
      );
      confirmImageEcho(echoId, res?.eventId);
    } catch (e) {
      removeImageEcho(echoId);
      Alert.alert('Could not send GIF', String(e));
      if (replyTarget) setReplyingTo(replyTarget); // restore so it can be retried
    } finally {
      FileSystem.deleteAsync(tmp, { idempotent: true }).catch(() => {});
    }
  };

  // Delete my own board from its in-chat card: confirm, then redact the announcement (it
  // becomes a "removed" notice and drops off the Boards menu).
  const confirmDeleteBoard = (boardId: string) => {
    Alert.alert('Delete board', 'Delete this board? This can’t be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => void deleteBoard(boardId).catch(() => {}),
      },
    ]);
  };

  // Group consecutive messages from the same person: name floats once above the
  // first bubble, avatar shows once beside the last. Computed in timeline order.
  const groups = messageGroupFlags(messages);

  // A 30-min lull marks a new conversation: show a time header above the message
  // that reopens the chat (and above the earliest loaded message).
  const breaks = conversationBreaks(messages);

  // Collapse a burst of photos sent together into one album bubble (rendered by
  // its newest "anchor"; the earlier ones are folded away).
  const albums = photoGroups(messages);

  // Drop any optimistic echo whose confirmed event has now synced into the timeline, so a
  // just-sent message never renders twice (echo + real) for a frame.
  const visiblePending = reconcilePending(pending, messages);

  // Newest first for an inverted list. Optimistic echoes (image + text) sit at the live edge
  // (bottom), newest first, ahead of the real messages until their send resolves + syncs in.
  const data = [...[...visiblePending].reverse(), ...[...messages].reverse()];

  // Which messages should animate in: those appended at the tail since the last
  // render (walk back from newest until a known id), mine or theirs, while we're
  // at the live edge. Skips the initial load, history paged in at the top, and
  // bulk refreshes (capped).
  //
  // A sent message's local echo gets its id swapped for the real one on confirm
  // (replaceLocalEventId), which reads as a new tail id and would replay the
  // animation. But that swap removes the previous tail id, whereas a genuinely
  // new message leaves it in place — so if the old tail is gone, the tail was
  // replaced (a confirm), and we don't animate.
  {
    const ids = messages.map((m) => m.eventId);
    const idSet = new Set(ids);
    const prev = prevIdsRef.current;
    const prevTail = prev && prev.length ? prev[prev.length - 1] : null;
    const tailReplaced = prevTail != null && !idSet.has(prevTail);
    const entering = new Set<string>();
    if (prev && prev.length > 0 && atBottomRef.current && !tailReplaced) {
      const prevSet = new Set(prev);
      for (let i = messages.length - 1; i >= 0; i--) {
        const m = messages[i];
        if (prevSet.has(m.eventId)) break; // reached previously-known tail
        if (!m.system) entering.add(m.eventId);
      }
    }
    // A large batch is a sync/refresh, not a live message — don't animate it.
    enteringRef.current = entering.size > MAX_ENTERING ? new Set() : entering;
    prevIdsRef.current = ids;
  }

  // Read-receipt movement: a reader sits on exactly one message (their latest read),
  // so map userId → its current message and diff against last render. Any reader whose
  // receipt landed on a different message — a move or a fresh appearance — slides down.
  // The first fill of a chat (and a room switch) settles in place so load never
  // animates; after that, a receipt reaching your just-read message animates.
  {
    if (messages.length === 0) {
      receiptMovedRef.current = new Set();
    } else if (receiptRoomRef.current !== roomId) {
      receiptRoomRef.current = roomId;
      receiptMovedRef.current = new Set();
      prevReceiptPosRef.current = receiptPositions(messages);
    } else {
      const pos = receiptPositions(messages);
      receiptMovedRef.current = movedReceipts(prevReceiptPosRef.current, pos);
      prevReceiptPosRef.current = pos;
    }
  }

  const onSend = async () => {
    const body = text.trim();
    if (!body || sending) return;
    // Edit mode: commit an m.replace to the message being edited instead of sending.
    if (editing) {
      const target = editing;
      if (body === target.body.trim()) {
        cancelEdit(); // no change — just close edit mode
        return;
      }
      setText('');
      setEditing(null);
      stopTyping();
      setSending(true);
      try {
        await edit(target.eventId, body);
      } catch {
        setText(body); // restore so the edit can be retried
        setEditing(target);
      } finally {
        setSending(false);
      }
      return;
    }
    const replyId = replyingTo?.eventId;
    // Intentional @-mentions parsed from the final text (so deleting a mention drops it).
    const mentions = extractMentions(body, mentionCandidates);
    // Preview of the replied-to message so the pending bubble shows the quote up front.
    const replyPreview: ReplyPreview | undefined = replyingTo
      ? {
          eventId: replyingTo.eventId,
          sender: replyingTo.sender,
          body: replyingTo.body,
          mine: replyingTo.mine,
          ...(replyingTo.image ? { image: true } : {}),
          ...(replyingTo.video ? { video: true } : {}),
          ...(replyingTo.audio ? { audio: true } : {}),
        }
      : undefined;
    // Free the composer immediately and show the message optimistically with a pending
    // indicator; the native send runs in the background (fire-and-forget). On a slow link
    // the bubble appears instantly instead of lagging until the round-trip completes.
    setText('');
    stopTyping(); // I've sent — clear my typing state immediately
    setReplyingTo(null);
    const echo = makeTextEcho({ sender: session.userId, body, replyTo: replyPreview });
    pendingParams.current.set(echo.eventId, {
      body,
      replyToEventId: replyId,
      mentions: hasMentions(mentions) ? mentions : undefined,
    });
    setPending((cur) => [...cur, echo]);
    void runTextSend(echo.eventId);
  };

  // Bread quick reaction: fire-and-forget the default emoji as its own message.
  // Hold the quick-react button to send a bigger sticker: a normal tap is standard,
  // a hold is 'large' (the Composer times the hold).
  const onQuickReact = (size?: 'large') => void send(reaction, undefined, size).catch(() => {});
  // The live hold-to-charge tier (null when not charging), driven by the Composer and
  // rendered as a big growing preview (ChargePreview) in the chat log.
  const [chargeTier, setChargeTier] = useState<ChargeTier | null>(null);
  // The Meteor Messages shelf slides up over the chat (rather than a pushed page).
  const [meteorOpen, setMeteorOpen] = useState(false);

  // Track whether any modal overlay is showing, so the transitionEnd listener above
  // doesn't auto-focus the composer when one dismisses.
  overlayOpenRef.current =
    !!camera ||
    !!reactionPhoto ||
    !!reactionImage ||
    recorderOpen ||
    attachOpen ||
    gifOpen ||
    meteorOpen;

  return (
    <View style={styles.flex}>
      {/* Per-chat wallpaper behind everything (full-bleed, outside the safe-area
          padding so it also covers the status-bar strip). `default` renders
          nothing, so the app-root dot-grid shows through unchanged. */}
      <ChatBackground
        value={background}
        imageUri={backgroundImageUri}
        topFade={insets.top + headerH}
        bottomFade={insets.bottom + composerH}
      />
      {/* Solid chrome behind the status-bar + home-indicator insets, so the header
          and composer backgrounds run edge-to-edge and the wallpaper never shows
          through the top/bottom bars. */}
      <View style={[styles.insetCover, { top: 0, height: insets.top }]} pointerEvents="none" />
      <View style={[styles.insetCover, { bottom: 0, height: insets.bottom }]} pointerEvents="none" />
      {/* Only the TOP inset is handled here — the bottom inset is applied as a
          collapsing spacer below the composer, so it disappears when the keyboard is
          up (otherwise it floats the composer above the keyboard). */}
      <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header} onLayout={(e) => setHeaderH(e.nativeEvent.layout.height)}>
        <TouchableOpacity onPress={onBack} hitSlop={8} accessibilityRole="button" accessibilityLabel="Back">
          <Icon name="chevron-left" size={28} color={accent} />
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.title}
          onPress={() =>
            navigation.navigate('ChatDetails', {
              roomId,
              themeColor,
              background,
              avatarUrl: dmCounterpart?.avatarUrl ?? room?.roomAvatar ?? null,
            })
          }
          activeOpacity={0.6}
          accessibilityRole="button"
          accessibilityLabel="Chat details"
          testID="chat-title"
        >
          {dmCounterpart?.avatarUrl ? (
            <UserAvatar
              bridge={bridge}
              userId={dmCounterpart.userId}
              name={title}
              avatarUrl={dmCounterpart.avatarUrl}
              size={32}
            />
          ) : (
            // A group shows its own picture (falls back to a pastel + initial).
            <UserAvatar bridge={bridge} userId={roomId} name={title} avatarUrl={room?.roomAvatar} size={32} />
          )}
          <Text variant="heading" numberOfLines={1} style={styles.titleText}>
            {title}
          </Text>
        </TouchableOpacity>
        <View style={styles.headerRight}>
          {/* Meteor Message: large profile-pic bubbles for this chat's members. In dev
              it also long-presses to the crypto debug that used to live behind the wrench. */}
          <TouchableOpacity
            onPress={() => {
              // Drop the keyboard before the shelf slides up, so it never sits over it.
              composerInputRef.current?.blur();
              Keyboard.dismiss();
              setMeteorOpen(true);
            }}
            onLongPress={
              __DEV__
                ? async () => {
                    try {
                      const info = await bridge.call('cryptoDebug', { roomId });
                      Alert.alert('Crypto debug', JSON.stringify(info, null, 2));
                    } catch (e) {
                      Alert.alert('Crypto debug failed', String(e));
                    }
                  }
                : undefined
            }
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Meteor Message"
          >
            {/* Feather has no meteor; use FontAwesome5 for this one. Chat colour when
                there's a meteor to view, grey otherwise. */}
            <FontAwesome5
              name="meteor"
              size={20}
              color={hasMeteorsToView ? accent : colors.text.secondary}
              solid
            />
          </TouchableOpacity>
        </View>
      </View>

      <KeyboardAvoidingView
        style={styles.flex}
        // react-native-keyboard-controller's KAV: `padding` works on BOTH platforms
        // (RN's does nothing on Android, which relied on adjustResize — broken under
        // the app's transparent/edge-to-edge bars).
        behavior="padding"
        // 0 so the composer sits flush against the keyboard — any positive offset
        // shows as a gap between the two.
        keyboardVerticalOffset={0}
      >
        {/* While the photo tray is open, a tap on the conversation dismisses it.
            A TapGestureHandler (not an overlay) only fires on a still tap, so
            scroll gestures fall through and the log stays scrollable. */}
        <TapGestureHandler
          enabled={attachOpen || gifOpen}
          onHandlerStateChange={(e: TapGestureHandlerStateChangeEvent) => {
            if (e.nativeEvent.state === State.ACTIVE) {
              setAttachOpen(false);
              setGifOpen(false);
            }
          }}
        >
        <View style={styles.flex}>
        <FlatList
          ref={listRef}
          style={styles.flex}
          data={data}
          inverted
          // Dismiss the auto-opened keyboard as soon as the user starts scrolling. Routed
          // through keyboard-controller (not the native keyboardDismissMode) so the composer
          // animates down in sync with the keyboard — the native mode desyncs the KAV and lags.
          onScrollBeginDrag={() => KeyboardController.dismiss()}
          keyExtractor={(m) => m.eventId}
          contentContainerStyle={styles.listContent}
          renderItem={({ item, index }) => {
            // Photos in a burst fold into their album's anchor; skip the rest.
            if (albums.folded.has(item.eventId)) return null;
            const albumIds = albums.anchorGroups.get(item.eventId);
            // For an album the run flags/time-header key off the first photo, since
            // the anchor is actually the burst's last (newest) event.
            const firstId = albumIds ? albumIds[0] : item.eventId;
            // For a gradient theme, each message takes a solid shade sampled along
            // the stops by its position in the log (oldest → first stop, newest →
            // last), so a run fades through the gradient. Solid themes are flat.
            const t = data.length > 1 ? (data.length - 1 - index) / (data.length - 1) : 1;
            const bubbleColor = gradientStops ? sampleGradient(gradientStops, t) : accent;
            return (
              <>
                {item.system === 'removed' ? (
                  <RemovedBubble
                    message={item}
                    firstInRun={groups[item.eventId]?.firstInRun ?? true}
                    nameFor={nameFor}
                  />
                ) : item.system ? (
                  <SystemNotice message={item} />
                ) : (
                  <Bubble
                    message={item}
                    roomId={roomId}
                    nameFor={nameFor}
                    avatarFor={avatarFor}
                    bridge={bridge}
                    accent={accent}
                    mentionLabels={mentionLabels}
                    bubbleColor={bubbleColor}
                    firstInRun={groups[firstId]?.firstInRun ?? true}
                    lastInRun={groups[item.eventId]?.lastInRun ?? true}
                    imageGroup={albumIds}
                    onImagePress={openImageViewer}
                    onVideoPress={(id) => {
                      setExpandedVideoId(id); // pause the inline player so audio doesn't double
                      setVideoViewer(id);
                    }}
                    onFailedPress={handleFailedPress}
                    onReactionPress={(sticker) =>
                      sticker.image
                        ? setReactionImage({ url: sticker.key, eventId: item.eventId, mine: sticker.mine })
                        : setReactionsFor(item)
                    }
                    onDoubleTap={() => {
                      const first = quickReacts[0];
                      if (first) void toggleReaction(item.eventId, first).catch(() => {});
                    }}
                    onLongPress={(measure) =>
                      measure((x, y, width, height) =>
                        setActive({ message: item, frame: { x, y, width, height } }),
                      )
                    }
                    onSwipeReply={() => startReply(item)}
                    onReplyPreviewPress={scrollToMessage}
                    highlighted={highlightId === item.eventId}
                    entering={enteringRef.current.has(item.eventId)}
                    receiptMoved={receiptMovedRef.current}
                    memberIds={memberIds}
                    me={session.userId}
                    onRsvp={(eventId, keys) =>
                      keys.forEach((k) => void toggleReaction(eventId, k).catch(() => {}))
                    }
                    onAddBoardMessage={(boardId, body) =>
                      void addBoardMessage(boardId, body).catch(() => {})
                    }
                    onDeleteBoard={confirmDeleteBoard}
                  />
                )}
                {/* Time header marking the message that starts a new conversation.
                    An inverted FlatList lays each cell out with flexDirection
                    column-reverse, so the LAST child sits at the TOP of the cell —
                    render the header AFTER the message to place it above. */}
                {breaks.has(firstId) && <TimeSeparator ts={item.ts} />}
              </>
            );
          }}
          // Inverted list: end = visual top (older), start = visual bottom (newer/live edge).
          onEndReached={() => loadOlder()}
          onEndReachedThreshold={0.4}
          onStartReached={() => loadNewer()}
          onStartReachedThreshold={0.4}
          onScroll={(e) => {
            const y = e.nativeEvent.contentOffset.y;
            const bottom = isAtBottom(y);
            atBottomRef.current = bottom;
            setAtBottom(bottom);
            setShowScrollDown(showScrollToBottom(y));
          }}
          scrollEventThrottle={16}
          // Jumping to an off-screen reply target: approximate its offset, scroll
          // there, then retry once the rows around it have measured.
          onScrollToIndexFailed={(info) => {
            listRef.current?.scrollToOffset({
              offset: info.averageItemLength * info.index,
              animated: true,
            });
            setTimeout(() => {
              listRef.current?.scrollToIndex({
                index: info.index,
                viewPosition: 0.5,
                animated: true,
              });
            }, 120);
          }}
          ListEmptyComponent={
            timelineState({ itemCount: data.length, loaded }) === 'loading' ? (
              <LoadingState label="Loading messages…" flip={Platform.OS === 'ios'} />
            ) : (
              <Text
                variant="body"
                color={colors.text.tertiary}
                style={[styles.empty, Platform.OS === 'ios' && styles.emptyFlip]}
              >
                No messages yet — say hi!
              </Text>
            )
          }
          // In an inverted list the footer sits at the visual top (oldest end).
          ListFooterComponent={
            loadingOlder ? (
              <ActivityIndicator style={styles.older} color={colors.text.tertiary} />
            ) : !canBack && messages.length > 0 ? (
              <Text variant="meta" color={colors.text.tertiary} style={styles.older}>
                Start of conversation
              </Text>
            ) : null
          }
        />
        <ScrollToBottomButton visible={showScrollDown} accent={accent} onPress={scrollToBottom} />
        {unreadJump && (
          <JumpToUnreadButton count={unreadJump.count} accent={accent} onPress={jumpToUnread} />
        )}
        {jumpTarget && <JumpToMessageButton accent={accent} onPress={jumpToMessage} />}
        <ChargePreview emoji={reaction} tier={chargeTier} />
        </View>
        </TapGestureHandler>

        {typingUsers.length > 0 && (
          <TypingIndicator bridge={bridge} users={typingUsers} accent={accent} />
        )}

        {/* The composer, plus a solid chrome backdrop that fills the whole keyboard
            area behind it while it's up. The iOS keyboard is translucent, so without
            this it tints itself with whatever's behind (the photo wallpaper) and its
            rounded top corners show the wallpaper; the backdrop gives it a uniform
            dark base + a clean seam. Sized to the measured keyboard height. */}
        <View onLayout={(e) => setComposerH(e.nativeEvent.layout.height)}>
        <Composer
          value={text}
          onChangeText={(t) => {
            setText(t);
            notifyTyping(t.trim().length > 0);
          }}
          onSend={onSend}
          onQuickReact={onQuickReact}
          reactionEmoji={reaction}
          accent={accent}
          sending={sending}
          onImagePress={togglePhotoTray}
          onCameraPress={openCamera}
          onGifPress={toggleGifTray}
          onAudioPress={openAudioRecorder}
          onChargeChange={setChargeTier}
          onInputFocus={() => {
            setAttachOpen(false);
            setGifOpen(false);
          }}
          replyingTo={replyingTo}
          replyName={replyingTo ? nameFor(replyingTo.sender) : ''}
          onCancelReply={() => setReplyingTo(null)}
          editing={!!editing}
          onCancelEdit={cancelEdit}
          inputRef={composerInputRef}
          disabled={camera !== null || reactionPhoto !== null}
          mentionCandidates={mentionCandidates}
          bridge={bridge}
          roomId={roomId}
        />
        {keyboardShown && kbHeight > 0 && (
          <View
            style={[styles.keyboardBackdrop, { bottom: -kbHeight, height: kbHeight }]}
            pointerEvents="none"
          />
        )}
        </View>

        <PhotoTray
          visible={attachOpen}
          initialHeight={kbHeight}
          accent={accent}
          onClose={() => setAttachOpen(false)}
          onSend={sendMedia}
          onEdit={editPickedPhoto}
        />

        <GifTray
          visible={gifOpen}
          initialHeight={kbHeight}
          accent={accent}
          onClose={() => setGifOpen(false)}
          onSelect={sendGif}
        />

        {/* Home-indicator inset, applied only when the keyboard is down so the
            composer never floats above an open keyboard. */}
        <View style={{ height: keyboardShown ? 0 : insets.bottom }} />
      </KeyboardAvoidingView>

      {viewer && (
        <ImageViewer
          roomId={roomId}
          eventIds={viewer.eventIds}
          initialIndex={viewer.index}
          onSave={(id) => saveImagesToLibrary([id])}
          onEdit={(id) => {
            setViewer(null); // close the viewer, then open the editor on that image
            void editSentImage(id);
          }}
          onClose={() => setViewer(null)}
        />
      )}

      {videoViewer && (
        <VideoPlayer
          roomId={roomId}
          eventId={videoViewer}
          onClose={() => {
            setVideoViewer(null);
            setExpandedVideoId(null);
          }}
        />
      )}

      {sendingVideo && (
        <View style={styles.videoSending} pointerEvents="none">
          <View style={styles.videoSendingCard}>
            <ActivityIndicator color={colors.text.primary} />
            <Text variant="body" color={colors.text.primary}>
              Preparing video…
            </Text>
          </View>
        </View>
      )}

      {sendingAudio && (
        <View style={styles.videoSending} pointerEvents="none">
          <View style={styles.videoSendingCard}>
            <ActivityIndicator color={colors.text.primary} />
            <Text variant="body" color={colors.text.primary}>
              Sending voice message…
            </Text>
          </View>
        </View>
      )}

      {active && (
        <MessageActionsOverlay
          message={active.message}
          roomId={roomId}
          frame={active.frame}
          accent={accent}
          quickReactions={quickReacts}
          onReact={reactActive}
          onReactImage={onReactWithPhoto}
          onMore={openPicker}
          onEdit={openReactionsEditor}
          onCopy={copyActive}
          onReply={() => startReply(active.message)}
          onBump={bumpActive}
          onRemove={removeActive}
          onEditMessage={() => startEdit(active.message)}
          canEdit={canEditMessage(active.message, Date.now())}
          onEditImage={
            active.message.image ? () => void editSentImage(active.message.eventId) : undefined
          }
          onSaveAll={
            albums.anchorGroups.has(active.message.eventId)
              ? () => void saveAllInAlbum(albums.anchorGroups.get(active.message.eventId)!)
              : undefined
          }
          onClose={closeActions}
        />
      )}

      <QuickReactionsEditor
        visible={editingReacts}
        reactions={quickReacts}
        accent={accent}
        onSave={setQuickReacts}
        onClose={() => setEditingReacts(false)}
      />

      <EmojiPickerModal
        visible={pickerFor !== null}
        accent={accent}
        selected={
          messages
            .find((m) => m.eventId === pickerFor)
            ?.reactions?.filter((r) => r.mine)
            .map((r) => r.key) ?? []
        }
        onPick={(emoji) => {
          if (pickerFor) void toggleReaction(pickerFor, emoji).catch(() => {});
        }}
        onClose={() => setPickerFor(null)}
      />


      {reactionsFor &&
        (() => {
          // Track the live message so counts update while the sheet is open; if it
          // lost all its reactions (e.g. everyone un-reacted), close.
          const live = messages.find((m) => m.eventId === reactionsFor.eventId);
          if (!live?.reactions?.length) return null;
          return (
            <ReactionsSheet
              message={live}
              nameFor={nameFor}
              avatarFor={(userId) => members.find((mm) => mm.userId === userId)?.avatarUrl ?? null}
              bridge={bridge}
              accent={accent}
              onClose={() => setReactionsFor(null)}
            />
          );
        })()}

      {reactionPhoto && (
        <ReactionPhotoConfirm
          uri={reactionPhoto.uri}
          accent={accent}
          onRetake={retakeReactionPhoto}
          onSend={confirmReactionPhoto}
          onCancel={cancelReactionPhoto}
        />
      )}

      {reactionImage && (
        <ReactionImageViewer
          roomId={roomId}
          url={reactionImage.url}
          canRemove={reactionImage.mine}
          onRemove={() => {
            // Removing my image reaction is the same redaction path as toggling an
            // emoji reaction off — key is the mxc url.
            void toggleReaction(reactionImage.eventId, reactionImage.url).catch(() => {});
            setReactionImage(null);
          }}
          onClose={() => setReactionImage(null)}
        />
      )}

      {camera && (
        <CameraCapture
          visible
          circle={camera.mode === 'reaction'}
          initialFacing={camera.mode === 'reaction' ? 'front' : 'back'}
          accent={accent}
          onCapture={onCameraCapture}
          onCaptureVideo={onCameraCaptureVideo}
          onClose={() => setCamera(null)}
        />
      )}

      {recorderOpen && (
        <AudioRecorder
          visible
          accent={accent}
          onSend={onRecordedAudio}
          onClose={() => setRecorderOpen(false)}
        />
      )}

      {meteorOpen && <MeteorShelf roomId={roomId} onClose={() => setMeteorOpen(false)} />}
      </SafeAreaView>

      {/* Full-screen photo editor overlay — a sibling of SafeAreaView (not a RN Modal),
          so the crypto WebView stays foreground and can send the edited image. */}
      {editorUri && (
        <ImageEditor
          uri={editorUri}
          accent={accent}
          onCancel={() => setEditorUri(null)}
          onSend={async (out) => {
            // Close the editor FIRST so its big bitmap/canvas frees, then give the crypto
            // WebView a moment to settle (if iOS reclaimed it under the editor's memory it
            // reloads now) and wait until it's ready — so the memory-heavy encrypted send
            // doesn't fire into a closing IndexedDB. One attempt: retrying only spawns
            // duplicate failed echoes.
            setEditorUri(null);
            await new Promise((r) => setTimeout(r, 350));
            await bridge.waitUntilReady();
            const d = await imageDims(out);
            const echoId = addImageEcho(out, d.width, d.height);
            try {
              await sendPhotoFromUri({ uri: out, filename: 'edited.jpg' });
            } catch (e) {
              Alert.alert('Could not send photo', String(e));
            } finally {
              removeImageEcho(echoId);
            }
          }}
        />
      )}
    </View>
  );
}

// Floating "jump to latest" button that fades in from the bottom edge once the
// user has scrolled up a fair way. Stays mounted so the fade runs both ways;
// pointer events are off while hidden so it never blocks the timeline.
function ScrollToBottomButton({
  visible,
  accent,
  onPress,
}: {
  visible: boolean;
  accent: string;
  onPress: () => void;
}) {
  const anim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(anim, {
      toValue: visible ? 1 : 0,
      duration: 180,
      useNativeDriver: true,
    }).start();
  }, [visible, anim]);
  return (
    <Animated.View
      // Full-width wrapper (centres the button); box-none so only the button
      // itself takes taps, never the empty strip either side of it.
      pointerEvents={visible ? 'box-none' : 'none'}
      style={[
        styles.scrollDown,
        {
          opacity: anim,
          transform: [
            { translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) },
            { scale: anim.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1] }) },
          ],
        },
      ]}
    >
      <TouchableOpacity
        onPress={onPress}
        style={styles.scrollDownBtn}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel="Scroll to latest messages"
        testID="scroll-to-bottom"
      >
        <Icon name="chevron-down" size={28} color={accent} />
      </TouchableOpacity>
    </Animated.View>
  );
}

// Pill pinned to the top of the timeline that offers to jump up to where the
// user left off when they open a chat with many unread messages. Springs in on
// mount; the parent unmounts it once tapped (or when the user has caught up).
// The wrapper is box-none so only the pill itself intercepts taps.
function JumpToUnreadButton({
  count,
  accent,
  onPress,
}: {
  count: number;
  accent: string;
  onPress: () => void;
}) {
  const anim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.spring(anim, { toValue: 1, useNativeDriver: true, friction: 7, tension: 120 }).start();
  }, [anim]);
  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        styles.unreadJump,
        {
          opacity: anim,
          transform: [{ translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [-12, 0] }) }],
        },
      ]}
    >
      <TouchableOpacity
        onPress={onPress}
        style={[styles.unreadJumpBtn, { backgroundColor: accent }]}
        activeOpacity={0.85}
        accessibilityRole="button"
        accessibilityLabel={`Jump to ${count} unread messages`}
        testID="jump-to-unread"
      >
        <Icon name="arrow-up" size={18} color={colors.text.onAccent} />
        <Text variant="label" color={colors.text.onAccent}>
          {count} unread
        </Text>
      </TouchableOpacity>
    </Animated.View>
  );
}

// Shown after a search jump: the window is centred on the target, so a tap scrolls
// the (settled, measured) list right to it — reliable where an auto-scroll wasn't.
function JumpToMessageButton({ accent, onPress }: { accent: string; onPress: () => void }) {
  const anim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.spring(anim, { toValue: 1, useNativeDriver: true, friction: 7, tension: 120 }).start();
  }, [anim]);
  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        styles.unreadJump,
        {
          opacity: anim,
          transform: [{ translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [-12, 0] }) }],
        },
      ]}
    >
      <TouchableOpacity
        onPress={onPress}
        style={[styles.unreadJumpBtn, { backgroundColor: accent }]}
        activeOpacity={0.85}
        accessibilityRole="button"
        accessibilityLabel="Jump to the message"
        testID="jump-to-message"
      >
        <Icon name="arrow-up" size={18} color={colors.text.onAccent} />
        <Text variant="label" color={colors.text.onAccent}>
          Jump to message
        </Text>
      </TouchableOpacity>
    </Animated.View>
  );
}

// Hold-to-charge preview: a big emoji that grows in the chat log (not under the
// finger, where it'd be hidden) while the quick-react button is held. It pops in at
// standard, then shakes and expands to 'large' — mirroring the size that will be
// sent. Fades out on release.
// Render the preview at the LARGEST size the sticker can be sent at, then transform-scale
// DOWN to the standard tier. Scaling a bitmap emoji UP (what we used to do for 'large')
// blurs it — badly on Android; scaling down stays crisp. `large` is 1:1 (native, sharp).
const CHARGE_STANDARD_FONT = 72;
const CHARGE_BASE_FONT = EMOJI_STICKER_LARGE_PX;
const CHARGE_SCALE: Record<ChargeTier, number> = {
  standard: CHARGE_STANDARD_FONT / CHARGE_BASE_FONT,
  large: 1,
};

function chargeShake(v: Animated.Value): Animated.CompositeAnimation {
  const step = (toValue: number) => Animated.timing(v, { toValue, duration: 45, useNativeDriver: true });
  return Animated.sequence([step(1), step(-1), step(1), step(-1), step(0)]);
}

function ChargePreview({ emoji, tier }: { emoji: string; tier: ChargeTier | null }) {
  const opacity = useRef(new Animated.Value(0)).current;
  const scale = useRef(new Animated.Value(CHARGE_SCALE.standard)).current;
  const shake = useRef(new Animated.Value(0)).current;
  const prevTier = useRef<ChargeTier | null>(null);

  useEffect(() => {
    if (tier === null) {
      // Released: fade out where it is, then reset for next time.
      Animated.timing(opacity, { toValue: 0, duration: 150, useNativeDriver: true }).start(() => {
        scale.setValue(CHARGE_SCALE.standard);
      });
      prevTier.current = null;
      return;
    }
    const prev = prevTier.current;
    prevTier.current = tier;
    if (prev === null) {
      // First appearance: pop in at standard size.
      scale.setValue(CHARGE_SCALE.standard * 0.6);
      opacity.setValue(0);
      Animated.parallel([
        Animated.timing(opacity, { toValue: 1, duration: 120, useNativeDriver: true }),
        Animated.spring(scale, { toValue: CHARGE_SCALE.standard, useNativeDriver: true, friction: 6, tension: 140 }),
      ]).start();
      return;
    }
    // Stepping up a tier: shake to build energy, then expand to the new size.
    Animated.sequence([
      chargeShake(shake),
      Animated.spring(scale, { toValue: CHARGE_SCALE[tier], useNativeDriver: true, friction: 5, tension: 160 }),
    ]).start();
  }, [tier, opacity, scale, shake]);

  const rotate = shake.interpolate({ inputRange: [-1, 1], outputRange: ['-12deg', '12deg'] });

  return (
    <Animated.View style={styles.chargePreview} pointerEvents="none">
      <Animated.Text
        style={[styles.chargePreviewEmoji, { opacity, transform: [{ scale }, { rotate }] }]}
      >
        {emoji}
      </Animated.Text>
    </Animated.View>
  );
}

// A centered, muted timeline notice: a group rename or a member add/remove.
// Centered time header marking where a new conversation began (a 30-min+ lull).
// Reuses the tap-to-show formatter, so it reads "3:45 PM" today, "Jan 1, 3:45 PM"
// on an earlier day.
function TimeSeparator({ ts }: { ts: number }) {
  return (
    <View style={styles.timeSeparator}>
      <Text variant="meta" color={colors.text.tertiary} style={styles.timeSeparatorText}>
        {formatMessageTime(ts)}
      </Text>
    </View>
  );
}

function SystemNotice({ message }: { message: Message }) {
  const text =
    message.system === 'utd'
      ? utdPlaceholderText(message.utdReason)
      : message.system === 'rename'
      ? renameNoticeText(message.mine, message.sender, message.body)
      : message.system === 'avatar'
      ? avatarNoticeText(message.mine, message.sender)
      : message.system === 'theme'
        ? themeNoticeText(message.mine, message.sender)
        : message.system === 'background'
        ? backgroundNoticeText(message.mine, message.sender)
        : message.system === 'quickReaction'
        ? quickReactionNoticeText(message.mine, message.sender, message.body)
        : message.system === 'meteor'
        ? meteorNoticeText(message.mine, message.sender)
        : message.system === 'meteor-replaced'
        ? meteorNoticeText(message.mine, message.sender, 'replaced')
        : message.system === 'meteor-removed'
        ? meteorNoticeText(message.mine, message.sender, 'removed')
        : message.system === 'rsvp'
        ? rsvpNoticeText(message.mine, message.sender, message.rsvp ?? 'going', message.body)
        : message.system === 'subgroup-created'
        ? subgroupCreatedNoticeText(message.mine, message.sender, message.body)
        : message.system === 'subgroup-joined'
        ? subgroupJoinedNoticeText(message.mine, message.sender, message.body, {
            targetId: message.target,
            targetMine: message.targetMine,
            count: message.count,
          })
        : message.system === 'nickname'
          ? nicknameNoticeText(
              message.mine,
              message.sender,
              message.target ?? '',
              !!message.targetMine,
              message.body,
            )
          : message.system === 'member-left'
          ? memberLeftNoticeText(message.mine, message.sender)
          : memberNoticeText(
              message.system === 'member-added' ? 'added' : 'removed',
              message.mine,
              message.sender,
              message.target ?? '',
              !!message.targetMine,
            );
  return (
    <View style={styles.notice}>
      <Text variant="meta" color={colors.text.tertiary} style={styles.noticeText}>
        {text}
      </Text>
    </View>
  );
}

// A redacted message: a muted "tombstone" bubble kept on the original author's
// side (so it stays where the message was), captioned with who removed it. It's
// inert — no reactions, replies, or long-press — since there's nothing left to act on.
function RemovedBubble({
  message,
  firstInRun = true,
  nameFor,
}: {
  message: Message;
  firstInRun?: boolean;
  nameFor: (userId: string) => string;
}) {
  const theirs = !message.mine;
  // The removed-notice event carries the redactor as `sender`/`mine` (set in the Rust
  // core), like every other system notice — NOT target/targetMine (those are only set
  // for member notices). Reading the wrong fields left the name blank ("removed by ").
  const text = removedNoticeText(!!message.mine, nameFor(message.sender ?? ''));
  return (
    <View style={styles.bubbleWrap}>
      <View
        style={[styles.bubbleRow, message.mine ? styles.rowMine : styles.rowTheirs, firstInRun && styles.rowRunStart]}
      >
        <View style={styles.bubbleCol}>
          <View style={styles.bubbleLine}>
            {/* Empty avatar gutter so the tombstone lines up with the sender's other bubbles. */}
            {theirs && <View style={styles.avatarSlot} />}
            <View style={[styles.bubble, styles.removedBubble]}>
              <Icon name="slash" size={13} color={colors.text.tertiary} />
              <Text variant="body" color={colors.text.tertiary} style={styles.removedText}>
                {text}
              </Text>
            </View>
          </View>
        </View>
      </View>
    </View>
  );
}

// Small circular avatar for a sender: their initial on a deterministic pastel,
// so each person reads as a stable colour (we don't sync others' emoji avatars).
function SenderAvatar({
  name,
  userId,
  avatarUrl,
  bridge,
}: {
  name: string;
  userId: string;
  avatarUrl?: string | null;
  bridge?: MatrixBridge;
}) {
  // With a bridge we can resolve profile photos; UserAvatar falls back to the same
  // pastel + initial otherwise. The bare pastel path keeps lightweight/test renders working.
  if (bridge) {
    return <UserAvatar bridge={bridge} userId={userId} name={name} avatarUrl={avatarUrl} size={28} />;
  }
  return (
    <View style={[styles.senderAvatar, { backgroundColor: pastelForKey(userId) }]}>
      <Text style={styles.senderAvatarInitial}>{(name || '?').charAt(0).toUpperCase()}</Text>
    </View>
  );
}

// The sent-time under a bubble, revealed/dismissed on tap with a fade + collapse
// rather than popping in. Its height animates between 0 and the label's height so
// the surrounding layout eases open and closed, and the label slides up slightly
// as it goes. We first render the label once off-layout (absolute + invisible) to
// measure its height, then switch to the animated collapser — measuring inside the
// zero-height clipped container itself reports 0, so it has to happen unclipped.
function TimeLabel({ visible, mine, ts }: { visible: boolean; mine: boolean; ts: number }) {
  const anim = useRef(new Animated.Value(0)).current;
  const [height, setHeight] = useState<number | null>(null);
  useEffect(() => {
    if (height == null) return; // wait until we know the target height
    Animated.timing(anim, {
      toValue: visible ? 1 : 0,
      duration: 180,
      useNativeDriver: false,
    }).start();
  }, [visible, height, anim]);

  const label = (
    <Text variant="meta" color={colors.text.tertiary} style={mine ? styles.timeMine : styles.timeTheirs}>
      {formatMessageTime(ts)}
    </Text>
  );

  // Hidden measuring pass: absolute so it reserves no space, invisible so it never
  // flashes. Runs once, then we swap to the real animated view.
  if (height == null) {
    return (
      <View
        style={styles.timeMeasure}
        pointerEvents="none"
        onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
      >
        {label}
      </View>
    );
  }

  return (
    <Animated.View
      pointerEvents="none"
      style={{
        height: anim.interpolate({ inputRange: [0, 1], outputRange: [0, height] }),
        opacity: anim,
        overflow: 'hidden',
      }}
    >
      <Animated.View
        style={{ transform: [{ translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [-6, 0] }) }] }}
      >
        {label}
      </Animated.View>
    </Animated.View>
  );
}

// Above this many freshly-appended messages in one update, treat it as a bulk
// sync/refresh and skip the entrance animation (a live message arrives one, or a
// few, at a time).
const MAX_ENTERING = 6;

// Swipe-to-reply thresholds: how far the bubble slides at most, and how far a
// release must travel to fire the reply.
const SWIPE_MAX = 72;
const SWIPE_TRIGGER = 56;

// Wraps a message row so dragging it sideways starts a reply — right for
// incoming messages, left for my own (toward the screen centre either way). A
// reply arrow fades in from the dragged edge; releasing past SWIPE_TRIGGER
// fires onReply. Horizontal-only activation keeps vertical scrolls and taps free.
function SwipeToReply({
  mine,
  accent,
  onReply,
  children,
}: {
  mine: boolean;
  accent: string;
  onReply: () => void;
  children: React.ReactNode;
}) {
  const dragX = useRef(new Animated.Value(0)).current;
  const onGesture = Animated.event([{ nativeEvent: { translationX: dragX } }], {
    useNativeDriver: false,
  });
  const onStateChange = (e: PanGestureHandlerStateChangeEvent) => {
    const { state, translationX } = e.nativeEvent;
    if (state === State.END || state === State.CANCELLED || state === State.FAILED) {
      const past = mine ? translationX <= -SWIPE_TRIGGER : translationX >= SWIPE_TRIGGER;
      if (past && state === State.END) onReply();
      Animated.spring(dragX, {
        toValue: 0,
        useNativeDriver: false,
        friction: 7,
        tension: 120,
      }).start();
    }
  };
  // Clamp the visible slide to the inward direction, capped at SWIPE_MAX; the
  // arrow tracks progress toward the trigger.
  const translateX = mine
    ? dragX.interpolate({ inputRange: [-SWIPE_MAX, 0], outputRange: [-SWIPE_MAX, 0], extrapolate: 'clamp' })
    : dragX.interpolate({ inputRange: [0, SWIPE_MAX], outputRange: [0, SWIPE_MAX], extrapolate: 'clamp' });
  const arrowProgress = mine
    ? dragX.interpolate({ inputRange: [-SWIPE_TRIGGER, 0], outputRange: [1, 0], extrapolate: 'clamp' })
    : dragX.interpolate({ inputRange: [0, SWIPE_TRIGGER], outputRange: [0, 1], extrapolate: 'clamp' });
  return (
    <PanGestureHandler
      activeOffsetX={[-12, 12]}
      onGestureEvent={onGesture}
      onHandlerStateChange={onStateChange}
    >
      <Animated.View style={styles.swipeWrap}>
        <Animated.View
          style={[
            styles.swipeArrow,
            mine ? styles.swipeArrowRight : styles.swipeArrowLeft,
            { opacity: arrowProgress, transform: [{ scale: arrowProgress }] },
          ]}
          pointerEvents="none"
        >
          <Icon name="corner-up-left" size={18} color={accent} />
        </Animated.View>
        <Animated.View style={{ transform: [{ translateX }] }}>{children}</Animated.View>
      </Animated.View>
    </PanGestureHandler>
  );
}

// The quoted preview above a reply bubble: a small "X replied to Y" status line
// then a tappable card (accent bar + sender + snippet) that jumps to the original.
// A small thumbnail of the replied-to media, resolved by its event id. Photos + GIFs
// (both m.image) use the image path; videos show their poster with a play chip. Renders
// nothing for text/audio replies. Shared by the inline quote and the composer reply bar.
function ReplyThumb({
  roomId,
  eventId,
  image,
  video,
  maxEdge = 140,
}: {
  roomId: string;
  eventId: string;
  image?: boolean;
  video?: boolean;
  maxEdge?: number;
}) {
  // Each hook no-ops on a null id, so only the applicable media is fetched; results are
  // cached module-wide, shared with the message's own bubble if it's on screen.
  const imageUri = useMedia(roomId, image ? eventId : null);
  const posterUri = useThumbnail(roomId, video ? eventId : null);
  // Natural dims (measured on load) so the preview keeps the media's aspect within the box,
  // rather than cropping to a square.
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  if (!image && !video) return null;
  const uri = image ? imageUri : posterUri;
  const { width: w, height: h } = dims
    ? thumbSize(dims.w, dims.h, maxEdge, maxEdge)
    : { width: maxEdge, height: maxEdge };
  return (
    // Dimmed + framed so it reads as a quoted reply, not a fresh media bubble.
    <View style={[styles.replyThumb, { width: w, height: h }]}>
      {uri ? (
        <Image
          source={{ uri }}
          style={{ width: w, height: h, opacity: 0.6 }}
          contentFit="cover"
          onLoad={(e: { source?: { width?: number; height?: number } }) => {
            const s = e?.source;
            if (s?.width && s?.height) setDims({ w: s.width!, h: s.height! });
          }}
        />
      ) : null}
      {video ? (
        <View style={styles.replyThumbPlay}>
          <Icon name="play" size={18} color={colors.text.primary} filled />
        </View>
      ) : null}
    </View>
  );
}

function ReplyContext({
  reply,
  roomId,
  replierMine,
  replierName,
  targetName,
  mine,
  accent,
  onPress,
}: {
  reply: ReplyPreview;
  roomId: string;
  replierMine: boolean;
  replierName: string;
  targetName: string;
  mine: boolean;
  accent: string;
  onPress: () => void;
}) {
  const status = replyStatusText(replierMine, replierName, reply.mine, targetName);
  return (
    <View
      testID="reply-context"
      style={[styles.replyContext, mine ? styles.replyContextMine : styles.replyContextTheirs]}
    >
      <View style={styles.replyStatusRow}>
        <Icon name="corner-up-left" size={11} color={colors.text.tertiary} />
        <Text variant="meta" color={colors.text.tertiary} numberOfLines={1} style={styles.replyStatusText}>
          {status}
        </Text>
      </View>
      {reply.image || reply.video ? (
        // Media reply: the thumbnail alone is the preview (the status row above already
        // says who) — no "Photo"/"Video" label.
        <TouchableOpacity
          onPress={onPress}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel="Go to replied message"
        >
          <ReplyThumb
            roomId={roomId}
            eventId={reply.eventId}
            image={reply.image}
            video={reply.video}
          />
        </TouchableOpacity>
      ) : (
        <TouchableOpacity
          onPress={onPress}
          activeOpacity={0.7}
          style={[styles.replyQuote, mine ? styles.replyQuoteMine : styles.replyQuoteTheirs]}
          accessibilityRole="button"
          accessibilityLabel="Go to replied message"
        >
          <Text variant="meta" color={accent} numberOfLines={1} style={styles.replyQuoteName}>
            {reply.mine ? 'You' : targetName}
          </Text>
          <Text variant="meta" color={colors.text.secondary} numberOfLines={1}>
            {replyPreviewBody(reply)}
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

// The little status line above a bumped message: "X bumped Y's message". Sits on
// the message's side, mirroring the reply status row's understated style.
function BumpContext({
  bumperMine,
  bumperName,
  originalMine,
  originalName,
  bumpedOwnMessage,
  mine,
}: {
  bumperMine: boolean;
  bumperName: string;
  originalMine: boolean;
  originalName: string;
  bumpedOwnMessage: boolean;
  mine: boolean;
}) {
  const text = bumpCaption({ bumperMine, bumperName, originalMine, originalName, bumpedOwnMessage });
  return (
    <View
      style={[styles.replyContext, mine ? styles.replyContextMine : styles.replyContextTheirs]}
    >
      <View style={styles.replyStatusRow}>
        <Icon name="chevrons-up" size={11} color={colors.text.tertiary} />
        <Text variant="meta" color={colors.text.tertiary} numberOfLines={1} style={styles.replyStatusText}>
          {text}
        </Text>
      </View>
    </View>
  );
}

// The near-square radius used on the flattened seams between stacked same-sender
// bubbles (vs. radius.md on a run's outer top/bottom corners).
const GROUP_SEAM_RADIUS = 4;

export function Bubble({
  message,
  roomId,
  nameFor,
  avatarFor,
  bridge,
  accent = DEFAULT_CHAT_THEME,
  bubbleColor,
  firstInRun = true,
  lastInRun = true,
  imageGroup,
  onImagePress,
  onVideoPress,
  onFailedPress,
  onReactionPress,
  onDoubleTap,
  onLongPress,
  onSwipeReply,
  onReplyPreviewPress,
  highlighted = false,
  entering = false,
  receiptMoved,
  mentionLabels = [],
  memberIds = [],
  me = '',
  onRsvp,
  onAddBoardMessage,
  onDeleteBoard,
}: {
  message: Message;
  roomId: string;
  nameFor: (userId: string) => string;
  // @-mention labels known in this room, so "@Label" runs in the body render bold.
  mentionLabels?: string[];
  // Resolves a sender's profile-avatar mxc (or null) so their photo shows beside
  // their bubble. Optional so lightweight Bubble usages (tests) can omit it.
  avatarFor?: (userId: string) => string | null;
  bridge?: MatrixBridge;
  accent?: string;
  // The solid fill for my own bubble. For a gradient theme this is the shade
  // sampled for this message's position; for a solid theme it equals `accent`.
  // Defaults to `accent` so lightweight usages (tests) can omit it.
  bubbleColor?: string;
  firstInRun?: boolean;
  lastInRun?: boolean;
  // When set (≥2 ids), this bubble is a photo album — render all of them as a grid.
  imageGroup?: string[];
  // Tapping an image bubble opens the full-screen viewer at that image.
  onImagePress: (eventId: string) => void;
  // Tapping a video bubble opens the full-screen player for that video.
  onVideoPress: (eventId: string) => void;
  onFailedPress: (eventId: string) => void;
  // Tapping a reaction sticker: an image reaction (`image`) opens the cutout
  // photo; an emoji reaction opens the who-reacted sheet. `mine` gates removal.
  onReactionPress: (sticker: { key: string; image: boolean; mine: boolean }) => void;
  // Double-tapping the bubble reacts with the first quick-react emoji.
  onDoubleTap: () => void;
  // Called on long press with a `measure` fn that reports the bubble's window
  // frame, so the parent can float it back over the blurred actions overlay.
  onLongPress: (
    measure: (cb: (x: number, y: number, width: number, height: number) => void) => void,
  ) => void;
  // Dragging the bubble sideways past a threshold starts a reply to it.
  onSwipeReply: () => void;
  // Tapping this message's quoted reply preview jumps to the original.
  onReplyPreviewPress: (eventId: string) => void;
  // Briefly tinted after being jumped to from a reply preview.
  highlighted?: boolean;
  // Newly arrived at the live edge: fade + rise in on mount instead of popping.
  entering?: boolean;
  // `${eventId}:${userId}` keys whose read-receipt just advanced to this message —
  // those avatars slide down into place. Computed once per move by the list.
  receiptMoved?: Set<string>;
  // For an event bubble: the room's members (to work out who hasn't RSVP'd), my id, and a
  // handler that toggles the given RSVP reaction keys on the event.
  memberIds?: string[];
  me?: string;
  onRsvp?: (eventId: string, keys: string[]) => void;
  // For a board bubble: post a message onto it (shown under the card).
  onAddBoardMessage?: (boardId: string, body: string) => void;
  // For my own board bubble: delete it (redacts the announcement).
  onDeleteBoard?: (boardId: string) => void;
}) {
  const sender = nameFor(message.sender ?? '');
  const theirs = !message.mine;
  // My bubble's fill (gradient shade or solid accent) and a label colour picked to
  // stay legible on it — dark text on light pastels, white on dark accents.
  const mineFill = bubbleColor ?? accent;
  const mineTextColor = readableTextOn(mineFill);
  // Grouped-bubble corners: a run of same-sender bubbles reads as one block. Only the
  // corners on the ALIGNED edge — the side the bubbles line up on (the profile-pic side
  // for received, the screen edge for mine) — flatten between stacked messages; the
  // outer, ragged-width edge always stays rounded, so a short bubble stacked against a
  // wider one never gets an orphaned square corner floating mid-row.
  const R = radius.md;
  const topAligned = firstInRun ? R : GROUP_SEAM_RADIUS;
  const bottomAligned = lastInRun ? R : GROUP_SEAM_RADIUS;
  const bubbleCorners = message.mine
    ? {
        borderTopLeftRadius: R,
        borderTopRightRadius: topAligned,
        borderBottomLeftRadius: R,
        borderBottomRightRadius: bottomAligned,
      }
    : {
        borderTopLeftRadius: topAligned,
        borderTopRightRadius: R,
        borderBottomLeftRadius: bottomAligned,
        borderBottomRightRadius: R,
      };
  // An emoji-only message renders large and bare (no bubble), like a sticker.
  const emojiOnly = isEmojiOnly(message.body);
  // A URL in a plain text message gets a rich preview card beneath the bubble (auto-
  // fetched, client-side). Skipped for media/emoji/system messages.
  const previewUrl = useMemo(
    () =>
      !message.image && !message.video && !message.audio && !emojiOnly && !message.system
        ? extractFirstUrl(message.body ?? '')
        : null,
    [message.image, message.video, message.audio, message.system, message.body, emojiOnly],
  );
  // When the message is nothing but that link, show only the preview card (no raw-URL
  // bubble). The card becomes the bubble; the row still owns tap (open) + long-press.
  const linkOnly = previewUrl != null && isOnlyUrl(message.body ?? '');
  const bubbleRef = useRef<React.ElementRef<typeof TouchableOpacity>>(null);
  const measure = (cb: (x: number, y: number, width: number, height: number) => void) =>
    bubbleRef.current?.measureInWindow(cb);

  // A single tap toggles the sent-time under the bubble; a double-tap reacts. We
  // hold the single tap for the double-tap window rather than acting immediately,
  // so a double-tap never flashes the time (which would shift the layout mid-tap
  // as it appears). A second tap inside the window cancels the pending toggle and
  // reacts instead. One timer serves both the text and image paths — a bubble is
  // only ever one or the other.
  const [showTime, setShowTime] = useState(false);
  const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (tapTimer.current != null) clearTimeout(tapTimer.current);
    },
    [],
  );
  const handlePress = () => {
    if (tapTimer.current != null) {
      clearTimeout(tapTimer.current);
      tapTimer.current = null;
      onDoubleTap();
      return;
    }
    tapTimer.current = setTimeout(() => {
      tapTimer.current = null;
      setShowTime((v) => !v);
    }, DOUBLE_TAP_MS);
  };
  // Images work the same way; the single tap opens the viewer (the album reacts
  // as one — its anchor event) instead of toggling the time.
  const tapImage = (eventId: string) => {
    if (tapTimer.current != null) {
      clearTimeout(tapTimer.current);
      tapTimer.current = null;
      onDoubleTap();
      return;
    }
    tapTimer.current = setTimeout(() => {
      tapTimer.current = null;
      onImagePress(eventId);
    }, DOUBLE_TAP_MS);
  };
  // Videos tap the same way — single tap opens the player, double tap reacts.
  const tapVideo = (eventId: string) => {
    if (tapTimer.current != null) {
      clearTimeout(tapTimer.current);
      tapTimer.current = null;
      onDoubleTap();
      return;
    }
    tapTimer.current = setTimeout(() => {
      tapTimer.current = null;
      onVideoPress(eventId);
    }, DOUBLE_TAP_MS);
  };
  // Files tap the same way — single tap resolves + opens the OS view/download sheet, double
  // tap reacts. Handled here (not inside FileBubble) because the outer bubble TouchableOpacity
  // would otherwise swallow an inner Pressable's tap.
  const [fileBusy, setFileBusy] = useState(false);
  const openFile = async () => {
    const f = message.file;
    if (!f || !bridge || fileBusy) return;
    setFileBusy(true);
    try {
      const uri = await resolveFileToFile(bridge, roomId, message.eventId, f.name);
      if (Platform.OS === 'ios') {
        // In-app QuickLook popup (view the PDF/doc immediately, with its own share/save button).
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const { previewDocument } = require('../../modules/native-matrix');
        await previewDocument(uri);
      } else if (await Sharing.isAvailableAsync()) {
        // Android has no QuickLook — hand off to the system viewer/chooser.
        await Sharing.shareAsync(uri, { mimeType: f.mimetype, dialogTitle: f.name || 'File' });
      } else {
        Alert.alert('Can’t open file', 'No viewer is available on this device.');
      }
    } catch (e) {
      Alert.alert('Could not open file', String((e as Error)?.message ?? e));
    } finally {
      setFileBusy(false);
    }
  };
  const tapFile = () => {
    if (tapTimer.current != null) {
      clearTimeout(tapTimer.current);
      tapTimer.current = null;
      onDoubleTap();
      return;
    }
    tapTimer.current = setTimeout(() => {
      tapTimer.current = null;
      void openFile();
    }, DOUBLE_TAP_MS);
  };
  // Reserve room only on the edges a sticker actually overhangs, so a message with
  // e.g. only a side reaction doesn't get pointless top/bottom spacing.
  const edges = message.reactions?.length
    ? reactionEdges(message.eventId, message.reactions, message.mine)
    : null;
  // A newly-arrived message fades and rises into place on mount; everything else
  // starts settled (value 1), so scrolling and history never animate.
  const enterAnim = useRef(new Animated.Value(entering ? 0 : 1)).current;
  useEffect(() => {
    if (entering) {
      Animated.timing(enterAnim, { toValue: 1, duration: 240, useNativeDriver: true }).start();
    }
    // Mount-only: `entering` is captured once, when the cell first renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A gentle "breathing" pulse while my message is still sending (an optimistic echo),
  // so it reads as pending/in-flight; it settles to solid once the send is confirmed.
  const pending = message.mine && message.status === 'sending';
  const pendingAnim = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!pending) {
      pendingAnim.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pendingAnim, { toValue: 0.55, duration: 700, useNativeDriver: true }),
        Animated.timing(pendingAnim, { toValue: 1, duration: 700, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pending, pendingAnim]);

  // A chat-event announcement renders as its own full-width card (details + RSVP), not the
  // normal message bubble — its reactions are RSVPs, shown as the response summary below.
  if (message.event) {
    return (
      <EventCard
        eventId={message.eventId}
        name={message.event.name}
        startsAt={message.event.startsAt}
        reactions={message.reactions}
        memberIds={memberIds}
        me={me}
        nameFor={nameFor}
        avatarFor={avatarFor}
        bridge={bridge}
        accent={accent}
        onRsvp={onRsvp}
      />
    );
  }

  // A board announcement renders as its own full-width card (title + description + the messages
  // members leave underneath), with a box to add your own — not the normal message bubble.
  if (message.board) {
    return (
      <BoardCard
        eventId={message.eventId}
        title={message.board.title}
        description={message.board.description}
        messages={message.board.messages}
        nameFor={nameFor}
        accent={accent}
        onAddMessage={onAddBoardMessage}
        // Only the board's creator gets the in-chat delete (redacting someone else's needs a
        // power level a normal member won't have). The Boards menu still lists it broadly.
        onDelete={message.mine && onDeleteBoard ? () => onDeleteBoard(message.eventId) : undefined}
      />
    );
  }

  return (
    <Animated.View
      style={[
        styles.bubbleWrap,
        {
          // While pending, the pulse owns the opacity; otherwise the mount-in fade does.
          opacity: pending ? pendingAnim : enterAnim,
          transform: [{ translateY: enterAnim.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }],
        },
      ]}
    >
      <View
        style={[
          styles.bubbleRow,
          message.mine ? styles.rowMine : styles.rowTheirs,
          firstInRun ? styles.rowRunStart : null,
          edges?.top && styles.reactedTop,
          edges?.bottom && styles.reactedBottom,
          edges?.left && styles.reactedLeft,
          edges?.right && styles.reactedRight,
        ]}
      >
      <View style={[styles.bubbleCol, highlighted && styles.bubbleColHighlighted]}>
        {/* Sender name floats above the bubble (not inside it), once per run. */}
        {theirs && firstInRun && (
          <Text variant="label" color={accent} style={styles.sender}>
            {sender}
          </Text>
        )}
        {/* Avatar sits in the same line as the bubble so it aligns to the bubble's
            bottom edge, not the whole column (read-receipts hang below). Dragging
            the line sideways starts a reply. */}
        <SwipeToReply mine={message.mine} accent={accent} onReply={onSwipeReply}>
        <View
          style={[styles.bubbleLine, message.mine ? styles.lineMine : styles.lineTheirs]}
          testID="bubble-line"
        >
          {theirs && (
            <View style={styles.avatarSlot}>
              {lastInRun ? (
                <SenderAvatar
                  name={sender}
                  userId={message.sender ?? ''}
                  avatarUrl={avatarFor?.(message.sender ?? '')}
                  bridge={bridge}
                />
              ) : null}
            </View>
          )}
          {/* Column of [reply preview, bubble]. alignItems keeps both on the
              sender's side; the inner relative view anchors reaction stickers to
              the bubble alone (not the preview above it). */}
          <View style={[styles.bubbleStack, message.mine ? styles.stackMine : styles.stackTheirs]}>
            {message.bumped && (
              <BumpContext
                bumperMine={message.mine}
                bumperName={sender}
                originalMine={message.bumped.mine}
                originalName={nameFor(message.bumped.sender)}
                bumpedOwnMessage={message.sender === message.bumped.sender}
                mine={message.mine}
              />
            )}
            {message.replyTo && (
              <ReplyContext
                reply={message.replyTo}
                roomId={roomId}
                replierMine={message.mine}
                replierName={sender}
                targetName={nameFor(message.replyTo.sender)}
                mine={message.mine}
                accent={accent}
                onPress={() => onReplyPreviewPress(message.replyTo!.eventId)}
              />
            )}
            {/* Relative stack so reaction stickers can float on the bubble's edges. */}
            <View style={styles.bubbleRelative}>
            <TouchableOpacity
              ref={bubbleRef}
              onPress={
                message.image
                  ? () => tapImage(message.eventId)
                  : message.video
                    ? () => tapVideo(message.eventId)
                    : message.file
                      ? tapFile
                      : linkOnly
                        ? () => Linking.openURL(previewUrl!).catch(() => {})
                        : handlePress
              }
              onLongPress={() => onLongPress(measure)}
              delayLongPress={300}
              activeOpacity={0.7}
              accessibilityHint="Tap to show the time, double tap to react, long press for message actions"
              testID={`bubble-${message.eventId}`}
            >
              {message.image ? (
                imageGroup && imageGroup.length > 1 ? (
                  <PhotoAlbum
                    roomId={roomId}
                    eventIds={imageGroup}
                    onPressImage={tapImage}
                    onLongPress={() => onLongPress(measure)}
                  />
                ) : (
                  <ImageBubble
                    roomId={roomId}
                    eventId={message.eventId}
                    image={message.image}
                    pendingUri={message.pendingUri}
                    uploading={message.status === 'sending'}
                  />
                )
              ) : message.video ? (
                <VideoBubble roomId={roomId} eventId={message.eventId} video={message.video} />
              ) : message.audio ? (
                <AudioBubble
                  roomId={roomId}
                  eventId={message.eventId}
                  audio={message.audio}
                  tint={message.mine ? mineFill : accent}
                  mine={message.mine}
                />
              ) : message.file ? (
                <FileBubble
                  file={message.file}
                  tint={mineFill}
                  mine={message.mine}
                  busy={fileBusy}
                  fallbackName={message.body}
                />
              ) : emojiOnly ? (
                <Text
                  style={[
                    styles.emojiMessage,
                    message.emojiSize === 'large' && styles.emojiMessageLarge,
                  ]}
                >
                  {message.body}
                </Text>
              ) : linkOnly ? (
                <LinkPreviewCard url={previewUrl!} accent={accent} embedded />
              ) : (
                <View
                  style={[
                    styles.bubble,
                    message.mine ? [styles.bubbleMine, { backgroundColor: mineFill }] : styles.bubbleTheirs,
                    bubbleCorners,
                  ]}
                >
                  <MentionText
                    body={message.body}
                    labels={mentionLabels}
                    color={message.mine ? mineTextColor : colors.text.primary}
                  />
                </View>
              )}
            </TouchableOpacity>
            {message.reactions && message.reactions.length > 0 && (
              <ReactionStickers
                reactions={message.reactions}
                eventId={message.eventId}
                roomId={roomId}
                mine={message.mine}
                onPress={onReactionPress}
              />
            )}
            </View>
            {previewUrl && !linkOnly && <LinkPreviewCard url={previewUrl} accent={accent} />}
          </View>
        </View>
        </SwipeToReply>
        {/* Persistent "edited" marker, shown to everyone once a message is edited. */}
        {message.edited && (
          <Text
            variant="meta"
            color={colors.text.tertiary}
            style={message.mine ? styles.timeMine : styles.timeTheirs}
          >
            edited
          </Text>
        )}
        <TimeLabel visible={showTime} mine={message.mine} ts={message.ts} />
        {message.mine && message.status === 'sending' && (
          <Text variant="meta" color={messageStatusColor('sending')} style={styles.status}>
            Sending…
          </Text>
        )}
        {message.mine && message.status === 'failed' && (
          <TouchableOpacity onPress={() => onFailedPress(message.eventId)}>
            <Text variant="meta" color={messageStatusColor('failed')} style={styles.status}>
              Failed — tap for options
            </Text>
          </TouchableOpacity>
        )}
      </View>
      </View>
      {message.readers && message.readers.length > 0 && (
        <View style={styles.readers}>
          {message.readers.map((userId) => (
            <ReaderReceipt
              key={userId}
              slideIn={receiptMoved?.has(`${message.eventId}:${userId}`) ?? false}
            >
              {bridge ? (
                <UserAvatar
                  bridge={bridge}
                  userId={userId}
                  name={nameFor(userId)}
                  avatarUrl={avatarFor?.(userId)}
                  size={16}
                />
              ) : (
                <Text color={accent} style={styles.readerInitial}>
                  {(nameFor(userId) || '?').charAt(0).toUpperCase()}
                </Text>
              )}
            </ReaderReceipt>
          ))}
        </View>
      )}
    </Animated.View>
  );
}

// How far (px) a read-receipt avatar drops as it settles into its new spot.
const RECEIPT_SLIDE = 22;

// One read-receipt avatar. When its receipt has just advanced to this message
// (`slideIn`), it fades + drops down into place from just above — tracing the move
// from the previous (higher) message rather than popping in. Otherwise it renders
// settled, so first appearances and scrolling a receipt into view never animate.
function ReaderReceipt({ slideIn, children }: { slideIn: boolean; children: React.ReactNode }) {
  const anim = useRef(new Animated.Value(slideIn ? 0 : 1)).current;
  useEffect(() => {
    if (slideIn) {
      Animated.timing(anim, { toValue: 1, duration: 320, useNativeDriver: true }).start();
    }
    // Mount-only: `slideIn` is captured once, when this avatar first renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <Animated.View
      style={[
        styles.readerAvatar,
        {
          opacity: anim,
          transform: [
            { translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [-RECEIPT_SLIDE, 0] }) },
          ],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

// An image message: a rounded thumbnail sized to the image's aspect ratio (capped
// to a bubble-friendly box). The decrypted bytes are resolved lazily by eventId via
// the WebView; until then a neutral placeholder box holds the space.
const THUMB_MAX_W = 220;
const THUMB_MAX_H = 280;

function ImageBubble({
  roomId,
  eventId,
  image,
  pendingUri,
  uploading,
}: {
  roomId: string;
  eventId: string;
  image: NonNullable<Message['image']>;
  pendingUri?: string;
  uploading?: boolean;
}) {
  // Optimistic echo: show the local file directly; otherwise resolve the mxc by eventId.
  const resolved = useMedia(roomId, pendingUri ? null : eventId);
  const uri = pendingUri ?? resolved;
  // Prefer the message metadata dims, but fall back to the natural dimensions measured
  // from the decoded image — many m.image events arrive with info.w/h absent, which would
  // otherwise size the bubble to a 1:1 square and crop the picture.
  const [measured, setMeasured] = useState<{ width: number; height: number } | null>(null);
  const width = image.width || measured?.width || 0;
  const height = image.height || measured?.height || 0;
  const { width: w, height: h } = thumbSize(width, height, THUMB_MAX_W, THUMB_MAX_H);
  const known = hasKnownAspect(width, height);
  return (
    <View style={[styles.imageBubble, { width: w, height: h }]}>
      {uri ? (
        <Image
          source={{ uri }}
          style={{ width: w, height: h }}
          // Until we know the aspect, show the whole image (contain) rather than crop it.
          contentFit={known ? 'cover' : 'contain'}
          onLoad={(e: { source?: { width?: number; height?: number } }) => {
            const s = e?.source;
            if (s?.width && s?.height) {
              setMeasured((prev) => prev ?? { width: s.width!, height: s.height! });
            }
          }}
        />
      ) : (
        <ActivityIndicator color={colors.text.tertiary} />
      )}
      {!!pendingUri && uploading && <UploadProgress />}
    </View>
  );
}

// A thin indeterminate progress bar pinned to the bottom of an image while it uploads. A
// small segment sweeps across, looping, then the whole overlay is unmounted once sent.
function UploadProgress() {
  const x = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(x, { toValue: 1, duration: 900, useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [x]);
  return (
    <View style={styles.uploadTrack} pointerEvents="none">
      <Animated.View
        style={[
          styles.uploadFill,
          { transform: [{ translateX: x.interpolate({ inputRange: [0, 1], outputRange: [-90, THUMB_MAX_W] }) }] },
        ]}
      />
    </View>
  );
}

// A video message: the poster thumbnail (resolved lazily by eventId), sized to its
// aspect ratio like an image, with a centered play button and a duration pill. Tap
// opens the full-screen player; the bytes only download then. A video with no
// poster (sent by another client) falls back to a dark tile behind the play badge.
function VideoBubble({
  roomId,
  eventId,
  video,
}: {
  roomId: string;
  eventId: string;
  video: NonNullable<Message['video']>;
}) {
  const { bridge } = useApp();
  const uri = useThumbnail(roomId, video.hasThumbnail ? eventId : null);
  // Same as ImageBubble: prefer metadata dims, else the poster's measured natural size,
  // else a 16:9 default — never a forced square.
  const [measured, setMeasured] = useState<{ width: number; height: number } | null>(null);
  // Inline playback: the play badge resolves the clip to a local file and swaps the poster
  // for a player, so it plays in the bubble and the chat stays scrollable. Tapping the
  // poster elsewhere still opens the full-screen player (driven by the row's own onPress).
  const [inlineUri, setInlineUri] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const width = video.width || measured?.width || 0;
  const height = video.height || measured?.height || 0;
  const { width: w, height: h } = hasKnownAspect(width, height)
    ? thumbSize(width, height, THUMB_MAX_W, THUMB_MAX_H)
    : thumbSize(16, 9, THUMB_MAX_W, THUMB_MAX_H);

  // Stop inline playback when this video is opened full-screen, so the two players don't
  // both play audio. Reverts to the poster; the full-screen player takes over.
  const expandedVideoId = useExpandedVideoId();
  useEffect(() => {
    if (expandedVideoId === eventId) setInlineUri(null);
  }, [expandedVideoId, eventId]);

  const playInline = () => {
    if (inlineUri || preparing) return;
    setPreparing(true);
    resolveVideoToFile(bridge, roomId, eventId)
      .then((u) => setInlineUri(u))
      .catch(() => {})
      .finally(() => setPreparing(false));
  };

  if (inlineUri) {
    return (
      <View style={[styles.imageBubble, { width: w, height: h }]}>
        <InlineVideo uri={inlineUri} width={w} height={h} />
      </View>
    );
  }

  return (
    <View style={[styles.imageBubble, { width: w, height: h }]}>
      {uri && (
        <Image
          source={{ uri }}
          style={{ width: w, height: h }}
          contentFit="cover"
          onLoad={(e: { source?: { width?: number; height?: number } }) => {
            const s = e?.source;
            if (s?.width && s?.height) {
              setMeasured((prev) => prev ?? { width: s.width!, height: s.height! });
            }
          }}
        />
      )}
      <Pressable
        style={styles.videoPlayBadge}
        onPress={playInline}
        hitSlop={10}
        accessibilityRole="button"
        accessibilityLabel="Play video"
      >
        {preparing ? (
          <ActivityIndicator color={colors.text.primary} />
        ) : (
          <Icon name="play" size={22} color={colors.text.primary} filled />
        )}
      </Pressable>
      <View style={styles.videoDuration}>
        <Text style={styles.videoDurationText} color={colors.text.primary}>
          {formatDuration(video.durationMs)}
        </Text>
      </View>
    </View>
  );
}

// The in-bubble player shown once the play badge resolves the clip. Autoplays; released
// automatically when the bubble scrolls out of the list. Instead of native controls (whose
// speaker opens a fiddly volume slider) it has a single mute/unmute toggle.
function InlineVideo({ uri, width, height }: { uri: string; width: number; height: number }) {
  const player = useVideoPlayer(uri, (p) => {
    p.play();
  });
  const [muted, setMuted] = useState(false);
  const toggleMute = () => {
    const next = !muted;
    player.muted = next;
    setMuted(next);
  };
  return (
    <>
      <VideoView style={{ width, height }} player={player} nativeControls={false} contentFit="contain" />
      <Pressable
        style={styles.videoMuteBtn}
        onPress={toggleMute}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={muted ? 'Unmute video' : 'Mute video'}
      >
        <Icon name={muted ? 'volume-x' : 'volume-2'} size={15} color={colors.text.primary} />
      </Pressable>
    </>
  );
}

// A photo album: several images sent together, laid out as a compact grid (1 wide,
// 2 side-by-side, 1-over-2, or a 2×2 that folds any extras into a "+N" on the last
// tile). Tapping any tile opens the viewer at that image; the viewer still swipes
// across the whole burst (including tiles hidden behind "+N").
const ALBUM_W = 236;
const ALBUM_GAP = 3;
const ALBUM_TILE = Math.floor((ALBUM_W - ALBUM_GAP) / 2);
const ALBUM_WIDE_H = 150;

function PhotoAlbum({
  roomId,
  eventIds,
  onPressImage,
  onLongPress,
}: {
  roomId: string;
  eventIds: string[];
  onPressImage: (eventId: string) => void;
  onLongPress: () => void;
}) {
  const rows = albumRows(eventIds.length);
  const shown = Math.min(eventIds.length, ALBUM_MAX_TILES);
  const overflow = eventIds.length - shown;
  return (
    <View style={styles.album}>
      {rows.map((row, ri) => (
        <View key={ri} style={styles.albumRow}>
          {row.map((idx) => {
            const wide = row.length === 1;
            return (
              <AlbumTile
                key={eventIds[idx]}
                roomId={roomId}
                eventId={eventIds[idx]}
                width={wide ? ALBUM_W : ALBUM_TILE}
                height={wide ? ALBUM_WIDE_H : ALBUM_TILE}
                overflow={idx === shown - 1 ? overflow : 0}
                onPress={() => onPressImage(eventIds[idx])}
                onLongPress={onLongPress}
              />
            );
          })}
        </View>
      ))}
    </View>
  );
}

function AlbumTile({
  roomId,
  eventId,
  width,
  height,
  overflow,
  onPress,
  onLongPress,
}: {
  roomId: string;
  eventId: string;
  width: number;
  height: number;
  overflow: number;
  onPress: () => void;
  onLongPress: () => void;
}) {
  const uri = useMedia(roomId, eventId);
  return (
    <TouchableOpacity
      activeOpacity={0.85}
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={300}
      style={[styles.albumTile, { width, height }]}
    >
      {uri ? (
        <Image source={{ uri }} style={{ width, height }} contentFit="cover" />
      ) : (
        <ActivityIndicator color={colors.text.tertiary} />
      )}
      {overflow > 0 && (
        <View style={styles.albumOverflow}>
          <Text variant="heading" color={colors.text.primary}>
            +{overflow}
          </Text>
        </View>
      )}
    </TouchableOpacity>
  );
}

// Reactions as little stickers scattered on the bubble's perimeter — one per
// reactor, so a popular emoji shows up several times for an organic, fun look
// without a count badge. Positions are seeded by the message id (stable across
// renders) and each sticker taps through to the "who reacted" popup. The overlay
// fills the bubble and is box-none so taps between stickers reach the bubble.
function ReactionStickers({
  reactions,
  eventId,
  roomId,
  mine,
  onPress,
}: {
  reactions: Reaction[];
  eventId: string;
  roomId: string;
  // Drives which edges stickers cling to so they stay off the phone-edge side.
  mine: boolean;
  onPress: (sticker: { key: string; image: boolean; mine: boolean }) => void;
}) {
  const stickers = stickersFromReactions(reactions);
  const places = placeReactions(eventId, stickers.length, mine);
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {stickers.map((s, i) => (
        <ReactionSticker
          key={i}
          sticker={s}
          roomId={roomId}
          place={places[i]}
          onPress={() => onPress(s)}
        />
      ))}
    </View>
  );
}

// A single sticker that pops in on mount (spring scale-up), so a freshly-added
// reaction lands with a little bounce. Existing stickers stay mounted across
// timeline refreshes, so only the new one animates. Position/rotation live on the
// Pressable; the pop scales an inner view so it doesn't fight the layout.
function ReactionSticker({
  sticker,
  roomId,
  place,
  onPress,
}: {
  sticker: { key: string; image: boolean };
  roomId: string;
  place: StickerPlacement;
  onPress: () => void;
}) {
  const scale = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.spring(scale, {
      toValue: 1,
      useNativeDriver: true,
      friction: 5,
      tension: 160,
    }).start();
  }, [scale]);
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={sticker.image ? 'photo reaction' : `${sticker.key} reaction`}
      accessibilityHint={sticker.image ? 'See the photo' : 'See who reacted'}
      style={[
        styles.sticker,
        stickerEdgeStyle(place),
        { transform: [{ translateX: place.dx }, { translateY: place.dy }, { rotate: `${place.rot}deg` }] },
      ]}
    >
      <Animated.View style={{ transform: [{ scale }] }}>
        {sticker.image ? (
          <ReactionCutout roomId={roomId} url={sticker.key} />
        ) : (
          <RNText style={styles.stickerEmoji}>{sticker.key}</RNText>
        )}
      </Animated.View>
    </Pressable>
  );
}

// An image reaction's photo, resolved lazily and clipped to a circle. Split out so
// the media hook only mounts for image reactions — an emoji sticker (the common
// case, and lightweight Bubble test usages) never touches the media bridge.
function ReactionCutout({ roomId, url }: { roomId: string; url: string }) {
  const dataUri = useReactionImage(roomId, url);
  return (
    <View style={styles.stickerImage}>
      {dataUri && <Image source={{ uri: dataUri }} style={styles.stickerImageInner} contentFit="cover" />}
    </View>
  );
}

// Turn a scattered placement into an absolute position on the bubble's perimeter:
// pin to the chosen edge (pushed outward past the border by STICKER_OUT) and slide
// `pos` percent along it. No background — just the bare glyph sitting half over the edge.
const STICKER_OUT = 12;
function stickerEdgeStyle(place: StickerPlacement) {
  const along = `${place.pos}%` as const;
  switch (place.edge) {
    case 'top':
      return { top: -STICKER_OUT, left: along };
    case 'bottom':
      return { bottom: -STICKER_OUT, left: along };
    case 'left':
      return { left: -STICKER_OUT, top: along };
    case 'right':
      return { right: -STICKER_OUT, top: along };
  }
}

// Confirm sheet for an image reaction: the freshly-taken shot previewed as the
// circular cutout it'll become (the camera already baked any front-camera mirror).
// Retake re-opens the camera; React sends it; tapping the backdrop cancels.
const REACTION_PREVIEW = 220;
function ReactionPhotoConfirm({
  uri,
  accent,
  onRetake,
  onSend,
  onCancel,
}: {
  uri: string;
  accent: string;
  onRetake: () => void;
  onSend: () => void;
  onCancel: () => void;
}) {
  // Ensure the composer keyboard is down so it can't cover the confirm buttons.
  useEffect(() => Keyboard.dismiss(), []);
  return (
    <Modal transparent visible animationType="fade" statusBarTranslucent onRequestClose={onCancel}>
      <Pressable style={styles.reactionConfirmBackdrop} onPress={onCancel}>
        <Pressable style={styles.reactionConfirmCard} onPress={() => {}}>
          <View style={styles.reactionPreviewRing}>
            <Image source={{ uri }} style={styles.reactionPreviewImage} contentFit="cover" />
          </View>
          {/* Reactions are never end-to-end encrypted, so unlike your messages this
              photo is visible to the homeserver. Flag it before it's sent. */}
          <View style={styles.reactionNote}>
            <Icon name="unlock" size={13} color={colors.text.tertiary} />
            <Text variant="meta" color={colors.text.tertiary} style={styles.reactionNoteText}>
              Photo reactions aren’t encrypted
            </Text>
          </View>
          <View style={styles.reactionConfirmButtons}>
            <Pressable
              onPress={onRetake}
              style={[styles.reactionConfirmBtn, styles.reactionConfirmBtnGhost]}
              accessibilityRole="button"
              accessibilityLabel="Retake photo"
            >
              <Icon name="rotate-ccw" size={18} color={colors.text.primary} />
              <Text variant="body" color={colors.text.primary}>
                Retake
              </Text>
            </Pressable>
            <Pressable
              onPress={onSend}
              style={[styles.reactionConfirmBtn, { backgroundColor: accent }]}
              accessibilityRole="button"
              accessibilityLabel="Send reaction"
            >
              <Icon name="send" size={18} color={colors.text.onAccent} />
              <Text variant="body" color={colors.text.onAccent}>
                React
              </Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

// Full-screen view of an image reaction's cutout: the same circular crop, enlarged,
// on a dimmed backdrop. Tap the backdrop to dismiss; my own reaction also offers a
// Remove button (redacts it). The card swallows taps so only the backdrop closes.
const REACTION_VIEW = 280;
function ReactionImageViewer({
  roomId,
  url,
  canRemove,
  onRemove,
  onClose,
}: {
  roomId: string;
  url: string;
  canRemove: boolean;
  onRemove: () => void;
  onClose: () => void;
}) {
  const dataUri = useReactionImage(roomId, url);
  return (
    <Modal transparent visible animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <Pressable style={styles.reactionViewerBackdrop} onPress={onClose}>
        <Pressable style={styles.reactionViewerCard} onPress={() => {}}>
          <View style={styles.reactionViewerRing}>
            {dataUri ? (
              <Image source={{ uri: dataUri }} style={styles.reactionViewerImage} contentFit="cover" />
            ) : (
              <ActivityIndicator color={colors.text.primary} />
            )}
          </View>
          {canRemove && (
            <Pressable
              onPress={onRemove}
              style={[styles.reactionConfirmBtn, styles.reactionRemoveBtn]}
              accessibilityRole="button"
              accessibilityLabel="Remove reaction"
            >
              <Icon name="trash-2" size={18} color={colors.semantic.destructive} />
              <Text variant="body" color={colors.semantic.destructive}>
                Remove
              </Text>
            </Pressable>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

// Messenger-style composer. At rest it's compact: a row of action icons beside a
// small input pill. On focus (or once there's text) the icons collapse behind a
// chevron and the input grows — animated smoothly. Tapping the chevron brings the
// icons back without dismissing the keyboard.
const ICON_BTN = 34; // width of each action button
const ACTION_COUNT = 4; // camera, image, mic, gif
const ICONS_W = ACTION_COUNT * ICON_BTN + (ACTION_COUNT - 1) * spacing.xs;
const CHEVRON_W = ICON_BTN;
const DEFAULT_REACTION = '🍞'; // one-tap reaction until the group sets its own

// A message body with its "@Label" mention runs bolded (mentions are known from the
// room's members / sub-groups / @Everyone). Plain text when no labels are present.
function MentionText({ body, labels, color }: { body: string; labels: string[]; color: string }) {
  const spans = useMemo(() => splitMentionSpans(body, labels), [body, labels]);
  return (
    <Text variant="body" color={color}>
      {spans.map((s, i) =>
        s.mention ? (
          <Text key={i} color={color} style={styles.mentionInText}>
            {s.text}
          </Text>
        ) : (
          <React.Fragment key={i}>{s.text}</React.Fragment>
        ),
      )}
    </Text>
  );
}

// The @-mention autocomplete popup above the composer: @Everyone, sub-groups, and
// members matching what's been typed. Taps stay on the keyboard (keyboardShouldPersistTaps).
function MentionPopup({
  matches,
  accent,
  bridge,
  onPick,
}: {
  matches: MentionCandidate[];
  accent: string;
  bridge: MatrixBridge;
  onPick: (c: MentionCandidate) => void;
}) {
  return (
    <View style={styles.mentionPopup}>
      <ScrollView keyboardShouldPersistTaps="always" style={styles.mentionScroll}>
        {matches.map((c) => (
          <TouchableOpacity
            key={c.key}
            style={styles.mentionRow}
            activeOpacity={0.7}
            onPress={() => onPick(c)}
            testID={`mention-${c.key}`}
          >
            {c.kind === 'user' ? (
              <UserAvatar bridge={bridge} userId={c.userIds[0]} name={c.label} avatarUrl={c.avatarUrl ?? null} size={32} />
            ) : (
              <View style={[styles.mentionIcon, { backgroundColor: accent }]}>
                <Icon name={c.kind === 'everyone' ? 'users' : 'user'} size={16} color={readableTextOn(accent)} />
              </View>
            )}
            <View style={styles.mentionRowBody}>
              <Text variant="bodyStrong" numberOfLines={1}>
                @{c.label}
              </Text>
              {c.kind !== 'user' && (
                <Text variant="meta" color={colors.text.secondary} numberOfLines={1}>
                  {c.kind === 'everyone'
                    ? 'Notify everyone in the chat'
                    : `${c.userIds.length} ${c.userIds.length === 1 ? 'person' : 'people'}`}
                </Text>
              )}
            </View>
          </TouchableOpacity>
        ))}
      </ScrollView>
    </View>
  );
}

function Composer({
  value,
  onChangeText,
  onSend,
  onQuickReact,
  reactionEmoji,
  accent,
  sending,
  onImagePress,
  onCameraPress,
  onGifPress,
  onAudioPress,
  onChargeChange,
  onInputFocus,
  replyingTo,
  replyName,
  onCancelReply,
  editing,
  onCancelEdit,
  inputRef,
  disabled = false,
  mentionCandidates,
  bridge,
  roomId,
}: {
  value: string;
  onChangeText: (t: string) => void;
  onSend: () => void;
  onQuickReact: (size?: 'large') => void;
  reactionEmoji: string;
  accent: string;
  sending: boolean;
  onImagePress: () => void;
  onCameraPress: () => void;
  onGifPress: () => void;
  onAudioPress: () => void;
  // Reports the hold-to-charge tier as it steps ('standard' → 'large'), or null on
  // release, so the screen can grow the preview emoji in the chat log.
  onChargeChange: (tier: ChargeTier | null) => void;
  onInputFocus: () => void;
  // The message being replied to (drives the indicator banner), or null.
  replyingTo: Message | null;
  replyName: string;
  onCancelReply: () => void;
  // True while editing an existing message: shows an "Editing" banner + cancel.
  editing: boolean;
  onCancelEdit: () => void;
  // Ref to the text input, so the screen can focus it once the open transition ends.
  inputRef: React.RefObject<TextInput | null>;
  // Non-editable while a full-screen flow owns the screen (the in-app camera / the
  // reaction confirm sheet), so nothing can re-focus it and pop the keyboard over them.
  disabled?: boolean;
  // @-mention autocomplete: the mentionable people/sub-groups/@Everyone (empty in a DM).
  mentionCandidates: MentionCandidate[];
  bridge: MatrixBridge;
  // The current room, so the reply-bar thumbnail can resolve the replied-to media.
  roomId: string;
}) {
  const [focused, setFocused] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const expanded = composerExpanded({ focused, hasText: value.length > 0, revealed });
  const canSend = value.trim().length > 0;

  // @-mention autocomplete. We track the caret (controlled `selection`) so we know which
  // @-token is being typed; the popup filters as you type and dismisses when nothing
  // matches. Picking one splices "@Label " in at the token and moves the caret past it.
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const active = mentionCandidates.length > 0 ? activeMentionQuery(value, selection.start) : null;
  const mentionMatches = active ? filterMentionCandidates(mentionCandidates, active.query) : [];
  const showMentions = focused && active !== null && mentionMatches.length > 0;
  const pickMention = (c: MentionCandidate) => {
    if (!active) return;
    const next = insertMention(value, active.start, selection.start, c);
    onChangeText(next.text);
    setSelection({ start: next.caret, end: next.caret });
    setRevealed(false);
    inputRef.current?.focus();
  };

  // Live-highlight mentions AS you type: RN forbids `value` + children together, so the
  // input is driven by formatted <Text> children built from `value` (a plain string kept
  // in state) with each "@Label" run bolded — the same split the sent bubble uses.
  const mentionLabels = useMemo(() => mentionCandidates.map((c) => c.label), [mentionCandidates]);
  const inputSpans = useMemo(() => splitMentionSpans(value, mentionLabels), [value, mentionLabels]);

  // Single driver (0 = collapsed/icons, 1 = expanded/chevron). Width isn't
  // native-drivable, so the whole animation runs on the JS driver.
  const anim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(anim, {
      toValue: expanded ? 1 : 0,
      duration: 200,
      useNativeDriver: false,
    }).start();
  }, [expanded, anim]);

  const leftWidth = anim.interpolate({ inputRange: [0, 1], outputRange: [ICONS_W, CHEVRON_W] });
  const iconsOpacity = anim.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });
  const chevronOpacity = anim.interpolate({ inputRange: [0, 1], outputRange: [0, 1] });

  // Right button swaps the bread quick-reaction (at rest) for the send button
  // (while typing). Cross-fade + scale-pop; opacity/scale run on the native driver.
  const send = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(send, {
      toValue: canSend ? 1 : 0,
      duration: 160,
      useNativeDriver: true,
    }).start();
  }, [canSend, send]);
  const breadStyle = {
    opacity: send.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }),
    transform: [{ scale: send.interpolate({ inputRange: [0, 1], outputRange: [1, 0.6] }) }],
  };
  const sendStyle = {
    opacity: send,
    transform: [{ scale: send.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }],
  };

  // Hold-to-charge the quick reaction: while the button is held, a big preview grows
  // in the chat log (via onChargeChange → the parent's ChargePreview) rather than
  // under the finger where it'd be hidden. The send reads the SAME tier the timers
  // step through, so what you preview is exactly what gets sent: a quick tap is
  // standard, holding past CHARGE_LARGE_MS is 'large'.
  const heldTier = useRef<ChargeTier | null>(null);
  const previewTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const largeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearChargeTimers = () => {
    if (previewTimer.current) clearTimeout(previewTimer.current);
    if (largeTimer.current) clearTimeout(largeTimer.current);
    previewTimer.current = null;
    largeTimer.current = null;
  };
  const stepTier = (tier: ChargeTier) => {
    heldTier.current = tier;
    onChargeChange(tier);
  };
  useEffect(() => clearChargeTimers, []);
  const startCharge = () => {
    heldTier.current = null; // a quick tap that never trips a timer stays standard
    clearChargeTimers();
    // Only show the growing preview once it's clearly a HOLD, not a tap — a quick
    // tap (released before this delay) sends a standard reaction with no animation.
    previewTimer.current = setTimeout(() => stepTier('standard'), CHARGE_HOLD_MS);
    largeTimer.current = setTimeout(() => stepTier('large'), CHARGE_LARGE_MS);
  };
  const releaseCharge = () => {
    clearChargeTimers();
    // Send 'large' only if the hold reached that tier; anything shorter is a plain
    // (standard) reaction.
    const size = heldTier.current === 'large' ? 'large' : undefined;
    onChargeChange(null);
    onQuickReact(size);
  };

  return (
    <View>
      {/* Editing indicator: shown above the input while editing an existing message.
          Mutually exclusive with the reply banner. */}
      {editing && (
        <View style={styles.replyBar}>
          <View style={styles.replyBarText}>
            <View style={styles.editBarCaption}>
              <Icon name="edit-3" size={13} color={accent} />
              <Text variant="label" color={accent} numberOfLines={1}>
                Editing message
              </Text>
            </View>
          </View>
          <TouchableOpacity
            onPress={onCancelEdit}
            hitSlop={8}
            style={styles.replyBarClose}
            accessibilityRole="button"
            accessibilityLabel="Cancel editing"
            testID="composer-cancel-edit"
          >
            <Icon name="x" size={18} color={colors.text.secondary} />
          </TouchableOpacity>
        </View>
      )}
      {/* Reply indicator: shown above the input while composing a reply, with the
          quoted snippet and a way to cancel. */}
      {replyingTo && (
        <View style={styles.replyBar}>
          <View style={styles.replyBarText}>
            <Text variant="label" color={accent} numberOfLines={1} style={styles.replyBarCaption}>
              Replying to {replyingTo.mine ? 'yourself' : replyName}
            </Text>
            {/* The quoted snippet as a soft incoming-style bubble (matches the
                message bubbles) rather than a bordered card — friendlier, less techy. */}
            {replyingTo.image || replyingTo.video ? (
              // Media reply: just the thumbnail (the "Replying to X" caption above is the label).
              <ReplyThumb
                roomId={roomId}
                eventId={replyingTo.eventId}
                image={!!replyingTo.image}
                video={!!replyingTo.video}
              />
            ) : (
              <View style={styles.replyPreviewBubble}>
                <Text variant="meta" color={colors.text.secondary} numberOfLines={2}>
                  {replyPreviewBody({
                    body: replyingTo.body,
                    image: !!replyingTo.image,
                    video: !!replyingTo.video,
                    audio: !!replyingTo.audio,
                  })}
                </Text>
              </View>
            )}
          </View>
          <TouchableOpacity
            onPress={onCancelReply}
            hitSlop={8}
            style={styles.replyBarClose}
            accessibilityRole="button"
            accessibilityLabel="Cancel reply"
            testID="composer-cancel-reply"
          >
            <Icon name="x" size={18} color={colors.text.secondary} />
          </TouchableOpacity>
        </View>
      )}
    {showMentions && (
      <MentionPopup matches={mentionMatches} accent={accent} bridge={bridge} onPick={pickMention} />
    )}
    <View style={styles.composer}>
      <Animated.View style={[styles.leftZone, { width: leftWidth }]}>
        {/* Both layers are absolutely positioned and cross-fade; the shrinking
            zone clips the icons on the right as the chevron fades in. */}
        <Animated.View
          style={[styles.icons, { opacity: iconsOpacity }]}
          pointerEvents={expanded ? 'none' : 'auto'}
        >
          <ActionButton name="mic" label="Voice message" accent={accent} onPress={onAudioPress} />
          <ActionButton name="camera" label="Camera" accent={accent} onPress={onCameraPress} />
          <GifButton accent={accent} onPress={onGifPress} />
          <ActionButton name="image" label="Photos" accent={accent} onPress={onImagePress} />
        </Animated.View>
        <Animated.View
          style={[styles.chevron, { opacity: chevronOpacity }]}
          pointerEvents={expanded ? 'auto' : 'none'}
        >
          <TouchableOpacity
            onPress={() => setRevealed(true)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Show actions"
            testID="composer-chevron"
          >
            <Icon name="chevron-right" size={26} color={accent} />
          </TouchableOpacity>
        </Animated.View>
      </Animated.View>

      <TextInput
        ref={inputRef}
        style={styles.input}
        placeholder="Aa"
        placeholderTextColor={colors.text.tertiary}
        editable={!disabled}
        selection={selection}
        onSelectionChange={(e) => setSelection(e.nativeEvent.selection)}
        onChangeText={(t) => {
          if (t.length > 0) setRevealed(false); // typing always re-expands
          onChangeText(t);
        }}
        onFocus={() => {
          setFocused(true);
          setRevealed(false);
          onInputFocus();
        }}
        onBlur={() => {
          setFocused(false);
          if (value.length === 0) setRevealed(false);
        }}
        multiline
      >
        {/* Controlled via children (not `value`) so "@Label" runs render bold inline.
            Plain runs are raw strings so they inherit the input's text style; only the
            mention runs add semibold. Always rendered (empty string when the field is
            empty) so the input stays controlled and clears on send; the placeholder
            still shows while it's empty. */}
        {inputSpans.map((s, i) =>
          s.mention ? (
            <RNText key={i} style={styles.mentionInText}>
              {s.text}
            </RNText>
          ) : (
            s.text
          ),
        )}
      </TextInput>

      <View style={styles.rightBtn}>
        <Animated.View style={[styles.rightLayer, breadStyle]} pointerEvents={canSend ? 'none' : 'auto'}>
          <Pressable
            onPressIn={startCharge}
            onPressOut={releaseCharge}
            style={styles.rightTap}
            accessibilityRole="button"
            accessibilityLabel="Send reaction — hold to send a bigger one"
            testID="composer-react"
          >
            {({ pressed }) => (
              // The emoji stays put under the finger; while held it dims, because the
              // "charging" version grows in the chat log (see ChargePreview) instead.
              <Text style={[styles.reactEmoji, pressed && styles.reactEmojiHeld]}>{reactionEmoji}</Text>
            )}
          </Pressable>
        </Animated.View>
        <Animated.View style={[styles.rightLayer, sendStyle]} pointerEvents={canSend ? 'auto' : 'none'}>
          <TouchableOpacity
            onPress={onSend}
            style={styles.send}
            disabled={sending || !canSend}
            accessibilityRole="button"
            accessibilityLabel="Send"
            testID="composer-send"
          >
            <MaterialCommunityIcons name="send" size={24} color={accent} />
          </TouchableOpacity>
        </Animated.View>
      </View>
    </View>
    </View>
  );
}

function ActionButton({
  name,
  label,
  accent,
  onPress,
}: {
  name: React.ComponentProps<typeof Icon>['name'];
  label: string;
  accent: string;
  onPress?: () => void;
}) {
  return (
    <TouchableOpacity
      style={styles.actionBtn}
      hitSlop={4}
      activeOpacity={0.6}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Icon name={name} size={30} color={accent} filled />
    </TouchableOpacity>
  );
}

// Feather has no GIF glyph; use the filled MaterialCommunityIcons "gif" so it matches
// the other solid composer icons rather than an outlined badge.
function GifButton({ accent, onPress }: { accent: string; onPress: () => void }) {
  return (
    <TouchableOpacity
      style={styles.actionBtn}
      hitSlop={4}
      activeOpacity={0.6}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="GIF"
    >
      <Icon name="file-gif-box" set="material" size={30} color={accent} />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 }, // transparent — the app-root texture shows through
  flex: { flex: 1 },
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
  // Solid fill for the status-bar / home-indicator insets (see the header comment).
  insetCover: { position: 'absolute', left: 0, right: 0, backgroundColor: colors.bg.primary },
  headerRight: { marginLeft: spacing.sm },
  // Avatar + name sit together, left-aligned, taking the space between the back
  // and stories icons.
  title: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginLeft: spacing.sm },
  titleText: { flexShrink: 1 },
  listContent: { padding: spacing.md },
  // Floating jump-to-latest button, pinned to the bottom-CENTRE of the timeline
  // area (above the composer). Full-width wrapper so the button centres itself.
  scrollDown: { position: 'absolute', left: 0, right: 0, bottom: spacing.md, alignItems: 'center' },
  // Hold-to-charge preview: centred in the lower chat log, growing up out of the
  // reaction button's side as the hold charges. Never intercepts touches.
  chargePreview: { position: 'absolute', left: 0, right: 0, bottom: spacing.xxl, alignItems: 'center' },
  chargePreviewEmoji: { fontSize: CHARGE_BASE_FONT, lineHeight: CHARGE_BASE_FONT * 1.15, textAlign: 'center' },
  // Jump-to-unread pill, pinned to the top-centre of the timeline area.
  unreadJump: { position: 'absolute', top: spacing.md, left: 0, right: 0, alignItems: 'center' },
  unreadJumpBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    // Soft, wide drop shadow so the pill reads as lifted above the chat.
    shadowColor: '#000',
    shadowOpacity: 0.22,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 5 },
    elevation: 9,
  },
  scrollDownBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg.elevated,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.bg.divider,
    // Soft, wide drop shadow so the button reads as lifted above the chat.
    shadowColor: '#000',
    shadowOpacity: 0.22,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 5 },
    elevation: 9,
  },
  empty: { textAlign: 'center', marginTop: 40 },
  // The inverted FlatList auto-counter-flips its CELLS but not the ListEmptyComponent, so
  // on iOS we flip the empty text back manually. Android (Fabric) doesn't flip the empty
  // component, so applying this would render it upside-down ("backwards") — iOS only.
  emptyFlip: { transform: [{ scaleY: -1 }] },
  older: { textAlign: 'center', paddingVertical: spacing.md },
  notice: { alignItems: 'center', paddingVertical: spacing.sm, paddingHorizontal: spacing.xl },
  noticeText: { textAlign: 'center' },

  // A bolded @-mention run inside a message body (semibold, same colour as the body).
  mentionInText: { fontFamily: fonts.semibold },
  // The @-mention autocomplete popup above the composer.
  mentionPopup: {
    marginHorizontal: spacing.md,
    marginBottom: spacing.xs,
    backgroundColor: colors.bg.elevated,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.bg.divider,
    overflow: 'hidden',
  },
  mentionScroll: { maxHeight: 220 },
  mentionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  mentionIcon: {
    width: 32,
    height: 32,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mentionRowBody: { flex: 1, gap: 2 },
  timeSeparator: { alignItems: 'center', paddingTop: spacing.md, paddingBottom: spacing.xs },
  timeSeparatorText: { textAlign: 'center' },
  // Wraps the message row + the read-receipt avatars. Spanning full width lets the
  // readers row right-align to the screen edge regardless of whose message it is.
  bubbleWrap: { alignSelf: 'stretch' },
  bubbleRow: { marginTop: 2, flexDirection: 'row' },
  rowMine: { justifyContent: 'flex-end' },
  rowTheirs: { justifyContent: 'flex-start' },
  // Extra breathing room before a new run (or a lone message).
  rowRunStart: { marginTop: spacing.md },
  // Room for perimeter stickers, added only on edges that actually carry one:
  // vertical margin clears the bubbles above/below, horizontal padding keeps a
  // side sticker on-screen (it shifts only the aligned side of the row).
  reactedTop: { marginTop: 20 },
  reactedBottom: { marginBottom: 20 },
  reactedLeft: { paddingLeft: 16 },
  reactedRight: { paddingRight: 16 },
  // Avatar + bubble on one baseline; flex-end keeps the avatar beside the bubble's
  // bottom edge even when the bubble is multi-line. justifyContent hugs the group to
  // the sender's edge so a short bubble stays pinned to that edge even when a wider
  // sibling in the column (the collapsed time label, a "Sending…"/"Failed" status)
  // makes the column wider than the bubble itself.
  bubbleLine: { flexDirection: 'row', alignItems: 'flex-end' },
  lineMine: { justifyContent: 'flex-end' },
  lineTheirs: { justifyContent: 'flex-start' },
  // Column of [reply preview, bubble]; alignItems (set per side) keeps both hugging
  // the sender's edge.
  bubbleStack: { flexShrink: 1 },
  stackMine: { alignItems: 'flex-end' },
  stackTheirs: { alignItems: 'flex-start' },
  // Relative wrapper around the bubble alone, so reaction stickers overhang its
  // edges (and not the reply preview stacked above it).
  bubbleRelative: { position: 'relative' },
  // Brief tint when a message is jumped to from a reply preview.
  bubbleColHighlighted: { backgroundColor: 'rgba(255, 255, 255, 0.10)', borderRadius: radius.md },
  // Sideways swipe affordance: an arrow revealed in the gutter behind the sliding row.
  swipeWrap: { position: 'relative', justifyContent: 'center' },
  swipeArrow: { position: 'absolute', justifyContent: 'center', alignItems: 'center' },
  swipeArrowLeft: { left: spacing.sm },
  swipeArrowRight: { right: spacing.sm },
  // The quoted reply preview above a bubble.
  replyContext: { marginBottom: 3, maxWidth: 240 },
  replyContextMine: { alignItems: 'flex-end' },
  // No avatar-gutter offset here: the reply preview lives inside `bubbleStack`, which
  // already sits to the right of the avatar slot, so it aligns to the bubble's left
  // edge on its own. (The `sender` name needs the offset because it's one level up in
  // `bubbleCol`, before the avatar row.) Adding it here double-indents the preview.
  replyContextTheirs: { alignItems: 'flex-start' },
  replyStatusRow: { flexDirection: 'row', alignItems: 'center', gap: 3, marginBottom: 2, marginHorizontal: 2 },
  replyStatusText: { flexShrink: 1 },
  // The quoted message as a soft rounded bubble (matching the composer preview and
  // the message bubbles), rather than a bordered card — friendlier, less techy. The
  // tail sits on the replier's side so it reads as coming from their own bubble.
  replyQuote: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.bg.elevated,
    maxWidth: 240,
    opacity: 0.9,
  },
  replyQuoteMine: { borderBottomRightRadius: 4 },
  replyQuoteTheirs: { borderBottomLeftRadius: 4 },
  replyQuoteName: { marginBottom: 1 },
  // Mini media preview shown in a reply quote / reply bar for photo/GIF/video replies.
  replyThumb: {
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: colors.bg.secondary,
    borderWidth: 1,
    borderColor: colors.bg.divider,
    alignItems: 'center',
    justifyContent: 'center',
  },
  replyThumbPlay: {
    position: 'absolute',
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Fixed-width gutter for the sender avatar; empty on continuation bubbles so the
  // whole run stays left-aligned to the same edge.
  avatarSlot: { width: 28, marginRight: spacing.xs, marginBottom: spacing.xs },
  senderAvatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  senderAvatarInitial: {
    fontSize: 13,
    lineHeight: 16,
    fontFamily: fonts.semibold,
    color: colors.text.onAccent,
  },
  bubbleCol: { maxWidth: '78%' },
  bubble: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.md },
  // Image thumbnail bubble: rounded, clipped, with a placeholder fill until resolved.
  imageBubble: {
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: colors.bg.secondary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Upload-progress overlay while an optimistic image echo is being sent.
  uploadTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 3,
    backgroundColor: 'rgba(0,0,0,0.28)',
    overflow: 'hidden',
  },
  uploadFill: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 90,
    backgroundColor: 'rgba(255,255,255,0.92)',
  },
  // Video poster overlays: a centered play button + a duration pill bottom-right.
  videoPlayBadge: {
    position: 'absolute',
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 3, // optically centre the play triangle
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
  },
  videoDuration: {
    position: 'absolute',
    right: spacing.xs,
    bottom: spacing.xs,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.sm,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
  },
  videoMuteBtn: {
    position: 'absolute',
    right: spacing.xs,
    bottom: spacing.xs,
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
  },
  videoDurationText: { fontSize: 11, lineHeight: 14 },
  // Centered "Preparing video…" overlay shown while a clip transcodes + uploads.
  videoSending: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  videoSendingCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    backgroundColor: 'rgba(0, 0, 0, 0.8)',
  },
  // Multi-photo album grid.
  album: { width: ALBUM_W, gap: ALBUM_GAP },
  albumRow: { flexDirection: 'row', gap: ALBUM_GAP },
  albumTile: {
    borderRadius: radius.sm,
    overflow: 'hidden',
    backgroundColor: colors.bg.secondary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  albumOverflow: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  // An emoji-only message: shown large and bare, like a sticker/reaction.
  emojiMessage: { fontSize: 44, lineHeight: 52, marginVertical: 2 },
  // Held quick-reaction sticker: matches the charge preview (EMOJI_STICKER_LARGE_PX)
  // so the sent sticker is the size you charged up to — not a smaller one.
  emojiMessageLarge: { fontSize: EMOJI_STICKER_LARGE_PX, lineHeight: Math.round(EMOJI_STICKER_LARGE_PX * 1.15) },
  bubbleMine: { backgroundColor: colors.accent.coral },
  bubbleTheirs: { backgroundColor: colors.bg.elevated },
  // Tombstone for a removed message: a subtle outlined (not filled) bubble with a
  // slash icon + muted caption, so it reads as "gone" rather than a real message.
  removedBubble: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: 'transparent',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.bg.divider,
  },
  removedText: { fontStyle: 'italic' },
  // Floating name above the first bubble of a run, indented past the avatar gutter
  // so it lines up with the bubble's left edge.
  sender: { marginBottom: 3, marginLeft: 28 + spacing.xs },
  status: { textAlign: 'right', marginTop: 2, marginRight: spacing.xs },
  // Sent-time toggled by a single tap; aligned under the bubble on the sender's side
  // (theirs is inset past the avatar column so it sits under the bubble, not the avatar).
  // Off-layout probe used once to measure the time label's height before animating.
  timeMeasure: { position: 'absolute', opacity: 0, left: 0 },
  timeMine: { textAlign: 'right', marginTop: 2, marginRight: spacing.xs },
  timeTheirs: { textAlign: 'left', marginTop: 2, marginLeft: 28 + spacing.xs },
  readers: { flexDirection: 'row', justifyContent: 'flex-end', gap: 2, marginTop: 3, marginRight: spacing.xs },
  readerAvatar: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.bg.elevated,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.bg.primary,
    overflow: 'hidden',
  },
  readerInitial: { fontSize: 10, lineHeight: 12, fontFamily: fonts.semibold },
  // Reaction sticker: just the bare glyph sitting on the bubble edge — no chip to
  // fight the emoji's own metrics. Raw RN Text with a roomy lineHeight so the tall
  // emoji glyph isn't clipped; a soft shadow lifts it off the bubble.
  sticker: { position: 'absolute' },
  stickerEmoji: {
    fontSize: 22,
    lineHeight: 27,
    textShadowColor: 'rgba(0, 0, 0, 0.45)',
    textShadowRadius: 3,
    textShadowOffset: { width: 0, height: 1 },
  },
  // Image reaction: a circular photo cutout, ringed in white so it reads as a
  // sticker over any bubble, with a soft shadow to lift it off the surface.
  stickerImage: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 2,
    borderColor: colors.bg.elevated,
    backgroundColor: colors.bg.secondary,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
  },
  stickerImageInner: { width: '100%', height: '100%' },
  reactionConfirmBackdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg.scrim,
  },
  reactionConfirmCard: {
    alignItems: 'center',
    gap: spacing.lg,
    padding: spacing.xl,
    borderRadius: radius.lg,
    backgroundColor: colors.bg.elevated,
  },
  reactionPreviewRing: {
    width: REACTION_PREVIEW,
    height: REACTION_PREVIEW,
    borderRadius: REACTION_PREVIEW / 2,
    borderWidth: 3,
    borderColor: colors.bg.secondary,
    overflow: 'hidden',
  },
  reactionPreviewImage: { width: '100%', height: '100%' },
  reactionNote: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginTop: -spacing.sm },
  reactionNoteText: { flexShrink: 1 },
  reactionConfirmButtons: { flexDirection: 'row', gap: spacing.md },
  reactionConfirmBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
  },
  reactionConfirmBtnGhost: { backgroundColor: colors.bg.secondary },
  reactionViewerBackdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg.scrim,
  },
  reactionViewerCard: { alignItems: 'center', gap: spacing.lg },
  reactionRemoveBtn: { backgroundColor: colors.bg.elevated },
  reactionViewerRing: {
    width: REACTION_VIEW,
    height: REACTION_VIEW,
    borderRadius: REACTION_VIEW / 2,
    borderWidth: 4,
    borderColor: colors.bg.elevated,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg.secondary,
  },
  reactionViewerImage: { width: '100%', height: '100%' },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    padding: spacing.sm,
    gap: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.bg.divider,
    // Opaque chrome — the chat wallpaper must not show through the bottom bar.
    backgroundColor: colors.bg.primary,
  },
  // Solid chrome that fills the keyboard area behind the composer (height set inline
  // from the measured keyboard height). The translucent iOS keyboard sits on this
  // uniform dark base instead of the wallpaper — and its rounded top corners show the
  // chrome colour, not a wallpaper sliver.
  keyboardBackdrop: {
    position: 'absolute',
    left: 0,
    right: 0,
    backgroundColor: colors.bg.primary,
  },
  // "Replying to X" banner above the composer while a reply is queued.
  replyBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    marginHorizontal: spacing.sm,
    marginTop: spacing.sm,
  },
  replyBarText: { flex: 1, alignItems: 'flex-start' },
  replyBarCaption: { marginBottom: 4, marginLeft: 2 },
  editBarCaption: { flexDirection: 'row', alignItems: 'center', gap: 4, marginLeft: 2 },
  // A mini incoming-message bubble for the quoted snippet: soft surface, rounded
  // with a small bottom-left tail, hugging its content (not a full-width card).
  replyPreviewBubble: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderBottomLeftRadius: 4,
    backgroundColor: colors.bg.elevated,
  },
  replyBarClose: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg.elevated,
  },
  // Animated gutter holding either the action icons or the chevron.
  leftZone: { height: 44, justifyContent: 'center', overflow: 'hidden' },
  icons: {
    position: 'absolute',
    left: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  chevron: {
    position: 'absolute',
    left: 0,
    width: CHEVRON_W,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionBtn: { width: ICON_BTN, height: 44, alignItems: 'center', justifyContent: 'center' },
  input: {
    flex: 1,
    // ~half the single-line height, so one line reads as a pill but a grown, multi-line
    // input stays a rounded rectangle instead of ballooning into an egg (radius.pill
    // would round to half the *current* height, arcing the top on tall inputs).
    borderRadius: 22,
    paddingHorizontal: spacing.md,
    // Padding (not minHeight) sets the pill height so a single line stays
    // vertically centred — iOS pins multiline text to the top of any extra space.
    paddingVertical: spacing.md,
    fontFamily: fonts.regular,
    fontSize: 16,
    color: colors.text.primary,
    backgroundColor: colors.bg.secondary,
    maxHeight: 120,
  },
  // Fixed-size slot holding the cross-fading bread / send buttons.
  rightBtn: { width: 44, height: 44 },
  rightLayer: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rightTap: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  reactEmoji: { fontSize: 28, lineHeight: 34 },
  reactEmojiHeld: { opacity: 0.35 },
  // No circle — just the coral glyph, centred in a 44×44 tap target.
  send: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
