import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RoomListScreen } from '../rooms/RoomListScreen';
import { ProfileScreen } from '../profile/ProfileScreen';
import { useApp } from './AppContext';
import { AppStackParamList } from './AppNavigator';

// Depth-0 of the stack: the Chats list and Profile, switched instantly by the
// docked BottomNav (a tab swap, not a stack push — no slide). Opening a chat is
// the only push from here. New chat lives on the Chats list's floating button.
//
// Both tabs stay MOUNTED — the inactive one is hidden with `display: 'none'` rather
// than unmounted — so switching is instant and never re-runs a screen's data
// subscriptions (rooms list, profile photo). Unmounting on every swap is what made
// each tab flash empty and reload, which is very noticeable off the dev network.
type Props = NativeStackScreenProps<AppStackParamList, 'Home'>;

export function HomeScreen({ navigation }: Props) {
  const { bridge, session, onLogout } = useApp();
  const [tab, setTab] = useState<'chats' | 'profile'>('chats');

  return (
    <View style={styles.fill}>
      <View testID="tab-chats" style={[styles.fill, tab !== 'chats' && styles.hidden]}>
        <RoomListScreen
          bridge={bridge}
          onNewChat={() => navigation.navigate('NewChat')}
          onOpenRoom={(roomId, name) => navigation.navigate('Chat', { roomId, roomName: name })}
          onOpenProfile={() => setTab('profile')}
        />
      </View>
      <View testID="tab-profile" style={[styles.fill, tab !== 'profile' && styles.hidden]}>
        <ProfileScreen
          bridge={bridge}
          session={session}
          onNavChats={() => setTab('chats')}
          onOpenSettings={() => navigation.navigate('Settings')}
          onOpenServerInfo={() => navigation.navigate('ServerInfo')}
          onOpenChangePassword={() => navigation.navigate('ChangePassword')}
          onLogout={onLogout}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hidden: { display: 'none' },
});
