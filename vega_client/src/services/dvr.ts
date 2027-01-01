import { DvrRecording, DvrStorage, SeriesRule } from '../api/dvr';
import { PlayRequest, Programme } from '../api/types';
import { XtreamClient } from '../api/xtream';

interface Window {
  channelId: number;
  start: number;
  end: number;
}

// The recordings and series rules of one login. Screens subscribe to it.
export class DvrStore {
  recordings: DvrRecording[] = [];
  rules: SeriesRule[] = [];
  storage: DvrStorage | null = null;
  loaded = false;
  error: string | null = null;
  // Asked for here, but not yet in the server's list: it turns a request into
  // a recording a little later.
  private requested: Window[] = [];
  private listeners = new Set<() => void>();
  private version = 0;
  private refreshId = 0;

  constructor(private readonly client: XtreamClient) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getVersion = (): number => this.version;

  async refresh(): Promise<void> {
    const id = ++this.refreshId;
    try {
      const [recordings, rules, storage] = await Promise.all([
        this.client.getRecordings(),
        this.client.getSeriesRules(),
        // Older editors don't have it.
        this.client.getDvrStorage().catch(() => null),
      ]);
      // A newer refresh may have been answered first.
      if (id !== this.refreshId) return;
      this.recordings = recordings;
      this.rules = rules;
      this.storage = storage;
      this.loaded = true;
      this.error = null;
      this.requested = this.requested.filter((w) => !this.listed(w.channelId, w) && w.end > Date.now() / 1000);
    } catch (e) {
      if (id !== this.refreshId) return;
      // What was loaded before stays.
      this.error = e instanceof Error ? e.message : String(e);
    }
    this.changed();
  }

  // The recording of a programme, if one is planned or running.
  find(channelId: number, programme: Programme): DvrRecording | undefined {
    return this.listed(channelId, programme);
  }

  isPlanned(channelId: number, programme: Programme): boolean {
    return (
      !!this.listed(channelId, programme) ||
      this.requested.some((w) => w.channelId === channelId && w.start === programme.start)
    );
  }

  async record(channelId: number, programme: Programme): Promise<void> {
    await this.client.scheduleRecording(channelId, programme);
    this.requested.push({ channelId, start: programme.start, end: programme.end });
    this.changed();
    await this.refresh();
  }

  async recordSeries(title: string): Promise<void> {
    await this.client.createSeriesRule(title);
    await this.refresh();
  }

  hasRuleFor(title: string): boolean {
    const wanted = title.trim().toLowerCase();
    return this.rules.some((rule) => rule.title.trim().toLowerCase() === wanted);
  }

  async cancel(recording: DvrRecording): Promise<void> {
    await this.client.cancelRecording(recording.uuid);
    await this.refresh();
  }

  async remove(recording: DvrRecording): Promise<void> {
    await this.client.deleteRecording(recording.uuid);
    this.recordings = this.recordings.filter((r) => r.uuid !== recording.uuid);
    this.changed();
    await this.refresh();
  }

  async removeRule(rule: SeriesRule): Promise<void> {
    await this.client.deleteSeriesRule(rule.id);
    await this.refresh();
  }

  // By the middle of the programme: recordings start early and end late, which
  // also touches the programmes on either side.
  private listed(channelId: number, { start, end }: { start: number; end: number }): DvrRecording | undefined {
    const middle = (start + end) / 2;
    return this.recordings.find(
      (r) =>
        (r.status === 'scheduled' || r.status === 'recording') &&
        r.channelId === channelId &&
        r.start !== undefined &&
        r.end !== undefined &&
        r.start <= middle &&
        r.end >= middle,
    );
  }

  private changed(): void {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }
}

export function recordingRequest(recording: DvrRecording, startPosition: number): PlayRequest | null {
  if (!recording.url) return null;
  return {
    type: 'recording',
    streamId: recording.id ?? 0,
    url: recording.url,
    title: recording.title,
    subtitle: recording.subtitle ?? recording.channelName,
    thumbnail: recording.image,
    startPosition,
    length: recording.seconds,
    growing: recording.growing,
  };
}

export function formatBytes(bytes: number): string {
  const gb = bytes / 1024 ** 3;
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;
}
