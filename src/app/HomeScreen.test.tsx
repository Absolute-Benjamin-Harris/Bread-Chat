import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { HomeScreen } from './HomeScreen';

// Both tabs stay mounted; the inactive one is hidden with `display: 'none'`.
const isHidden = (el: any) => StyleSheet.flatten(el.props.style)?.display === 'none';

// HomeScreen only wires the BottomNav tab swap + the "open chat" navigation; the
// two child screens are heavy (bridge/timeline) so we stub them to lightweight
// probes that surface the props HomeScreen passes down.
jest.mock('../rooms/RoomListScreen', () => {
  const { Text, TouchableOpacity } = require('react-native');
  return {
    RoomListScreen: ({ creating, onOpenRoom, onOpenProfile }: any) => (
      <>
        <Text testID="which">roomlist</Text>
        <Text testID="creating">{String(creating)}</Text>
        <TouchableOpacity testID="go-profile" onPress={onOpenProfile}>
          <Text>profile</Text>
        </TouchableOpacity>
        <TouchableOpacity testID="open-room" onPress={() => onOpenRoom('!r:hs', 'Alice')}>
          <Text>open</Text>
        </TouchableOpacity>
      </>
    ),
  };
});

jest.mock('../profile/ProfileScreen', () => {
  const { Text, TouchableOpacity } = require('react-native');
  return {
    ProfileScreen: ({ onNavChats, onLogout }: any) => (
      <>
        <Text testID="which">profile</Text>
        <TouchableOpacity testID="go-chats" onPress={onNavChats}>
          <Text>chats</Text>
        </TouchableOpacity>
        <TouchableOpacity testID="logout" onPress={onLogout}>
          <Text>out</Text>
        </TouchableOpacity>
      </>
    ),
  };
});

const mockOnLogout = jest.fn();
jest.mock('./AppContext', () => ({
  useApp: () => ({ bridge: {}, session: { userId: '@me:hs' }, onLogout: mockOnLogout }),
}));

async function renderHome() {
  const navigation = { navigate: jest.fn() } as any;
  const route = { params: undefined } as any;
  const utils = await render(<HomeScreen navigation={navigation} route={route} />);
  // The hidden (display:none) tab stays mounted but is excluded from queries by
  // default — include it so we can assert on both tabs at once.
  const get = (id: string) => utils.getByTestId(id, { includeHiddenElements: true });
  return { navigation, get, ...utils };
}

describe('HomeScreen', () => {
  it('shows the chats list and hides Profile by default (both mounted)', async () => {
    const { get } = await renderHome();
    expect(isHidden(get('tab-chats'))).toBe(false);
    expect(isHidden(get('tab-profile'))).toBe(true);
  });

  it('opening a room pushes the Chat route with its id + name', async () => {
    const { navigation, get } = await renderHome();
    fireEvent.press(get('open-room'));
    expect(navigation.navigate).toHaveBeenCalledWith('Chat', { roomId: '!r:hs', roomName: 'Alice' });
  });

  it('swaps visibility to Profile and back without unmounting either', async () => {
    const { get } = await renderHome();
    fireEvent.press(get('go-profile'));
    await waitFor(() => expect(isHidden(get('tab-profile'))).toBe(false));
    expect(isHidden(get('tab-chats'))).toBe(true);
    // Both screens are still mounted — their probes remain queryable throughout.
    fireEvent.press(get('go-chats'));
    await waitFor(() => expect(isHidden(get('tab-chats'))).toBe(false));
    expect(isHidden(get('tab-profile'))).toBe(true);
  });

  it('forwards logout from Profile to the app-level handler', async () => {
    const { get } = await renderHome();
    fireEvent.press(get('logout')); // Profile stays mounted even while hidden
    expect(mockOnLogout).toHaveBeenCalledTimes(1);
  });
});
