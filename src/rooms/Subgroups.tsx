import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { MatrixBridge } from '../bridge/MatrixBridge';
import { UserAvatar } from '../profile/UserAvatar';
import {
  Button,
  colors,
  fonts,
  Icon,
  radius,
  readableTextOn,
  spacing,
  Text,
} from '../theme';
import { RoomMember } from './useRoomMembers';
import { Subgroup, addSubgroup, editSubgroup, removeSubgroup } from './subgroupModel';

// How many member avatars a sub-group row shows before collapsing to a "+N" chip.
const MAX_FACES = 6;
const FACE = 30;

// The "Sub-groups" sheet, opened from the "Sub-groups" action button on the group-info
// page: lists each sub-group (its name with the members' profile pictures underneath)
// and lets you create / edit / delete them. The list is SHARED — `subgroups` comes from
// the room's synced state (useRoom) and `onChange` writes the whole next array back
// (setSubgroups), so everyone in the chat sees the same sub-groups. Membership is drawn
// from the group's own members.
export function SubgroupsModal({
  visible,
  subgroups,
  onChange,
  members,
  nameForMember,
  accent,
  bridge,
  onClose,
}: {
  visible: boolean;
  subgroups: Subgroup[];
  onChange: (next: Subgroup[]) => Promise<void>;
  members: RoomMember[];
  nameForMember: (m: RoomMember) => string;
  accent: string;
  bridge: MatrixBridge;
  onClose: () => void;
}) {
  const [editing, setEditing] = useState<Subgroup | 'new' | null>(null);

  // Drop any open editor when the sheet is dismissed.
  useEffect(() => {
    if (!visible) setEditing(null);
  }, [visible]);

  const byId = useMemo(() => {
    const map: Record<string, RoomMember> = {};
    for (const m of members) map[m.userId] = m;
    return map;
  }, [members]);

  // A single modal that swaps between the list and the editor: two stacked RN Modals
  // don't reliably present on iOS (the second silently no-ops), so opening an editor
  // switches this sheet's content in place rather than mounting a second Modal.
  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={editing ? () => setEditing(null) : onClose}
    >
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior="padding"
      >
        <Pressable
          style={styles.backdropTop}
          onPress={editing ? () => setEditing(null) : onClose}
          accessibilityLabel="Close"
        />
        {editing !== null ? (
          <SubgroupEditor
            key={editing === 'new' ? 'new' : editing.id}
            target={editing}
            subgroups={subgroups}
            onChange={onChange}
            members={members}
            nameForMember={nameForMember}
            accent={accent}
            bridge={bridge}
            onDone={() => setEditing(null)}
          />
        ) : (
          <View style={styles.card}>
            <View style={styles.grabber} />
            <View style={styles.cardHeader}>
              <View style={styles.headerSide} />
              <Text variant="title">Sub-groups</Text>
              <TouchableOpacity onPress={onClose} hitSlop={8} accessibilityLabel="Close">
                <Icon name="x" size={22} color={colors.text.secondary} />
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={[styles.newBtn, { backgroundColor: accent }]}
              onPress={() => setEditing('new')}
              activeOpacity={0.8}
              accessibilityLabel="New sub-group"
              testID="subgroup-new"
            >
              <Icon name="plus" size={16} color={readableTextOn(accent)} />
              <Text variant="bodyStrong" color={readableTextOn(accent)}>
                New sub-group
              </Text>
            </TouchableOpacity>

            {subgroups.length === 0 ? (
              <Text variant="meta" color={colors.text.tertiary} style={styles.emptyHint}>
                Group members into sub-groups — tap “New sub-group” to make one.
              </Text>
            ) : (
              <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
                {subgroups.map((sg) => (
                  <TouchableOpacity
                    key={sg.id}
                    style={styles.row}
                    activeOpacity={0.7}
                    onPress={() => setEditing(sg)}
                    testID={`subgroup-row-${sg.id}`}
                  >
                    <View style={styles.rowBody}>
                      <Text variant="bodyStrong" numberOfLines={1}>
                        {sg.name || 'Untitled'}
                      </Text>
                      <Text variant="meta" color={colors.text.secondary}>
                        {sg.userIds.length === 1 ? '1 person' : `${sg.userIds.length} people`}
                      </Text>
                      <Faces userIds={sg.userIds} byId={byId} nameForMember={nameForMember} bridge={bridge} />
                    </View>
                    <Icon name="chevron-right" size={18} color={colors.text.tertiary} />
                  </TouchableOpacity>
                ))}
              </ScrollView>
            )}
          </View>
        )}
      </KeyboardAvoidingView>
    </Modal>
  );
}

// Overlapping row of the sub-group members' profile pictures, capped at MAX_FACES
// with a trailing "+N" chip. Members no longer in the group are simply skipped.
function Faces({
  userIds,
  byId,
  nameForMember,
  bridge,
}: {
  userIds: string[];
  byId: Record<string, RoomMember>;
  nameForMember: (m: RoomMember) => string;
  bridge: MatrixBridge;
}) {
  const present = userIds.map((id) => byId[id]).filter(Boolean) as RoomMember[];
  if (present.length === 0) return null;
  const shown = present.slice(0, MAX_FACES);
  const extra = present.length - shown.length;
  return (
    <View style={styles.faces}>
      {shown.map((m, i) => (
        <View key={m.userId} style={[styles.face, i > 0 && styles.faceOverlap]}>
          <UserAvatar
            bridge={bridge}
            userId={m.userId}
            name={nameForMember(m)}
            avatarUrl={m.avatarUrl}
            size={FACE}
          />
        </View>
      ))}
      {extra > 0 && (
        <View style={[styles.face, styles.faceOverlap, styles.faceMore]}>
          <Text variant="meta" color={colors.text.secondary}>
            +{extra}
          </Text>
        </View>
      )}
    </View>
  );
}

// Create (target === 'new') or edit (target is a Subgroup) a sub-group: a name field
// plus a multi-select list of the group's members. Editing also offers Delete. Rendered
// as the SubgroupsModal's content (not its own Modal), so it re-mounts per target — the
// fields seed straight from `target` via useState initialisers.
function SubgroupEditor({
  target,
  subgroups,
  onChange,
  members,
  nameForMember,
  accent,
  bridge,
  onDone,
}: {
  target: Subgroup | 'new';
  subgroups: Subgroup[];
  onChange: (next: Subgroup[]) => Promise<void>;
  members: RoomMember[];
  nameForMember: (m: RoomMember) => string;
  accent: string;
  bridge: MatrixBridge;
  onDone: () => void;
}) {
  const existing = target !== 'new' ? target : null;
  const [name, setName] = useState(existing?.name ?? '');
  const [selected, setSelected] = useState<Set<string>>(new Set(existing?.userIds ?? []));
  const [saving, setSaving] = useState(false);

  const toggle = (userId: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  };

  const canSave = name.trim().length > 0 && selected.size > 0 && !saving;

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    // Preserve the group's member order in the stored list.
    const userIds = members.filter((m) => selected.has(m.userId)).map((m) => m.userId);
    const next = existing
      ? editSubgroup(subgroups, existing.id, { name, userIds })
      : addSubgroup(subgroups, name, userIds);
    try {
      await onChange(next);
      onDone();
    } catch {
      setSaving(false); // keep the editor open so the edit isn't lost
    }
  };

  const confirmDelete = () => {
    if (!existing) return;
    Alert.alert('Delete sub-group', `Delete “${existing.name || 'Untitled'}”?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          void onChange(removeSubgroup(subgroups, existing.id));
          onDone();
        },
      },
    ]);
  };

  return (
    <View style={styles.card}>
      <View style={styles.grabber} />
      <View style={styles.cardHeader}>
        <TouchableOpacity onPress={onDone} hitSlop={8} disabled={saving}>
          <Text variant="body" color={colors.text.secondary}>
            ‹ Back
          </Text>
        </TouchableOpacity>
        <Text variant="title">{existing ? 'Edit sub-group' : 'New sub-group'}</Text>
        <TouchableOpacity onPress={save} hitSlop={8} disabled={!canSave}>
          <Text variant="bodyStrong" color={canSave ? accent : colors.text.tertiary}>
            Save
          </Text>
        </TouchableOpacity>
      </View>

      <TextInput
        style={styles.nameInput}
        placeholder="Sub-group name"
        placeholderTextColor={colors.text.tertiary}
        value={name}
        onChangeText={setName}
        autoFocus={!existing}
        testID="subgroup-name-input"
      />

      <Text variant="meta" color={colors.text.tertiary} style={styles.pickHint}>
        Add members from the group.
      </Text>
      <ScrollView style={styles.memberList} keyboardShouldPersistTaps="handled">
        {members.map((m) => {
          const on = selected.has(m.userId);
          const label = nameForMember(m);
          return (
            <TouchableOpacity
              key={m.userId}
              style={styles.memberRow}
              onPress={() => toggle(m.userId)}
              activeOpacity={0.7}
              testID={`subgroup-member-${m.userId}`}
            >
              <UserAvatar
                bridge={bridge}
                userId={m.userId}
                name={label}
                avatarUrl={m.avatarUrl}
                size={40}
              />
              <Text variant="bodyStrong" numberOfLines={1} style={styles.memberName}>
                {label}
                {m.isSelf ? ' (You)' : ''}
              </Text>
              <View style={[styles.check, on && { backgroundColor: accent, borderColor: accent }]}>
                {on && <Icon name="check" size={14} color={readableTextOn(accent)} />}
              </View>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {existing && (
        <Button
          title="Delete sub-group"
          variant="destructive"
          onPress={confirmDelete}
          style={styles.deleteBtn}
          testID="subgroup-delete"
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  headerSide: { width: 22 },
  newBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    marginBottom: spacing.md,
  },
  list: { flexShrink: 1 },
  emptyHint: { paddingVertical: spacing.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
  },
  rowBody: { flex: 1, gap: spacing.xs },
  faces: { flexDirection: 'row', marginTop: spacing.xs },
  face: {
    width: FACE,
    height: FACE,
    borderRadius: radius.pill,
    borderWidth: 2,
    borderColor: colors.bg.primary,
  },
  faceOverlap: { marginLeft: -FACE / 3 },
  faceMore: {
    backgroundColor: colors.bg.elevated,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // Bottom-sheet edit modal — mirrors the rename/nicknames sheets on the details page.
  backdrop: { flex: 1, backgroundColor: colors.bg.scrim },
  backdropTop: { flex: 1 },
  grabber: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.bg.divider,
    marginBottom: spacing.md,
  },
  card: {
    backgroundColor: colors.bg.primary,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: colors.bg.divider,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xxl + spacing.sm,
    maxHeight: '85%',
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.lg,
  },
  nameInput: {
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
  pickHint: { marginTop: spacing.lg, marginBottom: spacing.sm },
  memberList: { flexShrink: 1 },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
  },
  memberName: { flex: 1 },
  check: {
    width: 24,
    height: 24,
    borderRadius: radius.pill,
    borderWidth: 2,
    borderColor: colors.bg.divider,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteBtn: { marginTop: spacing.lg },
});
