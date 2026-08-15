import React, { useState } from 'react';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useApp } from '../app/AppContext';
import { AppStackParamList } from '../app/AppNavigator';
import { colors, GradientGlowButton, spacing, Text } from '../theme';
import { Field } from '../auth/ui';
import { friendlyAuthError } from '../auth/authErrors';
import { validatePasswordChange } from './passwordChange';
import { ScreenHeader } from './ScreenHeader';

type Props = NativeStackScreenProps<AppStackParamList, 'ChangePassword'>;

// Change the account password, pushed from Profile: current password + the new one
// twice. Validation is the pure validatePasswordChange(); the host performs the UIA
// password change. Uses the app's standard Field inputs so it matches the login UI.
export function ChangePasswordScreen({ navigation }: Props) {
  const { bridge } = useApp();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const submit = async () => {
    setError(null);
    const err = validatePasswordChange({ current, next, confirm });
    if (err) return setError(err);
    setBusy(true);
    try {
      await bridge.call('changePassword', { currentPassword: current, newPassword: next });
      setDone(true);
    } catch (e) {
      setError(friendlyAuthError(e, 'changePassword'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScreenHeader title="Change Password" onBack={() => navigation.goBack()} />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior="padding"
      >
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          {done ? (
            <>
              <Text variant="body" color={colors.text.secondary} style={styles.doneText}>
                Your password has been changed. You’ve been signed out on your other devices.
              </Text>
              <GradientGlowButton title="Done" onPress={() => navigation.goBack()} testID="password-done" />
            </>
          ) : (
            <>
              <Field
                label="Current password"
                secureTextEntry
                value={current}
                onChangeText={setCurrent}
                testID="password-current"
              />
              <Field
                label="New password"
                secureTextEntry
                value={next}
                onChangeText={setNext}
                testID="password-new"
              />
              <Field
                label="Confirm new password"
                secureTextEntry
                value={confirm}
                onChangeText={setConfirm}
                onSubmitEditing={submit}
                testID="password-confirm"
              />
              <Text variant="meta" color={colors.text.tertiary} style={styles.hint}>
                For your security, changing your password signs you out on all your other devices.
              </Text>
              {error && (
                <Text variant="body" color={colors.semantic.error} style={styles.error}>
                  {error}
                </Text>
              )}
              <GradientGlowButton title="Update password" onPress={submit} busy={busy} testID="password-submit" />
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 }, // transparent — the app-root texture shows through
  flex: { flex: 1 },
  body: { padding: spacing.xl, flexGrow: 1 },
  error: { marginBottom: spacing.md },
  hint: { marginBottom: spacing.lg },
  doneText: { marginBottom: spacing.lg },
});
