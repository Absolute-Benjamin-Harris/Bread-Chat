import React, { useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { initialWindowMetrics, SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { AppStackParamList } from '../app/AppNavigator';
import { colors, Icon, radius, spacing, Surface, Text } from '../theme';
import { useApp } from '../app/AppContext';
import { ScreenHeader } from './ScreenHeader';
import { deleteAccount as deleteAccountAction } from './deleteAccount';
import {
  CryptoLog,
  DebugConnection,
  DebugInfo,
  deletedSessionsMessage,
  formatCryptoLogSection,
  formatDebugReport,
} from './debugReport';
import { loadPushOutcomes, loadPusherStatus } from '../rooms/pushBackgroundTask';
import {
  formatPushSection,
  parseOutcomes,
  PushOutcome,
  PUSH_OUTCOME_LIMIT,
} from '../rooms/pushDiagnostics';

type Props = NativeStackScreenProps<AppStackParamList, 'Settings'>;

// Reachability + round-trip latency to the homeserver: a few quick GETs to the
// unauthenticated /versions endpoint (median of what succeeds). The per-request
// samples also go in the report IN ORDER: the platform HTTP stack pools the
// connection, so the first request pays DNS+TCP+TLS while the rest ride the warm
// connection — cold-vs-warm is what attributes a slow report to the network path
// rather than the app (see DebugConnection.samples).
async function pingServer(homeserver: string): Promise<DebugConnection> {
  const url = homeserver.replace(/\/+$/, '') + '/_matrix/client/versions';
  const times: number[] = [];
  for (let i = 0; i < 3; i++) {
    const t0 = Date.now();
    try {
      const res = await fetch(url, { method: 'GET' });
      if (res.ok) times.push(Date.now() - t0);
    } catch {
      /* unreachable — leave it out */
    }
  }
  if (times.length === 0) return { reachable: false, latencyMs: null };
  const sorted = [...times].sort((a, b) => a - b);
  return {
    reachable: true,
    latencyMs: sorted[Math.floor(sorted.length / 2)],
    samples: times,
  };
}

// Settings, pushed from Profile. Currently hosts the Diagnostics tool: a one-tap
// snapshot of connection + encryption health that a user can copy and send to us to
// help classify decryption failures. Metadata only — no message content or tokens.
export function SettingsScreen({ navigation }: Props) {
  const { bridge, onLogout } = useApp();
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // Crypto-log capture window (clear the ring → reproduce → run diagnostics).
  const [capturing, setCapturing] = useState(false);
  const [captureStarted, setCaptureStarted] = useState(false);

  // "Log out other sessions" — password-gated cleanup of this account's device sprawl.
  const [showPw, setShowPw] = useState(false);
  const [password, setPassword] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [pwResult, setPwResult] = useState<string | null>(null);

  const closePw = () => {
    setShowPw(false);
    setPassword('');
    setPwResult(null);
    setPwBusy(false);
  };

  // "Delete account" — permanent, password-gated account deactivation on the server.
  const [showDelete, setShowDelete] = useState(false);
  const [deletePw, setDeletePw] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const closeDelete = () => {
    setShowDelete(false);
    setDeletePw('');
    setDeleteError(null);
    setDeleteBusy(false);
  };

  const deleteAccount = async () => {
    if (deleteBusy || !deletePw) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      // Server-side delete, then (only on success) the app's normal sign-out — which
      // wipes the local session and returns to sign-in, unmounting this screen (so no
      // need to clear busy on the happy path).
      await deleteAccountAction(bridge, deletePw, onLogout);
    } catch (e) {
      // Wrong password or server error: stay signed in and surface why.
      setDeleteError(`Couldn't delete your account — check your password.\n${String(e)}`);
      setDeleteBusy(false);
    }
  };

  const logoutOthers = async () => {
    if (pwBusy || !password) return;
    setPwBusy(true);
    setPwResult(null);
    try {
      const r = await bridge.call<{ deleted: number }>('deleteOtherDevices', { password });
      setPwResult(deletedSessionsMessage(r.deleted));
      setPassword('');
    } catch (e) {
      setPwResult(`Couldn't remove sessions — check your password.\n${String(e)}`);
    } finally {
      setPwBusy(false);
    }
  };

  const runDiagnostics = async () => {
    if (loading) return;
    setLoading(true);
    try {
      const info = await bridge.call<DebugInfo>('getDebugInfo', {});
      const conn = await pingServer(info.homeserver);
      // Crypto-log tail (matrix-sdk-crypto tracing): shows whether a missing message's
      // room key failed decryption (logged) or never arrived (silent). Best-effort — a
      // core without the RPC just omits the section.
      let cryptoSection = '';
      try {
        cryptoSection = formatCryptoLogSection(await bridge.call<CryptoLog>('getCryptoLog', {}));
      } catch {
        /* section omitted */
      }
      // Which stage the last few background pushes reached — the difference between a
      // gateway/payload problem and an on-device decrypt problem. Merge the Android/foreground
      // trail (SecureStore) with the iOS NSE's trail (App-Group UserDefaults, read natively):
      // the NSE runs in its own process and can't write the app's private SecureStore.
      let nseOutcomes: PushOutcome[] = [];
      try {
        const raw = await bridge.call<unknown>('readNsePushOutcomes');
        nseOutcomes = parseOutcomes(typeof raw === 'string' ? raw : JSON.stringify(raw));
      } catch {
        /* iOS-only RPC; absent on Android / older native builds */
      }
      const outcomes = [...(await loadPushOutcomes()), ...nseOutcomes]
        .sort((a, b) => a.at - b.at)
        .slice(-PUSH_OUTCOME_LIMIT);
      const pushSection = formatPushSection(outcomes, Date.now(), await loadPusherStatus());
      setReport(formatDebugReport(info, conn, Date.now()) + pushSection + cryptoSection);
    } catch (e) {
      setReport(`Couldn't gather diagnostics:\n${String(e)}`);
    } finally {
      setLoading(false);
    }
  };

  // Empty the native crypto-log ring so the next report covers ONLY what happens from
  // here on. Without this the interesting moment can sit outside the captured window:
  // tap this, reproduce the missing message, then run diagnostics.
  const startCryptoCapture = async () => {
    if (capturing) return;
    setCapturing(true);
    try {
      await bridge.call('clearCryptoLog');
      setCaptureStarted(true);
    } catch {
      /* older core without the RPC — the report just carries the un-cleared ring */
    } finally {
      setCapturing(false);
    }
  };

  const copy = async () => {
    if (!report) return;
    await Clipboard.setStringAsync(report);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const close = () => {
    setReport(null);
    setCopied(false);
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScreenHeader title="Settings" onBack={() => navigation.goBack()} />
      <View style={styles.body}>
        <Surface variant="elevated" style={styles.card}>
          <TouchableOpacity
            style={styles.row}
            onPress={() => navigation.navigate('ServerInfo')}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel="Server info"
            testID="settings-server-info"
          >
            <Icon name="server" size={20} color={colors.text.secondary} />
            <Text variant="body" style={styles.rowLabel}>
              Server Info
            </Text>
            <Icon name="chevron-right" size={18} color={colors.text.tertiary} />
          </TouchableOpacity>
        </Surface>

        <Text variant="label" color={colors.text.tertiary} style={[styles.sectionLabel, styles.sectionGap]}>
          Diagnostics
        </Text>
        <Surface variant="elevated" style={styles.card}>
          <TouchableOpacity
            style={styles.row}
            onPress={runDiagnostics}
            disabled={loading}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel="Run diagnostics"
          >
            <Icon name="activity" size={20} color={colors.text.secondary} />
            <Text variant="body" style={styles.rowLabel}>
              Run diagnostics
            </Text>
            {loading ? (
              <ActivityIndicator color={colors.text.tertiary} />
            ) : (
              <Icon name="chevron-right" size={18} color={colors.text.tertiary} />
            )}
          </TouchableOpacity>
          <View style={styles.divider} />
          <TouchableOpacity
            style={styles.row}
            onPress={startCryptoCapture}
            disabled={capturing}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel="Start crypto capture"
            testID="settings-start-capture"
          >
            <Icon name="refresh-cw" size={20} color={colors.text.secondary} />
            <Text variant="body" style={styles.rowLabel}>
              {captureStarted ? 'Capture started — reproduce, then run diagnostics' : 'Start crypto capture'}
            </Text>
            {capturing ? (
              <ActivityIndicator color={colors.text.tertiary} />
            ) : (
              <Icon
                name={captureStarted ? 'check' : 'chevron-right'}
                size={18}
                color={colors.text.tertiary}
              />
            )}
          </TouchableOpacity>
          <View style={styles.divider} />
          <TouchableOpacity
            style={styles.row}
            onPress={() => {
              setPwResult(null);
              setShowPw(true);
            }}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel="Log out other sessions"
          >
            <Icon name="log-out" size={20} color={colors.text.secondary} />
            <Text variant="body" style={styles.rowLabel}>
              Log out other sessions
            </Text>
            <Icon name="chevron-right" size={18} color={colors.text.tertiary} />
          </TouchableOpacity>
        </Surface>
        <Text variant="meta" color={colors.text.tertiary} style={styles.hint}>
          Diagnostics gathers connection + encryption health you can copy and send to us —
          no message content or passwords. To chase a missing message: tap "Start crypto
          capture", have the other person send it, then run diagnostics. "Log out other
          sessions" removes your old devices (keeping this one).
        </Text>

        <Text variant="label" color={colors.text.tertiary} style={[styles.sectionLabel, styles.sectionGap]}>
          Account
        </Text>
        <Surface variant="elevated" style={styles.card}>
          <TouchableOpacity
            style={styles.row}
            onPress={() => {
              setDeleteError(null);
              setShowDelete(true);
            }}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel="Delete account"
            testID="settings-delete-account"
          >
            <Icon name="trash-2" size={20} color={colors.semantic.destructive} />
            <Text variant="body" color={colors.semantic.destructive} style={styles.rowLabel}>
              Delete account
            </Text>
            <Icon name="chevron-right" size={18} color={colors.text.tertiary} />
          </TouchableOpacity>
        </Surface>
        <Text variant="meta" color={colors.text.tertiary} style={styles.hint}>
          Permanently deletes your account from the server. This can't be undone — your
          username can never be used again, and you'll be signed out on this device.
        </Text>
      </View>

      {/* Password-gated device cleanup. Matrix requires re-auth to delete devices. */}
      <Modal visible={showPw} animationType="fade" transparent onRequestClose={closePw}>
        <View style={styles.pwBackdrop}>
          <Surface variant="elevated" style={styles.pwCard}>
            <Text variant="heading">Log out other sessions</Text>
            <Text variant="meta" color={colors.text.secondary} style={styles.pwHint}>
              Signs out and removes all your other devices, keeping this one. Enter your
              password to confirm.
            </Text>
            <TextInput
              style={styles.pwInput}
              secureTextEntry
              autoFocus
              placeholder="Password"
              placeholderTextColor={colors.text.tertiary}
              value={password}
              onChangeText={setPassword}
              onSubmitEditing={logoutOthers}
            />
            {pwResult ? (
              <Text variant="meta" color={colors.text.secondary} style={styles.pwResult}>
                {pwResult}
              </Text>
            ) : null}
            <View style={styles.pwActions}>
              <TouchableOpacity onPress={closePw} accessibilityRole="button" hitSlop={8}>
                <Text variant="body" color={colors.text.secondary}>
                  {pwResult && !pwBusy ? 'Done' : 'Cancel'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={logoutOthers}
                disabled={pwBusy || !password}
                accessibilityRole="button"
                hitSlop={8}
              >
                {pwBusy ? (
                  <ActivityIndicator color={colors.accent.coral} />
                ) : (
                  <Text variant="bodyStrong" color={password ? colors.accent.coral : colors.text.tertiary}>
                    Log out others
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </Surface>
        </View>
      </Modal>

      {/* Permanent account deletion. Matrix requires re-auth (password) to deactivate. */}
      <Modal visible={showDelete} animationType="fade" transparent onRequestClose={closeDelete}>
        <View style={styles.pwBackdrop}>
          <Surface variant="elevated" style={styles.pwCard}>
            <Text variant="heading" color={colors.semantic.destructive}>
              Delete account
            </Text>
            <Text variant="meta" color={colors.text.secondary} style={styles.pwHint}>
              This permanently deletes your account from the server and cannot be undone.
              Your username can never be reused. Enter your password to confirm.
            </Text>
            <TextInput
              style={styles.pwInput}
              secureTextEntry
              autoFocus
              placeholder="Password"
              placeholderTextColor={colors.text.tertiary}
              value={deletePw}
              onChangeText={setDeletePw}
              onSubmitEditing={deleteAccount}
              testID="delete-account-password"
            />
            {deleteError ? (
              <Text variant="meta" color={colors.semantic.error} style={styles.pwResult}>
                {deleteError}
              </Text>
            ) : null}
            <View style={styles.pwActions}>
              <TouchableOpacity onPress={closeDelete} accessibilityRole="button" hitSlop={8}>
                <Text variant="body" color={colors.text.secondary}>
                  Cancel
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={deleteAccount}
                disabled={deleteBusy || !deletePw}
                accessibilityRole="button"
                hitSlop={8}
                testID="delete-account-confirm"
              >
                {deleteBusy ? (
                  <ActivityIndicator color={colors.semantic.destructive} />
                ) : (
                  <Text
                    variant="bodyStrong"
                    color={deletePw ? colors.semantic.destructive : colors.text.tertiary}
                  >
                    Delete account
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </Surface>
        </View>
      </Modal>

      <Modal visible={report != null} animationType="slide" onRequestClose={close}>
        {/* A Modal renders outside the root SafeAreaProvider, so it needs (a) its own
            opaque background — the root texture doesn't show through, else it's white — and
            (b) a nested provider seeded with initialWindowMetrics, or the header/back button
            sits under the status bar (clock) and can't be tapped. */}
        <SafeAreaProvider initialMetrics={initialWindowMetrics}>
          <SafeAreaView style={styles.modalSafe} edges={['top', 'bottom']}>
            <ScreenHeader title="Diagnostics" onBack={close} />
            <ScrollView contentContainerStyle={styles.reportBody}>
              <Text style={styles.mono} color={colors.text.primary}>
                {report}
              </Text>
            </ScrollView>
            <TouchableOpacity
              style={styles.copyBtn}
              onPress={copy}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel="Copy diagnostics"
            >
              <Icon name={copied ? 'check' : 'copy'} size={18} color={colors.text.onAccent} />
              <Text variant="bodyStrong" color={colors.text.onAccent} style={styles.copyText}>
                {copied ? 'Copied' : 'Copy'}
              </Text>
            </TouchableOpacity>
          </SafeAreaView>
        </SafeAreaProvider>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  modalSafe: { flex: 1, backgroundColor: colors.bg.primary },
  body: { paddingHorizontal: spacing.xl, paddingTop: spacing.md },
  sectionLabel: {
    textTransform: 'uppercase',
    marginBottom: spacing.sm,
    marginLeft: spacing.xs,
  },
  sectionGap: { marginTop: spacing.lg },
  card: { padding: 0, overflow: 'hidden' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
  },
  rowLabel: { flex: 1 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.bg.divider, marginLeft: 48 },
  hint: { marginTop: spacing.sm, marginLeft: spacing.xs, lineHeight: 18 },
  pwBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  pwCard: { padding: spacing.lg, gap: spacing.sm, borderRadius: radius.lg },
  pwHint: { lineHeight: 18 },
  pwInput: {
    marginTop: spacing.xs,
    backgroundColor: colors.bg.secondary,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    color: colors.text.primary,
    fontSize: 16,
  },
  pwResult: { marginTop: spacing.xs, lineHeight: 18 },
  pwActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.xl,
    marginTop: spacing.sm,
  },
  reportBody: { padding: spacing.lg },
  mono: {
    fontFamily: 'Courier',
    fontSize: 13,
    lineHeight: 19,
  },
  copyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    margin: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.accent.coral,
  },
  copyText: {},
});
