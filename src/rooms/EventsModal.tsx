import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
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
import DateTimePicker from '@react-native-community/datetimepicker';
import { colors, elevation, fonts, Icon, radius, readableTextOn, spacing, Text, withAlpha } from '../theme';
import { MatrixBridge } from '../bridge/MatrixBridge';
import { EventCard, formatEventDate } from './EventCard';
import { EventWire, reactionsFromRsvps, rsvpKey } from './events';

// A sensible default: the next round hour, tomorrow.
function defaultWhen(): Date {
  const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
  d.setMinutes(0, 0, 0);
  return d;
}

/**
 * The Events menu, opened from chat info. Lists the room's events (each an RSVP-able EventCard)
 * and a form to create a new one (name + date/time). Creating posts the announcement into the
 * chat; RSVPs go through the same reaction toggles as the in-chat bubble.
 */
export function EventsModal({
  visible,
  onClose,
  accent,
  memberIds,
  me,
  nameFor,
  avatarFor,
  bridge,
  createEvent,
  editEvent,
  deleteEvent,
  getEvents,
  onRsvp,
}: {
  visible: boolean;
  onClose: () => void;
  accent: string;
  memberIds: string[];
  me: string;
  nameFor: (userId: string) => string;
  avatarFor: (userId: string) => string | null;
  bridge: MatrixBridge;
  createEvent: (name: string, startsAt: number) => Promise<{ eventId: string }>;
  editEvent: (eventId: string, name: string, startsAt: number) => Promise<void>;
  deleteEvent: (eventId: string) => Promise<void>;
  getEvents: () => Promise<EventWire[]>;
  onRsvp: (eventId: string, keys: string[]) => void;
}) {
  const [events, setEvents] = useState<EventWire[]>([]);
  const [loading, setLoading] = useState(false);
  const [composing, setComposing] = useState(false);
  // The event being edited (its id), or null when creating a new one.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [when, setWhen] = useState<Date>(defaultWhen());
  const [androidPicker, setAndroidPicker] = useState<'date' | 'time' | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setEvents(await getEvents());
    } catch {
      /* leave the current list; the menu is best-effort */
    } finally {
      setLoading(false);
    }
  }, [getEvents]);

  useEffect(() => {
    if (visible) void refresh();
  }, [visible, refresh]);

  const resetForm = () => {
    setComposing(false);
    setEditingId(null);
    setName('');
    setWhen(defaultWhen());
  };

  const startEdit = (e: EventWire) => {
    setEditingId(e.eventId);
    setName(e.name);
    setWhen(new Date(e.startsAt));
    setComposing(true);
  };

  const submit = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      if (editingId) {
        await editEvent(editingId, name.trim(), when.getTime());
      } else {
        const res = await createEvent(name.trim(), when.getTime());
        // The organiser is going by default — RSVP them on the new announcement.
        if (res?.eventId) onRsvp(res.eventId, [rsvpKey('going')]);
      }
      resetForm();
      await refresh();
      // The organiser RSVP / edit is still syncing; re-pull shortly so the menu reflects it.
      setTimeout(() => void refresh(), 700);
    } catch {
      /* keep the form so it can be retried */
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = (e: EventWire) => {
    Alert.alert('Delete event', `Delete “${e.name || 'this event'}”? This can’t be undone.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteEvent(e.eventId);
            await refresh();
          } catch {
            /* best-effort */
          }
        },
      },
    ]);
  };

  // RSVP then re-pull the list so the summary updates (reaction round-trips through sync).
  const rsvp = (eventId: string, keys: string[]) => {
    onRsvp(eventId, keys);
    setTimeout(() => void refresh(), 600);
  };

  // Android has no combined datetime mode: pick the date, then the time.
  const openAndroidPicker = () => setAndroidPicker('date');
  const onAndroidChange = (event: { type?: string }, picked?: Date) => {
    if (event.type === 'dismissed' || !picked) {
      setAndroidPicker(null);
      return;
    }
    if (androidPicker === 'date') {
      const next = new Date(when);
      next.setFullYear(picked.getFullYear(), picked.getMonth(), picked.getDate());
      setWhen(next);
      setAndroidPicker('time');
    } else {
      const next = new Date(when);
      next.setHours(picked.getHours(), picked.getMinutes(), 0, 0);
      setWhen(next);
      setAndroidPicker(null);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.backdrop} behavior="padding">
        <Pressable style={styles.backdropTop} onPress={onClose} accessibilityLabel="Close" />
        <View style={styles.card}>
          <View style={styles.grabber} />
          <View style={styles.cardHeader}>
            <View style={styles.headerSide} />
            <Text variant="title">Events</Text>
            <TouchableOpacity onPress={onClose} hitSlop={8} accessibilityLabel="Close">
              <Icon name="x" size={22} color={colors.text.secondary} />
            </TouchableOpacity>
          </View>

          {composing ? (
            <View style={styles.form}>
              <TextInput
                style={styles.input}
                placeholder="Event name"
                placeholderTextColor={colors.text.tertiary}
                value={name}
                onChangeText={setName}
                testID="event-name"
              />
              {Platform.OS === 'ios' ? (
                <View style={styles.iosPicker}>
                  <DateTimePicker
                    value={when}
                    mode="datetime"
                    display="inline"
                    onChange={(_e, d) => d && setWhen(d)}
                    accentColor={accent}
                  />
                </View>
              ) : (
                <>
                  <TouchableOpacity style={styles.dateBtn} onPress={openAndroidPicker}>
                    <Icon name="calendar" size={16} color={accent} />
                    <Text variant="body">{formatEventDate(when.getTime())}</Text>
                  </TouchableOpacity>
                  {androidPicker && (
                    <DateTimePicker value={when} mode={androidPicker} onChange={onAndroidChange} />
                  )}
                </>
              )}
              <View style={styles.formActions}>
                <TouchableOpacity style={styles.cancelBtn} onPress={resetForm} disabled={busy}>
                  <Text variant="button" color={colors.text.secondary}>
                    Cancel
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.createBtn, { backgroundColor: accent }, !name.trim() && styles.createBtnOff]}
                  onPress={submit}
                  disabled={!name.trim() || busy}
                  testID="event-create"
                >
                  {busy ? (
                    <ActivityIndicator color={readableTextOn(accent)} />
                  ) : (
                    <Text variant="button" color={readableTextOn(accent)}>
                      {editingId ? 'Save changes' : 'Create event'}
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            <TouchableOpacity
              style={[styles.newBtn, { backgroundColor: accent }]}
              onPress={() => setComposing(true)}
              activeOpacity={0.8}
              testID="event-new"
            >
              <Icon name="plus" size={16} color={readableTextOn(accent)} />
              <Text variant="bodyStrong" color={readableTextOn(accent)}>
                New event
              </Text>
            </TouchableOpacity>
          )}

          {loading && events.length === 0 ? (
            <ActivityIndicator style={styles.loading} color={colors.text.tertiary} />
          ) : events.length === 0 ? (
            <View style={styles.emptyState}>
              <View style={[styles.emptyDisc, { backgroundColor: withAlpha(accent, 0.15) }]}>
                <Icon name="calendar" size={26} color={accent} />
              </View>
              <Text variant="body" color={colors.text.secondary} style={styles.emptyTitle}>
                No events yet
              </Text>
              <Text variant="meta" color={colors.text.tertiary} style={styles.emptyHint}>
                Tap “New event” to plan something and let everyone RSVP.
              </Text>
            </View>
          ) : (
            <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
              {events.map((e) => (
                <EventCard
                  key={e.eventId}
                  eventId={e.eventId}
                  name={e.name}
                  startsAt={e.startsAt}
                  reactions={reactionsFromRsvps(e.rsvps, me)}
                  memberIds={memberIds}
                  me={me}
                  nameFor={nameFor}
                  avatarFor={avatarFor}
                  bridge={bridge}
                  accent={accent}
                  onRsvp={rsvp}
                  onEdit={() => startEdit(e)}
                  onDelete={() => confirmDelete(e)}
                />
              ))}
            </ScrollView>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: colors.bg.scrim },
  backdropTop: { flex: 1 },
  card: {
    backgroundColor: colors.bg.primary,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xl,
    maxHeight: '85%',
  },
  grabber: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.bg.divider,
    marginTop: spacing.sm,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.md,
  },
  headerSide: { width: 22 },
  newBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    marginBottom: spacing.md,
    ...elevation.card,
  },
  form: { marginBottom: spacing.md, gap: spacing.md },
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
  iosPicker: { alignItems: 'center' },
  dateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.bg.divider,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    backgroundColor: colors.bg.secondary,
  },
  formActions: { flexDirection: 'row', gap: spacing.sm },
  cancelBtn: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: spacing.md },
  createBtn: {
    flex: 2,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    minHeight: 48,
  },
  createBtnOff: { opacity: 0.5 },
  list: { marginTop: spacing.xs },
  loading: { marginVertical: spacing.xl },
  emptyState: { alignItems: 'center', marginVertical: spacing.xl, paddingHorizontal: spacing.lg, gap: spacing.sm },
  emptyDisc: { width: 56, height: 56, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { marginTop: spacing.xs },
  emptyHint: { textAlign: 'center' },
});
