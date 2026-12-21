/**
 * Minimal reactive i18n. The ENGLISH text is the key; each extra language has
 * its JSON dictionary in `locales/` (English key → translation).
 * `useT()` returns a `t` function bound to the current language (from the
 * settings store), so changing the language re-renders and translates on the
 * fly.
 *
 * To add a new language: a single row in `src/i18n/languages.ts` (the single
 * source of truth for languages) plus its `locales/<code>.json`. If its plural
 * rule is not binary, add its forms in `PLURALS` and its function in
 * `PLURAL_RULE`. See the guide in TRANSLATING.md. English is the key;
 * untranslated strings fall back to it.
 */
import { useCallback } from 'react';

import { useSettings } from '@/store/settings';
import { DICTIONARIES, type Language } from './languages';

type Vars = Record<string, string | number>;

function translate(text: string, lang: Language, vars?: Vars): string {
  const table = DICTIONARIES[lang];
  // Optional per-context disambiguation: a key may carry a "::context" suffix
  // (e.g. "About::artist", "About::app") so a language that needs different
  // words per use can override just that one; any language that doesn't only
  // defines the base key ("About") and every use falls back to it. English (the
  // source) only ever needs the base. Never surface the raw suffixed key.
  const sep = text.indexOf('::');
  const base = sep === -1 ? text : text.slice(0, sep);
  let out = table?.[text] ?? table?.[base] ?? base;
  if (vars) {
    for (const key of Object.keys(vars)) {
      out = out.split(`{${key}}`).join(String(vars[key]));
    }
  }
  return out;
}

/** Translation outside components (e.g. in stores). Reads the current language. */
export function tg(text: string, vars?: Vars): string {
  return translate(text, useSettings.getState().language, vars);
}

export type TFunction = (text: string, vars?: Vars) => string;

/** Reactive hook: returns `t` bound to the current language. */
export function useT(): TFunction {
  const lang = useSettings((s) => s.language);
  return useCallback((text: string, vars?: Vars) => translate(text, lang, vars), [lang]);
}

/**
 * Per-language plural forms for counters. English ('en') is mandatory
 * (fallback); the rest are optional. Each language provides as many forms as
 * its rule uses (see `PLURAL_RULE`): 2 for en/es/ca/de (one/other), 3 for
 * languages like Russian (one/few/many).
 */
const PLURALS: Record<string, Partial<Record<Language, string[]>>> = {
  song: { cs: ['skladba', 'skladby', 'skladeb', 'skladby'], ro: ['melodie', 'melodii', 'de melodii'], 'zh-CN': ['首歌曲'], es: ['canción', 'canciones'], en: ['song', 'songs'], de: ['Titel', 'Titel'], ca: ['cançó', 'cançons'], ru: ['композиция', 'композиции', 'композиций'], it: ['canzone', 'canzoni'], uk: ['пісня', 'пісні', 'пісень'], pl: ['utwór', 'utwory', 'utworów'], sv: ['låt', 'låtar'], 'pt-BR': ['música', 'músicas'] },
  album: { cs: ['album', 'alba', 'alb', 'alba'], ro: ['album', 'albume', 'de albume'], 'zh-CN': ['张专辑'], es: ['álbum', 'álbumes'], en: ['album', 'albums'], de: ['Album', 'Alben'], ca: ['àlbum', 'àlbums'], ru: ['альбом', 'альбома', 'альбомов'], it: ['album', 'album'], uk: ['альбом', 'альбоми', 'альбомів'], pl: ['album', 'albumy', 'albumów'], sv: ['album', 'album'], 'pt-BR': ['álbum', 'álbuns'] },
  playlist: { cs: ['seznam skladeb', 'seznamy skladeb', 'seznamů skladeb', 'seznamu skladeb'], ro: ['playlist', 'playlisturi', 'de playlisturi'], 'zh-CN': ['个播放列表'], es: ['lista', 'listas'], en: ['playlist', 'playlists'], de: ['Playlist', 'Playlists'], ca: ['llista', 'llistes'], ru: ['плейлист', 'плейлиста', 'плейлистов'], it: ['playlist', 'playlist'], uk: ['плейлист', 'плейлисти', 'плейлистів'], pl: ['playlista', 'playlisty', 'playlist'], sv: ['spellista', 'spellistor'], 'pt-BR': ['playlist', 'playlists'] },
  artist: { cs: ['umělec', 'umělci', 'umělců', 'umělce'], ro: ['artist', 'artiști', 'de artiști'], 'zh-CN': ['位艺术家'], es: ['artista', 'artistas'], en: ['artist', 'artists'], ca: ['artista', 'artistes'], uk: ['виконавець', 'виконавці', 'виконавців'], pl: ['artysta', 'artyści', 'artystów'], sv: ['artist', 'artister'], 'pt-BR': ['artista', 'artistas'] },
  episode: { cs: ['epizoda', 'epizody', 'epizod', 'epizody'], ro: ['episod', 'episoade', 'de episoade'], 'zh-CN': ['期节目'], es: ['episodio', 'episodios'], en: ['episode', 'episodes'], ca: ['episodi', 'episodis'], uk: ['епізод', 'епізоди', 'епізодів'], pl: ['odcinek', 'odcinki', 'odcinków'], sv: ['avsnitt', 'avsnitt'], 'pt-BR': ['episódio', 'episódios'] },
};

/**
 * Per-language plural rule: given `n`, returns the form index in PLURALS.
 * Languages not listed here use the binary rule (one / other), correct for
 * en/es/ca/de. To add one with more forms, register its function here and
 * provide its forms in PLURALS.
 */
const PLURAL_RULE: Partial<Record<Language, (n: number) => number>> = {
  'zh-CN': () => 0,
  // Czech (CLDR): exactly 1; whole 2–4; other whole counts; fractions.
  cs: (n) => {
    const count = Math.abs(n);
    if (Number.isFinite(count) && !Number.isInteger(count)) return 3;
    if (count === 1) return 0;
    if (count >= 2 && count <= 4) return 1;
    return 2;
  },
  // Romanian uses a separate form containing “de” from 20 up, except 101–119, etc.
  ro: (n) => {
    if (n === 1) return 0;
    const lastTwo = n % 100;
    return n === 0 || (lastTwo >= 1 && lastTwo <= 19) ? 1 : 2;
  },
  // Russian (CLDR): 3 forms [one, few, many]. one 1,21,31… · few 2–4,22–24… ·
  // many 0,5–20,25… (11–14 fall into many due to exceptions).
  ru: (n) => {
    const d = n % 10;
    const c = n % 100;
    if (d === 1 && c !== 11) return 0;
    if (d >= 2 && d <= 4 && (c < 12 || c > 14)) return 1;
    return 2;
  },
  // Polish (CLDR): 3 forms [one, few, many].
  pl: (n) => {
    const d = n % 10;
    const c = n % 100;
    if (d === 1 && c !== 11) return 0;
    if (d >= 2 && d <= 4 && (c < 12 || c > 14)) return 1;
    return 2;
  },
  // Ukrainian (CLDR): 3 forms [one, few, many].
  uk: (n) => {
    const d = n % 10;
    const c = n % 100;
    if (d === 1 && c !== 11) return 0;
    if (d >= 2 && d <= 4 && (c < 12 || c > 14)) return 1;
    return 2;
  },
};

function pluralIndex(lang: Language, n: number): number {
  const rule = PLURAL_RULE[lang];
  return rule ? rule(n) : n === 1 ? 0 : 1;
}

function countLabel(kind: keyof typeof PLURALS, n: number, lang: Language): string {
  const forms = PLURALS[kind][lang] ?? PLURALS[kind].en!;
  // Clamp in case the rule asks for an index that language didn't fill in.
  const idx = Math.min(pluralIndex(lang, n), forms.length - 1);
  if (lang === 'zh-CN') return `${n}${forms[idx]}`;
  const number = lang === 'cs' ? new Intl.NumberFormat(lang, { maximumSignificantDigits: 21 }).format(n) : String(n);
  return `${number} ${forms[idx]}`;
}

/** "N song/songs" (or equivalent) per language. */
export function songsLabel(n: number, lang: Language): string {
  return countLabel('song', n, lang);
}

/** "N album/albums" (or equivalent) per language. */
export function albumsLabel(n: number, lang: Language): string {
  return countLabel('album', n, lang);
}

/** "N playlist/playlists" (or equivalent) per language. */
export function playlistsLabel(n: number, lang: Language): string {
  return countLabel('playlist', n, lang);
}

/** "N artist/artists" (or equivalent) per language. */
export function artistsLabel(n: number, lang: Language): string {
  return countLabel('artist', n, lang);
}

/** "N episode/episodes" (or equivalent) per language. */
export function episodesLabel(n: number, lang: Language): string {
  return countLabel('episode', n, lang);
}
