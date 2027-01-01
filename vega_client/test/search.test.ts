import { channelLabel, isSearchable, searchChannels, searchedChannelNumber } from '../src/utils/search';

const channels = [
  { stream_id: 1, name: 'ESPN 12 HD', num: 40 },
  { stream_id: 2, name: 'News', num: 12 },
  { stream_id: 3, name: 'Sports', num: 112 },
  // Some servers send the number as text.
  { stream_id: 4, name: 'Kids', num: '12' as unknown as number },
];

describe('channel search', () => {
  it('reads only whole numbers as channel numbers', () => {
    expect(searchedChannelNumber(' 12 ')).toBe(12);
    expect(searchedChannelNumber('9-1-1')).toBeUndefined();
    expect(searchedChannelNumber('')).toBeUndefined();
  });

  it('puts the channel with the number ahead of names that contain it', () => {
    expect(searchChannels(channels, '12', 10).map((c) => c.stream_id)).toEqual([2, 4, 1]);
  });

  it('matches names in any case and stops at the limit', () => {
    expect(searchChannels(channels, 'NEWS', 10).map((c) => c.stream_id)).toEqual([2]);
    expect(searchChannels(channels, 's', 2)).toHaveLength(2);
  });

  it('searches a single digit but not a single letter', () => {
    expect(isSearchable('5')).toBe(true);
    expect(isSearchable('a')).toBe(false);
    expect(isSearchable('ab')).toBe(true);
  });

  it('shows the number only when asked and known', () => {
    expect(channelLabel(channels[1], true)).toBe('12  News');
    expect(channelLabel(channels[1], false)).toBe('News');
    expect(channelLabel({ stream_id: 9, name: 'None' }, true)).toBe('None');
  });
});
