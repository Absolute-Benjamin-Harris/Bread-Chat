// Must be the very first import — react-native-gesture-handler requires it at the
// top of the entry file so its native handlers register before anything renders.
import 'react-native-gesture-handler';
import { registerRootComponent } from 'expo';

// Side-effect import: defines the push background task at module load so it's registered
// in the headless process an FCM push spins up when the app is killed (see the file).
import './src/rooms/pushBackgroundTask';
import App from './App';

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);
