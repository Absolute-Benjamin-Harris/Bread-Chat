import { createNavigationContainerRef } from '@react-navigation/native';
import type { RootStackParamList } from './RootNavigator';

// A container-level navigation handle so code outside the component tree (a
// notification-tap handler) can navigate. Attached to NavigationContainer in App.tsx.
export const navigationRef = createNavigationContainerRef<RootStackParamList>();
