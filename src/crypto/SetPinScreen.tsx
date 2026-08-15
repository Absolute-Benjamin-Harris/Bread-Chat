import React, { useState } from 'react';
import { MatrixBridge } from '../bridge/MatrixBridge';
import { AuthScreen, ErrorText, Field, PrimaryButton } from '../auth/ui';
import { friendlyAuthError } from '../auth/authErrors';
import { colors, spacing, Text } from '../theme';
import { pinsMatch } from './pin';

/**
 * First device: set a 6-digit recovery PIN. Bootstraps cross-signing + secret
 * storage + key backup. Needs the account password for the one UIA step that
 * uploads device-signing keys.
 */
export function SetPinScreen({
  bridge,
  onDone,
  onSkip,
}: {
  bridge: MatrixBridge;
  onDone: () => void;
  onSkip?: () => void;
}) {
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError(null);
    if (!pinsMatch(pin, confirm)) return setError('Enter the same 6-digit PIN twice.');
    if (!password) return setError('Enter your account password to finish setup.');
    setBusy(true);
    try {
      await bridge.call('bootstrapSecureBackup', { pin, password });
      onDone();
    } catch (e) {
      setError(friendlyAuthError(e, 'setPin'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthScreen>
      <Text variant="display" style={styles.title}>
        Set a recovery PIN
      </Text>
      <Text variant="body" color={colors.text.secondary} style={styles.blurb}>
        Your PIN secures an encrypted backup of your messages and lets you read your history on a
        new device. Choose something you'll remember — if you lose it, that history can't be
        recovered.
      </Text>

      <Field
        label="Recovery PIN (6 digits)"
        placeholder="••••••"
        keyboardType="number-pad"
        secureTextEntry
        maxLength={6}
        value={pin}
        onChangeText={setPin}
      />
      <Field
        label="Confirm PIN"
        placeholder="••••••"
        keyboardType="number-pad"
        secureTextEntry
        maxLength={6}
        value={confirm}
        onChangeText={setConfirm}
      />
      <Field
        label="Account password"
        placeholder="your password"
        secureTextEntry
        value={password}
        onChangeText={setPassword}
        onSubmitEditing={submit}
      />

      <ErrorText>{error}</ErrorText>
      <PrimaryButton title="Turn on secure backup" onPress={submit} busy={busy} />

      {onSkip && (
        <Text variant="meta" color={colors.text.tertiary} onPress={onSkip} style={styles.skip}>
          Set up later
        </Text>
      )}
    </AuthScreen>
  );
}

const styles = {
  title: { marginTop: spacing.xl },
  blurb: { marginTop: spacing.sm, marginBottom: spacing.xl },
  skip: { marginTop: spacing.xl, textAlign: 'center' },
} as const;
