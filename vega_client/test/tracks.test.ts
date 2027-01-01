import { groupAudioVariants, isSubtitleTrack, preferredTrack, sameLanguage, trackLabel } from '../src/player/tracks';

const numbered = (n: number) => `Track ${n}`;

it('names tracks by language, label, or position', () => {
  expect(trackLabel({ language: 'eng' }, 0, numbered)).toBe('English');
  expect(trackLabel({ language: 'es-MX', label: 'Commentary' }, 0, numbered)).toBe('Español (Commentary)');
  expect(trackLabel({ language: 'en', label: 'English 5.1' }, 0, numbered)).toBe('English 5.1');
  expect(trackLabel({ language: 'und' }, 1, numbered)).toBe('Track 2');
  expect(trackLabel({ language: 'swe' }, 0, numbered)).toBe('SWE');
});

it('lists each audio track once however many qualities there are', () => {
  const groups = groupAudioVariants([
    { language: 'en', active: false },
    { language: 'en', active: true },
    { language: 'es', active: false },
    { language: 'en', label: 'Commentary', active: false },
  ]);
  expect(groups.map((g) => [g.language, g.label, g.active])).toEqual([
    ['en', undefined, true],
    ['es', undefined, false],
    ['en', 'Commentary', false],
  ]);
});

it('offers subtitles and captions, not metadata or the track Shaka draws on', () => {
  expect(isSubtitleTrack({ kind: 'captions', label: 'CC1' })).toBe(true);
  expect(isSubtitleTrack({ kind: 'metadata' })).toBe(false);
  expect(isSubtitleTrack({ kind: 'subtitles', label: 'Shaka Player TextTrack' })).toBe(false);
});

it('matches language codes of different lengths, never unknown ones', () => {
  expect(sameLanguage('eng', 'en-US')).toBe(true);
  expect(sameLanguage('und', 'und')).toBe(false);
});

it('switches to a remembered language only when another is playing', () => {
  const options = [
    { id: '0', label: 'English', language: 'en', selected: true },
    { id: '1', label: 'Español', language: 'spa', selected: false },
  ];
  expect(preferredTrack(options, 'es')?.id).toBe('1');
  expect(preferredTrack(options, 'en')).toBeNull();
  expect(preferredTrack(options, 'fr')).toBeNull();
  expect(preferredTrack(options, null)).toBeNull();
});
