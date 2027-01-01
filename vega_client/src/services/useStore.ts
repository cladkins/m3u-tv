import { useSyncExternalStore } from 'react';

interface Store {
  subscribe: (listener: () => void) => () => void;
  getVersion: () => number;
}

const nothing = () => () => undefined;
const zero = () => 0;

// Re-renders when the store changes. A feature that isn't offered has none.
export function useStore(store: Store | null): number {
  return useSyncExternalStore(store?.subscribe ?? nothing, store?.getVersion ?? zero);
}
