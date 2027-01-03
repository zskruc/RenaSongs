/**
 * Cover art for the Favorites entry point: indigo → sky gradient with the favorite symbol,
 * like Spotify's "Liked Songs". The Favorites screen header uses the darkened
 * indigo (see HEADER_COLOR there).
 */
import Icon from '@/components/Icon';
import { useSettings } from '@/store/settings';
import { LinearGradient } from 'expo-linear-gradient';

import { useCoverRadius } from './Cover';

/** `square` for when a container rounds it from outside. */
export function FavoritesArt({ size, square }: { size: number; square?: boolean }) {
  const star = useSettings((s) => s.likeSymbolStyle === 'star');
  const corner = useCoverRadius(size);
  return (
    <LinearGradient
      colors={['#450af5', '#8e8ee5'] as const}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={{
        width: size,
        height: size,
        borderRadius: square ? 0 : corner,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name={star ? 'star' : 'heart'} size={size * 0.45} color="#fff" />
    </LinearGradient>
  );
}
