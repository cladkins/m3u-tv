import { XtreamClient } from '../src/api/xtream';
import { CatalogCache } from '../src/services/catalog';

function setup() {
  const client = new XtreamClient({ server: 'tv.example.com', username: 'u', password: 'p' });
  const pending: Array<() => void> = [];
  const getVodStreams = jest.fn(
    (categoryId?: string) =>
      new Promise((resolve) => {
        pending.push(() => resolve([1, 2, 3, 4].map((n) => ({ stream_id: n, name: `${categoryId}-${n}` }))));
      }),
  );
  (client as unknown as { getVodStreams: unknown }).getVodStreams = getVodStreams;
  return { catalog: new CatalogCache(client), getVodStreams, pending };
}

const flush = () => new Promise<void>((resolve) => setImmediate(() => resolve()));

describe('category previews', () => {
  it('keeps the first titles and loads two categories at a time', async () => {
    const { catalog, getVodStreams, pending } = setup();
    const rows = ['a', 'b', 'c', 'd'].map((id) => catalog.vodPreview(id, 2));
    await flush();
    expect(getVodStreams).toHaveBeenCalledTimes(2);
    while (pending.length > 0) {
      pending.shift()!();
      await flush();
      expect(pending.length).toBeLessThanOrEqual(2);
    }
    expect((await Promise.all(rows)).map((row) => row.map((m) => m.name))).toEqual([
      ['a-1', 'a-2'],
      ['b-1', 'b-2'],
      ['c-1', 'c-2'],
      ['d-1', 'd-2'],
    ]);
  });

  it('reuses a category that was already opened', async () => {
    const { catalog, getVodStreams, pending } = setup();
    const full = catalog.vodStreams('a');
    pending.shift()!();
    await full;
    expect(await catalog.vodPreview('a', 3)).toHaveLength(3);
    expect(getVodStreams).toHaveBeenCalledTimes(1);
  });

  it('frees its slot when a category fails', async () => {
    const { catalog, getVodStreams } = setup();
    getVodStreams.mockRejectedValue(new Error('down') as never);
    await Promise.all(['a', 'b', 'c'].map((id) => expect(catalog.vodPreview(id, 2)).rejects.toThrow('down')));
    expect(getVodStreams).toHaveBeenCalledTimes(3);
  });
});
