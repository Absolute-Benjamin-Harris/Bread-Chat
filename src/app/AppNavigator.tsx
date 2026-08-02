import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { EdgeSwipeBack } from './EdgeSwipeBack';
import { HomeScreen } from './HomeScreen';
import { ChatScreen } from '../rooms/ChatScreen';
import { ChatDetailsScreen } from '../rooms/ChatDetailsScreen';
import { PeoplePickerScreen } from '../rooms/PeoplePickerScreen';
import { ShareIntoChatScreen } from '../rooms/ShareIntoChatScreen';
import { SettingsScreen } from '../profile/SettingsScreen';
import { ServerInfoScreen } from '../profile/ServerInfoScreen';
import { ChangePasswordScreen } from '../profile/ChangePasswordScreen';
import { useShareIntent } from '../rooms/useShareIntent';
import { SharedContent } from '../rooms/shareIntent';
import { useApp } from './AppContext';
import { navigationRef } from './navigationRef';

// The app's only stack. Bridge/session travel via AppContext (see AppProvider) —
// route params carry only serializable ids/names. Headers stay off: each screen
// keeps its own custom header (chat avatar/title/meteor). Screens are transparent
// so the app-root TextureBackground shows through.
export type AppStackParamList = {
  Home: undefined;
  // `focusEventId` (optional): jump to + highlight a specific message on open, e.g.
  // from chat search. Consumed once, then cleared.
  Chat: { roomId: string; roomName: string; focusEventId?: string };
  // `themeColor`/`background`/`avatarUrl` (optional): the chat's current theme + the
  // photo (mxc) ChatScreen already shows, passed so the details page renders the right
  // theme and picture on the first frame instead of flashing defaults until its own
  // timeline/members load resolves.
  ChatDetails: { roomId: string; themeColor?: string; background?: string; avatarUrl?: string | null };
  // The new-chat people picker (pushed from the Chats list's Bread button).
  NewChat: undefined;
  // Android "Share to Bread Chat": the picker for a shared item (iOS uses a native
  // Share Extension instead). Opened by ShareIntentGate when a share intent arrives.
  ShareIntoChat: { content: SharedContent };
  // Profile sub-pages (session comes from AppContext, so no params needed).
  Settings: undefined;
  ServerInfo: undefined;
  ChangePassword: undefined;
};

const Stack = createNativeStackNavigator<AppStackParamList>();

// Listens for an Android share intent (no-op on iOS) and opens the picker over the app.
// Rendered as a sibling of the navigator so it's inside the signed-in tree (AppContext) but
// not itself a screen — it navigates via the container ref, like the notification-tap handler.
function ShareIntentGate() {
  const { bridge } = useApp();
  useShareIntent(bridge, (content) => {
    if (!navigationRef.isReady()) return;
    // Nested navigation to ShareIntoChat under the root's 'Main' screen; cast because the
    // container ref is typed to the root param list only (matches useMessageNotifications).
    (navigationRef.navigate as any)('Main', { screen: 'ShareIntoChat', params: { content } });
  });
  return null;
}

export function AppNavigator() {
  return (
    <>
      <ShareIntentGate />
      <Stack.Navigator
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: 'transparent' },
        }}
        // Android-only left-edge swipe-to-go-back (native-stack's gesture is iOS-only).
        screenLayout={({ children }) => <EdgeSwipeBack>{children}</EdgeSwipeBack>}
      >
        <Stack.Screen name="Home" component={HomeScreen} />
        <Stack.Screen name="Chat" component={ChatScreen} />
        <Stack.Screen name="ChatDetails" component={ChatDetailsScreen} />
        <Stack.Screen name="NewChat" component={PeoplePickerScreen} />
        <Stack.Screen
          name="ShareIntoChat"
          component={ShareIntoChatScreen}
          options={{ presentation: 'modal' }}
        />
        <Stack.Screen name="Settings" component={SettingsScreen} />
        <Stack.Screen name="ServerInfo" component={ServerInfoScreen} />
        <Stack.Screen name="ChangePassword" component={ChangePasswordScreen} />
      </Stack.Navigator>
    </>
  );
}
