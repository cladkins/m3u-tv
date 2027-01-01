import React, { memo, useCallback, useEffect, useState } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { Category } from '../api/types';
import { strings } from '../i18n/strings';
import { colors, fontSize, s, spacing } from '../theme';
import { EmptyState, SectionTitle } from './common';
import { Focusable } from './Focusable';
import { HorizontalRow } from './HorizontalRow';

export const ROW_ITEMS = 12;

interface CategoryRowsProps<T> {
  categories: Category[];
  fetchPreview: (categoryId: string, limit: number) => Promise<T[]>;
  keyOf: (item: T) => string;
  renderItem: (item: T, width: number, preferred: boolean) => React.ReactElement;
  cardWidth: number;
  onViewAll: (categoryId: string) => void;
}

// One row per category with its first titles. Rows load as they come near the
// screen, and a category with nothing in it (or that fails to load) is left out.
export function CategoryRows<T>({
  categories,
  fetchPreview,
  keyOf,
  renderItem,
  cardWidth,
  onViewAll,
}: CategoryRowsProps<T>) {
  const [rows, setRows] = useState<Map<string, T[]>>(new Map());
  useEffect(() => setRows(new Map()), [fetchPreview, categories]);

  const onLoaded = useCallback((categoryId: string, items: T[]) => {
    setRows((prev) => new Map(prev).set(categoryId, items));
  }, []);

  const shown = categories.filter((c) => rows.get(String(c.category_id))?.length !== 0);
  if (shown.length === 0) return <EmptyState message={strings.noItems} />;
  return (
    <FlatList
      data={shown}
      extraData={rows}
      keyExtractor={(c) => String(c.category_id)}
      renderItem={({ item, index }) => (
        <CategoryRow<T>
          categoryId={String(item.category_id)}
          name={item.category_name}
          items={rows.get(String(item.category_id))}
          first={index === 0}
          fetchPreview={fetchPreview}
          onLoaded={onLoaded}
          keyOf={keyOf}
          renderItem={renderItem}
          cardWidth={cardWidth}
          onViewAll={onViewAll}
        />
      )}
      initialNumToRender={3}
      maxToRenderPerBatch={2}
      windowSize={5}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    />
  );
}

interface CategoryRowProps<T> {
  categoryId: string;
  name: string;
  items: T[] | undefined;
  first: boolean;
  fetchPreview: (categoryId: string, limit: number) => Promise<T[]>;
  onLoaded: (categoryId: string, items: T[]) => void;
  keyOf: (item: T) => string;
  renderItem: (item: T, width: number, preferred: boolean) => React.ReactElement;
  cardWidth: number;
  onViewAll: (categoryId: string) => void;
}

const CategoryRow = memo(function CategoryRow<T>({
  categoryId,
  name,
  items,
  first,
  fetchPreview,
  onLoaded,
  keyOf,
  renderItem,
  cardWidth,
  onViewAll,
}: CategoryRowProps<T>) {
  const loaded = items !== undefined;
  useEffect(() => {
    if (loaded) return undefined;
    let cancelled = false;
    fetchPreview(categoryId, ROW_ITEMS)
      .catch(() => [] as T[])
      .then((list) => {
        if (!cancelled) onLoaded(categoryId, list);
      });
    return () => {
      cancelled = true;
    };
  }, [loaded, fetchPreview, categoryId, onLoaded]);

  if (!items) {
    // Keeps the row's height, so the page doesn't jump as rows fill in.
    return (
      <View style={styles.placeholder}>
        <SectionTitle title={name} />
        <View style={{ height: posterCardHeight(cardWidth) }} />
      </View>
    );
  }
  return (
    <HorizontalRow
      title={name}
      data={items}
      keyOf={keyOf}
      renderItem={(item, index) => renderItem(item, cardWidth, first && index === 0)}
      footer={
        <Focusable
          onPress={() => onViewAll(categoryId)}
          style={(focused) => [
            styles.viewAll,
            { width: cardWidth, height: Math.round(cardWidth * 1.5) },
            focused && styles.viewAllFocused,
          ]}
        >
          <Text style={styles.viewAllArrow}>→</Text>
          <Text style={styles.viewAllText}>{strings.viewAll}</Text>
        </Focusable>
      }
    />
  );
}) as <T>(props: CategoryRowProps<T>) => React.ReactElement;

// PosterCard's height: the poster, then its title and year.
function posterCardHeight(width: number): number {
  return Math.round(width * 1.5) + Math.round((fontSize.sm + fontSize.xs) * 1.4) + spacing.xs + s(24);
}

const styles = StyleSheet.create({
  content: { paddingBottom: s(80) },
  placeholder: { paddingHorizontal: spacing.lg, marginBottom: spacing.lg },
  viewAll: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderRadius: s(12),
    borderWidth: s(3),
    borderColor: 'transparent',
    backgroundColor: colors.cardElevated,
  },
  viewAllFocused: { borderColor: colors.primary, transform: [{ scale: 1.05 }] },
  viewAllArrow: { color: colors.primaryLight, fontSize: fontSize.xl, fontWeight: '700' },
  viewAllText: { color: colors.text, fontSize: fontSize.sm, fontWeight: '600' },
});
