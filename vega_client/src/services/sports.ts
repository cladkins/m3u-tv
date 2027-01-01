import { FollowedTeam, Game, GameChannel, GameDetails, League, SportsOffer, Team } from '../api/sports';
import { XtreamClient } from '../api/xtream';
import { readJson, writeJson } from './storage';

const PARALLEL_REQUESTS = 3;

interface Saved {
  // The leagues picked on this device; null lists the editor's defaults.
  leagues?: string[] | null;
  // Only kept here for editors that don't sync follows.
  follows?: FollowedTeam[];
}

// Games, and which leagues and teams the viewer wants to see.
export class SportsStore {
  follows: FollowedTeam[] = [];
  private saved: Saved = {};
  private viewer: string | null = null;
  private listeners = new Set<() => void>();
  private version = 0;
  private followChange = 0;

  constructor(
    private readonly client: XtreamClient,
    readonly offer: SportsOffer,
    private readonly storageKey: string,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getVersion = (): number => this.version;

  private get syncsFollows(): boolean {
    return !!this.offer.actions.follows && !!this.offer.actions.toggle_follow;
  }

  // Loads the picks, and the follows of this viewer.
  async open(viewer: string | null): Promise<void> {
    this.viewer = viewer;
    this.saved = (await readJson<Saved>(this.storageKey)) ?? {};
    if (!this.syncsFollows) this.follows = Array.isArray(this.saved.follows) ? this.saved.follows : [];
    this.changed();
    if (!this.syncsFollows || !viewer) return;
    const change = this.followChange;
    const follows = await this.client.getSportsFollows(this.offer, viewer);
    // Another viewer, or a follow made meanwhile, is newer than this answer.
    if (viewer !== this.viewer || change !== this.followChange) return;
    this.follows = follows;
    this.changed();
  }

  get leagues(): League[] {
    const picked = this.saved.leagues;
    return this.offer.leagues.filter((l) => (picked ? picked.includes(l.id) : l.isDefault));
  }

  setLeague(league: League, listed: boolean): void {
    const ids = new Set(this.leagues.map((l) => l.id));
    if (listed) ids.add(league.id);
    else ids.delete(league.id);
    this.save({ leagues: [...ids] });
  }

  isFollowing(key: string): boolean {
    return this.follows.some((team) => team.key === key);
  }

  async toggleFollow(team: Team): Promise<void> {
    const before = this.follows;
    const followed = !this.isFollowing(team.key);
    const change = ++this.followChange;
    this.follows = followed
      ? [...before, { key: team.key, name: team.name }]
      : before.filter((t) => t.key !== team.key);
    if (!this.syncsFollows) {
      this.save({ follows: this.follows });
      return;
    }
    this.changed();
    if (!this.viewer) return;
    try {
      await this.client.setSportsFollow(this.offer, this.viewer, team, followed);
    } catch {
      if (change !== this.followChange) return;
      this.follows = before;
      this.changed();
    }
  }

  // Every game of the listed leagues starting that day, soonest first. When
  // only some requests fail, the rest of the games are still returned.
  async games(day: Date): Promise<Game[]> {
    const { from, to } = dayWindow(day);
    const leagues = this.leagues;
    const batches: League[][] = [];
    for (let i = 0; i < leagues.length; i += this.offer.maxLeagues) {
      batches.push(leagues.slice(i, i + this.offer.maxLeagues));
    }
    const games: Game[] = [];
    let failure: unknown;
    let failed = 0;
    const work = async () => {
      for (let batch = batches.shift(); batch; batch = batches.shift()) {
        try {
          games.push(...(await this.client.getSportsGames(this.offer, batch, from, to)));
        } catch (e) {
          failure = e;
          failed += 1;
        }
      }
    };
    const total = batches.length;
    await Promise.all(Array.from({ length: PARALLEL_REQUESTS }, work));
    if (total > 0 && failed === total) throw failure;
    return games.sort((a, b) => a.start - b.start);
  }

  async channels(day: Date): Promise<Map<string, GameChannel[]>> {
    const { from, to } = dayWindow(day);
    const leagues = this.leagues;
    return leagues.length === 0 ? new Map() : this.client.getSportsChannels(this.offer, leagues, from, to);
  }

  details(game: Game): Promise<GameDetails | null> {
    return this.client.getSportsDetails(this.offer, game);
  }

  private save(change: Partial<Saved>): void {
    this.saved = { ...this.saved, ...change };
    writeJson(this.storageKey, this.saved);
    this.changed();
  }

  private changed(): void {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }
}

// Local midnight to the next, which isn't always 24 hours later.
export function dayWindow(day: Date): { from: number; to: number } {
  const at = (offset: number) =>
    Math.floor(new Date(day.getFullYear(), day.getMonth(), day.getDate() + offset).getTime() / 1000);
  return { from: at(0), to: at(1) };
}

export function shiftDay(day: Date, days: number): Date {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + days);
}

export const isWatchable = (game: Game): boolean => game.state === 'live' || game.state === 'scheduled';

// Worth asking again for scores: something is on, or starts within the hour.
export function needsRefresh(games: Game[], now = Date.now() / 1000): boolean {
  return games.some((g) => g.state === 'live' || (g.state === 'scheduled' && g.start < now + 3600));
}

export type GameRow = { header: string } | { game: Game };

// Live games first, then the rest by league, in the editor's order.
export function groupGames(games: Game[], leagues: League[], liveTitle: string): GameRow[] {
  const rows: GameRow[] = [];
  const add = (header: string, group: Game[]) => {
    if (group.length > 0) rows.push({ header }, ...group.map((game) => ({ game })));
  };
  add(liveTitle, games.filter((g) => g.state === 'live'));
  for (const league of leagues) {
    add(league.name, games.filter((g) => g.state !== 'live' && g.league.id === league.id));
  }
  return rows;
}
