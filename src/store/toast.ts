/** State for toast messages (brief Spotify-style notifications). */
import { create } from 'zustand';

interface ToastState {
  message: string | null;
  revision: number;
  /** Optional action to the right of the message (e.g. «Undo»). */
  actionLabel: string | null;
  runAction: (() => void) | null;
  show: (message: string, action?: { label: string; run: () => void }) => void;
  hide: (expected?: number) => void;
}

interface UndoAction {
  commit: () => void | Promise<unknown>;
  undo: () => void;
  current: () => boolean;
  failed: string;
  refresh?: () => void;
}
let pending: UndoAction | null = null;
let writing: Promise<void> | null = null;
let completed: { action: UndoAction; failed: boolean }[] = [];

function refreshWhenIdle() {
  if (pending || writing) return;
  const batch = completed;
  completed = [];
  let error: string | undefined;
  // Restore failed snapshots in reverse optimistic order. Their guards can
  // then recognize the matching snapshot without reverting a newer profile.
  for (const { action, failed } of [...batch].reverse()) {
    if (failed && action.current()) { action.undo(); error = action.failed; }
  }
  for (const { action } of batch) if (action.current()) action.refresh?.();
  if (error) useToast.getState().show(error);
}

function commitPendingUndo() {
  const action = pending;
  if (!action) return;
  pending = null;
  const commit = async () => {
    if (!action.current()) return;
    try { await action.commit(); completed.push({ action, failed: false }); }
    catch { completed.push({ action, failed: true }); }
  };
  const work = (writing ? writing.then(commit) : commit()).finally(() => {
    if (writing === work) writing = null;
    refreshWhenIdle();
  });
  writing = work;
}

/** Enters the write queue before backgrounding or replacing the account. */
export async function settleUndo(maxMs = 3000): Promise<void> {
  if (pending) useToast.getState().hide();
  if (!writing) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { await Promise.race([writing, new Promise<void>((finish) => { timer = setTimeout(finish, maxMs); })]); }
  finally { clearTimeout(timer); }
}

/** Shows a «message · Undo» toast, deferring the actual deletion. */
export function showUndoToast(
  message: string,
  label: string,
  opts: UndoAction,
) {
  useToast.getState().show(message, {
    label,
    run: () => {
      if (pending !== opts) return;
      pending = null;
      if (opts.current()) opts.undo();
      refreshWhenIdle();
    },
  });
  pending = opts;
}

export const useToast = create<ToastState>((set, get) => ({
  message: null,
  revision: 0,
  actionLabel: null,
  runAction: null,
  show: (message, action) => {
    commitPendingUndo();
    set({ message, revision: get().revision + 1, actionLabel: action?.label ?? null, runAction: action?.run ?? null });
  },
  hide: (expected) => {
    if (expected !== undefined && get().revision !== expected) return;
    // First hide, then consolidate: if the commit shows another toast (e.g. an
    // error), we don't want to overwrite it.
    set({ message: null, actionLabel: null, runAction: null });
    commitPendingUndo();
  },
}));
