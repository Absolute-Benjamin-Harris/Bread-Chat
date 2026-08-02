import { useCallback, useEffect, useMemo, useState } from 'react';
import { MatrixBridge } from '../bridge/MatrixBridge';
import { BridgeClient } from '../bridge/BridgeClient';
import { CryptoNeeds, RawCryptoStatus } from './status';

export interface CryptoStatus extends RawCryptoStatus {
  needs: CryptoNeeds;
  backupVersion: string | null;
}

/**
 * Pull-model crypto status: re-fetches `getCryptoStatus` on the host's
 * 'crypto-changed' signal. `needs` drives the post-sign-in gate (bootstrap a
 * PIN on the first device, unlock with the PIN on a new device, or nothing).
 * `needs === null` means "not loaded yet".
 */
export function useCrypto(bridge: MatrixBridge, enabled: boolean) {
  const [status, setStatus] = useState<CryptoStatus | null>(null);
  // The crypto gate is owned by native (its store persists cross-signing, so its
  // status is stable). Read it ONLY from native — never fall back to the WebView,
  // whose degrading crypto races the native session and caused a spurious PIN prompt.
  // Until the native session is up, getCryptoStatus errors → status stays null →
  // the app shows the splash (not the gate) and re-fetches on the next crypto-changed.
  const rb = useMemo<BridgeClient>(() => (bridge), [bridge]);

  const refresh = useCallback(async () => {
    try {
      setStatus(await rb.call<CryptoStatus>('getCryptoStatus'));
    } catch {
      // transient (e.g. native client not up yet); next 'crypto-changed' retries
    }
  }, [rb]);

  useEffect(() => {
    if (!enabled) {
      setStatus(null);
      return;
    }
    const off = rb.on('crypto-changed', () => void refresh());
    void refresh();
    return off;
  }, [rb, enabled, refresh]);

  return { status, needs: status?.needs ?? null, refresh };
}
