import { create } from 'zustand';

import type { Song } from '@/api/backend';
import { captureLyricOwner } from '@/lib/lyricOwner';

interface ShareCardTarget {
  session: number;
  song: Song;
  owns: () => boolean;
}

let session = 0;

export const useShareCard = create<{
  target: ShareCardTarget | null;
  open: (song: Song) => number;
  clear: (session: number) => void;
}>((set) => ({
  target: null,
  open: (song) => {
    const next = ++session;
    set({ target: { session: next, song, owns: captureLyricOwner() } });
    return next;
  },
  clear: (id) => set((state) => state.target?.session === id ? { target: null } : state),
}));
