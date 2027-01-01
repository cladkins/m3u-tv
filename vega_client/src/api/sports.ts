import { toNumber } from '../utils/text';

export interface League {
  id: string;
  name: string;
  short: string;
  // Listed until the viewer picks their own.
  isDefault: boolean;
  // Football lists the home side first; North American leagues the away side.
  homeFirst: boolean;
}

export interface SportsOffer {
  leagues: League[];
  maxLeagues: number;
  actions: Record<string, string>;
}

export interface Team {
  // `league:team`, what follows are keyed by.
  key: string;
  name: string;
  short: string;
  logo?: string;
}

export interface Side {
  team: Team;
  score?: string;
  winner: boolean;
}

export type GameState = 'scheduled' | 'live' | 'finished' | 'postponed';

export interface Game {
  // `league:game`, what its channels are keyed by.
  key: string;
  id: string;
  league: League;
  // Epoch seconds.
  start: number;
  state: GameState;
  status: string;
  name?: string;
  // In display order. Empty for events without two teams.
  sides: Side[];
}

export interface GameChannel {
  streamId: number;
  programme?: string;
}

export interface GameDetails {
  game: Game | null;
  // One entry per side, in the game's display order.
  periods: { names: string[]; scores: [string[], string[]] } | null;
  events: Array<{ time?: string; text: string; score?: string }>;
  stats: Array<{ label: string; values: [string, string] }>;
  facts: string[];
}

type Json = Record<string, unknown>;

const object = (value: unknown): Json => (value && typeof value === 'object' ? (value as Json) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string | undefined => {
  const trimmed = value === null || value === undefined ? '' : String(value).trim();
  return trimmed || undefined;
};

const ACTIONS = {
  fixtures: 'get_sports_fixtures',
  channels: 'get_sports_channels',
  details: 'get_sports_fixture_details',
};

export function toSportsOffer(raw: unknown): SportsOffer | null {
  if (!raw || typeof raw !== 'object') return null;
  const json = raw as Json;
  const actions: Record<string, string> = { ...ACTIONS };
  for (const [key, value] of Object.entries(object(json.actions))) if (text(value)) actions[key] = String(value);
  const leagues = list(json.leagues).flatMap((item): League[] => {
    const league = object(item);
    const id = text(league.id);
    const name = text(league.name);
    if (!id || !name) return [];
    return [
      {
        id,
        name,
        short: text(league.abbreviation) ?? name,
        isDefault: league.default === true,
        homeFirst: league.soccer_style === true,
      },
    ];
  });
  return leagues.length > 0 ? { leagues, maxLeagues: 30, actions } : null;
}

function toSide(raw: unknown, league: League): Side | null {
  const json = object(raw);
  const team = object(json.team);
  const id = text(team.id);
  if (!id) return null;
  const name = text(team.display_name) ?? id;
  return {
    team: { key: `${league.id}:${id}`, name, short: text(team.short_name) ?? name, logo: text(team.logo) },
    score: text(json.score),
    winner: json.winner === true,
  };
}

const STATES: GameState[] = ['live', 'finished', 'postponed'];

function toGame(raw: unknown, leagues: League[]): Game | null {
  const json = object(raw);
  const id = text(json.id);
  const league = leagues.find((l) => l.id === json.league_id);
  const start = Date.parse(text(json.start) ?? '');
  if (!id || !league || !Number.isFinite(start)) return null;
  const home = toSide(json.home, league);
  const away = toSide(json.away, league);
  return {
    key: `${league.id}:${id}`,
    id,
    league,
    start: Math.floor(start / 1000),
    state: STATES.find((s) => s === json.state) ?? 'scheduled',
    status: text(json.status_detail) ?? '',
    name: text(json.name),
    sides: home && away ? (league.homeFirst ? [home, away] : [away, home]) : [],
  };
}

export function toGames(raw: unknown, leagues: League[]): Game[] {
  return list(object(raw).fixtures).flatMap((item) => toGame(item, leagues) ?? []);
}

export function toGameChannels(raw: unknown): Map<string, GameChannel[]> {
  const result = new Map<string, GameChannel[]>();
  for (const [key, value] of Object.entries(object(object(raw).channels))) {
    const channels = list(value).flatMap((item): GameChannel[] => {
      const streamId = toNumber(object(item).stream_id);
      return streamId === undefined ? [] : [{ streamId, programme: text(object(item).program_title) }];
    });
    if (channels.length > 0) result.set(key, channels);
  }
  return result;
}

// The editor names values by home and away; they are put in display order.
export function toGameDetails(raw: unknown, game: Game): GameDetails | null {
  const details = object(raw).details;
  if (!details || typeof details !== 'object') return null;
  const json = details as Json;
  const order = <T>(home: T, away: T): [T, T] => (game.league.homeFirst ? [home, away] : [away, home]);

  const line = object(json.line_score);
  const column = (key: string) => list(line[key]).map((v) => text(v) ?? '-');
  const names = column('periods');
  const home = column('home');
  const away = column('away');

  const info = object(json.info);
  const attendance = toNumber(info.attendance);
  return {
    game: toGame(json.fixture, [game.league]),
    periods:
      names.length > 0 && home.length === names.length && away.length === names.length
        ? { names, scores: order(home, away) }
        : null,
    events: list(json.events).flatMap((item) => {
      const event = object(item);
      const what = text(event.text);
      if (!what) return [];
      const score = order(text(event.home_score), text(event.away_score));
      return [{ time: text(event.time), text: what, score: score[0] && score[1] ? score.join(' - ') : undefined }];
    }),
    stats: list(json.stats).flatMap((item) => {
      const stat = object(item);
      const label = text(stat.label);
      const values = order(text(stat.home), text(stat.away));
      return label && values[0] && values[1] ? [{ label, values: values as [string, string] }] : [];
    }),
    facts: [
      text(info.series),
      [text(info.venue), text(info.location)].filter(Boolean).join(', '),
      attendance ? attendance.toLocaleString() : undefined,
    ].filter((fact): fact is string => !!fact),
  };
}

export interface FollowedTeam {
  key: string;
  name: string;
}

export function toFollows(raw: unknown): FollowedTeam[] {
  return list(object(raw).follows).flatMap((item) => {
    const key = text(object(item).team_key);
    const name = text(object(item).name);
    return key && name ? [{ key, name }] : [];
  });
}
