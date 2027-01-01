import React from 'react';
import { AppState, TextInput } from 'react-native';
import { act } from 'react-test-renderer';
import { App } from '../src/App';
import { parentalControls } from '../src/services/parentalControls';
import { updatePreferences, defaultPreferences } from '../src/services/preferences';
import { focus, focusable, longPress, pressBack, pressKey, render, select, settle, unmount, vega, visibleText } from './vegaMocks';

jest.mock('@amazon-devices/react-native-kepler', () => jest.requireActual('./vegaMocks').keplerMock());
jest.mock('@amazon-devices/react-native-w3cmedia', () => ({
  KeplerVideoSurfaceView: 'VideoSurface',
  KeplerCaptionsView: 'Captions',
  VideoPlayer: class {},
}));
const mockEngines: Array<{
  listeners: Record<string, () => void>;
  currentTime: number;
  duration: number;
  url?: string;
  audio: Array<{ id: string; selected: boolean }>;
  text: Array<{ id: string; selected: boolean }>;
}> = [];
jest.mock('../src/player/VideoEngine', () => ({
  VideoEngine: class {
    listeners: Record<string, () => void> = {};
    currentTime = 0;
    duration = 0;
    url?: string;
    constructor() {
      mockEngines.push(this);
    }
    on(event: string, listener: () => void) {
      this.listeners[event] = listener;
    }
    async open(url: string) {
      this.url = url;
    }
    attachSurface() {}
    attachCaptions() {}
    audio = [
      { id: 'a0', label: 'English', language: 'en', selected: true },
      { id: 'a1', label: 'Español', language: 'es', selected: false },
    ];
    text = [{ id: 's0', label: 'English', language: 'en', selected: false }];
    audioTracks() {
      return this.audio;
    }
    subtitles() {
      return this.text;
    }
    selectAudio(id: string) {
      this.audio = this.audio.map((t) => ({ ...t, selected: t.id === id }));
    }
    selectSubtitles(id: string | null) {
      this.text = this.text.map((t) => ({ ...t, selected: t.id === id }));
    }
    async destroy() {}
  },
}));
const mockStorage = new Map<string, unknown>();
jest.mock('../src/services/storage', () => ({
  StorageKeys: {
    credentials: 'c',
    activeViewer: 'v',
    lastLiveCategory: 'l',
    preferences: 'p',
    playlists: 'pl',
    parentalControls: 'pc',
    sports: 'sp',
  },
  readJson: async (key: string) => mockStorage.get(key) ?? null,
  writeJson: async (key: string, value: unknown) => void mockStorage.set(key, value),
  remove: async (key: string) => void mockStorage.delete(key),
  isPersistent: () => true,
  storageError: () => null,
}));

const movies = (category: string) =>
  category === 'empty'
    ? []
    : Array.from({ length: 15 }, (_, i) => ({ stream_id: Number(category) * 100 + i, name: `Movie ${category}-${i}` }));

interface Call {
  action: string;
  params: Record<string, string>;
  body?: Record<string, unknown>;
}
let calls: Call[] = [];
let recent: unknown[] = [];
let movieProgress: unknown = null;
let features: string[] = [];
let recordings: Array<Record<string, unknown>> = [];
let rules: unknown[] = [];
let games: unknown[] = [];
let gameChannels: Record<string, unknown> = {};
let refuse: string | null = null;

function respond({ action, params, body }: Call): unknown {
  switch (action) {
    case '':
      if (params.username === 'broken') return { user_info: { auth: 0 } };
      return {
        user_info: { auth: 1 },
        m3u_editor: {
          version: '1',
          features,
          sports: {
            actions: { follows: 'get_sports_follows', toggle_follow: 'toggle_sports_follow' },
            leagues: [
              { id: 'hockey/nhl', name: 'National Hockey League', abbreviation: 'NHL', default: true },
              { id: 'soccer/epl', name: 'Premier League', abbreviation: 'EPL', soccer_style: true },
            ],
          },
        },
      };
    case 'get_dvr_recordings':
      return recordings;
    case 'get_dvr_recording':
      return recordings.find((x) => x.uuid === params.recording_id);
    case 'get_dvr_storage':
      return { used_bytes: 2 * 1024 ** 3, quota_bytes: 10 * 1024 ** 3 };
    case 'list_dvr_series_rules':
      return rules;
    case 'schedule_dvr':
      recordings = [
        {
          uuid: 'new',
          title: body!.title,
          status: 'scheduled',
          channel_id: Number(body!.channel_id),
          scheduled_start: body!.start_time,
          scheduled_end: body!.end_time,
        },
      ];
      return { success: true, rule_id: 1 };
    case 'cancel_dvr_recording':
    case 'delete_dvr_recording':
      recordings = recordings.filter((x) => x.uuid !== body!.recording_id);
      return { success: true };
    case 'delete_dvr_series_rule':
      rules = [];
      return { success: true };
    case 'get_sports_fixtures':
      return { fixtures: games.filter((g) => params.leagues.split(',').includes((g as { league_id: string }).league_id)) };
    case 'get_sports_channels':
      return { channels: gameChannels };
    case 'get_sports_fixture_details':
      return { details: { events: [{ text: 'Goal by Nine', time: '1st' }] } };
    case 'get_sports_follows':
    case 'toggle_sports_follow':
      return { follows: [] };
    case 'get_live_categories':
      return [{ category_id: '1', category_name: 'News' }];
    case 'get_vod_categories':
      return [
        { category_id: 'empty', category_name: 'Nothing' },
        { category_id: '1', category_name: 'Action' },
        { category_id: '2', category_name: 'Comedy' },
      ];
    case 'get_series_categories':
      return [{ category_id: '9', category_name: 'Shows' }];
    case 'get_live_streams':
      return [
        { stream_id: 1, name: 'ESPN 202', num: 7 },
        { stream_id: 2, name: 'CNN', num: 202, tv_archive: 1, tv_archive_duration: 2 },
      ];
    case 'get_vod_streams':
      return params.category_id ? movies(params.category_id) : [...movies('1'), ...movies('2')];
    case 'get_series':
      return [{ series_id: 50, name: 'The Show' }];
    case 'get_series_info':
      return {
        info: { name: 'The Show' },
        episodes: {
          '1': [
            { id: '501', episode_num: 1, title: 'Pilot' },
            { id: '502', episode_num: 2, title: 'Second' },
          ],
        },
      };
    case 'get_vod_info':
      return { info: {}, movie_data: {} };
    case 'get_viewers':
      return [{ id: 1, ulid: 'viewer', name: 'Me', is_admin: true }];
    case 'get_recently_watched':
      return recent;
    case 'get_progress':
      return movieProgress;
    case 'get_epg_batch': {
      const now = Math.floor(Date.now() / 1000);
      const show = (title: string, from: number) => ({
        title,
        start_timestamp: now + from * 3600,
        stop_timestamp: now + (from + 1) * 3600,
      });
      return { '2': [show('Earlier Show', -3), show('On Now', -0.5), show('Later Show', 0.5)] };
    }
    default:
      return [];
  }
}

let clock = Date.now();

beforeEach(() => {
  jest.useFakeTimers();
  // Each test starts after the last one, as far as held keys are concerned.
  clock += 3_600_000;
  jest.setSystemTime(clock);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  appStateHandlers = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, handler: (state: string) => void) => {
    appStateHandlers.push(handler);
    return { remove: () => (appStateHandlers = appStateHandlers.filter((h) => h !== handler)) };
  }) as never);
  calls = [];
  recent = [];
  movieProgress = null;
  features = [];
  recordings = [];
  rules = [];
  games = [];
  gameChannels = {};
  refuse = null;
  mockEngines.length = 0;
  vega.backHandlers = [];
  vega.keyHandlers.clear();
  vega.focusedTags = [];
  mockStorage.clear();
  mockStorage.set('c', { server: 'http://tv.example.com', username: 'u', password: 'p' });
  (globalThis as { fetch: unknown }).fetch = jest.fn(async (url: string, init?: { body?: string }) => {
    const params = Object.fromEntries(
      (url.split('?')[1] ?? '').split('&').map((pair) => pair.split('=').map(decodeURIComponent)),
    );
    const call: Call = { action: params.action ?? '', params, body: init?.body ? JSON.parse(init.body) : undefined };
    calls.push(call);
    if (refuse === call.action) return { status: 422, text: async () => JSON.stringify({ error: 'Not today' }) };
    return { status: 200, text: async () => JSON.stringify(respond(call)) };
  });
});

afterEach(async () => {
  await unmount();
  updatePreferences(defaultPreferences);
  parentalControls.lock();
  jest.useRealTimers();
});

let appStateHandlers: Array<(state: string) => void> = [];
const background = async () => {
  await act(async () => appStateHandlers.forEach((handler) => handler('background')));
  await settle(100);
};

const sentProgress = () => calls.filter((c) => c.action === 'update_progress').map((c) => c.body!);

async function play(seconds: number, duration = 1000): Promise<void> {
  const engine = mockEngines[mockEngines.length - 1];
  await act(async () => {
    engine.currentTime = seconds;
    engine.duration = duration;
    engine.listeners.playing();
    engine.listeners.timeupdate();
  });
}

describe('Movies in category rows', () => {
  beforeEach(() => mockStorage.set('p', { browseLayout: 'rows', posterSize: 'compact' }));

  it('shows a row per category and leaves out empty ones', async () => {
    const tree = await render(<App />);
    await select(tree, 'Movies');
    await settle(100);
    const text = visibleText(tree);
    expect(text).toContain('Movie 1-0');
    expect(text).toContain('Movie 2-0');
    // Only its tab.
    expect(text.filter((t) => t === 'Nothing')).toHaveLength(1);
  });

  it('opens a category and returns to the rows with Back', async () => {
    const tree = await render(<App />);
    await select(tree, 'Movies');
    await settle(100);
    await select(tree, 'View all');
    await settle(100);
    expect(visibleText(tree)).toContain('Movie 1-14');
    expect(visibleText(tree)).not.toContain('Movie 2-0');

    vega.focusedTags = [];
    expect(pressBack()).toBe(true);
    await settle(100);
    expect(visibleText(tree)).toContain('Movie 2-0');
    expect(vega.focusedTags).toHaveLength(1);
  });

  it('leaves Back alone while the sidebar has the focus', async () => {
    const tree = await render(<App />);
    await select(tree, 'Movies');
    await settle(100);
    await select(tree, 'Comedy');
    await settle(100);
    await focus(focusable(tree, 'Settings'));
    pressBack();
    await settle(100);
    expect(visibleText(tree)).not.toContain('Browse');
    expect(visibleText(tree)).not.toContain('Movie 1-0');
  });
});

it('opens Movies on the first category in the list layout', async () => {
  const tree = await render(<App />);
  await select(tree, 'Movies');
  await settle(100);
  expect(visibleText(tree)).not.toContain('Browse');
  await select(tree, 'Comedy');
  await settle(100);
  expect(visibleText(tree)).toContain('Movie 2-0');
});

it('finds a channel by its number', async () => {
  const tree = await render(<App />);
  await select(tree, 'Search');
  await act(async () => tree.root.findByType(TextInput).props.onChangeText('202'));
  await settle(1000);
  const text = visibleText(tree);
  expect(text.indexOf('202  CNN')).toBeGreaterThan(-1);
  expect(text.indexOf('202  CNN')).toBeLessThan(text.indexOf('7  ESPN 202'));
});

it('saves progress while playing but not while paused, then offers Resume', async () => {
  const tree = await render(<App />);
  await select(tree, 'Movies');
  await settle(100);
  await select(tree, 'Comedy');
  await settle(100);
  await select(tree, 'Movie 2-0');
  await settle(100);
  expect(visibleText(tree)).toContain('Play');
  await select(tree, 'Play');
  await play(100);
  await settle(10000);
  expect(sentProgress()).toHaveLength(1);

  const engine = mockEngines[mockEngines.length - 1];
  await act(async () => {
    engine.currentTime = 104;
    engine.listeners.timeupdate();
    engine.listeners.pause();
  });
  await settle(60000);
  expect(sentProgress().map((p) => p.position_seconds)).toEqual(['100', '104']);

  movieProgress = { content_type: 'vod', stream_id: 200, position_seconds: 104, duration_seconds: 1000 };
  pressBack();
  await settle(100);
  expect(sentProgress()).toHaveLength(2);
  expect(visibleText(tree)).toContain('Resume');
});

it('refreshes Continue watching on the way back to Home', async () => {
  recent = [{ content_type: 'episode', stream_id: 501, series_id: 50, series_name: 'The Show', position_seconds: 60 }];
  const tree = await render(<App />);
  await settle(100);
  await select(tree, 'The Show');
  await play(200);
  recent = [{ content_type: 'vod', stream_id: 7, title: 'Something new', position_seconds: 60 }];
  while (visibleText(tree).every((t) => t !== 'Home')) {
    pressBack();
    await settle(100);
  }
  expect(visibleText(tree)).toContain('Something new');
});

describe('when an episode ends', () => {
  async function finishPilot() {
    recent = [{ content_type: 'episode', stream_id: 501, series_id: 50, series_name: 'The Show', position_seconds: 60 }];
    const tree = await render(<App />);
    await settle(100);
    await select(tree, 'The Show');
    await play(1000);
    await act(async () => mockEngines[0].listeners.ended());
    await settle(10);
    return tree;
  }

  it('counts down to the next one', async () => {
    const tree = await finishPilot();
    expect(visibleText(tree)).toContain('Second');
    expect(sentProgress().pop()).toMatchObject({ stream_id: '501', completed: 'true' });
    for (let i = 0; i < 11; i++) await settle(1000);
    expect(mockEngines).toHaveLength(2);
    expect(mockEngines[1].url).toContain('/series/u/p/502.');
  });

  it('can be cancelled', async () => {
    const tree = await finishPilot();
    await select(tree, 'Cancel');
    await settle(20000);
    expect(mockEngines).toHaveLength(1);
    expect(visibleText(tree)).toContain('Continue watching');
  });

  it('closes the player when autoplay is off', async () => {
    mockStorage.set('p', { autoplayNext: false });
    const tree = await finishPilot();
    expect(visibleText(tree)).toContain('Continue watching');
  });
});

it('applies and saves a poster size from Settings', async () => {
  const tree = await render(<App />);
  await select(tree, 'Settings');
  await select(tree, 'Compact');
  expect(mockStorage.get('p')).toMatchObject({ posterSize: 'compact' });
});

describe('audio and subtitles', () => {
  async function openMovie() {
    const tree = await render(<App />);
    await select(tree, 'Movies');
    await settle(100);
    await select(tree, 'Comedy');
    await settle(100);
    await select(tree, 'Movie 2-0');
    await settle(100);
    await select(tree, 'Play');
    await play(10);
    return tree;
  }

  it('switches tracks and remembers the language', async () => {
    const tree = await openMovie();
    await select(tree, 'Audio & subtitles');
    await select(tree, 'Español');
    expect(mockEngines[0].audio.find((t) => t.selected)?.id).toBe('a1');
    expect(visibleText(tree)).not.toContain('Subtitles');
    expect(mockStorage.get('p')).toMatchObject({ audioLanguage: 'es' });
  });

  it('applies the remembered languages to the next title', async () => {
    mockStorage.set('p', { audioLanguage: 'es', subtitleLanguage: 'en' });
    await openMovie();
    expect(mockEngines[0].audio.find((t) => t.selected)?.id).toBe('a1');
    expect(mockEngines[0].text[0].selected).toBe(true);
  });

  it('closes the list with Back, not the player', async () => {
    const tree = await openMovie();
    await select(tree, 'Audio & subtitles');
    expect(pressBack()).toBe(true);
    await settle(10);
    expect(mockEngines).toHaveLength(1);
    expect(visibleText(tree)).toContain('Audio & subtitles');
  });
});

describe('catch-up', () => {
  async function openEarlierShow() {
    const tree = await render(<App />);
    await select(tree, 'Live TV');
    await settle(100);
    await longPress(tree, 'CNN');
    await settle(100);
    await select(tree, 'Earlier Show');
    await play(5, 0);
    return tree;
  }

  it('replays an earlier programme and reports no progress for it', async () => {
    const tree = await openEarlierShow();
    expect(mockEngines[0].url).toMatch(/\/timeshift\/u\/p\/60\/\d+\/2\.ts/);
    expect(visibleText(tree)).toContain('1:00:00');
    await settle(20000);
    expect(sentProgress()).toHaveLength(0);
  });

  it('gathers quick seeks into one new stream', async () => {
    await openEarlierShow();
    pressKey('forward');
    pressKey('forward');
    await settle(1000);
    expect(mockEngines).toHaveLength(2);
    const [first, second] = mockEngines.map((e) => e.url!.match(/timeshift\/u\/p\/(\d+)\/(\d+)/)!.slice(1).map(Number));
    // 0:05 goes to 6:00, then to 11:00.
    expect(second[1] - first[1]).toBe(11 * 60);
    expect(second[0]).toBe(first[0] - 11);
  });
});

describe('playlists', () => {
  const saved = (usernames: string[]) => ({
    activeId: usernames[0],
    playlists: usernames.map((username) => ({
      id: username,
      credentials: { server: 'http://tv.example.com', username, password: 'p' },
    })),
  });

  it('moves the old single sign-in into the list', async () => {
    const tree = await render(<App />);
    await select(tree, 'Settings');
    expect(visibleText(tree)).toContain('u');
    expect(mockStorage.has('c')).toBe(false);
  });

  it('switches to another one and starts on Home', async () => {
    mockStorage.set('pl', saved(['one', 'two']));
    const tree = await render(<App />);
    await select(tree, 'Settings');
    calls = [];
    await select(tree, 'two');
    await settle(100);
    expect(mockStorage.get('pl')).toMatchObject({ activeId: 'two' });
    expect(calls.every((c) => c.params.username === 'two')).toBe(true);
    expect(visibleText(tree)).not.toContain('Parental controls');
  });

  it('stays where it is when the other one fails', async () => {
    mockStorage.set('pl', saved(['one', 'broken']));
    const tree = await render(<App />);
    await select(tree, 'Settings');
    await select(tree, 'broken');
    await settle(100);
    expect(mockStorage.get('pl')).toMatchObject({ activeId: 'one' });
    expect(visibleText(tree).join()).toContain('Sign-in failed');
  });

  it('removing the last one signs out', async () => {
    const tree = await render(<App />);
    await select(tree, 'Settings');
    await select(tree, 'Sign out');
    await settle(100);
    expect(visibleText(tree)).toContain('Connect to M3U Editor');
  });
});

describe('parental controls', () => {
  const enter = async (tree: Awaited<ReturnType<typeof render>>, pin: string) => {
    for (const digit of pin) await select(tree, digit);
    await select(tree, 'OK');
  };

  async function lockComedy() {
    const tree = await render(<App />);
    await select(tree, 'Settings');
    await select(tree, 'Set up');
    await enter(tree, '2468');
    await enter(tree, '2468');
    await select(tree, 'Movies');
    await select(tree, 'Comedy');
    await settle(100);
    pressBack();
    await settle(100);
    return tree;
  }

  it('hides a locked category and its titles until the PIN is entered', async () => {
    const tree = await lockComedy();
    await select(tree, 'Search');
    await act(async () => tree.root.findByType(TextInput).props.onChangeText('Movie'));
    await settle(1000);
    expect(visibleText(tree)).toContain('Movie 1-0');
    expect(visibleText(tree)).not.toContain('Movie 2-0');
    await select(tree, 'Movies');
    await settle(100);
    expect(visibleText(tree)).not.toContain('Comedy');

    await select(tree, 'Settings');
    await select(tree, 'Show locked categories');
    await enter(tree, '1111');
    expect(visibleText(tree)).toContain('Wrong PIN.');
    await enter(tree, '2468');
    await select(tree, 'Movies');
    await settle(100);
    expect(visibleText(tree)).toContain('Comedy');
  });

  it('keeps locked titles out of Continue watching', async () => {
    recent = [
      { content_type: 'vod', stream_id: 200, title: 'Locked film', position_seconds: 60 },
      { content_type: 'vod', stream_id: 100, title: 'Open film', position_seconds: 60 },
    ];
    const tree = await lockComedy();
    await select(tree, 'Home');
    await settle(100);
    expect(visibleText(tree)).toContain('Open film');
    expect(visibleText(tree)).not.toContain('Locked film');
  });

  it('leaves an unlocked page when the app goes to the background', async () => {
    const tree = await lockComedy();
    await select(tree, 'Show locked categories');
    await enter(tree, '2468');
    await select(tree, 'Movies');
    await settle(100);
    await select(tree, 'Comedy');
    await settle(100);
    await select(tree, 'Movie 2-0');
    await settle(100);
    await background();
    expect(visibleText(tree)).toContain('Home');
    expect(visibleText(tree)).not.toContain('Movie 2-0');
  });
});

it('offers Sports and Recordings only when the editor does', async () => {
  const tree = await render(<App />);
  expect(visibleText(tree)).not.toContain('Sports');
  expect(visibleText(tree)).not.toContain('Recordings');
});

describe('recordings', () => {
  const asked = (action: string) => calls.filter((c) => c.action === action);

  beforeEach(() => {
    features = ['dvr'];
  });

  async function openGuide() {
    const tree = await render(<App />);
    await select(tree, 'Guide');
    await settle(1000);
    // Nothing is laid out here, so say which rows are in view.
    const list = tree.root.findAll((n) => !!n.props.onViewableItemsChanged && !!n.props.data)[0];
    await act(async () => list.props.onViewableItemsChanged({ viewableItems: list.props.data.map((item: unknown) => ({ item })) }));
    await settle(100);
    return tree;
  }

  it('records a later programme from the guide, marks it, and cancels it', async () => {
    const tree = await openGuide();
    await select(tree, 'Later Show');
    await select(tree, 'Record');
    expect(asked('schedule_dvr')[0].body).toMatchObject({ channel_id: '2', title: 'Later Show' });
    expect(visibleText(tree).join()).toContain('This will be recorded');
    pressBack();
    await settle(100);
    expect(visibleText(tree)).toContain('● Later Show');

    await select(tree, 'Later Show');
    await select(tree, 'Cancel recording');
    expect(asked('cancel_dvr_recording')).toHaveLength(1);
    expect(visibleText(tree)).toContain('Record');
  });

  it('says why the server refused', async () => {
    refuse = 'schedule_dvr';
    const tree = await openGuide();
    await select(tree, 'Later Show');
    await select(tree, 'Record');
    expect(visibleText(tree)).toContain('Not today');
    expect(visibleText(tree).join()).not.toContain('This will be recorded');
  });

  it('still watches what is on with one press', async () => {
    const tree = await openGuide();
    await select(tree, 'On Now');
    expect(mockEngines[0].url).toContain('/live/u/p/2.m3u8');
  });

  const finished = {
    uuid: 'done',
    id: 31,
    title: 'Big Match',
    status: 'completed',
    channel_id: 2,
    stream_url: 'http://tv.example.com/dvr/u/p/done.mp4',
    duration_seconds: 1000,
    scheduled_start: '2026-01-01T10:00:00Z',
    scheduled_end: '2026-01-01T11:00:00Z',
  };

  it('resumes a recording where it was left', async () => {
    recordings = [finished];
    movieProgress = { content_type: 'dvr_recording', stream_id: 31, position_seconds: 400, duration_seconds: 1000 };
    const tree = await render(<App />);
    await select(tree, 'Recordings');
    await settle(100);
    expect(visibleText(tree)).toContain('2.0 GB of 10.0 GB used');
    await select(tree, 'Big Match');
    await settle(100);
    await select(tree, 'Resume');
    expect(mockEngines[0].url).toBe(finished.stream_url);
    await play(500);
    await settle(10000);
    expect(sentProgress()[0]).toMatchObject({ content_type: 'dvr_recording', stream_id: '31', position_seconds: '500' });
  });

  it('deletes one only after asking', async () => {
    recordings = [finished];
    const tree = await render(<App />);
    await select(tree, 'Recordings');
    await settle(100);
    await select(tree, 'Big Match');
    await settle(100);
    await select(tree, 'Delete');
    expect(asked('delete_dvr_recording')).toHaveLength(0);
    await select(tree, 'Delete');
    await settle(100);
    expect(asked('delete_dvr_recording')).toHaveLength(1);
    expect(visibleText(tree)).not.toContain('Big Match');
  });

  it('warns that the recordings of a series go with its rule', async () => {
    rules = [{ id: 4, series_title: 'Weekly', recording_count: 3 }];
    const tree = await render(<App />);
    await select(tree, 'Recordings');
    await settle(100);
    // The second "Series" is the tab on this page; the first is in the sidebar.
    await select(tree, 'Series', 1);
    await select(tree, 'Weekly');
    expect(visibleText(tree).join()).toContain('Its 3 recordings are deleted too');
    await select(tree, 'Keep it');
    expect(asked('delete_dvr_series_rule')).toHaveLength(0);
  });

  it('hides recordings from locked channels', async () => {
    recordings = [finished];
    const controls = { enabled: true, salt: 's', hash: 'h', locked: { one: { live: ['1'] } } };
    mockStorage.set('pc', controls);
    mockStorage.set('pl', {
      activeId: 'one',
      playlists: [{ id: 'one', credentials: { server: 'http://tv.example.com', username: 'u', password: 'p' } }],
    });
    const tree = await render(<App />);
    await select(tree, 'Recordings');
    await settle(100);
    expect(visibleText(tree)).not.toContain('Big Match');
  });
});

describe('sports', () => {
  const team = (id: string) => ({ id, display_name: `Team ${id}`, short_name: id });
  const game = (id: string, over = {}) => ({
    id,
    league_id: 'hockey/nhl',
    start: new Date(Date.now() + 600_000).toISOString(),
    state: 'live',
    status_detail: '2nd 12:34',
    home: { team: team(`Home${id}`), score: '1' },
    away: { team: team(`Away${id}`), score: '2' },
    ...over,
  });

  beforeEach(() => {
    features = ['sports'];
    games = [game('1'), game('2', { state: 'finished', status_detail: 'Final/OT' })];
    gameChannels = { 'hockey/nhl:1': [{ stream_id: 2, program_title: 'NHL Hockey' }] };
  });

  async function openSports() {
    const tree = await render(<App />);
    await select(tree, 'Sports');
    await settle(1000);
    return tree;
  }

  it('plays a game on its only channel', async () => {
    const tree = await openSports();
    const text = visibleText(tree);
    expect(text).toContain('2nd 12:34');
    expect(text).toContain('1 channel');
    await select(tree, 'Team Away1');
    expect(mockEngines[0].url).toContain('/live/u/p/2.m3u8');
  });

  it('offers the channels when there are several', async () => {
    gameChannels = { 'hockey/nhl:1': [{ stream_id: 1 }, { stream_id: 2 }] };
    const tree = await openSports();
    await select(tree, 'Team Away1');
    await settle(100);
    expect(mockEngines).toHaveLength(0);
    expect(visibleText(tree).join()).toContain('Goal by Nine');
    await select(tree, 'CNN');
    expect(mockEngines[0].url).toContain('/live/u/p/2.m3u8');
  });

  it('follows a team and lists its games under My teams', async () => {
    const tree = await openSports();
    await longPress(tree, 'Team Away2');
    await settle(100);
    await select(tree, 'Follow Away2');
    expect(calls.find((c) => c.action === 'toggle_sports_follow')?.body).toMatchObject({
      team_key: 'hockey/nhl:Away2',
      followed: 'true',
    });
    pressBack();
    await settle(100);
    await select(tree, 'My teams');
    await settle(1000);
    expect(visibleText(tree)).toContain('Team Away2');
    expect(visibleText(tree)).not.toContain('Team Away1');
  });

  it('asks for scores again only while the page is open', async () => {
    const tree = await openSports();
    const loads = () => calls.filter((c) => c.action === 'get_sports_fixtures').length;
    expect(loads()).toBe(1);
    await settle(61_000);
    expect(loads()).toBe(2);
    expect(calls.filter((c) => c.action === 'get_sports_channels')).toHaveLength(1);
    await select(tree, 'Team Away1');
    await settle(200_000);
    expect(loads()).toBe(2);
  });

  it('asks once for the day stopped on, not each one passed', async () => {
    const tree = await openSports();
    calls = [];
    for (let i = 0; i < 4; i++) await select(tree, '▶');
    await settle(1000);
    expect(calls.filter((c) => c.action === 'get_sports_fixtures')).toHaveLength(1);
  });

  it('lists the leagues chosen', async () => {
    games = [game('3', { league_id: 'soccer/epl' })];
    const tree = await openSports();
    expect(visibleText(tree)).toContain('No games this day.');
    await select(tree, 'Choose leagues');
    await select(tree, 'Premier League');
    pressBack();
    await settle(1000);
    expect(visibleText(tree)).toContain('Team Home3');
    expect(mockStorage.get([...mockStorage.keys()].find((k) => k.startsWith('sp:'))!)).toMatchObject({
      leagues: ['hockey/nhl', 'soccer/epl'],
    });
  });
});
