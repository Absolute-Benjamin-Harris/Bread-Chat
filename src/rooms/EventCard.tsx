import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { colors, Icon, radius, spacing, Text, withAlpha } from '../theme';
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

  const rows: { label: string; ids: string[]; avatars: boolean }[] = [
    { label: 'Going', ids: summary.going, avatars: true },
    { label: "Can't go", ids: summary.declined, avatars: true },
    { label: 'No response', ids: summary.pending, avatars: false },
  ];

  return (
    <View style={[styles.card, compact && styles.cardCompact, { borderColor: withAlpha(accent, 0.4) }]}>
      <View style={styles.header}>
        <Icon name="calendar" size={16} color={accent} />
        <Text variant="body" style={styles.name} numberOfLines={2}>
          {name || 'Event'}
        </Text>
        {(onEdit || onDelete) && (
          <View style={styles.headerActions}>
            {onEdit && (
              <Pressable onPress={onEdit} hitSlop={10} style={styles.iconBtn} accessibilityLabel="Edit event">
                <Icon name="edit-2" size={19} color={colors.text.secondary} />
              </Pressable>
            )}
            {onDelete && (
              <Pressable onPress={onDelete} hitSlop={10} style={styles.iconBtn} accessibilityLabel="Delete event">
                <Icon name="trash-2" size={19} color={colors.semantic.error} />
              </Pressable>
            )}
          </View>
        )}
      </View>
      <Text variant="meta" color={past ? colors.text.tertiary : colors.text.secondary} style={styles.when}>
        {formatEventDate(startsAt)}
        {past ? ' · past' : ''}
      </Text>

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
                  selected ? { backgroundColor: accent, borderColor: accent } : { borderColor: colors.bg.divider },
                ]}
                accessibilityRole="button"
                accessibilityState={{ selected }}
              >
                <Text variant="meta" color={selected ? colors.text.onAccent : colors.text.secondary}>
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}

      <View style={styles.summary}>
        {rows.map(({ label, ids, avatars }) =>
          ids.length === 0 ? null : (
            <View key={label} style={styles.summaryBlock}>
              <Text variant="meta" color={colors.text.secondary}>
                {label} · {ids.length}
              </Text>
              {avatars && bridge ? (
                <View style={styles.avatarRow}>
                  {ids.map((id) => (
                    <UserAvatar
                      key={id}
                      bridge={bridge}
                      userId={id}
                      name={nameFor(id)}
                      avatarUrl={avatarFor?.(id)}
                      size={30}
                    />
                  ))}
                </View>
              ) : (
                <Text variant="meta" color={colors.text.tertiary} style={styles.names}>
                  {ids.map(nameFor).join(', ')}
                </Text>
              )}
            </View>
          ),
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
    marginVertical: spacing.xs,
    backgroundColor: colors.bg.secondary,
    alignSelf: 'stretch',
  },
  cardCompact: { marginVertical: 0 },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  name: { flex: 1, fontWeight: '600' },
  // Edit/delete: real spacing + padded tap targets so adjacent hit areas don't overlap.
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  iconBtn: { padding: spacing.xs },
  when: { marginTop: spacing.xs },
  rsvpRow: { flexDirection: 'row', gap: spacing.xs, marginTop: spacing.md },
  rsvpBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: spacing.sm,
    borderRadius: radius.sm,
    borderWidth: 1,
  },
  summary: { marginTop: spacing.md, gap: spacing.md },
  summaryBlock: { gap: spacing.xs },
  avatarRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  names: { lineHeight: 18 },
});
