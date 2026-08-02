import React, { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, TextInput, TouchableOpacity, View } from 'react-native';
import { MatrixBridge } from '../bridge/MatrixBridge';
import { Session } from '../auth/session';
import { colors, fonts, GradientGlowButton, Icon, radius, spacing, Text } from '../theme';
import { useServerUsers } from './useServerUsers';
import { DirectoryUser, filterUsersByTerm, mxidCandidate } from './directMessages';
import { displayNameWithNickname } from './nicknames';
import { GroupPickerItem, filterGroupsByTerm } from './pickerResults';
import { serverNameFromUserId } from '../matrix/userId';
import { UserAvatar } from '../profile/UserAvatar';

// One rendered result: an existing group chat (tap to open) or a person (tap to
// select). Kept as a tagged union so both live in one FlatList / scroll container.
type Row =
  | { kind: 'group'; group: GroupPickerItem }
  | { kind: 'person'; user: DirectoryUser; isCandidate: boolean };

// The picker body: search/resolve users on the homeserver, tick the ones you want,
// then submit. Presentational + self-contained state — the surrounding chrome (a
// modal sheet on ChatDetails, a pushed screen for new chats) supplies the header.
// `active` gates the network load and drives a reset when the picker (re)appears;
// `excludeUserIds` hides people who shouldn't show (e.g. existing members).
export function PeoplePicker({
  bridge,
  session,
  active,
  onSubmit,
  submitLabel,
  excludeUserIds = [],
  emptyHint = 'Search by username to find someone on your server.',
  fill = false,
  autoFocus = false,
  nicknames = {},
  groups = [],
  onOpenGroup,
}: {
  bridge: MatrixBridge;
  session: Session;
  active: boolean;
  onSubmit: (users: DirectoryUser[]) => Promise<void>;
  submitLabel: (count: number) => string;
  excludeUserIds?: string[];
  emptyHint?: string;
  // Expand to fill the parent (screen) vs. size to content up to a cap (modal sheet).
  fill?: boolean;
  autoFocus?: boolean;
  // Per-user nicknames so rows read by the name you gave someone (see globalNicknames).
  nicknames?: Record<string, string>;
  // Existing group chats to surface as tappable results (new-chat picker only). Tapping
  // one calls onOpenGroup instead of selecting. Omitted for the add-to-group picker.
  groups?: GroupPickerItem[];
  onOpenGroup?: (roomId: string, title: string) => void;
}) {
  const [term, setTerm] = useState('');
  const { state, reload } = useServerUsers(bridge, session, active, term);
  const [selected, setSelected] = useState<DirectoryUser[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Cache of directly-resolved profiles keyed by MXID, so the synthesised candidate
  // row can show a real avatar (see the getProfile effect below).
  const [resolved, setResolved] = useState<Record<string, DirectoryUser>>({});

  // Clear search + selection whenever the picker (re)appears.
  useEffect(() => {
    if (active) {
      setTerm('');
      setSelected([]);
      setError(null);
    }
  }, [active]);

  const exclude = new Set(excludeUserIds);
  // The host always returns every known contact (people you already share a room
  // with) plus any directory matches for the term. Narrow that combined list by the
  // term client-side so typing filters the results down instead of just appending.
  // Matching also covers nicknames, so you can search by the name you gave someone.
  const users =
    state.status === 'ready'
      ? filterUsersByTerm(state.users, term, nicknames).filter((u) => !exclude.has(u.userId))
      : [];

  // On homeservers whose directory can't surface strangers (Conduit), let the user
  // start a chat by typing an exact username: synthesise "@localpart:server" and offer
  // it as a tappable row (deduped against real matches and excluded members). create_dm
  // invites the MXID directly, so no prior profile lookup is needed.
  const candidateId = mxidCandidate(term, serverNameFromUserId(session.userId), session.userId);

  // Resolve the candidate's public profile directly (getProfile), debounced, so the row
  // shows their real avatar instead of a bare initial. A failed lookup (e.g. the user
  // doesn't exist) is ignored — the raw-MXID fallback still lets you try to start a chat.
  useEffect(() => {
    if (!candidateId || resolved[candidateId]) return;
    let alive = true;
    const handle = setTimeout(async () => {
      try {
        const profile = await bridge.call<DirectoryUser>('getProfile', { userId: candidateId });
        if (alive) setResolved((prev) => ({ ...prev, [candidateId]: profile }));
      } catch {
        // no such user / lookup failed — keep the fallback row
      }
    }, 300);
    return () => {
      alive = false;
      clearTimeout(handle);
    };
  }, [bridge, candidateId, resolved]);

  const candidate: DirectoryUser | null =
    candidateId && !exclude.has(candidateId) && !users.some((u) => u.userId === candidateId)
      ? resolved[candidateId] ?? { userId: candidateId, displayName: null }
      : null;
  const people = candidate ? [...users, candidate] : users;

  // Existing group chats matching the term, shown as tappable rows above the people
  // (new-chat picker only — the add-to-group picker passes no onOpenGroup). One combined
  // list keeps a single scroll container instead of nesting FlatLists.
  const groupMatches = onOpenGroup ? filterGroupsByTerm(groups, term) : [];
  const rows: Row[] = [
    ...groupMatches.map((g): Row => ({ kind: 'group', group: g })),
    // People only join the list once the directory query has resolved.
    ...(state.status === 'ready'
      ? people.map((u): Row => ({ kind: 'person', user: u, isCandidate: u === candidate }))
      : []),
  ];

  const isSelected = (userId: string) => selected.some((u) => u.userId === userId);
  const toggle = (user: DirectoryUser) => {
    setError(null);
    setSelected((prev) =>
      prev.some((u) => u.userId === user.userId)
        ? prev.filter((u) => u.userId !== user.userId)
        : [...prev, user],
    );
  };

  const submit = async () => {
    if (busy || selected.length === 0) return;
    setError(null);
    setBusy(true);
    try {
      await onSubmit(selected);
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={fill ? styles.bodyFill : undefined}>
      <View style={styles.searchWrap}>
        <Icon name="search" size={18} color={colors.text.tertiary} />
        <TextInput
          style={styles.searchInput}
          placeholder="Search or type a username"
          placeholderTextColor={colors.text.tertiary}
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus={autoFocus}
          value={term}
          onChangeText={setTerm}
          testID="people-search"
        />
      </View>

      {error && (
        <Text variant="body" color={colors.semantic.error} style={styles.modalError}>
          {error}
        </Text>
      )}

      {/* Nothing to show yet: spinner while the directory loads, an error, or the
          empty hint — but only when there are no group matches to fall back on. */}
      {rows.length === 0 && state.status === 'loading' && (
        <View style={styles.pickerCenter}>
          <ActivityIndicator color={colors.accent.coral} />
        </View>
      )}

      {rows.length === 0 && state.status === 'error' && (
        <View style={styles.pickerCenter}>
          <Text variant="body" color={colors.text.secondary} style={styles.pickerCenterText}>
            Couldn’t load people. {state.message}
          </Text>
          <TouchableOpacity onPress={reload} hitSlop={8}>
            <Text variant="bodyStrong" color={colors.accent.coral}>
              Try again
            </Text>
          </TouchableOpacity>
        </View>
      )}

      {rows.length === 0 && state.status === 'ready' && (
        <View style={styles.pickerCenter}>
          <Text variant="body" color={colors.text.secondary} style={styles.pickerCenterText}>
            {term.trim()
              ? `No match for “${term.trim()}”. Check the spelling or try their full @username.`
              : emptyHint}
          </Text>
        </View>
      )}

      {rows.length > 0 && (
        <FlatList
          style={fill ? styles.pickerListFill : styles.pickerList}
          data={rows}
          keyExtractor={(row) =>
            row.kind === 'group' ? `g:${row.group.roomId}` : `p:${row.user.userId}`
          }
          ItemSeparatorComponent={() => <View style={styles.separator} />}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item }) =>
            item.kind === 'group' ? (
              <GroupRow group={item.group} bridge={bridge} onPress={() => onOpenGroup?.(item.group.roomId, item.group.title)} />
            ) : (
              <PersonRow
                user={item.user}
                bridge={bridge}
                name={displayNameWithNickname(nicknames[item.user.userId], item.user.userId)}
                selected={isSelected(item.user.userId)}
                onPress={() => toggle(item.user)}
                // The synthesised MXID row shows the full address so it's clear you're
                // starting a chat with that exact account (not a resolved contact).
                subtitle={item.isCandidate ? item.user.userId : undefined}
              />
            )
          }
        />
      )}

      {selected.length > 0 && (
        <GradientGlowButton
          title={submitLabel(selected.length)}
          onPress={submit}
          busy={busy}
          style={styles.pickerNext}
          testID="picker-next"
        />
      )}
    </View>
  );
}

function PersonRow({
  user,
  bridge,
  name,
  selected,
  onPress,
  subtitle,
}: {
  user: DirectoryUser;
  bridge: MatrixBridge;
  // Label to show (nickname if set, else the derived account name).
  name: string;
  selected: boolean;
  onPress: () => void;
  subtitle?: string;
}) {
  return (
    <TouchableOpacity
      style={styles.row}
      onPress={onPress}
      activeOpacity={0.7}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      testID={`person-${user.userId}`}
    >
      <UserAvatar
        bridge={bridge}
        userId={user.userId}
        name={name}
        avatarUrl={user.avatarUrl}
        size={52}
      />
      <View style={styles.rowBody}>
        <Text variant="bodyStrong" numberOfLines={1}>
          {name}
        </Text>
        {subtitle && (
          <Text variant="meta" color={colors.text.tertiary} numberOfLines={1} style={styles.subtitle}>
            {subtitle}
          </Text>
        )}
      </View>
      <View style={[styles.checkbox, selected && styles.checkboxOn]}>
        {selected && <Icon name="check" size={15} color={colors.text.onAccent} />}
      </View>
    </TouchableOpacity>
  );
}

// A group-chat result: tapping opens the existing room (navigation) rather than
// selecting a person. No checkbox — it's a jump, not part of the DM/group you're building.
function GroupRow({
  group,
  bridge,
  onPress,
}: {
  group: GroupPickerItem;
  bridge: MatrixBridge;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity
      style={styles.row}
      onPress={onPress}
      activeOpacity={0.7}
      testID={`group-${group.roomId}`}
    >
      <UserAvatar
        bridge={bridge}
        userId={group.roomId}
        name={group.title}
        avatarUrl={group.avatarUrl}
        size={52}
      />
      <View style={styles.rowBody}>
        <Text variant="bodyStrong" numberOfLines={1}>
          {group.title}
        </Text>
        <Text variant="meta" color={colors.text.tertiary} numberOfLines={1} style={styles.subtitle}>
          {group.memberCount} people
        </Text>
      </View>
      <Icon name="chevron-right" size={20} color={colors.text.tertiary} />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  bodyFill: { flex: 1 },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.xl,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    borderWidth: 1,
    borderColor: colors.bg.divider,
    borderRadius: radius.md,
    backgroundColor: colors.bg.secondary,
  },
  searchInput: {
    flex: 1,
    paddingVertical: spacing.md,
    fontFamily: fonts.regular,
    fontSize: 16,
    color: colors.text.primary,
  },
  modalError: { marginHorizontal: spacing.xl, marginBottom: spacing.sm },
  pickerCenter: { paddingVertical: spacing.xxl, alignItems: 'center', gap: spacing.md },
  pickerCenterText: { textAlign: 'center', marginHorizontal: spacing.xxl },
  pickerList: { flexShrink: 1 },
  pickerListFill: { flex: 1 },
  pickerNext: { marginHorizontal: spacing.xl, marginTop: spacing.md },
  separator: { height: spacing.xs },
  // Flat, transparent rows — matching the redesigned chat list.
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    gap: spacing.md,
  },
  rowBody: { flex: 1 },
  subtitle: { marginTop: spacing.xs / 2 },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: radius.pill,
    borderWidth: 2,
    borderColor: colors.bg.divider,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxOn: { backgroundColor: colors.accent.coral, borderColor: colors.accent.coral },
});
