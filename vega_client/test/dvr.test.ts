import { toRecording } from '../src/api/dvr';
import { XtreamClient } from '../src/api/xtream';
import { buildProgress } from '../src/player/progress';
import { DvrStore, formatBytes, recordingRequest } from '../src/services/dvr';

const at = (hour: number) => Date.UTC(2030, 0, 1, hour) / 1000;
const show = (from: number, to: number) => ({ title: 'Show', description: '', start: at(from), end: at(to) });
const raw = (over: object) => ({
  uuid: 'a',
  id: 7,
  title: 'Show',
  status: 'scheduled',
  channel_id: 5,
  // Padded by five minutes on both sides.
  scheduled_start: '2030-01-01T09:55:00+00:00',
  scheduled_end: '2030-01-01T11:05:00+00:00',
  ...over,
});

function setup(list: () => object[]) {
  const client = new XtreamClient({ server: 'tv.example.com', username: 'u', password: 'p' });
  const request = jest.fn(async (action: string, _options?: { body?: Record<string, unknown> }): Promise<unknown> => {
    if (action === 'get_dvr_recordings') return list();
    if (action === 'get_dvr_storage') throw new Error('unknown action');
    return [];
  });
  (client as unknown as { request: unknown }).request = request;
  return { store: new DvrStore(client), request };
}

beforeEach(() => jest.useFakeTimers({ now: at(8) * 1000 }));
afterEach(() => jest.useRealTimers());

it('reads finished, running and broken recordings', () => {
  const live = { live_url: 'http://x/live.m3u8', stream_url: null, elapsed_seconds: 90 };
  expect(toRecording(raw({ status: 'recording', ...live }))).toMatchObject({ growing: true, seconds: 90, url: 'http://x/live.m3u8' });
  expect(toRecording(raw({ status: 'completed', stream_url: 'http://x/a.mp4', duration_seconds: 3600 }))).toMatchObject({
    growing: false,
    seconds: 3600,
    url: 'http://x/a.mp4',
  });
  expect(toRecording(raw({ status: 'something new' }))?.status).toBe('unknown');
  expect(toRecording({ title: 'no id' })).toBeNull();
});

it("marks the programme a recording is for, not its neighbours'", async () => {
  const { store } = setup(() => [raw({})]);
  await store.refresh();
  expect(store.find(5, show(10, 11))?.uuid).toBe('a');
  expect(store.isPlanned(5, show(9, 10))).toBe(false);
  expect(store.isPlanned(5, show(11, 12))).toBe(false);
  expect(store.isPlanned(6, show(10, 11))).toBe(false);
});

it('marks a programme as soon as it is asked for, before the server lists it', async () => {
  let listed: object[] = [];
  const { store, request } = setup(() => listed);
  await store.record(5, show(10, 11));
  expect(request).toHaveBeenCalledWith('schedule_dvr', {
    body: { channel_id: 5, title: 'Show', start_time: '2030-01-01T10:00:00.000Z', end_time: '2030-01-01T11:00:00.000Z' },
  });
  expect(store.isPlanned(5, show(10, 11))).toBe(true);
  expect(store.find(5, show(10, 11))).toBeUndefined();

  // Listed, then cancelled elsewhere: the mark goes with it.
  listed = [raw({})];
  await store.refresh();
  listed = [raw({ status: 'cancelled' })];
  await store.refresh();
  expect(store.isPlanned(5, show(10, 11))).toBe(false);
});

it('keeps what was loaded when a refresh fails', async () => {
  let fail = false;
  const { store } = setup(() => {
    if (fail) throw new Error('offline');
    return [raw({})];
  });
  await store.refresh();
  fail = true;
  await store.refresh();
  expect(store.recordings).toHaveLength(1);
  expect(store.error).toBe('offline');
});

it('never calls a recording finished while it is still being made', () => {
  const growing = recordingRequest(toRecording(raw({ status: 'recording', live_url: 'u', elapsed_seconds: 100 }))!, 0)!;
  expect(buildProgress(growing, 99, 100)).toMatchObject({ content_type: 'dvr_recording', stream_id: 7, completed: false });
  const done = recordingRequest(toRecording(raw({ status: 'completed', stream_url: 'u' }))!, 0)!;
  expect(buildProgress(done, 99, 100)?.completed).toBe(true);
  expect(buildProgress({ ...done, streamId: 0 }, 99, 100)).toBeNull();
});

it('formats sizes', () => {
  expect(formatBytes(1.5 * 1024 ** 3)).toBe('1.5 GB');
  expect(formatBytes(300 * 1024 ** 2)).toBe('300 MB');
});
