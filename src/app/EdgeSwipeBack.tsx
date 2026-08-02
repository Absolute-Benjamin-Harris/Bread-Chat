import React from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useNavigation } from '@react-navigation/native';
import { runOnJS } from 'react-native-reanimated';

// Android has no native edge-swipe-back — that's an iOS-only feature of native-stack's
// UINavigationController. Add a left-edge horizontal pan that pops the current screen, so
// Android gets iOS-like swipe-to-go-back (works with 3-button nav too). Wrapped around every
// screen via the navigator's `screenLayout`. No-op on iOS, where the native gesture handles it.
export function EdgeSwipeBack({ children }: { children: React.ReactNode }) {
  const navigation = useNavigation();

  const back = React.useCallback(() => {
    if (navigation.canGoBack()) navigation.goBack();
  }, [navigation]);

  const pan = React.useMemo(
    () =>
      Gesture.Pan()
        // Start only from the left ~30px; require clear horizontal intent so vertical
        // scrolls and taps pass straight through to the screen.
        .hitSlop({ left: 0, width: 30 })
        .activeOffsetX(25)
        .failOffsetY([-18, 18])
        .onEnd((e) => {
          if (e.translationX > 70 && e.velocityX >= 0) {
            runOnJS(back)();
          }
        }),
    [back],
  );

  if (Platform.OS !== 'android') return <>{children}</>;

  return (
    <GestureDetector gesture={pan}>
      <View style={styles.flex}>{children}</View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({ flex: { flex: 1 } });
