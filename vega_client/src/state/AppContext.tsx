import React, {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { AppState } from 'react-native';
import { XtreamClient } from '../api/xtream';
import { AuthResponse, Category, Credentials, FavoriteContentType, ProgressUpdate, Viewer } from '../api/types';
import { CatalogCache, HiddenCategories, NOTHING_HIDDEN } from '../services/catalog';
import { DvrStore } from '../services/dvr';
import { EpgStore } from '../services/epg';
import { CatalogKind, parentalControls } from '../services/parentalControls';
import {
  addPlaylist,
  loadPlaylists,
  playlistKey,
  removePlaylist as withoutPlaylist,
  SavedPlaylist,
  savePlaylists,
} from '../services/playlists';
import { loadPreferences } from '../services/preferences';
import { SportsStore } from '../services/sports';
import { toSportsOffer } from '../api/sports';
import { readJson, remove, StorageKeys, writeJson } from '../services/storage';

type Status = 'booting' | 'signedOut' | 'ready';

type FavoriteSets = Record<FavoriteContentType, Set<number>>;

interface Session {
  client: XtreamClient;
  catalog: CatalogCache;
  epg: EpgStore;
  auth: AuthResponse;
  // Null when the editor doesn't offer them to this login.
  dvr: DvrStore | null;
  sports: SportsStore | null;
  playlistId: string;
  // What parental controls hide right now. `catalog` already leaves it out.
  hidden: HiddenCategories;
}

interface AppContextValue {
  status: Status;
  session: Session | null;
  liveCategories: Category[];
  vodCategories: Category[];
  seriesCategories: Category[];
  // Hidden ones included, for choosing what to lock.
  allCategories: Record<CatalogKind, Category[]>;
  viewers: Viewer[];
  activeViewer: Viewer | null;
  favorites: FavoriteSets;
  // Changes when the screens have to start over.
  screensKey: string;
  playlists: SavedPlaylist[];
  activePlaylistId: string | null;
  // Connects to the first login and saves them all.
  signIn: (logins: Array<{ credentials: Credentials; name?: string }>) => Promise<void>;
  // Stays on the current playlist when the other can't be reached.
  switchPlaylist: (id: string) => Promise<void>;
  removePlaylist: (id: string) => Promise<void>;
  selectViewer: (viewer: Viewer) => Promise<void>;
  toggleFavorite: (type: FavoriteContentType, streamId: number) => Promise<void>;
  reportProgress: (update: ProgressUpdate) => Promise<void>;
  // Resolves once every report so far has reached the server, so a screen
  // reading progress right after the player closes sees the final position.
  progressSaved: () => Promise<void>;
  refreshCatalog: () => Promise<void>;
}

const emptyFavorites = (): FavoriteSets => ({ live: new Set(), vod: new Set(), series: new Set() });

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('booting');
  const [session, setSession] = useState<Session | null>(null);
  const [liveCategories, setLiveCategories] = useState<Category[]>([]);
  const [vodCategories, setVodCategories] = useState<Category[]>([]);
  const [seriesCategories, setSeriesCategories] = useState<Category[]>([]);
  const [viewers, setViewers] = useState<Viewer[]>([]);
  const [activeViewer, setActiveViewer] = useState<Viewer | null>(null);
  const [favorites, setFavorites] = useState<FavoriteSets>(emptyFavorites);
  const favoritesRef = useRef(favorites);
  favoritesRef.current = favorites;
  const [saved, setSaved] = useState<{ activeId: string | null; playlists: SavedPlaylist[] }>({
    activeId: null,
    playlists: [],
  });
  const savedRef = useRef(saved);
  const [locks, setLocks] = useState(0);
  const controlsVersion = useSyncExternalStore(parentalControls.subscribe, parentalControls.getVersion);
  const progressQueue = useRef<Promise<void>>(Promise.resolve());

  const loadFavorites = useCallback(async (client: XtreamClient, viewer: Viewer | null) => {
    if (!viewer) {
      setFavorites(emptyFavorites());
      return;
    }
    try {
      const list = await client.getFavorites(viewer.ulid);
      const next = emptyFavorites();
      for (const fav of list) {
        const type = fav.content_type as FavoriteContentType;
        if (type in next) next[type].add(Number(fav.stream_id));
      }
      setFavorites(next);
    } catch {
      setFavorites(emptyFavorites());
    }
  }, []);

  const loadCategories = useCallback(async (client: XtreamClient) => {
    const [live, vod, series] = await Promise.all([
      client.getLiveCategories(),
      client.getVodCategories(),
      client.getSeriesCategories(),
    ]);
    return { live, vod, series };
  }, []);

  const showCategories = useCallback((lists: { live: Category[]; vod: Category[]; series: Category[] }) => {
    setLiveCategories(lists.live);
    setVodCategories(lists.vod);
    setSeriesCategories(lists.series);
  }, []);

  const loadViewers = useCallback(
    async (client: XtreamClient, playlistId: string, isCurrent: () => boolean) => {
      const key = playlistKey(StorageKeys.activeViewer, playlistId);
      let list: Viewer[] = [];
      try {
        list = await client.getViewers();
      } catch {
        list = [];
      }
      const savedUlid = await readJson<string>(key);
      // Another playlist was opened meanwhile, with viewers of its own.
      if (!isCurrent()) return;
      const viewer =
        list.find((v) => v.ulid === savedUlid) ?? list.find((v) => v.is_admin) ?? list[0] ?? null;
      setViewers(list);
      setActiveViewer(viewer);
      if (viewer) await writeJson(key, viewer.ulid);
      await loadFavorites(client, viewer);
    },
    [loadFavorites],
  );

  const keepSaved = useCallback(async (next: { activeId: string | null; playlists: SavedPlaylist[] }) => {
    savedRef.current = next;
    setSaved(next);
    await savePlaylists(next);
  }, []);

  // Everything is loaded before anything on screen changes, so a playlist
  // that fails to connect leaves the current one as it was.
  const connectId = useRef(0);
  const connect = useCallback(
    async (playlistId: string, credentials: Credentials) => {
      const id = ++connectId.current;
      const client = new XtreamClient(credentials);
      const auth = await client.authenticate();
      const proxy = auth.m3u_editor?.proxy;
      console.log(
        `M3UTV server: m3u-editor ${auth.m3u_editor?.version ?? '?'}, proxy forced=${!!proxy?.forced}, profiles=${
          (proxy?.profiles ?? []).map((p) => `${p.id}:${p.name}(${p.format ?? '?'})`).join(', ') || 'none'
        }`,
      );
      const lists = await loadCategories(client);
      if (id !== connectId.current) return;
      const features = auth.m3u_editor?.features ?? [];
      const offer = features.includes('sports') ? toSportsOffer(auth.m3u_editor?.sports) : null;
      const dvr = features.includes('dvr') ? new DvrStore(client) : null;
      dvr?.refresh();
      showCategories(lists);
      setViewers([]);
      setActiveViewer(null);
      setFavorites(emptyFavorites());
      setSession({
        client,
        catalog: new CatalogCache(client),
        epg: new EpgStore(client),
        auth,
        dvr,
        sports: offer && new SportsStore(client, offer, playlistKey(StorageKeys.sports, playlistId)),
        playlistId,
        hidden: NOTHING_HIDDEN,
      });
      setStatus('ready');
      loadViewers(client, playlistId, () => id === connectId.current).catch(() => undefined);
    },
    [loadCategories, showCategories, loadViewers],
  );

  const signIn = useCallback(
    async (logins: Array<{ credentials: Credentials; name?: string }>) => {
      const added = logins.map((login) => {
        const next = addPlaylist(savedRef.current, login.credentials, login.name);
        return next.playlists.find((p) => p.id === next.activeId) as SavedPlaylist;
      });
      await connect(added[0].id, added[0].credentials);
      let next = savedRef.current;
      for (const playlist of added) {
        next = {
          activeId: added[0].id,
          playlists: next.playlists.some((p) => p.id === playlist.id)
            ? next.playlists.map((p) => (p.id === playlist.id ? playlist : p))
            : [...next.playlists, playlist],
        };
      }
      await keepSaved(next);
    },
    [connect, keepSaved],
  );

  const switchPlaylist = useCallback(
    async (id: string) => {
      const playlist = savedRef.current.playlists.find((p) => p.id === id);
      if (!playlist) return;
      await connect(id, playlist.credentials);
      await keepSaved({ ...savedRef.current, activeId: id });
    },
    [connect, keepSaved],
  );

  const removePlaylist = useCallback(
    async (id: string) => {
      const wasActive = savedRef.current.activeId === id;
      const next = withoutPlaylist(savedRef.current, id);
      await keepSaved(next);
      await remove(playlistKey(StorageKeys.activeViewer, id));
      await remove(playlistKey(StorageKeys.lastLiveCategory, id));
      await remove(playlistKey(StorageKeys.sports, id));
      parentalControls.forgetPlaylist(id);
      if (!wasActive) return;
      const other = next.playlists.find((p) => p.id === next.activeId);
      try {
        if (other) {
          await connect(other.id, other.credentials);
          return;
        }
      } catch {
        // The sign-in screen offers what is left.
      }
      connectId.current += 1;
      setSession(null);
      setViewers([]);
      setActiveViewer(null);
      setFavorites(emptyFavorites());
      showCategories({ live: [], vod: [], series: [] });
      setStatus('signedOut');
    },
    [connect, keepSaved, showCategories],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await Promise.all([loadPreferences(), parentalControls.load()]);
      const list = await loadPlaylists();
      if (cancelled) return;
      savedRef.current = list;
      setSaved(list);
      const playlist = list.playlists.find((p) => p.id === list.activeId);
      try {
        if (!playlist) throw new Error('Not signed in');
        await connect(playlist.id, playlist.credentials);
      } catch {
        // Keep the saved login so a temporarily offline server doesn't sign
        // the user out; the sign-in screen prefills from it.
        if (!cancelled) setStatus('signedOut');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [connect]);

  // Leaving the app locks again, and so does being idle. Either way the
  // screens start over, off anything that is now hidden.
  const { isLocked, isUnlocked } = parentalControls;
  const wasUnlocked = useRef(false);
  useEffect(() => {
    if (isLocked && wasUnlocked.current) setLocks((n) => n + 1);
    wasUnlocked.current = isUnlocked;
  }, [isLocked, isUnlocked]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') parentalControls.lock();
    });
    return () => sub.remove();
  }, []);

  const selectViewer = useCallback(
    async (viewer: Viewer) => {
      setActiveViewer(viewer);
      if (!session) return;
      await writeJson(playlistKey(StorageKeys.activeViewer, session.playlistId), viewer.ulid);
      await loadFavorites(session.client, viewer);
    },
    [session, loadFavorites],
  );

  const toggleFavorite = useCallback(
    async (type: FavoriteContentType, streamId: number) => {
      if (!session || !activeViewer) return;
      const wasFavorite = favoritesRef.current[type].has(streamId);
      const apply = (favorited: boolean) =>
        setFavorites((prev) => {
          const set = new Set(prev[type]);
          if (favorited) set.add(streamId);
          else set.delete(streamId);
          return { ...prev, [type]: set };
        });
      apply(!wasFavorite);
      try {
        await session.client.toggleFavorite(activeViewer.ulid, type, streamId, !wasFavorite);
      } catch {
        apply(wasFavorite);
      }
    },
    [session, activeViewer],
  );

  const reportProgress = useCallback(
    (update: ProgressUpdate) => {
      if (!session || !activeViewer) return Promise.resolve();
      // In order, so an older position never lands after a newer one.
      progressQueue.current = progressQueue.current
        .then(() => session.client.updateProgress(activeViewer.ulid, update))
        // Progress is best effort; the next report carries the latest position.
        .catch(() => undefined);
      return progressQueue.current;
    },
    [session, activeViewer],
  );

  const progressSaved = useCallback(() => progressQueue.current, []);

  const refreshCatalog = useCallback(async () => {
    if (!session) return;
    session.catalog.clear();
    showCategories(await loadCategories(session.client));
  }, [session, loadCategories, showCategories]);

  const sportsStore = session?.sports;
  const viewerUlid = activeViewer?.ulid ?? null;
  useEffect(() => {
    // Without its follows, Sports still lists the games.
    sportsStore?.open(viewerUlid).catch(() => undefined);
  }, [sportsStore, viewerUlid]);

  const playlistId = session?.playlistId ?? null;
  const hidden = useMemo<HiddenCategories>(() => {
    if (!playlistId || !parentalControls.isLocked) return NOTHING_HIDDEN;
    return {
      live: parentalControls.lockedCategoryIds(playlistId, 'live', liveCategories),
      vod: parentalControls.lockedCategoryIds(playlistId, 'vod', vodCategories),
      series: parentalControls.lockedCategoryIds(playlistId, 'series', seriesCategories),
    };
    // controlsVersion stands for everything read from parentalControls.
  }, [playlistId, liveCategories, vodCategories, seriesCategories, controlsVersion]);
  const visibleSession = useMemo(
    () => (session ? { ...session, hidden, catalog: session.catalog.withHidden(hidden) } : null),
    [session, hidden],
  );
  const visible = useMemo(() => {
    const keep = (list: Category[], ids: Set<string>) =>
      ids.size === 0 ? list : list.filter((c) => !ids.has(String(c.category_id)));
    return {
      live: keep(liveCategories, hidden.live),
      vod: keep(vodCategories, hidden.vod),
      series: keep(seriesCategories, hidden.series),
    };
  }, [liveCategories, vodCategories, seriesCategories, hidden]);

  const value = useMemo<AppContextValue>(
    () => ({
      status,
      session: visibleSession,
      liveCategories: visible.live,
      vodCategories: visible.vod,
      seriesCategories: visible.series,
      allCategories: { live: liveCategories, vod: vodCategories, series: seriesCategories },
      screensKey: `${playlistId}:${locks}`,
      playlists: saved.playlists,
      activePlaylistId: saved.activeId,
      viewers,
      activeViewer,
      favorites,
      signIn,
      switchPlaylist,
      removePlaylist,
      selectViewer,
      toggleFavorite,
      reportProgress,
      progressSaved,
      refreshCatalog,
    }),
    [
      status,
      visibleSession,
      visible,
      liveCategories,
      vodCategories,
      seriesCategories,
      playlistId,
      locks,
      saved,
      viewers,
      activeViewer,
      favorites,
      signIn,
      switchPlaylist,
      removePlaylist,
      selectViewer,
      toggleFavorite,
      reportProgress,
      progressSaved,
      refreshCatalog,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}

export function useSession(): Session {
  const { session } = useApp();
  if (!session) throw new Error('No active session');
  return session;
}
