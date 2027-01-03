import { Platform } from 'react-native';
import { pendingDownloadRelinks, finishDownloadRelinks } from './downloadsDb';
import { reconnectPersonalSongs } from './localQueries';

export async function replayDownloadMoves(dir: string, current: () => boolean) {
  if (Platform.OS === 'web') return;
  while (current()) {
    const moves = await pendingDownloadRelinks(dir);
    if (!moves.length || !current()) break;
    await reconnectPersonalSongs(moves, current);
    if (!current()) break;
    await finishDownloadRelinks(dir, moves, current);
    if (moves.length < 100) break;
    await new Promise(resolve => setTimeout(resolve, 0));
  }
}
