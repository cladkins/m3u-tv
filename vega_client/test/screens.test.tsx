import React from 'react';
import { TextInput } from 'react-native';
import { act } from 'react-test-renderer';
import { App } from '../src/App';
import { updatePreferences, defaultPreferences } from '../src/services/preferences';
import { focus, focusable, pressBack, render, select, settle, unmount, vega, visibleText } from './vegaMocks';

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
    async destroy() {}
  },
}));
const mockStorage = new Map<string, unknown>();
jest.mock('../src/services/storage', () => ({
  StorageKeys: { credentials: 'c', activeViewer: 'v', lastLiveCategory: 'l', preferences: 'p' },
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

function respond({ action, params }: Call): unknown {
  switch (action) {
    case '':
      return { user_info: { auth: 1 }, m3u_editor: { version: '1' } };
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
        { stream_id: 2, name: 'CNN', num: 202 },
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
    default:
      return [];
  }
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  calls = [];
  recent = [];
  movieProgress = null;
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
    return { status: 200, text: async () => JSON.stringify(respond(call)) };
  });
});

afterEach(async () => {
  await unmount();
  updatePreferences(defaultPreferences);
  jest.useRealTimers();
});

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
