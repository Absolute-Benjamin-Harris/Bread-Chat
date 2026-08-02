import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NewChatButton } from './NewChatButton';

// The FAB offsets itself by the bottom safe-area inset, so it needs a provider.
const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

describe('NewChatButton', () => {
  it('fires onPress when tapped', async () => {
    const onPress = jest.fn();
    const { getByTestId } = await render(
      <SafeAreaProvider initialMetrics={metrics}>
        <NewChatButton onPress={onPress} />
      </SafeAreaProvider>,
    );

    fireEvent.press(getByTestId('new-chat-fab'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
