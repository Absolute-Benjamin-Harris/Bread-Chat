import React, { useState } from 'react';
import { StyleSheet, TouchableOpacity } from 'react-native';
import { colors, spacing, Text } from '../theme';
import { normalizeUsername } from '../matrix/userId';
import { validateSignup } from './signupValidation';
import { AuthScreen, ErrorText, Field, PrimaryButton } from './ui';
import { friendlyAuthError } from './authErrors';

export function SignupScreen({
  onSubmit,
  onSwitchToLogin,
}: {
  onSubmit: (baseUrl: string, token: string, username: string, password: string) => Promise<void>;
  onSwitchToLogin: () => void;
}) {
  const [server, setServer] = useState('');
  const [token, setToken] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError(null);
    const v = validateSignup({ server, token, username, password, confirm });
    if (!v.ok) return setError(v.error);

    setBusy(true);
    try {
      await onSubmit(v.url, token.trim(), normalizeUsername(username), password);
    } catch (e) {
      setError(friendlyAuthError(e, 'signup'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthScreen>
      <Text variant="display" style={styles.title}>
        Bread Chat
      </Text>
      <Text variant="body" color={colors.text.secondary} style={styles.subtitle}>
        Create an account
      </Text>

      <Field
        label="Homeserver"
        placeholder="https://your-server.example"
        keyboardType="url"
        value={server}
        onChangeText={setServer}
        testID="signup-server"
      />
      <Field
        label="Registration token"
        placeholder="token"
        value={token}
        onChangeText={setToken}
        testID="signup-token"
      />
      <Field
        label="Username"
        placeholder="choose a username"
        value={username}
        onChangeText={(t) => setUsername(normalizeUsername(t))}
        testID="signup-username"
      />
      <Field
        label="Password"
        placeholder="choose a password"
        secureTextEntry
        value={password}
        onChangeText={setPassword}
        testID="signup-password"
      />
      <Field
        label="Confirm password"
        placeholder="re-enter your password"
        secureTextEntry
        value={confirm}
        onChangeText={setConfirm}
        onSubmitEditing={submit}
        testID="signup-confirm-password"
      />

      <ErrorText>{error}</ErrorText>
      <PrimaryButton title="Create account" onPress={submit} busy={busy} testID="signup-submit" />

      <TouchableOpacity style={styles.switch} onPress={onSwitchToLogin} disabled={busy}>
        <Text variant="meta" color={colors.text.secondary}>
          Already have an account?{' '}
          <Text variant="meta" color={colors.accent.coral}>
            Log in
          </Text>
        </Text>
      </TouchableOpacity>
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  title: { marginTop: spacing.xl },
  subtitle: { marginBottom: spacing.xl + spacing.xs },
  switch: { marginTop: spacing.xl, alignItems: 'center' },
});
