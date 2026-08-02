import { useCallback, useEffect, useState } from 'react';
import {
  DEFAULT_QUICK_REACTIONS,
  loadQuickReactions,
  saveQuickReactions,
} from './quickReactions';

/**
 * The personal quick-react emoji list. Loads the stored set on mount (defaulting
 * until it resolves); `setReactions` updates it and persists in the background.
 */
export function useQuickReactions() {
  const [reactions, setReactionsState] = useState<string[]>(DEFAULT_QUICK_REACTIONS);

  useEffect(() => {
    let alive = true;
    loadQuickReactions().then((r) => alive && setReactionsState(r));
    return () => {
      alive = false;
    };
  }, []);

  const setReactions = useCallback((next: string[]) => {
    setReactionsState(next);
    void saveQuickReactions(next).catch(() => {});
  }, []);

  return { reactions, setReactions };
}
