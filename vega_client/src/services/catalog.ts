import { XtreamClient } from '../api/xtream';
import { LiveStream, Series, SeriesInfo, VodInfo, VodStream } from '../api/types';
import { CatalogKind, inCategories } from './parentalControls';

const TTL_MS = 30 * 60 * 1000;

// Category previews download the whole category to keep its first titles, the
// server having no way to ask for fewer. A few at a time keeps a Fire TV Stick
// from parsing many large lists at once.
const PREVIEW_LOADS = 2;

export type HiddenCategories = Record<CatalogKind, Set<string>>;

export const NOTHING_HIDDEN: HiddenCategories = { live: new Set(), vod: new Set(), series: new Set() };

interface Entry<T> {
  at: number;
  promise: Promise<T>;
}

// Per-session memo over the catalog endpoints. Lists are fetched per category
// so a large library never has to sit in memory all at once; search is the
// one caller that asks for everything.
export class CatalogCache {
  private previewsRunning = 0;
  private previewQueue: Array<() => void> = [];

  constructor(
    private readonly client: XtreamClient,
    private readonly hidden: HiddenCategories = NOTHING_HIDDEN,
    private readonly entries = new Map<string, Entry<unknown>>(),
    private readonly liveById = new Map<number, LiveStream>(),
  ) {}

  // The same loaded lists, leaving out what is in the hidden categories. A new
  // object, so screens holding the old one read their lists again.
  withHidden(hidden: HiddenCategories): CatalogCache {
    return new CatalogCache(this.client, hidden, this.entries, this.liveById);
  }

  private visible<T extends LiveStream | VodStream | Series>(
    kind: CatalogKind,
    list: Promise<T[]>,
  ): Promise<T[]> {
    const ids = this.hidden[kind];
    return ids.size === 0 ? list : list.then((items) => items.filter((item) => !inCategories(item, ids)));
  }

  private memo<T>(key: string, load: () => Promise<T>, force = false): Promise<T> {
    const existing = this.entries.get(key) as Entry<T> | undefined;
    if (!force && existing && Date.now() - existing.at < TTL_MS) return existing.promise;
    const promise = load();
    this.entries.set(key, { at: Date.now(), promise });
    promise.catch(() => {
      if (this.entries.get(key)?.promise === promise) this.entries.delete(key);
    });
    return promise;
  }

  liveStreams(categoryId?: string, force = false): Promise<LiveStream[]> {
    const list = this.memo(
      `live:${categoryId ?? '*'}`,
      async () => {
        const list = await this.client.getLiveStreams(categoryId);
        for (const channel of list) this.liveById.set(Number(channel.stream_id), channel);
        return list;
      },
      force,
    );
    return this.visible('live', list);
  }

  get hidesChannels(): boolean {
    return this.hidden.live.size > 0;
  }

  isHidden(channel: LiveStream): boolean {
    return inCategories(channel, this.hidden.live);
  }

  // Channels already seen this session, from whichever lists were loaded.
  knownLive(streamId: number): LiveStream | undefined {
    const channel = this.liveById.get(streamId);
    return channel && this.isHidden(channel) ? undefined : channel;
  }

  vodStreams(categoryId?: string, force = false): Promise<VodStream[]> {
    return this.visible(
      'vod',
      this.memo(`vod:${categoryId ?? '*'}`, () => this.client.getVodStreams(categoryId), force),
    );
  }

  series(categoryId?: string, force = false): Promise<Series[]> {
    return this.visible(
      'series',
      this.memo(`series:${categoryId ?? '*'}`, () => this.client.getSeries(categoryId), force),
    );
  }

  // The first titles of a category. Only those are kept in memory; the full
  // list is loaded (and kept) once the category itself is opened.
  vodPreview(categoryId: string, limit: number): Promise<VodStream[]> {
    return this.visible(
      'vod',
      this.preview(`vod:${categoryId}`, limit, () => this.client.getVodStreams(categoryId)),
    );
  }

  seriesPreview(categoryId: string, limit: number): Promise<Series[]> {
    return this.visible(
      'series',
      this.preview(`series:${categoryId}`, limit, () => this.client.getSeries(categoryId)),
    );
  }

  private preview<T>(listKey: string, limit: number, load: () => Promise<T[]>): Promise<T[]> {
    return this.memo(`preview:${listKey}:${limit}`, async () => {
      const loaded = this.entries.get(listKey) as Entry<T[]> | undefined;
      if (loaded && Date.now() - loaded.at < TTL_MS) return (await loaded.promise).slice(0, limit);
      await this.previewSlot();
      try {
        return (await load()).slice(0, limit);
      } finally {
        this.previewsRunning -= 1;
        this.previewQueue.shift()?.();
      }
    });
  }

  private async previewSlot(): Promise<void> {
    while (this.previewsRunning >= PREVIEW_LOADS) {
      await new Promise<void>((resolve) => this.previewQueue.push(resolve));
    }
    this.previewsRunning += 1;
  }

  // The ids in the given categories, without keeping their lists: what Continue
  // watching has to leave out, as its entries don't say which category they
  // are in.
  async idsIn(kind: CatalogKind, categoryIds: Set<string>): Promise<Set<number>> {
    const ids = new Set<number>();
    for (const categoryId of categoryIds) {
      const found = await this.memo(`ids:${kind}:${categoryId}`, async () =>
        kind === 'vod'
          ? (await this.client.getVodStreams(categoryId)).map((m) => Number(m.stream_id))
          : kind === 'series'
            ? (await this.client.getSeries(categoryId)).map((x) => Number(x.series_id))
            : (await this.client.getLiveStreams(categoryId)).map((c) => Number(c.stream_id)),
      );
      for (const id of found) ids.add(id);
    }
    return ids;
  }

  // What the live categories hidden right now hold.
  hiddenChannelIds(): Promise<Set<number>> {
    return this.idsIn('live', this.hidden.live);
  }

  // The channels with these ids, in order. The full list is only downloaded
  // when one of them hasn't been seen this session.
  async channelsById(ids: number[]): Promise<LiveStream[]> {
    if (ids.some((id) => !this.liveById.has(id))) await this.liveStreams();
    return ids.flatMap((id) => this.knownLive(id) ?? []);
  }

  vodInfo(vodId: number): Promise<VodInfo> {
    return this.memo(`vodInfo:${vodId}`, () => this.client.getVodInfo(vodId));
  }

  seriesInfo(seriesId: number): Promise<SeriesInfo> {
    return this.memo(`seriesInfo:${seriesId}`, () => this.client.getSeriesInfo(seriesId));
  }

  clear(): void {
    this.entries.clear();
    this.liveById.clear();
  }
}
