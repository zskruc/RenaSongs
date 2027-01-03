/** Library sort order, Spotify style. */
export type LibrarySort = 'recent' | 'added' | 'alpha';

/** Collection layout: list (rows) or grid (cards). */
export type ListLayout = 'list' | 'grid';

/**
 * Grids whose density can be chosen, one key per screen (#109).
 *
 * Per screen and not one number for the whole app, because the app does not
 * have one grid: Library and Artists have always been three across and the
 * rest two, and a single shared setting would have had to make one half of
 * them wrong on the day it arrived. What is shared is the machinery.
 */
export type GridKey =
  | 'genres'
  | 'library'
  | 'browseArtists'
  | 'browseAlbums'
  | 'browsePlaylists'
  | 'browseSongs'
  | 'discography'
  | 'genre'
  | 'audiobooks';

/**
 * How a grid is remembered on a big screen, which is not the same answer.
 *
 * Three columns is a comfortable phone grid and a wall of stamps across a
 * tablet, and the number that is right there is right nowhere else, so the two
 * are stored apart: the choice made on a phone survives being taken to a
 * tablet and back (#131).
 */
export type GridSizeKey = GridKey | `${GridKey}:wide`;

/** Exactly what each grid looked like before it could be chosen, so nothing
 *  moves for anybody who never opens the menu. */
export const GRID_DEFAULT_COLUMNS: Record<GridKey, number> = {
  genres: 2,
  library: 3,
  browseArtists: 3,
  browseAlbums: 2,
  browsePlaylists: 2,
  browseSongs: 2,
  discography: 2,
  genre: 2,
  audiobooks: 2,
};

/** What the menu offers. Two is a poster, four is about as far as a cover can
 *  shrink on a phone and still be a picture of something. */
export const GRID_COLUMN_CHOICES = [2, 3, 4];

/** And on a tablet, where two columns are two covers the size of a hand. What
 *  it opens on is worked out from the width; these are the ways around it. */
export const WIDE_COLUMN_CHOICES = [3, 4, 5, 6];

/**
 * How long a shared link lives: `never`, or a span from the moment the link is
 * made. `never` is a date far enough away to mean it, because the API has no
 * way to say "no expiry" and every value it does understand that looks like one
 * (nothing, zero, a negative) is read as "use your default".
 *
 * Letting the server's own default through was an option here at first and is
 * gone: nobody but the person running the server knows what it is, and they
 * would have to remember. What the sheet offers now, it can also state.
 *
 * An exact date is not one of these: it is picked in the sheet and belongs to
 * that one link, so there is nothing worth remembering about it.
 */
export type ShareExpiry = 'hour' | 'day' | 'week' | 'month' | 'never';

/** The ones above, in the order the sheet offers them: the spans shortest
 *  first, and then the one that is not a span. */
export const SHARE_EXPIRIES: ShareExpiry[] = ['hour', 'day', 'week', 'month', 'never'];

/**
 * Codecs a shared link can be converted to (#276). No "server default" here:
 * Navidrome stores the format with the share and wants a real one.
 */
export type ShareFormat = 'mp3' | 'opus' | 'aac';
export const SHARE_FORMATS: ShareFormat[] = ['mp3', 'opus', 'aac'];

/**
 * Maximum length of the Home custom greeting. It easily fits in one line next
 * to the right-side buttons; exceeding that would push them out. It's a sanity
 * cap, not a guarantee: the font is user-chosen and "WWWW" takes much more
 * space than "iiii", so the greeting also self-truncates (see Home).
 */
export const GREETING_MAX = 15;

/**
 * UI font. On Android these are system font families (no packaging or download
 * cost); on iOS the equivalent built-in families are used. `system` leaves the
 * device's default font. `custom` loads a user-picked font
 * file at runtime.
 */
export type AppFont = 'system' | 'condensed' | 'serif' | 'monospace' | 'casual' | 'custom';

/**
 * Backdrop for the player and the lyrics screen: flat dark, tinted with the
 * cover's dominant color, or the cover art itself blurred behind everything.
 * They're mutually exclusive, which is why this replaced the old
 * `playerColorBackground` / `lyricsColorBackground` booleans.
 */
export type ScreenBackground = 'none' | 'color' | 'cover';
/** Presentation only; both layouts use the same audio engine and queue. */
export type PlayerPresentation = 'amll' | 'resonus';
export const SEEK_BAR_STYLES = ['default', 'normal', 'thin', 'thick', 'wavy', 'dots', 'gap', 'segments', 'inside'] as const;
export type SeekBarStyle = (typeof SEEK_BAR_STYLES)[number];
export type PlayerArtworkStyle = 'cover' | 'vinyl' | 'coloredVinyl';

/**
 * Backdrop for the lyrics card under the player controls. No 'cover' here: its
 * background doubles as the solid colour the synced lyrics fade into, which an
 * image can't provide.
 */
export type CardBackground = 'none' | 'color';

/**
 * What tapping the cover in the player does.
 *
 * One tap and two draw from the same list. Which action belongs on which is
 * nobody's business but the listener's: wanting play/pause on the single tap
 * and the lyrics on the double is as reasonable as the other way round, and
 * splitting the lists only made half of each unreachable.
 */
export const COVER_TAP_ACTIONS = [
  'none',
  'screen',
  'inline',
  'playPause',
  'favorite',
  'album',
] as const;

/**
 * Derived from the list above rather than written out beside it, which is the
 * one thing that keeps the two from disagreeing.
 *
 * They did. The loader used to spell out which values it would accept, three
 * each and different threes, because the two settings once had separate lists
 * and those were the halves. Merging the lists left the loader with the old
 * ones, so a single tap saved as `album` was refused on the way back in and
 * came up as `screen`: pick "Go to album", reopen the app, and it says "Open
 * lyrics screen". The double tap had it worse and nobody noticed, since
 * everything but play/pause and favourite fell back to `none` and turned the
 * gesture off.
 */
export type CoverTapAction = (typeof COVER_TAP_ACTIONS)[number];

/** Whether a value off the disk is one of them. */
export function isCoverTapAction(value: unknown): value is CoverTapAction {
  return COVER_TAP_ACTIONS.includes(value as CoverTapAction);
}

/**
 * What tapping the cover twice does (#156). The same list as one tap.
 *
 * Off by default, and not only out of caution: with this on, a single tap has
 * to wait to find out whether a second one is coming, so the tap that is
 * already there gets slower for everybody who turns this on. That is a price
 * worth asking about rather than charging.
 */
export type CoverDoubleTapAction = CoverTapAction;

/**
 * Where lyrics come from:
 * - 'local':  prefer server / .lrc / USLT, fall back to LRCLIB online.
 * - 'online': prefer LRCLIB online search, fall back to local.
 * - 'off':    never search LRCLIB (local / server only).
 * 'local' and 'online' send the artist and title to an external service (LRCLIB).
 */
export type LyricsSource = 'local' | 'online' | 'off';

/** Adjustable type size shared by every lyrics surface. */
export type LyricsSize = number;
export const LYRICS_SIZE_DEFAULT = 28;
// Keep old point-based exports while exposing Primuse's 70–180% range.
export const LYRICS_SIZE_MIN = 19.6;
export const LYRICS_SIZE_MAX = 50.4;
export const LYRICS_SPACING_MIN = -4;
export const LYRICS_SPACING_MAX = 12;
export const LYRICS_WORD_MOTIONS = ['default', 'gentle', 'off'] as const;
export type LyricsWordMotion = (typeof LYRICS_WORD_MOTIONS)[number];

/** Keep imported settings and programmatic callers inside the slider's range. */
export function clampLyricsSize(value: number): LyricsSize {
  if (!Number.isFinite(value)) return LYRICS_SIZE_DEFAULT;
  return Math.min(LYRICS_SIZE_MAX, Math.max(LYRICS_SIZE_MIN, Math.round(value * 10) / 10));
}

export function clampLyricsSpacing(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(LYRICS_SPACING_MAX, Math.max(LYRICS_SPACING_MIN, Math.round(value)));
}

/** Font weights Android and iOS can both synthesize consistently. */
export const LYRICS_WEIGHTS = ['300', '400', '500', '600', '700'] as const;
export type LyricsWeight = (typeof LYRICS_WEIGHTS)[number];
export type LyricsAlign = 'left' | 'center' | 'right';
export type LyricFilePriority = 'auto' | 'timing' | 'embedded' | 'lrc';
/** What sits next to play on the mini player. */
export type MiniPlayerButtons = 'favorite' | 'next' | 'previousNext' | 'none';
/** The corners of the cover art in the player. */
export type CoverCorners = 'square' | 'rounded' | 'round';

/**
 * When a song that is downloaded plays from the file instead of the server.
 *
 * 'always' is what the app always did, and what most people want: a download
 * exists so it does not have to be fetched again. The rest are for libraries
 * downloaded at a lower quality than they are served at, where the file is a
 * convenience rather than the best copy. Offline none of it applies: the file
 * is the only thing there is.
 */
export type PreferDownloads = 'always' | 'cellular' | 'original' | 'never';

// Preserve each existing surface's symbol and treatment until explicitly changed.
export type LibraryIconStyle = 'default' | 'colorful' | 'simple';
export type LikeSymbolStyle = 'default' | 'heart' | 'star';

export function normalizeLibraryIconStyle(value: unknown): LibraryIconStyle {
  return value === 'colorful' || value === 'simple' ? value : 'default';
}
export function normalizeLikeSymbolStyle(value: unknown): LikeSymbolStyle {
  return value === 'heart' || value === 'star' ? value : 'default';
}

/** Tab the app starts on (and returns to after being in the background for a
 *  while). Matches the `(tabs)` route names. */
export type DefaultTab = 'index' | 'search' | 'library' | 'explore';

/** "Previous" button behavior: restart the track after a few seconds (default,
 *  like Spotify) or always go to the previous track (like YouTube). */
export type SongRadioSource = 'automatic' | 'serverFirst' | 'serverOnly';
export type CrossfadeMode = 'fixed' | 'smart';
export type HoldSeekMode = 'off' | 'smooth' | 'accelerate';
export type PreviousButtonMode = 'restart' | 'always';

/** Action when swiping a song right in lists (customizable). */
export type SwipeAction = 'off' | 'queue' | 'next' | 'favorite' | 'menu';
