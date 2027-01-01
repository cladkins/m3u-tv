import { IDLE_RELOCK_MS, inCategories, isValidPin, looksLikeAdultCategory, ParentalControls } from '../src/services/parentalControls';

const mockSaved = new Map<string, unknown>();
jest.mock('../src/services/storage', () => ({
  StorageKeys: { parentalControls: 'pc' },
  readJson: async (key: string) => JSON.parse((mockSaved.get(key) as string) ?? 'null'),
  writeJson: async (key: string, value: unknown) => void mockSaved.set(key, JSON.stringify(value)),
}));

const categories = [
  { category_id: '1', category_name: 'Movies' },
  { category_id: '2', category_name: 'XXX | VOD' },
  { category_id: '3', category_name: 'Kids' },
];

beforeEach(() => mockSaved.clear());

it('spots adult category names as whole words only', () => {
  for (const name of ['XXX', 'For Adults', '18+ Movies', '+18', 'DE | Erotik']) {
    expect(looksLikeAdultCategory(name)).toBe(true);
  }
  for (const name of ['Adulting', 'Top 180', 'Kids', 'Young Adulthood']) {
    expect(looksLikeAdultCategory(name)).toBe(false);
  }
});

it('locks adult categories by name and others by choice, per playlist', () => {
  const controls = new ParentalControls();
  expect([...controls.lockedCategoryIds('a', 'vod', categories)]).toEqual(['2']);
  controls.setCategoryLocked('a', 'vod', '1', true);
  expect([...controls.lockedCategoryIds('a', 'vod', categories)]).toEqual(['1', '2']);
  expect([...controls.lockedCategoryIds('a', 'live', categories)]).toEqual(['2']);
  expect([...controls.lockedCategoryIds('b', 'vod', categories)]).toEqual(['2']);
  controls.setLocksAdultCategories(false);
  controls.setCategoryLocked('a', 'vod', '1', false);
  expect(controls.lockedCategoryIds('a', 'vod', categories).size).toBe(0);
});

it('hides an item in any locked category', () => {
  const locked = new Set(['2']);
  expect(inCategories({ category_id: '1', category_ids: [1, 2] }, locked)).toBe(true);
  expect(inCategories({ category_id: '1' }, locked)).toBe(false);
});

it('checks the PIN across a restart and never stores it', async () => {
  expect(isValidPin('123')).toBe(false);
  expect(isValidPin('12a4')).toBe(false);
  const controls = new ParentalControls();
  controls.setPin('2468');
  controls.setEnabled(true);
  expect(mockSaved.get('pc')).not.toContain('2468');

  const restarted = new ParentalControls();
  await restarted.load();
  expect(restarted.isLocked).toBe(true);
  expect(restarted.attemptPin('0000')).toBe('rejected');
  expect(restarted.attemptPin('2468')).toBe('accepted');
});

it('locks out after five wrong PINs, for longer each time', () => {
  const controls = new ParentalControls();
  controls.setPin('2468');
  for (let i = 0; i < 4; i++) expect(controls.attemptPin('0000', 0)).toBe('rejected');
  expect(controls.attemptPin('0000', 0)).toBe('lockedOut');
  expect(controls.attemptPin('2468', 59_000)).toBe('lockedOut');
  expect(controls.attemptPin('0000', 61_000)).toBe('lockedOut');
  expect(controls.lockoutRemaining(61_000)).toBe(120_000);
  expect(controls.attemptPin('2468', 200_000)).toBe('accepted');
  expect(controls.attemptPin('0000', 200_000)).toBe('rejected');
});

it('locks again after half an hour idle, but not while watching', () => {
  jest.useFakeTimers();
  const controls = new ParentalControls();
  controls.setPin('2468');
  controls.setEnabled(true);
  controls.unlock();
  controls.setWatching(true);
  jest.advanceTimersByTime(IDLE_RELOCK_MS * 3);
  expect(controls.isLocked).toBe(false);
  controls.setWatching(false);
  jest.advanceTimersByTime(IDLE_RELOCK_MS * 2);
  expect(controls.isLocked).toBe(true);
  jest.useRealTimers();
});
