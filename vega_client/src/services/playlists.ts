import { Credentials } from '../api/types';
import { normalizeServerUrl } from '../api/xtream';
import { randomHex } from '../utils/text';
import { readJson, remove, StorageKeys, writeJson } from './storage';

// One editor login. The editor resolves each login to one playlist.
export interface SavedPlaylist {
  id: string;
  credentials: Credentials;
  name?: string;
}

interface SavedPlaylists {
  activeId: string | null;
  playlists: SavedPlaylist[];
}

const EMPTY: SavedPlaylists = { activeId: null, playlists: [] };

function isPlaylist(value: unknown): value is SavedPlaylist {
  const playlist = value as SavedPlaylist | null;
  const credentials = playlist?.credentials;
  return (
    typeof playlist?.id === 'string' &&
    typeof credentials?.server === 'string' &&
    typeof credentials.username === 'string' &&
    typeof credentials.password === 'string'
  );
}

export async function loadPlaylists(): Promise<SavedPlaylists> {
  const raw = await readJson<SavedPlaylists>(StorageKeys.playlists);
  if (raw && Array.isArray(raw.playlists)) {
    const playlists = raw.playlists.filter(isPlaylist);
    const active = playlists.some((p) => p.id === raw.activeId) ? raw.activeId : (playlists[0]?.id ?? null);
    return { activeId: active, playlists };
  }
  // Signed in with a version that kept a single login. Its viewer and last
  // category move to the playlist's own keys.
  const credentials = await readJson<Credentials>(StorageKeys.credentials);
  if (!credentials) return EMPTY;
  const saved = addPlaylist(EMPTY, credentials);
  const id = saved.activeId as string;
  for (const key of [StorageKeys.activeViewer, StorageKeys.lastLiveCategory]) {
    const value = await readJson<string>(key);
    if (value !== null) await writeJson(playlistKey(key, id), value);
    await remove(key);
  }
  await savePlaylists(saved);
  await remove(StorageKeys.credentials);
  return saved;
}

export function savePlaylists(saved: SavedPlaylists): Promise<void> {
  return writeJson(StorageKeys.playlists, saved);
}

// Adds a login and makes it active, or updates the one it already has (a new
// password for the same user on the same server).
export function addPlaylist(saved: SavedPlaylists, credentials: Credentials, name?: string): SavedPlaylists {
  const server = normalizeServerUrl(credentials.server);
  const existing = saved.playlists.find(
    (p) => p.credentials.username === credentials.username && sameServer(p.credentials.server, server),
  );
  const playlist: SavedPlaylist = {
    id: existing?.id ?? randomHex(12),
    credentials: { ...credentials, server },
    name: name || existing?.name,
  };
  return {
    activeId: playlist.id,
    playlists: existing
      ? saved.playlists.map((p) => (p.id === playlist.id ? playlist : p))
      : [...saved.playlists, playlist],
  };
}

export function removePlaylist(saved: SavedPlaylists, id: string): SavedPlaylists {
  const playlists = saved.playlists.filter((p) => p.id !== id);
  return { playlists, activeId: saved.activeId === id ? (playlists[0]?.id ?? null) : saved.activeId };
}

// The name given by the editor, else the username, with the server added when
// the same username is saved for another one.
export function playlistName(playlist: SavedPlaylist, all: SavedPlaylist[]): string {
  if (playlist.name) return playlist.name;
  const { username, server } = playlist.credentials;
  const ambiguous = all.some((p) => p.id !== playlist.id && p.credentials.username === username);
  return ambiguous ? `${username}@${hostOf(server)}` : username;
}

export function playlistKey(base: string, id: string): string {
  return `${base}:${id}`;
}

function hostOf(server: string): string {
  return server.replace(/^https?:\/\//i, '').split('/')[0];
}

function sameServer(a: string, b: string): boolean {
  const strip = (url: string) => normalizeServerUrl(url).replace(/^https?:\/\//i, '').toLowerCase();
  return strip(a) === strip(b);
}
