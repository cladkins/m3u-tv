import React, { useCallback, useEffect, useState } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { LiveStream, Programme } from '../api/types';
import { AppButton, EmptyState, Loading } from '../components/common';
import { Focusable } from '../components/Focusable';
import { strings } from '../i18n/strings';
import { useRouter } from '../navigation/Router';
import { catchupDays, catchupRequest, loadCatchup } from '../services/catchup';
import { useApp, useSession } from '../state/AppContext';
import { colors, fontSize, s, spacing } from '../theme';
import { formatClock, formatDay } from '../utils/text';

// One channel: watch it, favorite it, or replay what it showed.
export function ChannelScreen({ channel, channels }: { channel: LiveStream; channels: LiveStream[] }) {
  const { client, epg, dvr } = useSession();
  const { favorites, toggleFavorite } = useApp();
  const { push } = useRouter();
  const [programmes, setProgrammes] = useState<Programme[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState<Programme | null>(null);
  const hasCatchup = catchupDays(channel) > 0;

  useEffect(() => {
    if (!dvr) return undefined;
    let cancelled = false;
    epg.refreshOne(channel.stream_id).then((value) => {
      if (!cancelled) setNow(value?.current ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [dvr, epg, channel]);

  useEffect(() => {
    if (!hasCatchup) return undefined;
    let cancelled = false;
    loadCatchup(client, channel)
      .then((list) => {
        if (!cancelled) setProgrammes(list);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [client, channel, hasCatchup]);

  const renderItem = useCallback(
    ({ item, index }: { item: Programme; index: number }) => {
      const day = formatDay(item.start);
      const newDay = index === 0 || formatDay((programmes as Programme[])[index - 1].start) !== day;
      return (
        <View>
          {newDay ? <Text style={styles.day}>{day}</Text> : null}
          <Focusable
            onPress={() => push({ name: 'player', request: catchupRequest(channel, item) })}
            style={(focused) => [styles.row, focused && styles.rowFocused]}
          >
            <Text style={styles.time}>{formatClock(item.start)}</Text>
            <View style={styles.text}>
              <Text style={styles.programme} numberOfLines={1}>
                {item.title}
              </Text>
              {item.description ? (
                <Text style={styles.description} numberOfLines={1}>
                  {item.description}
                </Text>
              ) : null}
            </View>
          </Focusable>
        </View>
      );
    },
    [programmes, push, channel],
  );

  return (
    <View style={styles.root}>
      <Text style={styles.title} numberOfLines={1}>
        {channel.name}
      </Text>
      <View style={styles.buttons}>
        <AppButton
          label={strings.channelWatch}
          variant="primary"
          hasTVPreferredFocus
          onPress={() =>
            push({
              name: 'player',
              request: {
                type: 'live',
                streamId: channel.stream_id,
                title: channel.name,
                thumbnail: channel.stream_icon,
                channels,
              },
            })
          }
        />
        <AppButton
          label={favorites.live.has(channel.stream_id) ? strings.unfavorite : strings.favorite}
          onPress={() => toggleFavorite('live', channel.stream_id)}
        />
        {now ? (
          <AppButton
            label={strings.channelRecordNow}
            onPress={() => push({ name: 'programme', channel, programme: now, channels })}
          />
        ) : null}
      </View>
      {hasCatchup ? <Text style={styles.heading}>{strings.channelEarlier}</Text> : null}
      {!hasCatchup ? null : failed || programmes?.length === 0 ? (
        <EmptyState message={failed ? strings.errorGeneric : strings.channelNoEarlier} />
      ) : !programmes ? (
        <Loading />
      ) : (
        <FlatList
          data={programmes}
          keyExtractor={(p) => String(p.start)}
          renderItem={renderItem}
          initialNumToRender={10}
          windowSize={5}
          showsVerticalScrollIndicator={false}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.safeHorizontal,
    paddingTop: spacing.safeVertical,
  },
  title: { color: colors.text, fontSize: fontSize.xxl, fontWeight: '800' },
  buttons: { flexDirection: 'row', gap: spacing.md, marginVertical: spacing.md },
  heading: { color: colors.text, fontSize: fontSize.lg, fontWeight: '700', marginVertical: spacing.sm },
  day: { color: colors.textSecondary, fontSize: fontSize.sm, fontWeight: '700', marginVertical: spacing.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: s(14),
    marginBottom: spacing.xs,
    borderRadius: s(12),
    backgroundColor: colors.card,
    borderWidth: s(2),
    borderColor: 'transparent',
  },
  rowFocused: { borderColor: colors.primary, backgroundColor: colors.cardElevated },
  time: { color: colors.textSecondary, fontSize: fontSize.sm, width: s(140) },
  text: { flex: 1 },
  programme: { color: colors.text, fontSize: fontSize.md },
  description: { color: colors.textTertiary, fontSize: fontSize.xs },
});
