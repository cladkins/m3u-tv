import { Episode, PlayRequest, SeriesInfo } from '../api/types';
import { strings } from '../i18n/strings';
import { toNumber } from '../utils/text';

// Seasons come from the episodes map; the `seasons` array is often missing or
// lists seasons with no episodes.
export function seasonNumbersOf(info: SeriesInfo | null): number[] {
  return Object.keys(info?.episodes ?? {})
    .map(Number)
    .filter((n) => Number.isFinite(n) && (info?.episodes?.[String(n)]?.length ?? 0) > 0)
    .sort((a, b) => a - b);
}

export function episodesOf(info: SeriesInfo | null, season: number): Episode[] {
  const list = info?.episodes?.[String(season)] ?? [];
  return [...list].sort((a, b) => (toNumber(a.episode_num) ?? 0) - (toNumber(b.episode_num) ?? 0));
}

export interface EpisodeRef {
  season: number;
  episode: Episode;
}

// The episode after the one with `streamId`, moving on to the next season at
// the end of one. Specials (season 0) never lead into season 1.
export function nextEpisode(info: SeriesInfo | null, streamId: number): EpisodeRef | null {
  const seasons = seasonNumbersOf(info);
  for (let i = 0; i < seasons.length; i++) {
    const list = episodesOf(info, seasons[i]);
    const index = list.findIndex((e) => Number(e.id) === streamId);
    if (index < 0) continue;
    if (index + 1 < list.length) return { season: seasons[i], episode: list[index + 1] };
    if (seasons[i] === 0 || i + 1 >= seasons.length) return null;
    return { season: seasons[i + 1], episode: episodesOf(info, seasons[i + 1])[0] };
  }
  return null;
}

export function episodeRequest(
  { season, episode }: EpisodeRef,
  series: { id: number; name: string; cover?: string },
  startPosition = 0,
): PlayRequest {
  const seasonNumber = toNumber(episode.season) ?? season;
  const episodeNumber = toNumber(episode.episode_num);
  return {
    type: 'episode',
    streamId: Number(episode.id),
    extension: episode.container_extension,
    title: episode.title || strings.detailsEpisode(episodeNumber ?? 0),
    subtitle:
      episodeNumber !== undefined
        ? `${series.name} · ${strings.detailsEpisodeShort(seasonNumber, episodeNumber)}`
        : series.name,
    seriesId: series.id,
    seriesName: series.name,
    seasonNumber,
    episodeNumber,
    thumbnail: episode.info?.movie_image || series.cover,
    startPosition,
  };
}
