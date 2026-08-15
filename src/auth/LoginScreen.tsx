import React, { useState } from 'react';
import { StyleSheet, TouchableOpacity } from 'react-native';
import { colors, spacing, Text } from '../theme';
import { normalizeServerUrl } from './serverUrl';
import { normalizeUsername } from '../matrix/userId';
import { AuthScreen, ErrorText, Field, PrimaryButton } from './ui';
import { friendlyAuthError } from './authErrors';

export function LoginScreen({
  onSubmit,
  onSwitchToSignup,
}: {
  onSubmit: (baseUrl: string, username: string, password: string) => Promise<void>;
  onSwitchToSignup: () => void;
}) {
  const [server, setServer] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError(null);
    const norm = normalizeServerUrl(server);
    if (!norm.ok) return setError(norm.error);
    if (!username.trim() || !password) return setError('Enter your username and password.');

    setBusy(true);
    try {
      await onSubmit(norm.url, normalizeUsername(username), password);
    } catch (e) {
      setError(friendlyAuthError(e, 'login'));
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
        Log in
      </Text>

      <Field
        label="Homeserver"
        placeholder="https://your-server.example"
        keyboardType="url"
        value={server}
        onChangeText={setServer}
      />
      <Field
        label="Username"
        placeholder="username"
        value={username}
        onChangeText={(t) => setUsername(normalizeUsername(t))}
      />
      <Field
        label="Password"
        placeholder="password"
        secureTextEntry
        value={password}
        onChangeText={setPassword}
        onSubmitEditing={submit}
      />

      <ErrorText>{error}</ErrorText>
      <PrimaryButton title="Log in" onPress={submit} busy={busy} testID="login-submit" />

      <TouchableOpacity style={styles.switch} onPress={onSwitchToSignup} disabled={busy}>
        <Text variant="meta" color={colors.text.secondary}>
          Have a registration token?{' '}
          <Text variant="meta" color={colors.accent.coral}>
            Create an account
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
