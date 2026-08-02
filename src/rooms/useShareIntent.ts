import { useEffect } from 'react';
import { Platform } from 'react-native';
import { BridgeClient } from '../bridge/BridgeClient';
import { parseSharedContent, SharedContent } from './shareIntent';

// Surfaces an Android "Share to Bread Chat" (ACTION_SEND) payload to RN and fires `onShare`
// once per share. The native module (NativeMatrixModule.kt) copies shared images into the app
// cache and then either pushes a live `share-intent` event (app already running) or holds the
// launch intent for `getInitialShareIntent` (share cold-started the app). No-op on iOS, which
// has its own out-of-process Share Extension (targets/share/ShareViewController.swift).
export function useShareIntent(bridge: BridgeClient, onShare: (content: SharedContent) => void) {
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    let cancelled = false;

    // Cold start: the share launched the app — the intent is still on the launch activity.
    void bridge
      .call<unknown>('getInitialShareIntent')
      .then((raw) => {
        const content = parseSharedContent(raw);
        if (!cancelled && content) onShare(content);
      })
      .catch(() => {});

    // Warm app: a share arrived while the app was running (delivered via onNewIntent).
    const off = bridge.on('share-intent', (raw) => {
      const content = parseSharedContent(raw);
      if (content) onShare(content);
    });

    return () => {
      cancelled = true;
      off();
    };
    // `onShare` is a stable callback (navigationRef.navigate); excluded so a re-render can't
    // re-subscribe or re-fire the initial share.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge]);
}
