import { useSyncExternalStore } from 'react';
import { readJson, StorageKeys, writeJson } from './storage';

// How Movies and Series open: one category's grid, or a row per category.
export type BrowseLayout = 'list' | 'rows';
export type PosterSize = 'large' | 'normal' | 'compact';

export interface Preferences {
  browseLayout: BrowseLayout;
  posterSize: PosterSize;
  autoplayNext: boolean;
  // The languages last chosen in the player. A null audio language leaves the
  // stream's default; null subtitles are off.
  audioLanguage: string | null;
  subtitleLanguage: string | null;
}

export const defaultPreferences: Preferences = {
  browseLayout: 'list',
  posterSize: 'large',
  autoplayNext: true,
  audioLanguage: null,
  subtitleLanguage: null,
};

const BROWSE_LAYOUTS: BrowseLayout[] = ['list', 'rows'];
const POSTER_SIZES: PosterSize[] = ['large', 'normal', 'compact'];

// A value from another version of the app falls back to the default.
export function parsePreferences(raw: unknown): Preferences {
  const saved = (raw && typeof raw === 'object' ? raw : {}) as Partial<Preferences>;
  return {
    browseLayout: BROWSE_LAYOUTS.includes(saved.browseLayout as BrowseLayout)
      ? (saved.browseLayout as BrowseLayout)
      : defaultPreferences.browseLayout,
    posterSize: POSTER_SIZES.includes(saved.posterSize as PosterSize)
      ? (saved.posterSize as PosterSize)
      : defaultPreferences.posterSize,
    autoplayNext: typeof saved.autoplayNext === 'boolean' ? saved.autoplayNext : defaultPreferences.autoplayNext,
    audioLanguage: typeof saved.audioLanguage === 'string' ? saved.audioLanguage : null,
    subtitleLanguage: typeof saved.subtitleLanguage === 'string' ? saved.subtitleLanguage : null,
  };
}

let current = defaultPreferences;
const listeners = new Set<() => void>();

function publish(next: Preferences): void {
  current = next;
  for (const listener of listeners) listener();
}

export async function loadPreferences(): Promise<void> {
  publish(parsePreferences(await readJson(StorageKeys.preferences)));
}

export function getPreferences(): Preferences {
  return current;
}

export function updatePreferences(change: Partial<Preferences>): void {
  publish({ ...current, ...change });
  writeJson(StorageKeys.preferences, current);
}

export function usePreferences(): Preferences {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, getPreferences);
}
