import { addPlaylist, loadPlaylists, playlistName, removePlaylist } from '../src/services/playlists';

const mockSaved = new Map<string, unknown>();
jest.mock('../src/services/storage', () => ({
  StorageKeys: { playlists: 'list', credentials: 'old', activeViewer: 'viewer', lastLiveCategory: 'category' },
  readJson: async (key: string) => mockSaved.get(key) ?? null,
  writeJson: async (key: string, value: unknown) => void mockSaved.set(key, value),
  remove: async (key: string) => void mockSaved.delete(key),
}));

const login = (username: string, server = 'http://tv.example.com', password = 'p') => ({ server, username, password });
const none = { activeId: null, playlists: [] };

beforeEach(() => mockSaved.clear());

it('updates a login it already has instead of adding it twice', () => {
  const one = addPlaylist(none, login('me'), 'Home');
  const again = addPlaylist(one, login('me', 'https://TV.example.com/', 'new'));
  expect(again.playlists).toHaveLength(1);
  expect(again.playlists[0]).toMatchObject({ id: one.activeId, name: 'Home', credentials: { password: 'new' } });
  expect(addPlaylist(one, login('me', 'http://other.example.com')).playlists).toHaveLength(2);
});

it('moves to another playlist when the active one is removed', () => {
  const two = addPlaylist(addPlaylist(none, login('a')), login('b'));
  const [a, b] = two.playlists;
  expect(two.activeId).toBe(b.id);
  expect(removePlaylist(two, b.id).activeId).toBe(a.id);
  expect(removePlaylist(two, a.id).activeId).toBe(b.id);
  expect(removePlaylist(removePlaylist(two, a.id), b.id).activeId).toBeNull();
});

it('adds the server to a name only when two would look the same', () => {
  const saved = addPlaylist(addPlaylist(addPlaylist(none, login('me')), login('me', 'http://b.example.com')), login('x'));
  expect(saved.playlists.map((p) => playlistName(p, saved.playlists))).toEqual([
    'me@tv.example.com',
    'me@b.example.com',
    'x',
  ]);
});

it('keeps the sign-in, viewer and category of the single-login version', async () => {
  mockSaved.set('old', login('me'));
  mockSaved.set('viewer', 'ulid');
  const saved = await loadPlaylists();
  expect(saved.playlists).toHaveLength(1);
  expect(mockSaved.get(`viewer:${saved.activeId}`)).toBe('ulid');
  expect(mockSaved.has('old')).toBe(false);
  expect(await loadPlaylists()).toEqual(saved);
});

it('survives damaged storage', async () => {
  mockSaved.set('list', { activeId: 'gone', playlists: [null, { id: 'x' }, { id: 'ok', credentials: login('me') }] });
  expect(await loadPlaylists()).toMatchObject({ activeId: 'ok', playlists: [{ id: 'ok' }] });
});
