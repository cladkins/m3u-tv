import { XtreamClient } from '../api/xtream';
import { LiveStream, Series, SeriesInfo, VodInfo, VodStream } from '../api/types';

const TTL_MS = 30 * 60 * 1000;

// Category previews download the whole category to keep its first titles, the
// server having no way to ask for fewer. A few at a time keeps a Fire TV Stick
// from parsing many large lists at once.
const PREVIEW_LOADS = 2;

interface Entry<T> {
  at: number;
  promise: Promise<T>;
}

// Per-session memo over the catalog endpoints. Lists are fetched per category
// so a large library never has to sit in memory all at once; search is the
// one caller that asks for everything.
export class CatalogCache {
  private entries = new Map<string, Entry<unknown>>();
  private liveById = new Map<number, LiveStream>();
  private previewsRunning = 0;
  private previewQueue: Array<() => void> = [];

  constructor(private readonly client: XtreamClient) {}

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
    return this.memo(
      `live:${categoryId ?? '*'}`,
      async () => {
        const list = await this.client.getLiveStreams(categoryId);
        for (const channel of list) this.liveById.set(Number(channel.stream_id), channel);
        return list;
      },
      force,
    );
  }

  // Channels already seen this session, from whichever lists were loaded.
  knownLive(streamId: number): LiveStream | undefined {
    return this.liveById.get(streamId);
  }

  vodStreams(categoryId?: string, force = false): Promise<VodStream[]> {
    return this.memo(`vod:${categoryId ?? '*'}`, () => this.client.getVodStreams(categoryId), force);
  }

  series(categoryId?: string, force = false): Promise<Series[]> {
    return this.memo(`series:${categoryId ?? '*'}`, () => this.client.getSeries(categoryId), force);
  }

  // The first titles of a category. Only those are kept in memory; the full
  // list is loaded (and kept) once the category itself is opened.
  vodPreview(categoryId: string, limit: number): Promise<VodStream[]> {
    return this.preview(`vod:${categoryId}`, limit, () => this.client.getVodStreams(categoryId));
  }

  seriesPreview(categoryId: string, limit: number): Promise<Series[]> {
    return this.preview(`series:${categoryId}`, limit, () => this.client.getSeries(categoryId));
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
