export interface TrackOption {
  id: string;
  label: string;
  language: string;
  selected: boolean;
}

interface Describable {
  language?: string | null;
  label?: string | null;
}

// Shaka's own name for the element track it draws its subtitles on, which
// isn't a track to choose.
const SHAKA_TEXT_TRACK = /shaka player/i;

const NAMES: Record<string, string> = {
  en: 'English',
  eng: 'English',
  es: 'Español',
  spa: 'Español',
  fr: 'Français',
  fra: 'Français',
  fre: 'Français',
  de: 'Deutsch',
  deu: 'Deutsch',
  ger: 'Deutsch',
  it: 'Italiano',
  ita: 'Italiano',
  pt: 'Português',
  por: 'Português',
  nl: 'Nederlands',
  nld: 'Nederlands',
  dut: 'Nederlands',
  pl: 'Polski',
  pol: 'Polski',
  ja: '日本語',
  jpn: '日本語',
  ko: '한국어',
  kor: '한국어',
  zh: '中文',
  zho: '中文',
  chi: '中文',
  ru: 'Русский',
  rus: 'Русский',
  ar: 'العربية',
  ara: 'العربية',
};

const isUnknown = (language: string) => !language || language === 'und' || language === 'unk';

// Two- and three-letter codes of one language, with or without a region.
export function sameLanguage(a: string, b: string): boolean {
  const key = (code: string) => {
    const base = code.toLowerCase().split('-')[0];
    return NAMES[base] ?? base;
  };
  return !isUnknown(a) && !isUnknown(b) && key(a) === key(b);
}

export function trackLabel(track: Describable, position: number, fallback: (n: number) => string): string {
  const language = track.language ?? '';
  const name = isUnknown(language) ? '' : (NAMES[language.toLowerCase().split('-')[0]] ?? language.toUpperCase());
  const label = track.label?.trim() ?? '';
  if (label && name && !label.toLowerCase().includes(name.toLowerCase())) return `${name} (${label})`;
  return label || name || fallback(position + 1);
}

interface ShakaVariant {
  language: string;
  label?: string | null;
  active: boolean;
}

// Every quality repeats each audio track, so they are grouped by what the
// viewer can tell apart.
export function groupAudioVariants(variants: ShakaVariant[]): ShakaVariant[] {
  const groups = new Map<string, ShakaVariant>();
  for (const variant of variants) {
    const key = `${variant.language}|${variant.label ?? ''}`;
    const known = groups.get(key);
    if (!known) groups.set(key, { ...variant });
    else if (variant.active) known.active = true;
  }
  return [...groups.values()];
}

export function isSubtitleTrack(track: { kind?: string; label?: string | null }): boolean {
  return (track.kind === 'subtitles' || track.kind === 'captions') && !SHAKA_TEXT_TRACK.test(track.label ?? '');
}

// The track to switch to for a remembered language, or null to leave it be.
export function preferredTrack(options: TrackOption[], language: string | null): TrackOption | null {
  if (!language || options.some((o) => o.selected && sameLanguage(o.language, language))) return null;
  return options.find((o) => sameLanguage(o.language, language)) ?? null;
}
