import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Category, Series, VodStream } from '../api/types';
import { CategoryBar, CategoryOption } from '../components/CategoryBar';
import { CategoryRows } from '../components/CategoryRows';
import { EmptyState, Loading } from '../components/common';
import { PosterCard } from '../components/PosterCard';
import { POSTER_COLUMNS, PosterGrid, posterWidth } from '../components/PosterGrid';
import { strings } from '../i18n/strings';
import { focusView, useBackInterceptor, useRouter, useScreenActive, useScreenKey } from '../navigation/Router';
import { usePreferences } from '../services/preferences';
import { useApp, useSession } from '../state/AppContext';
import { colors, fontSize, spacing } from '../theme';
import { yearOf } from '../utils/text';

const FAVORITES_ID = '__favorites__';
const BROWSE_ID = '__browse__';

interface BrowseProps<T> {
  categories: Category[];
  favoriteIds: Set<number>;
  fetchList: (categoryId?: string) => Promise<T[]>;
  fetchPreview: (categoryId: string, limit: number) => Promise<T[]>;
  idOf: (item: T) => number;
  titleOf: (item: T) => string;
  imageOf: (item: T) => string | undefined;
  subtitleOf: (item: T) => string | undefined;
  onOpen: (item: T) => void;
  onToggleFavorite: (item: T) => void;
}

function BrowseGrid<T>({
  categories,
  favoriteIds,
  fetchList,
  fetchPreview,
  idOf,
  titleOf,
  imageOf,
  subtitleOf,
  onOpen,
  onToggleFavorite,
}: BrowseProps<T>) {
  const { browseLayout, posterSize } = usePreferences();
  const { width: windowWidth } = useWindowDimensions();
  const { rememberedFocus, isSidebarFocused } = useRouter();
  const screenKey = useScreenKey();
  const active = useScreenActive();
  const rows = browseLayout === 'rows' && categories.length > 0;
  const columns = POSTER_COLUMNS[posterSize];

  const options = useMemo<CategoryOption[]>(
    () => [
      ...(rows ? [{ id: BROWSE_ID, name: strings.browse }] : []),
      { id: FAVORITES_ID, name: `★ ${strings.favorites}` },
      ...categories.map((c) => ({ id: String(c.category_id), name: c.category_name })),
    ],
    [categories, rows],
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const categoryId = options.some((o) => o.id === selectedId)
    ? (selectedId as string)
    : rows
      ? BROWSE_ID
      : categories[0]
        ? String(categories[0].category_id)
        : FAVORITES_ID;
  const browsing = categoryId === BROWSE_ID;
  const [items, setItems] = useState<T[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const favoriteFilter = categoryId === FAVORITES_ID ? favoriteIds : null;

  // Categories can be switched faster than they load; only the last one asked
  // for may fill the grid.
  const loadId = useRef(0);
  const load = useCallback(async () => {
    const id = ++loadId.current;
    if (browsing) return;
    setLoading(true);
    setError(null);
    try {
      const list = favoriteFilter
        ? (await fetchList()).filter((item) => favoriteFilter.has(idOf(item)))
        : await fetchList(categoryId);
      if (id === loadId.current) setItems(list);
    } catch (e) {
      if (id === loadId.current) setError(e instanceof Error ? e.message : strings.errorGeneric);
    } finally {
      if (id === loadId.current) setLoading(false);
    }
  }, [browsing, fetchList, categoryId, favoriteFilter, idOf]);

  useEffect(() => {
    load();
  }, [load]);

  // The View all card a category was opened from, for Back to return to.
  const openedFrom = useRef<{ id: string; card: View | undefined } | null>(null);
  const openCategory = useCallback(
    (id: string) => {
      openedFrom.current = { id, card: rememberedFocus(screenKey) };
      setLoading(true);
      setSelectedId(id);
    },
    [rememberedFocus, screenKey],
  );
  // Loading starts with the switch, not after it: a frame of the old titles
  // under the new category would take the focus and then drop it.
  const selectTab = (id: string) => {
    if (id === categoryId) return;
    openedFrom.current = null;
    setLoading(id !== BROWSE_ID);
    setSelectedId(id);
  };
  useBackInterceptor(() => {
    // Not for a page above this one, and not while the sidebar has the focus.
    if (browsing || isSidebarFocused()) return false;
    const card = openedFrom.current?.id === categoryId ? openedFrom.current.card : undefined;
    openedFrom.current = null;
    setSelectedId(BROWSE_ID);
    // The rows are hidden until the next render, and can't take focus before.
    if (card) setTimeout(() => focusView(card), 60);
    return true;
  }, rows && active);

  const renderItem = useCallback(
    (item: T, width: number, preferred: boolean) => (
      <PosterCard
        title={titleOf(item)}
        subtitle={subtitleOf(item)}
        image={imageOf(item)}
        width={width}
        favorite={favoriteIds.has(idOf(item))}
        hasTVPreferredFocus={preferred}
        onPress={() => onOpen(item)}
        onLongPress={() => onToggleFavorite(item)}
      />
    ),
    [titleOf, subtitleOf, imageOf, favoriteIds, idOf, onOpen, onToggleFavorite],
  );

  return (
    <View style={styles.root}>
      <CategoryBar options={options} selectedId={categoryId} onSelect={selectTab} />
      <Text style={styles.hint}>{strings.favoriteHint}</Text>
      {/* Kept mounted beneath a category, so Back finds it as it was. */}
      {rows ? (
        <View style={browsing ? styles.fill : styles.hidden}>
          <CategoryRows
            categories={categories}
            fetchPreview={fetchPreview}
            keyOf={(item) => String(idOf(item))}
            renderItem={renderItem}
            cardWidth={posterWidth(windowWidth, columns)}
            onViewAll={openCategory}
          />
        </View>
      ) : null}
      {browsing ? null : loading ? (
        <Loading />
      ) : error ? (
        <EmptyState message={error} onRetry={load} />
      ) : (
        <PosterGrid
          key={categoryId}
          data={items}
          columns={columns}
          keyOf={(item) => String(idOf(item))}
          renderItem={(item, width, index) => renderItem(item, width, index === 0)}
          ListEmptyComponent={<EmptyState message={strings.noItems} />}
        />
      )}
    </View>
  );
}

export function MoviesScreen() {
  const { catalog } = useSession();
  const { vodCategories, favorites, toggleFavorite } = useApp();
  const { push } = useRouter();
  const fetchList = useCallback((categoryId?: string) => catalog.vodStreams(categoryId), [catalog]);
  const fetchPreview = useCallback((id: string, limit: number) => catalog.vodPreview(id, limit), [catalog]);
  return (
    <BrowseGrid<VodStream>
      categories={vodCategories}
      favoriteIds={favorites.vod}
      fetchList={fetchList}
      fetchPreview={fetchPreview}
      idOf={movieId}
      titleOf={movieTitle}
      imageOf={movieImage}
      subtitleOf={movieSubtitle}
      onOpen={(movie) => push({ name: 'movie', movie })}
      onToggleFavorite={(movie) => toggleFavorite('vod', movie.stream_id)}
    />
  );
}

export function SeriesScreen() {
  const { catalog } = useSession();
  const { seriesCategories, favorites, toggleFavorite } = useApp();
  const { push } = useRouter();
  const fetchList = useCallback((categoryId?: string) => catalog.series(categoryId), [catalog]);
  const fetchPreview = useCallback((id: string, limit: number) => catalog.seriesPreview(id, limit), [catalog]);
  return (
    <BrowseGrid<Series>
      categories={seriesCategories}
      favoriteIds={favorites.series}
      fetchList={fetchList}
      fetchPreview={fetchPreview}
      idOf={seriesId}
      titleOf={seriesTitle}
      imageOf={seriesImage}
      subtitleOf={seriesSubtitle}
      onOpen={(series) => push({ name: 'series', series })}
      onToggleFavorite={(series) => toggleFavorite('series', series.series_id)}
    />
  );
}

const movieId = (m: VodStream) => m.stream_id;
const movieTitle = (m: VodStream) => m.name;
const movieImage = (m: VodStream) => m.stream_icon;
const movieSubtitle = (m: VodStream) => yearOf(m.year);
const seriesId = (s: Series) => s.series_id;
const seriesTitle = (s: Series) => s.name;
const seriesImage = (s: Series) => s.cover;
const seriesSubtitle = (s: Series) => yearOf(s.year ?? s.releaseDate ?? s.release_date);

const styles = StyleSheet.create({
  root: { flex: 1, paddingTop: spacing.md },
  fill: { flex: 1 },
  hidden: { display: 'none' },
  hint: { color: colors.textTertiary, fontSize: fontSize.xs, paddingHorizontal: spacing.lg, marginBottom: spacing.sm },
});
