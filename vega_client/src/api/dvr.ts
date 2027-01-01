import { toNumber } from '../utils/text';

export type RecordingStatus =
  | 'scheduled'
  | 'recording'
  | 'post_processing'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'unknown';

// Times are epoch seconds.
export interface DvrRecording {
  uuid: string;
  // What watch progress is keyed by. Older editors leave it out.
  id?: number;
  title: string;
  subtitle?: string;
  status: RecordingStatus;
  channelId?: number;
  channelName?: string;
  image?: string;
  start?: number;
  end?: number;
  seconds?: number;
  bytes?: number;
  season?: number;
  episode?: number;
  // The finished file, or the playlist of a recording still being made.
  url?: string;
  growing: boolean;
}

export interface SeriesRule {
  id: number;
  title: string;
  channelName?: string;
  recordings: number;
}

export interface DvrStorage {
  usedBytes: number;
  quotaBytes: number | null;
}

const STATUSES: RecordingStatus[] = ['scheduled', 'recording', 'post_processing', 'completed', 'failed', 'cancelled'];

type Json = Record<string, unknown>;

const text = (value: unknown): string | undefined => {
  const trimmed = value === null || value === undefined ? '' : String(value).trim();
  return trimmed || undefined;
};

const seconds = (value: unknown): number | undefined => {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : undefined;
};

export function toRecording(raw: unknown): DvrRecording | null {
  if (!raw || typeof raw !== 'object') return null;
  const json = raw as Json;
  const uuid = text(json.uuid);
  if (!uuid) return null;
  const status = STATUSES.find((s) => s === json.status) ?? 'unknown';
  const liveUrl = text(json.live_url);
  // The playlist stays up while the finished recording is turned into a file.
  const growing = !!liveUrl && (status === 'recording' || status === 'post_processing');
  return {
    uuid,
    id: toNumber(json.id),
    title: text(json.title) ?? '',
    subtitle: text(json.subtitle),
    status,
    channelId: toNumber(json.channel_id),
    channelName: text(json.channel_name),
    image: text(json.poster) ?? text(json.channel_icon),
    start: seconds(json.actual_start) ?? seconds(json.scheduled_start),
    end: seconds(json.actual_end) ?? seconds(json.scheduled_end),
    seconds: toNumber(growing ? json.elapsed_seconds : json.duration_seconds),
    bytes: toNumber(json.file_size_bytes),
    season: toNumber(json.season),
    episode: toNumber(json.episode),
    url: growing ? liveUrl : text(json.stream_url),
    growing,
  };
}

export function toSeriesRule(raw: unknown): SeriesRule | null {
  const json = (raw ?? {}) as Json;
  const id = toNumber(json.id);
  if (!id) return null;
  return {
    id,
    title: text(json.series_title) ?? '',
    channelName: text(json.channel_name),
    recordings: toNumber(json.recording_count) ?? 0,
  };
}
