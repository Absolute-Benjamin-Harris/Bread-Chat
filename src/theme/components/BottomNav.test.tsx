import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { BottomNav } from './BottomNav';

// The icon sets pull in expo-font, which doesn't resolve under the Node test env;
// the glyph is irrelevant here — we only assert wiring/behaviour.
jest.mock('@expo/vector-icons', () => ({
  Feather: 'Feather',
  MaterialCommunityIcons: 'MaterialCommunityIcons',
}));

// The docked bar reads the bottom safe-area inset, so it needs a provider. Seed
// fixed metrics so useSafeAreaInsets resolves synchronously under the test env.
const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};
const withSafeArea = (ui: React.ReactElement) => (
  <SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>
);

describe('BottomNav', () => {
  it('marks the active tab selected', async () => {
    const { getByTestId } = await render(withSafeArea(<BottomNav active="chats" />));

    expect(getByTestId('nav-chats').props.accessibilityState).toMatchObject({ selected: true });
    expect(getByTestId('nav-profile').props.accessibilityState).toMatchObject({ selected: false });
  });

  it('fires the tab callbacks when Chats / Profile are pressed', async () => {
    const onChats = jest.fn();
    const onProfile = jest.fn();
    const { getByTestId } = await render(
      withSafeArea(<BottomNav onChats={onChats} onProfile={onProfile} />),
    );

    fireEvent.press(getByTestId('nav-chats'));
    fireEvent.press(getByTestId('nav-profile'));
    expect(onChats).toHaveBeenCalledTimes(1);
    expect(onProfile).toHaveBeenCalledTimes(1);
  });
});
