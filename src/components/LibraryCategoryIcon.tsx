import { LinearGradient } from 'expo-linear-gradient';

import Icon from '@/components/Icon';
import { useSettings } from '@/store/settings';
import { useTheme } from '@/theme';

const CATEGORIES = {
  playlists: ['list', '#FF786A', '#E42D48'],
  albums: ['albums', '#BF83FF', '#7443D0'],
  artists: ['person', '#FF78AB', '#DD2B6B'],
  podcasts: ['headset', '#67C5CE', '#087BA3'],
  eras: ['calendar', '#959AFF', '#4F4BCB'],
  songs: ['musical-notes', '#65B6FF', '#1464DB'],
  favorites: ['star', '#FF748D', '#DD205A'],
  audiobooks: ['book', '#FFBD55', '#E36D1F'],
  downloads: ['download', '#65DDA7', '#07966B'],
  folders: ['folder', '#FFB857', '#ED7612'],
  history: ['time', '#7EAEF9', '#4B63BD'],
} as const;

export type LibraryCategory = keyof typeof CATEGORIES;

/** Compact icons live inside the Spotify-style filter chips. */
export function LibraryCategoryIcon({ category, compact, active }: {
  category: LibraryCategory; compact?: boolean; active?: boolean;
}) {
  const { accent, onAccent } = useTheme();
  const style = useSettings((s) => s.libraryIconStyle);
  const heart = useSettings((s) => s.likeSymbolStyle === 'heart');
  const [base, from, to] = CATEGORIES[category];
  const glyph = category === 'favorites' && heart ? 'heart' : base;
  if (style === 'colorful') {
    const size = compact ? 18 : 34;
    return <LinearGradient colors={[from, to]} style={{
      width: size, height: size, borderRadius: size / 4, alignItems: 'center', justifyContent: 'center',
    }}>
      <Icon name={glyph} size={compact ? 12 : 18} color="#fff" />
    </LinearGradient>;
  }
  if (style === 'simple') return <Icon name={glyph} size={compact ? 16 : 24} color={active ? onAccent : accent} />;
  return compact ? null : <Icon name={`${glyph}-outline`} size={26} color={accent} />;
}
