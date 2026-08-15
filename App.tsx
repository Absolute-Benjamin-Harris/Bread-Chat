import { StatusBar } from 'expo-status-bar';
import { useMemo, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { DarkTheme, NavigationContainer, type Theme } from '@react-navigation/native';
import {
  useFonts,
  Commissioner_400Regular,
  Commissioner_500Medium,
  Commissioner_600SemiBold,
  Commissioner_700Bold,
} from '@expo-google-fonts/commissioner';
import { useAuth } from './src/auth/useAuth';
import { nativeBridge } from './src/bridge/nativeMatrix';
import { RootNavigator } from './src/app/RootNavigator';
import { navigationRef } from './src/app/navigationRef';
import { useCrypto } from './src/crypto/useCrypto';
import { useForegroundCryptoRefresh } from './src/crypto/useForegroundCryptoRefresh';
import { colors, GradientSpinner, TextureBackground } from './src/theme';

// Transparent scenes so the app-root TextureBackground shows through; brand accent
// drives the navigator's tint.
const navTheme: Theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    primary: colors.accent.coral,
    background: 'transparent',
    card: 'transparent',
    text: colors.text.primary,
    border: colors.bg.divider,
  },
};

export default function App() {
  // The whole app talks to the native Rust SDK through this one bridge.
  const bridge = useMemo(() => nativeBridge(), []);
  const { state, login, register, logout } = useAuth(bridge);
  const { needs, refresh: refreshCrypto } = useCrypto(bridge, state.status === 'signedIn');
  // On foregrounding, reload crypto state the NSE / share extension wrote while away.
  useForegroundCryptoRefresh(bridge, state.status === 'signedIn');
  const [cryptoSkipped, setCryptoSkipped] = useState(false);

  // Signed in, but useCrypto hasn't reported yet → show the splash, not a PIN gate.
  const checkingCrypto = state.status === 'signedIn' && needs == null;
  // Which PIN screen (if any) gates entry to the app.
  const pinGate = !cryptoSkipped && (needs === 'bootstrap' || needs === 'unlock') ? needs : null;
  const session = state.status === 'signedIn' ? state.session : null;

  const [fontsLoaded, fontError] = useFonts({
    Commissioner_400Regular,
    Commissioner_500Medium,
    Commissioner_600SemiBold,
    Commissioner_700Bold,
    // Full Unicode-16 colour emoji font — Android ONLY. Android's system font is missing
    // flags and the newest emojis (they render blank), so the emoji picker applies this
    // font, but ONLY on Android (EmojiPickerModal gates it on Platform.OS). It's a
    // CBDT/CBLC bitmap font that iOS CoreText rejects as an "invalid font file"; loading it
    // on iOS makes useFonts reject, so `fontsLoaded` never flips true and the app hangs on
    // the splash forever. iOS renders emoji with Apple Color Emoji, so skip it there.
    ...(Platform.OS === 'android'
      ? { NotoColorEmoji: require('./assets/NotoColorEmoji.ttf') }
      : {}),
  });

  // Reset crypto gating on logout; auth flips to signedOut, which unmounts the
  // navigator (so its tab / new-chat state resets naturally on next sign-in).
  const handleLogout = () => {
    setCryptoSkipped(false);
    logout();
  };

  // Hold the UI until the type system is ready so text never flashes a fallback font —
  // but if a font FAILS to load, proceed anyway (system fallback) rather than hanging on
  // the splash forever. A brief font flash beats a bricked launch (see the NotoColorEmoji
  // note above).
  if (!fontsLoaded && !fontError) {
    return (
      <View style={styles.center}>
        <GradientSpinner size={48} />
        <StatusBar style="light" />
      </View>
    );
  }

  return (
    <GestureHandlerRootView style={styles.root}>
      <KeyboardProvider>
        <SafeAreaProvider>
        <TextureBackground />

        <NavigationContainer ref={navigationRef} theme={navTheme}>
          <RootNavigator
            status={state.status}
            checkingCrypto={checkingCrypto}
            pinGate={pinGate}
            bridge={bridge}
            session={session}
            onLogin={login}
            onRegister={register}
            onLogout={handleLogout}
            onCryptoDone={refreshCrypto}
            onCryptoSkip={() => setCryptoSkipped(true)}
          />
        </NavigationContainer>

        <StatusBar style="light" />
        </SafeAreaProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg.primary },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg.primary,
  },
});
