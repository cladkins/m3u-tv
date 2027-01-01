import { toGameChannels, toGameDetails, toGames, toSportsOffer } from '../src/api/sports';
import { XtreamClient } from '../src/api/xtream';
import { dayWindow, groupGames, needsRefresh, SportsStore } from '../src/services/sports';

const mockSaved = new Map<string, unknown>();
jest.mock('../src/services/storage', () => ({
  readJson: async (key: string) => mockSaved.get(key) ?? null,
  writeJson: async (key: string, value: unknown) => void mockSaved.set(key, value),
}));

const league = (id: string, over = {}) => ({ id, name: id.toUpperCase(), abbreviation: id, ...over });
const offer = toSportsOffer({
  leagues: [league('hockey/nhl', { default: true }), league('soccer/epl', { soccer_style: true }), { name: 'no id' }],
  actions: { follows: 'get_sports_follows', toggle_follow: 'toggle_sports_follow' },
})!;
const [nhl, epl] = offer.leagues;
const side = (id: string, score?: string) => ({ team: { id, display_name: `Team ${id}` }, score });
const fixture = (id: string, over = {}) => ({
  id,
  league_id: nhl.id,
  start: '2030-01-01T20:00:00Z',
  state: 'scheduled',
  home: side('h'),
  away: side('a'),
  ...over,
});

beforeEach(() => mockSaved.clear());

it('lists teams in the order each sport uses, and drops what it cannot place', () => {
  const games = toGames(
    { fixtures: [fixture('1'), fixture('2', { league_id: epl.id }), fixture('3', { league_id: 'gone' }), { id: '4' }] },
    offer.leagues,
  );
  expect(games.map((g) => g.sides.map((s) => s.team.name))).toEqual([
    ['Team a', 'Team h'],
    ['Team h', 'Team a'],
  ]);
  expect(games[0].key).toBe('hockey/nhl:1');
  expect(toSportsOffer({ leagues: [] })).toBeNull();
});

it('groups live games first, then by league', () => {
  const games = toGames(
    { fixtures: [fixture('1'), fixture('2', { league_id: epl.id }), fixture('3', { state: 'live' })] },
    offer.leagues,
  );
  const rows = groupGames(games, offer.leagues, 'Live now').map((r) => ('header' in r ? r.header : r.game.id));
  expect(rows).toEqual(['Live now', '3', 'HOCKEY/NHL', '1', 'SOCCER/EPL', '2']);
});

it('asks for scores again only while they can change', () => {
  const [game] = toGames({ fixtures: [fixture('1')] }, offer.leagues);
  expect(needsRefresh([game], game.start - 7200)).toBe(false);
  expect(needsRefresh([game], game.start - 1800)).toBe(true);
  expect(needsRefresh([{ ...game, state: 'finished' }], game.start)).toBe(false);
});

it("puts a game's details in display order", () => {
  const [game] = toGames({ fixtures: [fixture('1')] }, offer.leagues);
  const details = toGameDetails(
    {
      details: {
        line_score: { periods: ['1', '2'], home: ['1', '0'], away: ['2', '3'] },
        stats: [{ label: 'Shots', home: '10', away: '20' }, { label: 'Broken', home: '1' }],
        events: [{ text: 'Goal', time: '1st 2:00', home_score: '0', away_score: '1' }],
        info: { venue: 'Arena', location: 'Town' },
      },
    },
    game,
  );
  expect(details?.periods?.scores).toEqual([['2', '3'], ['1', '0']]);
  expect(details?.stats).toEqual([{ label: 'Shots', values: ['20', '10'] }]);
  expect(details?.events[0].score).toBe('1 - 0');
  expect(details?.facts).toEqual(['Arena, Town']);
  expect(toGameDetails({ details: null }, game)).toBeNull();
});

it('reads the channels of each game', () => {
  const channels = toGameChannels({ channels: { 'x:1': [{ stream_id: 5, program_title: 'NHL' }, {}], 'x:2': [] } });
  expect([...channels]).toEqual([['x:1', [{ streamId: 5, programme: 'NHL' }]]]);
});

it('covers one local day', () => {
  const { from, to } = dayWindow(new Date(2030, 0, 5, 18));
  expect(new Date(from * 1000)).toEqual(new Date(2030, 0, 5));
  expect(new Date(to * 1000)).toEqual(new Date(2030, 0, 6));
});

describe('picks and follows', () => {
  function setup(answer: (action: string) => unknown = () => ({})) {
    const client = new XtreamClient({ server: 'tv.example.com', username: 'u', password: 'p' });
    const request = jest.fn(async (action: string) => answer(action));
    (client as unknown as { request: unknown }).request = request;
    return { store: new SportsStore(client, offer, 'sports'), request };
  }
  const team = { key: 'hockey/nhl:a', name: 'Team a', short: 'a' };

  it('starts from the defaults and remembers changes', async () => {
    const { store } = setup();
    await store.open(null);
    expect(store.leagues).toEqual([nhl]);
    store.setLeague(epl, true);
    store.setLeague(nhl, false);
    const { store: later } = setup();
    await later.open(null);
    expect(later.leagues).toEqual([epl]);
  });

  it("loads the viewer's follows and undoes one the server refuses", async () => {
    const { store } = setup((action) => {
      if (action === 'toggle_sports_follow') throw new Error('no');
      return { follows: [{ team_key: 'hockey/nhl:h', name: 'Team h' }] };
    });
    await store.open('viewer');
    expect(store.isFollowing('hockey/nhl:h')).toBe(true);
    const toggling = store.toggleFollow(team);
    expect(store.isFollowing(team.key)).toBe(true);
    await toggling;
    expect(store.isFollowing(team.key)).toBe(false);
  });

  it('returns the games that loaded when some requests fail', async () => {
    const { store, request } = setup();
    Object.assign(store.offer, { maxLeagues: 1 });
    store.setLeague(epl, true);
    request.mockImplementationOnce(async () => ({ fixtures: [fixture('1')] })).mockRejectedValueOnce(new Error('down') as never);
    expect(await store.games(new Date())).toHaveLength(1);
    request.mockRejectedValue(new Error('down') as never);
    await expect(store.games(new Date())).rejects.toThrow('down');
    Object.assign(store.offer, { maxLeagues: 30 });
  });
});
