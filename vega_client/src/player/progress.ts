import { PlayRequest, ProgressUpdate } from '../api/types';

const COMPLETED_RATIO = 0.9;

export function buildProgress(request: PlayRequest, position: number, duration: number): ProgressUpdate | null {
  const pos = Math.floor(position);
  if (request.type === 'live' || request.type === 'catchup' || pos <= 0) return null;
  // Without an id there is nothing to file it under.
  if (request.type === 'recording' && !request.streamId) return null;
  // Near the end of a recording still being made isn't near its end.
  const dur = request.growing ? 0 : Math.floor(duration);
  return {
    content_type: request.type === 'recording' ? 'dvr_recording' : request.type,
    stream_id: request.streamId,
    position_seconds: pos,
    duration_seconds: dur > 0 ? dur : undefined,
    completed: dur > 0 && pos / dur >= COMPLETED_RATIO,
    series_id: request.seriesId,
    season_number: request.seasonNumber,
    episode_number: request.episodeNumber,
    title: request.seriesName ?? request.title,
    episode_title: request.type === 'episode' ? request.title : undefined,
    series_name: request.seriesName,
    thumbnail_url: request.thumbnail,
  };
}

// Drops reports that repeat the last one, so a paused video stays quiet and
// closing the player doesn't send the same position twice.
export class ProgressReporter {
  private lastPosition: number | null = null;

  constructor(
    private readonly request: PlayRequest,
    private readonly send: (update: ProgressUpdate) => void,
  ) {}

  report(position: number, duration: number): void {
    const update = buildProgress(this.request, position, duration);
    if (!update || update.position_seconds === this.lastPosition) return;
    // Opening and closing a title without watching any of it isn't progress.
    if (this.lastPosition === null && update.position_seconds === Math.floor(this.request.startPosition ?? 0)) return;
    this.lastPosition = update.position_seconds;
    this.send(update);
  }
}
