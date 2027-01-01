import { XtreamClient } from '../src/api/xtream';
import { canReplay, catchupDays, catchupRequest, catchupSeek, loadCatchup } from '../src/services/catchup';

const HOUR = 3600;
const now = 1_800_000_000;
const channel = { stream_id: 5, name: 'News', tv_archive: 1, tv_archive_duration: '3' };
const show = (start: number, end = start + HOUR) => ({ title: `at ${start - now}`, description: '', start, end });

it('offers ended programmes inside the window the channel keeps', () => {
  expect(catchupDays({ stream_id: 1, name: 'x' })).toBe(0);
  expect(catchupDays({ stream_id: 1, name: 'x', tv_archive: 1 })).toBe(7);
  expect(canReplay(channel, show(now - 2 * HOUR), now)).toBe(true);
  expect(canReplay(channel, show(now - HOUR / 2), now)).toBe(false);
  expect(canReplay(channel, show(now - 73 * HOUR), now)).toBe(false);
  expect(canReplay({ ...channel, tv_archive: 0 }, show(now - 2 * HOUR), now)).toBe(false);
});

it('lists them newest first, covering every day kept', async () => {
  const client = new XtreamClient({ server: 'tv.example.com', username: 'u', password: 'p' });
  const getEpgBatch = jest.fn(async (_ids: number[], _days: Date[]) => new Map([[5, [show(now - 5 * HOUR), show(now - 2 * HOUR), show(now)]]]));
  (client as unknown as { getEpgBatch: unknown }).getEpgBatch = getEpgBatch;
  expect((await loadCatchup(client, channel, now)).map((p) => p.start - now)).toEqual([-2 * HOUR, -5 * HOUR]);
  const back = getEpgBatch.mock.calls[0][1].map((d) => Math.round((now - d.getTime() / 1000) / (24 * HOUR)));
  expect(back).toEqual([1, 3]);
});

it('asks for the programme by its start time and length', () => {
  const client = new XtreamClient({ server: 'tv.example.com', username: 'u', password: 'p' });
  const { catchup, type } = catchupRequest(channel, show(now - 2 * HOUR));
  expect(type).toBe('catchup');
  expect(client.catchupUrl(5, catchup!.start, catchup!.end)).toContain(`/timeshift/u/p/60/${now - 2 * HOUR}/5.ts?`);
});

it('seeks by whole minutes and stays inside the programme', () => {
  expect(catchupSeek(130, 60, HOUR)).toBe(240);
  expect(catchupSeek(130, -60, HOUR)).toBe(60);
  expect(catchupSeek(20, -60, HOUR)).toBe(0);
  expect(catchupSeek(HOUR - 30, 300, HOUR)).toBe(HOUR - 60);
});
