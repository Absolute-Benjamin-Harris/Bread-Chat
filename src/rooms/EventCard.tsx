import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { colors, elevation, Icon, radius, spacing, Text, withAlpha } from '../theme';
import { MatrixBridge } from '../bridge/MatrixBridge';
import { UserAvatar } from '../profile/UserAvatar';
import { Reaction } from './types';
import { RsvpResponse, RSVP_RESPONSES, rsvpToggleKeys, summarizeRsvps } from './events';

/** Human date+time for an event, e.g. "Sat 16 Aug, 7:30 PM". Locale-aware. */
export function formatEventDate(startsAt: number): string {
  try {
    return new Date(startsAt).toLocaleString(undefined, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return new Date(startsAt).toString();
  }
}

/** Icons + accent dot colour per RSVP choice, so the buttons + tallies read at a glance. */
const RSVP_META = {
  going: { icon: 'check', color: colors.semantic.success },
  declined: { icon: 'x', color: colors.semantic.error },
} as const;

/** Up to this many avatars in a stack; the rest collapse into a "+N" chip. */
const AVATAR_MAX = 6;

/** A tight, overlapping stack of member avatars (with a "+N" overflow chip). */
function AvatarStack({
  ids,
  nameFor,
  avatarFor,
  bridge,
}: {
  ids: string[];
  nameFor: (id: string) => string;
  avatarFor?: (id: string) => string | null;
  bridge?: MatrixBridge;
}) {
  if (!bridge) return null;
  const shown = ids.slice(0, AVATAR_MAX);
  const extra = ids.length - shown.length;
  return (
    <View style={styles.avatarRow}>
      {shown.map((id, i) => (
        <View key={id} style={[styles.avatarRing, i > 0 && styles.avatarOverlap]}>
          <UserAvatar bridge={bridge} userId={id} name={nameFor(id)} avatarUrl={avatarFor?.(id)} size={28} />
        </View>
      ))}
      {extra > 0 && (
        <View style={[styles.avatarRing, styles.avatarOverlap, styles.avatarMore]}>
          <Text variant="meta" color={colors.text.secondary}>
            +{extra}
          </Text>
        </View>
      )}
    </View>
  );
}

/**
 * An event announcement card: name, date/time, RSVP buttons (single-choice) and a summary of
 * who's going / can't go (with their avatars) plus who hasn't responded. Used both as the
 * in-chat event bubble and inside the Events menu, so it takes plain fields rather than a
 * Message. Tapping an RSVP updates optimistically so it feels instant despite the reaction
 * round-trip.
 */
export function EventCard({
  eventId,
  name,
  startsAt,
  reactions,
  memberIds,
  me,
  nameFor,
  avatarFor,
  bridge,
  accent,
  onRsvp,
  onEdit,
  onDelete,
  compact,
}: {
  eventId: string;
  name: string;
  startsAt: number;
  reactions?: Reaction[];
  memberIds: string[];
  me: string;
  nameFor: (userId: string) => string;
  /** Resolves a member's profile-avatar mxc (or null); with `bridge`, shows their photo. */
  avatarFor?: (userId: string) => string | null;
  bridge?: MatrixBridge;
  accent: string;
  // Toggle the given RSVP reaction keys on this event. Omit to render read-only.
  onRsvp?: (eventId: string, keys: string[]) => void;
  // Edit / delete affordances (menu only — the in-chat bubble omits them).
  onEdit?: () => void;
  onDelete?: () => void;
  // Tighter padding for the menu list.
  compact?: boolean;
}) {
  const summary = summarizeRsvps(reactions, memberIds, me);
  const past = startsAt < Date.now();

  // Optimistic RSVP: reflect my tap immediately (the reaction round-trips before `reactions`
  // updates). `undefined` = follow the server; a value overrides until the server agrees.
  const [pendingMine, setPendingMine] = useState<RsvpResponse | null | undefined>(undefined);
  const serverMine = summary.mine;
  useEffect(() => {
    if (pendingMine !== undefined && serverMine === pendingMine) setPendingMine(undefined);
  }, [serverMine, pendingMine]);
  const effectiveMine = pendingMine !== undefined ? pendingMine : serverMine;

  const pick = (r: RsvpResponse) => {
    if (!onRsvp) return;
    const current = effectiveMine;
    setPendingMine(current === r ? null : r); // tapping my current choice clears it
    onRsvp(eventId, rsvpToggleKeys(current ? [current] : [], r));
  };

  const rows: { key: RsvpResponse | 'pending'; label: string; ids: string[]; avatars: boolean }[] = [
    { key: 'going', label: 'Going', ids: summary.going, avatars: true },
    { key: 'declined', label: "Can't go", ids: summary.declined, avatars: true },
    { key: 'pending', label: 'No response', ids: summary.pending, avatars: false },
  ];
  const hasSummary = rows.some((r) => r.ids.length > 0);

  const dotColor = (key: RsvpResponse | 'pending') =>
    key === 'pending' ? colors.text.tertiary : RSVP_META[key].color;

  return (
    <View style={[styles.card, compact && styles.cardCompact, { borderColor: withAlpha(accent, 0.35) }]}>
      <View style={styles.header}>
        <View style={[styles.disc, { backgroundColor: withAlpha(accent, 0.15) }]}>
          <Icon name="calendar" size={20} color={accent} />
        </View>
        <View style={styles.headerText}>
          <Text variant="bodyStrong" style={styles.name} numberOfLines={2}>
            {name || 'Event'}
          </Text>
          <View style={styles.whenRow}>
            <Text variant="meta" color={past ? colors.text.tertiary : accent}>
              {formatEventDate(startsAt)}
            </Text>
            {past && (
              <View style={styles.pastPill}>
                <Text variant="meta" color={colors.text.tertiary}>
                  Past
                </Text>
              </View>
            )}
          </View>
        </View>
        {(onEdit || onDelete) && (
          <View style={styles.headerActions}>
            {onEdit && (
              <Pressable onPress={onEdit} hitSlop={10} style={styles.iconBtn} accessibilityLabel="Edit event">
                <Icon name="edit-2" size={18} color={colors.text.secondary} />
              </Pressable>
            )}
            {onDelete && (
              <Pressable onPress={onDelete} hitSlop={10} style={styles.iconBtn} accessibilityLabel="Delete event">
                <Icon name="trash-2" size={18} color={colors.semantic.error} />
              </Pressable>
            )}
          </View>
        )}
      </View>

      {onRsvp && (
        <View style={styles.rsvpRow}>
          {RSVP_RESPONSES.map(({ key, label }) => {
            const selected = effectiveMine === key;
            return (
              <Pressable
                key={key}
                onPress={() => pick(key)}
                style={[
                  styles.rsvpBtn,
                  selected
                    ? { backgroundColor: accent, borderColor: accent }
                    : { backgroundColor: colors.bg.elevated, borderColor: colors.bg.divider },
                ]}
                accessibilityRole="button"
                accessibilityState={{ selected }}
              >
                <Icon
                  name={RSVP_META[key].icon}
                  size={15}
                  color={selected ? colors.text.onAccent : colors.text.secondary}
                />
                <Text variant="label" color={selected ? colors.text.onAccent : colors.text.secondary}>
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}

      {hasSummary && (
        <View style={styles.summary}>
          {rows.map(({ key, label, ids, avatars }) =>
            ids.length === 0 ? null : (
              <View key={key} style={styles.summaryBlock}>
                <View style={styles.summaryHead}>
                  <View style={[styles.dot, { backgroundColor: dotColor(key) }]} />
                  <Text variant="label" color={colors.text.secondary}>
                    {label}
                  </Text>
                  <Text variant="meta" color={colors.text.tertiary}>
                    {ids.length}
                  </Text>
                </View>
                {avatars && bridge ? (
                  <AvatarStack ids={ids} nameFor={nameFor} avatarFor={avatarFor} bridge={bridge} />
                ) : (
                  <Text variant="meta" color={colors.text.tertiary} style={styles.names}>
                    {ids.map(nameFor).join(', ')}
                  </Text>
                )}
              </View>
            ),
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.md,
    marginVertical: spacing.xs,
    backgroundColor: colors.bg.secondary,
    alignSelf: 'stretch',
    ...elevation.card,
  },
  cardCompact: { marginVertical: 0 },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  disc: { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  headerText: { flex: 1, gap: 2 },
  name: {},
  whenRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  pastPill: {
    paddingHorizontal: spacing.xs,
    paddingVertical: 1,
    borderRadius: radius.pill,
    backgroundColor: colors.bg.elevated,
  },
  // Edit/delete: real spacing + padded tap targets so adjacent hit areas don't overlap.
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  iconBtn: { padding: spacing.xs },
  rsvpRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  rsvpBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  summary: { marginTop: spacing.md, gap: spacing.md },
  summaryBlock: { gap: spacing.sm },
  summaryHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  dot: { width: 8, height: 8, borderRadius: radius.pill },
  avatarRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  avatarRing: {
    borderRadius: radius.pill,
    borderWidth: 2,
    borderColor: colors.bg.secondary,
  },
  avatarOverlap: { marginLeft: -8 },
  avatarMore: {
    width: 28,
    height: 28,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg.elevated,
  },
  names: { lineHeight: 18 },
});
