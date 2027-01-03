export const CATEGORY_EXTRAS = {
  appearance: ['glass'],
  collection: ['pendingSongMarks'],
  history: ['personalPlayback', 'pins', 'albumProgress', 'discovery', 'listeningTools', 'longAudio', 'listeningLedger', 'smartRules', 'recovery'],
  podcasts: ['localPodcasts'],
  edits: ['customizations'],
  lyrics: ['lyricOffsets', 'lyricDisplay', 'chosenLyrics'],
  records: [],
  artwork: [],
} as const;
export type Categories = Record<keyof typeof CATEGORY_EXTRAS, boolean>;
export const allCategories: Categories = {
  appearance: true, collection: true, history: true, podcasts: true,
  edits: true, lyrics: true, records: true, artwork: true,
};
export const categoryKeys = Object.keys(allCategories) as (keyof Categories)[];
export function filterExtras(extras: Record<string, unknown>, flags: Categories) {
  const keys = new Set<string>();
  for (const key of categoryKeys) if (flags[key]) for (const name of CATEGORY_EXTRAS[key]) keys.add(name);
  return Object.fromEntries(Object.entries(extras).filter(([key]) => keys.has(key)));
}
