import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { SearchModal } from './SearchModal';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: ({ children }: { children: React.ReactNode }) => children,
  SafeAreaView: 'SafeAreaView',
  initialWindowMetrics: null,
}));
jest.mock('@expo/vector-icons', () => ({ Feather: 'Feather', MaterialCommunityIcons: 'MaterialCommunityIcons' }));

describe('SearchModal', () => {
  it('searches the phrase and selects a result', async () => {
    const result = { eventId: '$e1', ts: 1_700_000_000_000, sender: '@sarah:srv', body: 'hello world here' };
    const bridge = { call: jest.fn().mockResolvedValue({ results: [result] }) } as any;
    const onSelect = jest.fn();

    const utils = await render(
      <SearchModal
        visible
        bridge={bridge}
        roomId="!r:srv"
        accent="#2563EB"
        nameForUser={(u) => u}
        onClose={jest.fn()}
        onSelect={onSelect}
      />,
    );

    await act(async () => {
      fireEvent.changeText(utils.getByPlaceholderText('Search messages'), 'world');
    });

    // Debounced call + async result — wait for the row to appear (wrapped in act).
    const row = await waitFor(() => utils.getByText('hello world here'));
    expect(bridge.call).toHaveBeenCalledWith('searchMessages', { roomId: '!r:srv', query: 'world' }, 60000);

    fireEvent.press(row);
    expect(onSelect).toHaveBeenCalledWith('$e1');
  });
});
