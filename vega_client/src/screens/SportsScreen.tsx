import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Game, GameChannel, GameDetails } from '../api/sports';
import { LiveStream } from '../api/types';
import { CategoryBar, CategoryOption } from '../components/CategoryBar';
import { AppButton, EmptyState, Loading, SectionTitle } from '../components/common';
import { Focusable } from '../components/Focusable';
import { strings } from '../i18n/strings';
import { useRouter, useScreenActive } from '../navigation/Router';
import { groupGames, isWatchable, needsRefresh, shiftDay, SportsStore } from '../services/sports';
import { useStore } from '../services/useStore';
import { useSession } from '../state/AppContext';
import { colors, fontSize, s, spacing } from '../theme';
import { dayName, formatClock, formatDay } from '../utils/text';

const REFRESH_MS = 60_000;
const CHANNELS_MAX_AGE_MS = 10 * 60_000;
// Holding a day button shouldn't ask for every day passed on the way.
const DAY_DELAY_MS = 400;
const ALL = '__all__';
const MY_TEAMS = '__teams__';

function useSports(): SportsStore {
  const { sports } = useSession();
  if (!sports) throw new Error('Sports is not offered');
  useStore(sports);
  return sports;
}

function gameTitle(game: Game): string {
  const [first, second] = game.sides;
  if (!first || !second) return game.name ?? game.league.name;
  return game.league.homeFirst
    ? strings.sportsVersus(first.team.name, second.team.name)
    : strings.sportsAt(first.team.name, second.team.name);
}

function statusOf(game: Game): string {
  if (game.state === 'live') return game.status || strings.playerLive;
  if (game.state === 'finished') return game.status || strings.sportsFinal;
  if (game.state === 'postponed') return strings.sportsPostponed;
  return formatClock(game.start);
}

const liveRequest = (game: Game, streamId: number, channel?: LiveStream) => ({
  type: 'live' as const,
  streamId,
  title: gameTitle(game),
  subtitle: channel?.name,
  thumbnail: channel?.stream_icon,
});

export function SportsScreen() {
  const sports = useSports();
  const { catalog } = useSession();
  const { push } = useRouter();
  const active = useScreenActive();
  const [day, setDay] = useState(() => shiftDay(new Date(), 0));
  const [scope, setScope] = useState(ALL);
  const [games, setGames] = useState<Game[] | null>(null);
  const [channels, setChannels] = useState<Map<string, GameChannel[]>>(new Map());
  const [error, setError] = useState<string | null>(null);

  const { leagues, follows } = sports;
  const leagueIds = leagues.map((l) => l.id).join(',');
  // What is on screen belongs to one day and set of leagues.
  const wanted = `${day.getTime()}|${leagueIds}`;
  const shown = useRef('');
  const channelsFor = useRef({ key: '', at: 0 });

  const load = useCallback(
    async (isCurrent: () => boolean): Promise<boolean> => {
      let list: Game[];
      try {
        list = await sports.games(day);
      } catch (e) {
        // A failed refresh keeps the games already shown.
        if (isCurrent()) setError(e instanceof Error ? e.message : strings.errorGeneric);
        return true;
      }
      if (!isCurrent()) return false;
      setGames(list);
      setError(null);
      const { key, at } = channelsFor.current;
      const fresh = key === wanted && Date.now() - at < CHANNELS_MAX_AGE_MS;
      if (!fresh && list.some(isWatchable)) {
        try {
          const [found, hidden] = await Promise.all([sports.channels(day), catalog.hiddenChannelIds()]);
          if (!isCurrent()) return false;
          channelsFor.current = { key: wanted, at: Date.now() };
          const open = [...found].map(([game, refs]): [string, GameChannel[]] => [
            game,
            refs.filter((ref) => !hidden.has(ref.streamId)),
          ]);
          setChannels(new Map(open.filter(([, refs]) => refs.length > 0)));
        } catch {
          // The games are still worth showing; the next refresh asks again.
        }
      }
      return needsRefresh(list);
    },
    // `wanted` stands for the leagues, which `sports` reads itself.
    [sports, catalog, day, wanted],
  );

  useEffect(() => {
    if (!active) return undefined;
    const isNew = shown.current !== wanted;
    if (isNew) {
      shown.current = wanted;
      setGames(null);
      setChannels(new Map());
      setError(null);
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const cycle = async () => {
      const again = await load(() => !cancelled);
      if (again && !cancelled) timer = setTimeout(cycle, REFRESH_MS);
    };
    timer = setTimeout(cycle, isNew ? DAY_DELAY_MS : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [active, load, wanted]);

  const options = useMemo<CategoryOption[]>(
    () => [
      { id: ALL, name: strings.all },
      { id: MY_TEAMS, name: `★ ${strings.sportsMyTeams}` },
      ...leagues.map((l) => ({ id: l.id, name: l.short })),
    ],
    [leagueIds],
  );
  // The picked league may have been switched off since.
  const selected = options.some((o) => o.id === scope) ? scope : ALL;

  const rows = useMemo(() => {
    const followed = new Set(follows.map((t) => t.key));
    const inScope = (games ?? []).filter((game) =>
      selected === ALL
        ? true
        : selected === MY_TEAMS
          ? game.sides.some((side) => followed.has(side.team.key))
          : game.league.id === selected,
    );
    return groupGames(inScope, leagues, strings.sportsLive);
  }, [games, selected, follows, leagueIds]);

  const open = useCallback(
    (game: Game) => {
      const refs = isWatchable(game) ? (channels.get(game.key) ?? []) : [];
      // With a choice of channels, the game's page lists them.
      if (refs.length === 1) push({ name: 'player', request: liveRequest(game, refs[0].streamId) });
      else push({ name: 'game', game, channels: refs });
    },
    [channels, push],
  );
  const openDetails = useCallback(
    (game: Game) => push({ name: 'game', game, channels: isWatchable(game) ? (channels.get(game.key) ?? []) : [] }),
    [channels, push],
  );

  const firstGame = rows.findIndex((row) => 'game' in row);
  return (
    <View style={styles.root}>
      <View style={styles.days}>
        <AppButton label="◀" onPress={() => setDay((d) => shiftDay(d, -1))} />
        <Text style={styles.day}>
          {dayName(day, {
            today: strings.sportsToday,
            tomorrow: strings.sportsTomorrow,
            yesterday: strings.sportsYesterday,
          })}
        </Text>
        <AppButton label="▶" onPress={() => setDay((d) => shiftDay(d, 1))} />
        <AppButton label={strings.sportsToday} onPress={() => setDay(shiftDay(new Date(), 0))} />
        <AppButton label={strings.sportsLeagues} onPress={() => push({ name: 'leagues' })} />
      </View>
      <CategoryBar options={options} selectedId={selected} onSelect={setScope} />
      <Text style={styles.hint}>{strings.sportsHint}</Text>
      {leagues.length === 0 ? (
        <EmptyState message={strings.sportsNoLeagues} />
      ) : games === null ? (
        error ? (
          <EmptyState message={error} />
        ) : (
          <Loading />
        )
      ) : rows.length === 0 ? (
        <EmptyState message={selected === MY_TEAMS ? strings.sportsNoTeams : strings.sportsNoGames} />
      ) : (
        <FlatList
          key={`${wanted}|${selected}`}
          data={rows}
          keyExtractor={(row) => ('game' in row ? row.game.key : `header:${row.header}`)}
          renderItem={({ item, index }) =>
            'game' in item ? (
              <GameCard
                game={item.game}
                channelCount={isWatchable(item.game) ? (channels.get(item.game.key)?.length ?? 0) : 0}
                preferred={index === firstGame}
                onPress={open}
                onLongPress={openDetails}
              />
            ) : (
              <Text style={styles.header}>{item.header}</Text>
            )
          }
          initialNumToRender={8}
          windowSize={5}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
        />
      )}
    </View>
  );
}

interface GameCardProps {
  game: Game;
  channelCount: number;
  preferred: boolean;
  onPress: (game: Game) => void;
  onLongPress: (game: Game) => void;
}

const GameCard = memo(function GameCard({ game, channelCount, preferred, onPress, onLongPress }: GameCardProps) {
  return (
    <Focusable
      hasTVPreferredFocus={preferred}
      onPress={() => onPress(game)}
      onLongPress={() => onLongPress(game)}
      style={(focused) => [styles.card, focused && styles.cardFocused]}
    >
      <View style={styles.cardState}>
        <Text style={[styles.status, game.state === 'live' && styles.statusLive]} numberOfLines={2}>
          {statusOf(game)}
        </Text>
        <Text style={styles.league}>{game.league.short}</Text>
      </View>
      <View style={styles.sides}>
        {game.sides.length === 0 ? <Text style={styles.team}>{gameTitle(game)}</Text> : null}
        {game.sides.map((side) => (
          <View key={side.team.key} style={styles.side}>
            <Logo uri={side.team.logo} size={s(40)} />
            <Text style={[styles.team, side.winner && styles.winner]} numberOfLines={1}>
              {side.team.name}
            </Text>
            <Text style={[styles.score, side.winner && styles.winner]}>{side.score ?? ''}</Text>
          </View>
        ))}
      </View>
      <Text style={styles.channels}>{channelCount > 0 ? strings.sportsChannels(channelCount) : ''}</Text>
    </Focusable>
  );
});

function Logo({ uri, size }: { uri?: string; size: number }) {
  return (
    <View style={{ width: size, height: size }}>
      {uri ? <Image source={{ uri }} style={styles.logo} resizeMode="contain" /> : null}
    </View>
  );
}

// One game: its channels, its teams to follow, and how it is going.
export function GameScreen({ game: opened, channels: refs }: { game: Game; channels: GameChannel[] }) {
  const sports = useSports();
  const { catalog } = useSession();
  const { push } = useRouter();
  const active = useScreenActive();
  const [details, setDetails] = useState<GameDetails | null>(null);
  const [channels, setChannels] = useState<LiveStream[] | null>(refs.length === 0 ? [] : null);
  const game = details?.game ?? opened;

  useEffect(() => {
    if (refs.length === 0) return undefined;
    let cancelled = false;
    catalog
      .channelsById(refs.map((ref) => ref.streamId))
      .catch(() => [] as LiveStream[])
      .then((list) => {
        if (!cancelled) setChannels(list);
      });
    return () => {
      cancelled = true;
    };
  }, [catalog, refs]);

  useEffect(() => {
    if (!active) return undefined;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      const latest = await sports.details(opened).catch(() => null);
      if (cancelled) return;
      if (latest) setDetails(latest);
      if (needsRefresh([latest?.game ?? opened])) timer = setTimeout(load, REFRESH_MS);
    };
    load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [active, sports, opened]);

  const watchable = isWatchable(game);
  const programmes = new Map(refs.map((ref) => [ref.streamId, ref.programme]));
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.league}>
        {game.league.name} · {formatDay(game.start)} {formatClock(game.start)}
      </Text>
      {game.sides.length === 0 ? <Text style={styles.title}>{gameTitle(game)}</Text> : null}
      {game.sides.map((side) => (
        <View key={side.team.key} style={styles.side}>
          <Logo uri={side.team.logo} size={s(72)} />
          <Text style={[styles.title, styles.fill]} numberOfLines={1}>
            {side.team.name}
          </Text>
          <Text style={styles.title}>{side.score ?? ''}</Text>
        </View>
      ))}
      <Text style={[styles.status, game.state === 'live' && styles.statusLive]}>{statusOf(game)}</Text>

      <View style={styles.buttons}>
        {(channels ?? []).map((channel, index) => (
          <AppButton
            key={channel.stream_id}
            label={[channel.name, programmes.get(Number(channel.stream_id))].filter(Boolean).join(': ')}
            variant="primary"
            hasTVPreferredFocus={index === 0}
            onPress={() => push({ name: 'player', request: liveRequest(game, Number(channel.stream_id), channel) })}
          />
        ))}
        {game.sides.map(({ team }, index) => (
          <AppButton
            key={team.key}
            label={sports.isFollowing(team.key) ? strings.sportsUnfollow(team.short) : strings.sportsFollow(team.short)}
            hasTVPreferredFocus={refs.length === 0 && index === 0}
            onPress={() => sports.toggleFollow(team)}
          />
        ))}
      </View>
      {channels === null ? <Text style={styles.hint}>{strings.loading}</Text> : null}
      {watchable && channels?.length === 0 ? <Text style={styles.hint}>{strings.sportsNoChannel}</Text> : null}

      {details?.periods && game.sides.length === 2 ? (
        // Focusable, so the remote can scroll down to it.
        <Section>
          <View style={styles.tableRow}>
            <Text style={styles.tableName} />
            {details.periods.names.map((name, i) => (
              <Text key={i} style={styles.tableCell}>
                {name}
              </Text>
            ))}
          </View>
          {details.periods.scores.map((scores, side) => (
            <View key={side} style={styles.tableRow}>
              <Text style={styles.tableName} numberOfLines={1}>
                {game.sides[side].team.short}
              </Text>
              {scores.map((score, i) => (
                <Text key={i} style={styles.tableCell}>
                  {score}
                </Text>
              ))}
            </View>
          ))}
        </Section>
      ) : null}
      {details && details.events.length > 0 ? (
        <Section title={strings.sportsEvents}>
          {details.events.slice(-12).map((event, i) => (
            <Text key={i} style={styles.line}>
              {[event.time, event.text, event.score].filter(Boolean).join('  ·  ')}
            </Text>
          ))}
        </Section>
      ) : null}
      {details && details.stats.length > 0 ? (
        <Section title={strings.sportsStats}>
          {details.stats.map((stat) => (
            <View key={stat.label} style={styles.tableRow}>
              <Text style={styles.statValue}>{stat.values[0]}</Text>
              <Text style={styles.statLabel}>{stat.label}</Text>
              <Text style={styles.statValue}>{stat.values[1]}</Text>
            </View>
          ))}
        </Section>
      ) : null}
      {details && details.facts.length > 0 ? <Section>{details.facts.map((f) => <Text key={f} style={styles.line}>{f}</Text>)}</Section> : null}
    </ScrollView>
  );
}

function Section({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <Focusable style={(focused) => [styles.section, focused && styles.cardFocused]}>
      {title ? <SectionTitle title={title} /> : null}
      {children}
    </Focusable>
  );
}

export function LeaguesScreen() {
  const sports = useSports();
  const listed = new Set(sports.leagues.map((l) => l.id));
  return (
    <View style={styles.leagues}>
      <Text style={styles.title}>{strings.sportsLeagues}</Text>
      <FlatList
        data={sports.offer.leagues}
        extraData={sports.getVersion()}
        keyExtractor={(l) => l.id}
        initialNumToRender={12}
        windowSize={5}
        renderItem={({ item, index }) => (
          <Focusable
            hasTVPreferredFocus={index === 0}
            onPress={() => sports.setLeague(item, !listed.has(item.id))}
            style={(focused) => [styles.leagueRow, focused && styles.cardFocused]}
          >
            <Text style={styles.team}>{item.name}</Text>
            <Text style={styles.channels}>{listed.has(item.id) ? '✓' : ''}</Text>
          </Focusable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingTop: spacing.md },
  fill: { flex: 1 },
  days: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg },
  day: { color: colors.text, fontSize: fontSize.lg, fontWeight: '700', minWidth: s(300), textAlign: 'center' },
  hint: { color: colors.textTertiary, fontSize: fontSize.xs, paddingHorizontal: spacing.lg, marginBottom: spacing.sm },
  list: { paddingHorizontal: spacing.lg, paddingBottom: s(80) },
  header: { color: colors.text, fontSize: fontSize.lg, fontWeight: '700', marginTop: spacing.md, marginBottom: spacing.sm },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    minHeight: s(124),
    paddingHorizontal: spacing.md,
    paddingVertical: s(12),
    marginBottom: s(10),
    backgroundColor: colors.card,
    borderRadius: s(14),
    borderWidth: s(3),
    borderColor: 'transparent',
  },
  cardFocused: { borderColor: colors.primary, backgroundColor: colors.cardElevated },
  cardState: { width: s(220), gap: s(4) },
  status: { color: colors.textSecondary, fontSize: fontSize.sm, fontWeight: '600' },
  statusLive: { color: colors.primaryLight },
  league: { color: colors.textTertiary, fontSize: fontSize.xs },
  sides: { flex: 1, gap: s(8) },
  side: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  logo: { width: '100%', height: '100%' },
  team: { color: colors.text, fontSize: fontSize.md, flex: 1 },
  score: { color: colors.text, fontSize: fontSize.md, minWidth: s(60), textAlign: 'right' },
  winner: { fontWeight: '800' },
  channels: { color: colors.textSecondary, fontSize: fontSize.sm, width: s(160), textAlign: 'right' },
  page: {
    flexGrow: 1,
    gap: spacing.md,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.safeHorizontal,
    paddingVertical: spacing.safeVertical,
  },
  title: { color: colors.text, fontSize: fontSize.xl, fontWeight: '800' },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginTop: spacing.sm },
  section: {
    gap: spacing.xs,
    padding: spacing.md,
    borderRadius: s(14),
    backgroundColor: colors.card,
    borderWidth: s(3),
    borderColor: 'transparent',
  },
  tableRow: { flexDirection: 'row', alignItems: 'center' },
  tableName: { color: colors.text, fontSize: fontSize.sm, width: s(320) },
  tableCell: { color: colors.text, fontSize: fontSize.sm, width: s(80), textAlign: 'center' },
  statValue: { color: colors.text, fontSize: fontSize.sm, width: s(160), textAlign: 'center' },
  statLabel: { color: colors.textSecondary, fontSize: fontSize.sm, flex: 1, textAlign: 'center' },
  line: { color: colors.text, fontSize: fontSize.sm },
  leagues: {
    flex: 1,
    gap: spacing.md,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.safeHorizontal,
    paddingTop: spacing.safeVertical,
  },
  leagueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: s(16),
    marginBottom: spacing.xs,
    borderRadius: s(12),
    backgroundColor: colors.card,
    borderWidth: s(3),
    borderColor: 'transparent',
  },
});
