import React, { useState } from 'react';
import { MatrixBridge } from '../bridge/MatrixBridge';
import { Session } from '../auth/session';
import { AuthScreen, ErrorText, Field, PrimaryButton } from '../auth/ui';
import { colors, spacing, Text } from '../theme';
import { isValidPin } from './pin';

/**
 * New device: enter the recovery PIN to restore key backup (history decrypts)
 * and self-verify this device.
 */
export function EnterPinScreen({
  bridge,
  session,
  onDone,
  onSkip,
}: {
  bridge: MatrixBridge;
  session: Session;
  onDone: () => void;
  onSkip?: () => void;
}) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError(null);
    if (!isValidPin(pin)) return setError('Enter your 6-digit recovery PIN.');
    setBusy(true);
    try {
      // Unlock SSSS with the PIN: imports cross-signing + the megolm backup key into
      // the native crypto store so history decrypts. Wrong PIN → the native call rejects.
      await bridge.call('unlockWithPin', { pin });
      onDone();
    } catch {
      setError('Could not unlock with that PIN.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthScreen>
      <Text variant="display" style={styles.title}>
        Restore your messages
      </Text>
      <Text variant="body" color={colors.text.secondary} style={styles.blurb}>
        Enter your recovery PIN to unlock your message history on this device and mark it as
        trusted.
      </Text>

      <Field
        label="Recovery PIN (6 digits)"
        placeholder="••••••"
        keyboardType="number-pad"
        secureTextEntry
        maxLength={6}
        value={pin}
        onChangeText={setPin}
        onSubmitEditing={submit}
      />

      <ErrorText>{error}</ErrorText>
      <PrimaryButton title="Unlock" onPress={submit} busy={busy} />

      {onSkip && (
        <Text variant="meta" color={colors.text.tertiary} onPress={onSkip} style={styles.skip}>
          Skip for now (new messages still work; history stays locked)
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
