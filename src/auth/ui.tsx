import React from 'react';
import { ScrollView, StyleSheet, TextInput, TextInputProps, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, fonts, GradientGlowButton, radius, spacing, Text } from '../theme';

/** Shared auth layout: respects the notch (SafeAreaView), avoids the keyboard,
 *  and scrolls on small screens so the submit button is always reachable. */
export function AuthScreen({ children }: { children: React.ReactNode }) {
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function Field({ label, ...props }: { label: string } & TextInputProps) {
  return (
    <View style={styles.field}>
      <Text variant="label" color={colors.text.secondary} style={styles.label}>
        {label}
      </Text>
      <TextInput
        style={styles.input}
        autoCapitalize="none"
        autoCorrect={false}
        placeholderTextColor={colors.text.tertiary}
        {...props}
      />
    </View>
  );
}

export function PrimaryButton({
  title,
  onPress,
  busy,
  disabled,
  testID,
}: {
  title: string;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
  testID?: string;
}) {
  return (
    <GradientGlowButton
      title={title}
      onPress={onPress}
      busy={busy}
      disabled={disabled}
      testID={testID}
      style={styles.button}
    />
  );
}

export function ErrorText({ children }: { children?: string | null }) {
  if (!children) return null;
  return (
    <Text variant="body" color={colors.semantic.error} style={styles.error}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 }, // transparent — the app-root texture shows through
  flex: { flex: 1 },
  scroll: { padding: spacing.xl, flexGrow: 1 },
  field: { marginBottom: spacing.lg },
  label: { marginBottom: spacing.xs + 2 },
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
  button: { marginTop: spacing.xs },
  error: { marginBottom: spacing.md },
});
