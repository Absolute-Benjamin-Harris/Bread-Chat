import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BridgeClient } from '../bridge/BridgeClient';
import { Message } from './types';
import { canLoadOlder } from './scrollback';
import { Subgroup, parseSubgroups } from './subgroupModel';
import { Mentions } from './mentions';

type WindowResult = {
  messages: Message[];
  canBack: boolean;
  canForward: boolean;
  nicknames: Record<string, string>;
  quickReaction: string;
  themeColor: string;
  background: string;
  // Shared sub-groups (named member clusters) from the room's state event.
  subgroups?: unknown;
  // First unread message (from someone else) and how many, per my read receipt —
  // for the "jump to unread" affordance. Cleared once I've caught up.
  firstUnreadId?: string | null;
  unreadCount?: number;
};

/**
 * Drives a room's bounded timeline window (host-side TimelineWindow):
 * opens it at the live edge, paginates older/newer on demand, and refreshes on
 * live changes. New live messages are only pulled into view when the user is at
 * the bottom (`setAtBottom`), so scrolling through history isn't disrupted.
 */
export function useRoom(
  bridge: BridgeClient,
  roomId: string,
  // Optional seed for the theme + background, so a screen opened with them already
  // known (e.g. ChatDetails pushed from ChatScreen) renders the correct theme on the
  // FIRST frame instead of flashing the default until openTimeline resolves.
  initial?: { themeColor?: string; background?: string },
) {
  // Read the timeline from the native SDK when the flag is on and a native session
  // is running; otherwise the WebView. Writes (send/edit/...) stay on `bridge`.
  const readBridge = useMemo<BridgeClient>(
    () => (bridge),
    [bridge],
  );
  const [messages, setMessages] = useState<Message[]>([]);
  const [canBack, setCanBack] = useState(false);
  const [canForward, setCanForward] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [nicknames, setNicknames] = useState<Record<string, string>>({});
  const [quickReaction, setQuickReactionState] = useState('');
  const [themeColor, setThemeColorState] = useState(initial?.themeColor ?? '');
  const [background, setBackgroundState] = useState(initial?.background ?? '');
  const [subgroups, setSubgroupsState] = useState<Subgroup[]>([]);
  const [firstUnreadId, setFirstUnreadId] = useState<string | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const atBottomRef = useRef(true);

  // Optimistic overrides for the shared room-state fields (quick reaction / theme /
  // background). Each is a Matrix state event with a send round-trip before the
  // synced snapshot reflects it, so we show the new value immediately and KEEP it in
  // `apply` until the snapshot catches up (or the send fails) — no "did my tap
  // register?" lag, and no flicker if an unrelated refresh lands mid-flight.
  // Sub-groups are optimistically held as a JSON string (deep value compare) since
  // they're an array, unlike the scalar shared fields above.
  const optimistic = useRef<{
    quickReaction?: string;
    themeColor?: string;
    background?: string;
    subgroups?: string;
  }>({});

  const apply = useCallback((r: WindowResult) => {
    setMessages(r.messages);
    setCanBack(r.canBack);
    setCanForward(r.canForward);
    setNicknames(r.nicknames ?? {});
    // For each shared field, drop the optimistic override once the snapshot matches
    // it (server confirmed), then render the override if still pending, else the snapshot.
    const o = optimistic.current;
    const qr = r.quickReaction ?? '';
    if (o.quickReaction === qr) o.quickReaction = undefined;
    setQuickReactionState(o.quickReaction ?? qr);
    const tc = r.themeColor ?? '';
    if (o.themeColor === tc) o.themeColor = undefined;
    setThemeColorState(o.themeColor ?? tc);
    const bg = r.background ?? '';
    if (o.background === bg) o.background = undefined;
    setBackgroundState(o.background ?? bg);
    // Sub-groups: compare the snapshot to any pending optimistic value by JSON; drop
    // the override once the server echoes it, then render override-if-pending else snapshot.
    const sg = parseSubgroups(r.subgroups);
    const sgJson = JSON.stringify(sg);
    if (o.subgroups === sgJson) o.subgroups = undefined;
    setSubgroupsState(o.subgroups !== undefined ? (JSON.parse(o.subgroups) as Subgroup[]) : sg);
    setFirstUnreadId(r.firstUnreadId ?? null);
    setUnreadCount(r.unreadCount ?? 0);
  }, []);

  const open = useCallback(async () => {
    try {
      apply(await readBridge.call<WindowResult>('openTimeline', { roomId }));
    } catch {
      // transient; next 'timeline-changed' retries
    }
  }, [bridge, roomId, apply]);

  // Re-open the window centred on a specific event (jump-to-message from search).
  const openAt = useCallback(
    async (eventId: string) => {
      try {
        apply(await readBridge.call<WindowResult>('openTimelineAt', { roomId, eventId }));
      } catch {
        // transient; leave the current window in place
      }
    },
    [bridge, roomId, apply],
  );

  const refresh = useCallback(
    async (pullForward: boolean) => {
      try {
        apply(await readBridge.call<WindowResult>('refreshTimeline', { roomId, pullForward }));
      } catch {
        // transient; next 'timeline-changed' retries
      }
    },
    [bridge, roomId, apply],
  );

  useEffect(() => {
    atBottomRef.current = true; // reset live-edge tracking when switching rooms
    optimistic.current = {}; // drop any pending overrides from the previous room
    const off = readBridge.on('timeline-changed', (d) => {
      if ((d as any)?.roomId === roomId) void refresh(atBottomRef.current);
    });
    void open();
    return off;
  }, [bridge, roomId, open, refresh]);

  const loadOlder = useCallback(async () => {
    if (!canLoadOlder(canBack, loadingOlder)) return;
    setLoadingOlder(true);
    try {
      apply(await readBridge.call<WindowResult>('paginateTimeline', { roomId, dir: 'b' }));
    } catch {
      /* retry on next scroll */
    } finally {
      setLoadingOlder(false);
    }
  }, [bridge, roomId, canBack, loadingOlder, apply]);

  const loadNewer = useCallback(async () => {
    if (!canForward) return;
    try {
      apply(await readBridge.call<WindowResult>('paginateTimeline', { roomId, dir: 'f' }));
    } catch {
      /* retry on next scroll */
    }
  }, [bridge, roomId, canForward, apply]);

  const setAtBottom = useCallback((v: boolean) => {
    atBottomRef.current = v;
  }, []);

  const send = useCallback(
    async (
      text: string,
      replyToEventId?: string,
      emojiSize?: 'large',
      // Intentional @-mentions (m.mentions); omitted for plain messages / reactions.
      mentions?: Mentions,
    ) => {
      // In native-timeline mode, send via the native session too, so the native
      // timeline reflects it immediately (it emits timeline-changed on send).
      await readBridge.call('sendMessage', { roomId, text, replyToEventId, emojiSize, mentions });
    },
    [readBridge, roomId],
  );

  // Edit a previously-sent message (m.replace). The host echoes the edit locally so
  // the new text + "edited" label appear immediately.
  const edit = useCallback(
    async (eventId: string, text: string) => {
      await readBridge.call('editMessage', { roomId, eventId, text });
    },
    [bridge, roomId],
  );

  const resend = useCallback(
    async (eventId: string) => {
      await readBridge.call('resendMessage', { roomId, eventId });
    },
    [readBridge, roomId],
  );

  // Bump: re-surface an earlier message at the bottom of the chat (a new message
  // that copies the original's content + a "bumped" caption). The host echoes it,
  // so it appears immediately.
  const bump = useCallback(
    async (eventId: string) => {
      await readBridge.call('bumpMessage', { roomId, eventId });
    },
    [readBridge, roomId],
  );

  const cancel = useCallback(
    async (eventId: string) => {
      await readBridge.call('cancelMessage', { roomId, eventId });
    },
    [readBridge, roomId],
  );

  // Remove (redact) a message. The host echoes the redaction locally, so it turns
  // into a "removed" notice immediately.
  const remove = useCallback(
    async (eventId: string) => {
      await readBridge.call('removeMessage', { roomId, eventId });
    },
    [bridge, roomId],
  );

  const setQuickReaction = useCallback(
    async (emoji: string) => {
      optimistic.current.quickReaction = emoji; // reflect immediately
      setQuickReactionState(emoji);
      try {
        await readBridge.call('setQuickReaction', { roomId, emoji });
      } catch (e) {
        optimistic.current.quickReaction = undefined; // let the next sync reconcile
        throw e;
      }
    },
    [readBridge, roomId],
  );

  // Toggle my emoji reaction on a message (add if absent, remove if I already
  // reacted with it). The host echoes locally so the change shows immediately; a
  // 'timeline-changed' then refreshes with everyone else's reactions.
  const toggleReaction = useCallback(
    async (eventId: string, key: string) => {
      await readBridge.call('toggleReaction', { roomId, eventId, key });
    },
    [bridge, roomId],
  );

  const setChatTheme = useCallback(
    async (color: string) => {
      optimistic.current.themeColor = color;
      setThemeColorState(color);
      try {
        await readBridge.call('setChatTheme', { roomId, color });
      } catch (e) {
        optimistic.current.themeColor = undefined;
        throw e;
      }
    },
    [readBridge, roomId],
  );

  const setChatBackground = useCallback(
    async (background: string) => {
      optimistic.current.background = background;
      setBackgroundState(background);
      try {
        await readBridge.call('setChatBackground', { roomId, background });
      } catch (e) {
        optimistic.current.background = undefined;
        throw e;
      }
    },
    [readBridge, roomId],
  );

  // Replace the shared sub-groups array (create/edit/delete are computed by the caller
  // and passed as the whole next list). Reflects immediately; the state-event send then
  // round-trips before the synced snapshot matches.
  const setSubgroups = useCallback(
    async (next: Subgroup[]) => {
      optimistic.current.subgroups = JSON.stringify(next);
      setSubgroupsState(next);
      try {
        await readBridge.call('setSubgroups', { roomId, subgroups: next });
      } catch (e) {
        optimistic.current.subgroups = undefined;
        throw e;
      }
    },
    [readBridge, roomId],
  );

  // Upload a photo (base64 JPEG) and set it as the chat background. Longer timeout —
  // the upload can take a few seconds on a slow link. Reflects the uploaded mxc
  // optimistically once the upload returns it.
  const setChatBackgroundImage = useCallback(
    async (base64: string, mimetype = 'image/jpeg') => {
      const res = await readBridge.call<{ mxc?: string }>(
        'setChatBackgroundImage',
        { roomId, base64, mimetype },
        60000,
      );
      if (res?.mxc) {
        const value = `image:${res.mxc}`;
        optimistic.current.background = value;
        setBackgroundState(value);
      }
    },
    [readBridge, roomId],
  );

  return {
    messages,
    nicknames,
    quickReaction,
    themeColor,
    background,
    subgroups,
    setSubgroups,
    send,
    edit,
    resend,
    bump,
    cancel,
    remove,
    setQuickReaction,
    toggleReaction,
    setChatTheme,
    setChatBackground,
    setChatBackgroundImage,
    openAt,
    loadOlder,
    loadNewer,
    canBack,
    canForward,
    loadingOlder,
    setAtBottom,
    firstUnreadId,
    unreadCount,
  };
}
