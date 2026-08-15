import { useEffect } from 'react';
import { AppState } from 'react-native';
import { MatrixBridge } from '../bridge/MatrixBridge';
import { createForegroundCryptoRefresh } from './foregroundRefresh';

/**
 * On every background→foreground transition, asks the native core to reload crypto
 * state the NSE / share extension may have written to the shared store while we were
 * away (see foregroundRefresh.ts). Mount once at the app root; enabled only while
 * signed in — before that there is no native client to refresh.
 */
export function useForegroundCryptoRefresh(bridge: MatrixBridge, enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const handler = createForegroundCryptoRefresh(bridge, AppState.currentState);
    const sub = AppState.addEventListener('change', handler);
    return () => sub.remove();
  }, [bridge, enabled]);
}
