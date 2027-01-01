import { LiveStream, PlayRequest, Programme } from '../api/types';
import { XtreamClient } from '../api/xtream';
import { toNumber } from '../utils/text';

const DEFAULT_DAYS = 7;
const MAX_DAYS = 14;
const DAY = 24 * 3600;

// Days of programmes the channel keeps, or 0 without catch-up.
export function catchupDays(channel: LiveStream): number {
  if (toNumber(channel.tv_archive) !== 1) return 0;
  return toNumber(channel.tv_archive_duration) || DEFAULT_DAYS;
}

export function canReplay(channel: LiveStream, programme: Programme, now = Date.now() / 1000): boolean {
  const days = catchupDays(channel);
  return days > 0 && programme.end <= now && programme.start >= now - days * DAY;
}

export function catchupRequest(channel: LiveStream, programme: Programme): PlayRequest {
  return {
    type: 'catchup',
    streamId: Number(channel.stream_id),
    title: programme.title || channel.name,
    subtitle: channel.name,
    thumbnail: channel.stream_icon,
    catchup: { start: programme.start, end: programme.end },
  };
}

// The channel's replayable programmes, newest first. Each guide request
// covers two days, so older days are asked for in pairs.
export async function loadCatchup(
  client: XtreamClient,
  channel: LiveStream,
  now = Date.now() / 1000,
): Promise<Programme[]> {
  const days: Date[] = [];
  for (let back = 1; back <= Math.min(catchupDays(channel), MAX_DAYS) + 1; back += 2) {
    days.push(new Date((now - back * DAY) * 1000));
  }
  const id = Number(channel.stream_id);
  const programmes = (await client.getEpgBatch([id], days)).get(id) ?? [];
  return programmes.filter((p) => canReplay(channel, p, now)).reverse();
}

// Where a seek lands. The stream is asked for again from there, and providers
// start on whole minutes.
export function catchupSeek(position: number, delta: number, length: number): number {
  const target = Math.max(0, Math.min(position + delta, length - 60));
  return Math.max(0, delta < 0 ? Math.floor(target / 60) * 60 : Math.ceil(target / 60) * 60);
}
