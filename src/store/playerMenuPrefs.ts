import { create } from 'zustand';
import { DEFAULT_PLAYER_MENU, PLAYER_MENU_ACTIONS, readHiddenPlayerMenuActions,
  type HiddenPlayerMenuActions, type PlayerMenuKind } from '@/lib/playerMenuActions';
import { getItem, setItemStrict } from '@/lib/storage';

const STORAGE_KEY = 'resonus.playerMenuPrefs';
let hydration: Promise<void> | undefined;
let lastWrite = Promise.resolve();

interface PlayerMenuPrefs {
  hidden: HiddenPlayerMenuActions;
  hydrated: boolean;
  hydrate: () => Promise<void>;
  setVisible: (kind: PlayerMenuKind, action: string, visible: boolean) => Promise<void>;
  reset: (kind: PlayerMenuKind) => Promise<void>;
}

export const usePlayerMenuPrefs = create<PlayerMenuPrefs>((set, get) => {
  const update = (kind: PlayerMenuKind, hidden: readonly string[]) => {
    if (!get().hydrated) return Promise.resolve();
    const next = { ...get().hidden, [kind]: hidden };
    set({ hidden: next });
    const write = lastWrite.catch(() => {}).then(() => setItemStrict(STORAGE_KEY, JSON.stringify(next)));
    lastWrite = write;
    return write;
  };
  return {
    hidden: DEFAULT_PLAYER_MENU,
    hydrated: false,
    hydrate: () => {
      if (get().hydrated) return Promise.resolve();
      hydration ??= getItem(STORAGE_KEY).then((raw) => {
        let parsed: unknown;
        try { if (raw) parsed = JSON.parse(raw); } catch { /* Invalid saved preferences use defaults. */ }
        set({ hidden: readHiddenPlayerMenuActions(parsed), hydrated: true });
      }).catch(() => {}).finally(() => { hydration = undefined; });
      return hydration;
    },
    setVisible: (kind, action, visible) => {
      if (!Object.hasOwn(PLAYER_MENU_ACTIONS[kind], action)) return Promise.resolve();
      const hidden = get().hidden[kind];
      const currentlyVisible = !hidden.includes(action);
      if (currentlyVisible === visible) return Promise.resolve();
      return update(kind, visible ? hidden.filter((entry) => entry !== action) : [...hidden, action]);
    },
    reset: (kind) => update(kind, DEFAULT_PLAYER_MENU[kind]),
  };
});
