import { episodeRequest, nextEpisode, seasonNumbersOf } from '../src/player/episodes';
import { SeriesInfo } from '../src/api/types';

const info: SeriesInfo = {
  episodes: {
    '0': [{ id: '900', episode_num: 1 }],
    '1': [
      { id: '12', episode_num: '2', title: 'Two' },
      { id: '11', episode_num: 1 },
    ],
    '2': [{ id: '21', episode_num: 1, container_extension: 'mkv' }],
    '3': [],
  },
};

describe('nextEpisode', () => {
  it('goes by episode number, not list order', () => {
    expect(nextEpisode(info, 11)?.episode.id).toBe('12');
  });

  it('moves on to the next season', () => {
    expect(nextEpisode(info, 12)).toMatchObject({ season: 2, episode: { id: '21' } });
  });

  it('ends after the last episode, after specials, and for unknown ids', () => {
    expect(nextEpisode(info, 21)).toBeNull();
    expect(nextEpisode(info, 900)).toBeNull();
    expect(nextEpisode(info, 5)).toBeNull();
    expect(nextEpisode(null, 11)).toBeNull();
  });

  it('skips seasons with no episodes', () => {
    expect(seasonNumbersOf(info)).toEqual([0, 1, 2]);
  });
});

it('builds a play request with the season it was listed under', () => {
  const request = episodeRequest(nextEpisode(info, 12)!, { id: 7, name: 'Show', cover: 'cover.jpg' });
  expect(request).toMatchObject({
    type: 'episode',
    streamId: 21,
    extension: 'mkv',
    seriesId: 7,
    seasonNumber: 2,
    episodeNumber: 1,
    subtitle: 'Show · S2 E1',
    thumbnail: 'cover.jpg',
    startPosition: 0,
  });
});
