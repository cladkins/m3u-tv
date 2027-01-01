import { VideoEngine } from '../src/player/VideoEngine';

jest.mock('../src/player/capabilities', () => ({ logDecoderSupport: () => undefined }));
jest.mock('@amazon-devices/react-native-w3cmedia', () => ({ VideoPlayer: class {} }));

// Only what choosing a track touches.
function engineWith(video: object, shaka: object | null = null): VideoEngine {
  const engine = new VideoEngine();
  Object.assign(engine, { loaded: true, shakaPlayer: shaka });
  Object.assign(engine.video, video);
  return engine;
}

it("switches a file's audio track, leaving exactly one on", () => {
  const audioTracks = [
    { language: 'eng', label: '', enabled: true },
    { language: 'spa', label: '', enabled: false },
  ];
  const engine = engineWith({ audioTracks });
  const [, spanish] = engine.audioTracks();
  engine.selectAudio(spanish.id);
  expect(audioTracks.map((t) => t.enabled)).toEqual([false, true]);
  expect(engine.audioTracks().map((t) => [t.label, t.selected])).toEqual([
    ['English', false],
    ['Español', true],
  ]);
});

it('offers no audio choice when there is only one track', () => {
  expect(engineWith({ audioTracks: [{ language: 'eng', label: '', enabled: true }] }).audioTracks()).toEqual([]);
  expect(engineWith({}).audioTracks()).toEqual([]);
});

it("shows one of a file's subtitle tracks, or none", () => {
  const textTracks = [
    { kind: 'metadata', language: '', label: '', mode: 'hidden' },
    { kind: 'subtitles', language: 'en', label: '', mode: 'hidden' },
    { kind: 'captions', language: 'es', label: '', mode: 'hidden' },
  ];
  const engine = engineWith({ textTracks });
  engine.selectSubtitles(engine.subtitles()[1].id);
  expect(textTracks.map((t) => t.mode)).toEqual(['hidden', 'hidden', 'showing']);
  engine.selectSubtitles(null);
  expect(engine.subtitles().some((t) => t.selected)).toBe(false);
});

it('chooses through Shaka for adaptive streams', () => {
  const texts = [{ language: 'en', active: true }];
  const shaka = {
    getVariantTracks: () => [
      { language: 'en', label: null, active: true },
      { language: 'es', label: null, active: false },
      { language: 'en', label: 'Commentary', active: false },
    ],
    getTextTracks: () => texts,
    isTextTrackVisible: () => false,
    selectAudioLanguage: jest.fn(),
    selectVariantsByLabel: jest.fn(),
    selectTextTrack: jest.fn(),
    setTextTrackVisibility: jest.fn(),
  };
  const engine = engineWith({}, shaka);
  const [, spanish, commentary] = engine.audioTracks();
  engine.selectAudio(spanish.id);
  expect(shaka.selectAudioLanguage).toHaveBeenCalledWith('es');
  engine.selectAudio(commentary.id);
  expect(shaka.selectVariantsByLabel).toHaveBeenCalledWith('Commentary');

  expect(engine.subtitles()[0].selected).toBe(false);
  engine.selectSubtitles(engine.subtitles()[0].id);
  expect(shaka.selectTextTrack).toHaveBeenCalledWith(texts[0]);
  expect(shaka.setTextTrackVisibility).toHaveBeenLastCalledWith(true);
  engine.selectSubtitles(null);
  expect(shaka.setTextTrackVisibility).toHaveBeenLastCalledWith(false);
});
