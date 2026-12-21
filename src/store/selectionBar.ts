import { create } from 'zustand';

export const useSelectionBar = create<{ visible: boolean; occupy: () => () => void }>((set) => {
  const owners = new Set<symbol>();
  return {
    visible: false,
    occupy: () => {
      const owner = Symbol();
      owners.add(owner);
      if (owners.size === 1) set({ visible: true });
      return () => {
        if (owners.delete(owner) && owners.size === 0) set({ visible: false });
      };
    },
  };
});
