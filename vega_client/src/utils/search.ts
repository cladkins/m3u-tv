import { LiveStream } from '../api/types';
import { toNumber } from './text';

const MIN_QUERY = 2;

// The channel number a query asks for, or undefined when it isn't one.
export function searchedChannelNumber(query: string): number | undefined {
  const text = query.trim();
  return /^\d+$/.test(text) ? Number(text) : undefined;
}

// One digit is a complete channel number; one letter matches nearly everything.
export function isSearchable(query: string): boolean {
  return query.trim().length >= MIN_QUERY || searchedChannelNumber(query) !== undefined;
}

export function nameMatches(name: string | undefined, query: string): boolean {
  const needle = query.trim().toLowerCase();
  return !!name && !!needle && name.toLowerCase().includes(needle);
}

// Channels with the searched number come first, then names that contain it.
export function searchChannels(channels: LiveStream[], query: string, limit: number): LiveStream[] {
  const number = searchedChannelNumber(query);
  const byNumber = number === undefined ? [] : channels.filter((c) => toNumber(c.num) === number);
  const found = new Set(byNumber);
  const byName = channels.filter((c) => !found.has(c) && nameMatches(c.name, query));
  return [...byNumber, ...byName].slice(0, limit);
}

export function channelLabel(channel: LiveStream, showNumber: boolean): string {
  return showNumber && channel.num ? `${channel.num}  ${channel.name}` : channel.name;
}
