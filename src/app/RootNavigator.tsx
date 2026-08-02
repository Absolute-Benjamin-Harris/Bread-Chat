import React from 'react';
import { StyleSheet, View } from 'react-native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { MatrixBridge } from '../bridge/MatrixBridge';
import { Session } from '../auth/session';
import { LoginScreen } from '../auth/LoginScreen';
import { SignupScreen } from '../auth/SignupScreen';
import { SetPinScreen } from '../crypto/SetPinScreen';
import { EnterPinScreen } from '../crypto/EnterPinScreen';
import { AppProvider } from './AppContext';
import { AppNavigator } from './AppNavigator';
import { MessageNotifications } from '../rooms/useMessageNotifications';
import { GradientSpinner } from '../theme';

// The app's outermost stack. Which screens exist depends on auth + crypto state
// (React Navigation's "authentication flow" pattern): when the state flips, the
// screen set changes and native-stack animates the swap — so login → PIN → app
// slide like any other push, instead of the old instant conditional renders.
// State stays owned by App; screens receive their callbacks via render props.
export type RootStackParamList = {
  Splash: undefined;
  Login: undefined;
  Signup: undefined;
  SetPin: undefined;
  EnterPin: undefined;
  Main: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();

type Props = {
  status: 'loading' | 'signedOut' | 'signedIn';
  // Signed in, but the crypto check hasn't reported back yet (brief).
  checkingCrypto: boolean;
  // Which PIN screen to gate on, or null once set up / skipped / unlocked.
  pinGate: 'bootstrap' | 'unlock' | null;
  bridge: MatrixBridge;
  session: Session | null;
  onLogin: (baseUrl: string, username: string, password: string) => Promise<void>;
  onRegister: (
    baseUrl: string,
    token: string,
    username: string,
    password: string,
  ) => Promise<void>;
  onLogout: () => void;
  onCryptoDone: () => void;
  onCryptoSkip: () => void;
};

// Transparent spinner shown while auth restores or the crypto state resolves; the
// app-root TextureBackground shows through. No slide — it's a momentary placeholder.
function SplashScreen() {
  return (
    <View style={styles.center}>
      <GradientSpinner size={48} />
    </View>
  );
}

export function RootNavigator({
  status,
  checkingCrypto,
  pinGate,
  bridge,
  session,
  onLogin,
  onRegister,
  onLogout,
  onCryptoDone,
  onCryptoSkip,
}: Props) {
  return (
    <Stack.Navigator
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: 'transparent' },
      }}
    >
      {status === 'loading' || checkingCrypto ? (
        <Stack.Screen name="Splash" component={SplashScreen} options={{ animation: 'none' }} />
      ) : status === 'signedOut' ? (
        <>
          <Stack.Screen name="Login">
            {({ navigation }) => (
              <LoginScreen
                onSubmit={onLogin}
                onSwitchToSignup={() => navigation.navigate('Signup')}
              />
            )}
          </Stack.Screen>
          <Stack.Screen name="Signup">
            {({ navigation }) => (
              <SignupScreen onSubmit={onRegister} onSwitchToLogin={() => navigation.goBack()} />
            )}
          </Stack.Screen>
        </>
      ) : pinGate === 'bootstrap' ? (
        <Stack.Screen name="SetPin">
          {() => <SetPinScreen bridge={bridge} onDone={onCryptoDone} onSkip={onCryptoSkip} />}
        </Stack.Screen>
      ) : pinGate === 'unlock' ? (
        <Stack.Screen name="EnterPin">
          {() =>
            session ? (
              <EnterPinScreen
                bridge={bridge}
                session={session}
                onDone={onCryptoDone}
                onSkip={onCryptoSkip}
              />
            ) : (
              <SplashScreen />
            )
          }
        </Stack.Screen>
      ) : (
        <Stack.Screen name="Main">
          {() =>
            session ? (
              <AppProvider bridge={bridge} session={session} onLogout={onLogout}>
                <MessageNotifications />
                <AppNavigator />
              </AppProvider>
            ) : (
              <SplashScreen />
            )
          }
        </Stack.Screen>
      )}
    </Stack.Navigator>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
