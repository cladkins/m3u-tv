import { defaultPreferences, parsePreferences } from '../src/services/preferences';

jest.mock('../src/services/storage', () => ({ StorageKeys: {}, readJson: jest.fn(), writeJson: jest.fn() }));

it('keeps valid saved values and replaces the rest', () => {
  expect(parsePreferences(null)).toEqual(defaultPreferences);
  expect(parsePreferences({ browseLayout: 'rows', posterSize: 'huge', autoplayNext: false, audioLanguage: 3 })).toEqual({
    ...defaultPreferences,
    browseLayout: 'rows',
    autoplayNext: false,
  });
});
