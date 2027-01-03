import type { Song, SubsonicAuth } from '@/api/subsonic';

export type DownloadStatus = 'queued' | 'downloading' | 'paused' | 'completed' | 'failed' | 'cancelled';
export interface DownloadQueueItem {
  key: string; song: Song; status: DownloadStatus; bytesWritten: number; bytesTotal: number; error?: string; groups: string[];
}
export interface DownloadQueueActivity {
  profile: string; active: boolean; running: boolean; queuePaused: boolean;
  queued: number; downloading: number; completed: number; total: number;
  bytesWritten: number; bytesTotal: number;
}
export type DownloadOutcome = 'completed' | 'failed' | 'cancelled';
export class DownloadInterrupted extends Error {}
interface Transfer { pause: () => Promise<unknown>; cancel: () => Promise<unknown> }
export interface DownloadContext {
  auth: SubsonicAuth; current: () => boolean; cancelled: () => boolean; check: () => void;
  progress: (written: number, total: number) => void;
  transfer: (value: Transfer) => () => void;
}
interface Entry {
  item: DownloadQueueItem; profile: string; run: (context: DownloadContext) => Promise<void>;
  promise: Promise<DownloadOutcome>; resolve: (outcome: DownloadOutcome) => void;
  running?: Promise<void>; transfer?: Transfer; interrupting?: Promise<void>; snapshot?: DownloadQueueItem;
  cleanup?: () => Promise<void>;
  permitted?: (groups: readonly string[]) => boolean;
  policyPaused?: boolean;
  token?: object; blocked?: Promise<void>; hidden?: boolean;
}
interface Options {
  owner: () => SubsonicAuth | null; profile: (auth: SubsonicAuth) => string; allowed: () => boolean;
  limit: () => number; update: (items: DownloadQueueItem[], paused: boolean) => void;
  resumeOnReconnect?: boolean;
  activity?: (activity: DownloadQueueActivity) => void;
  preparation?: {
    ready: () => boolean;
    start: (auth: SubsonicAuth, current: () => boolean) => Promise<boolean>;
  };
}
const terminal = (state: DownloadStatus) => state === 'completed' || state === 'failed' || state === 'cancelled';

/** The worker queue is partitioned by account. Durable job descriptions are owned by its caller. */
export function createDownloadQueue(options: Options) {
  const entries = new Map<string, Entry>(), paused = new Set<string>();
  const suspended = new Set<string>();
  // Replaced/hidden entries can still own an unabortable file commit. Keep
  // their leases until settled, independent of the visible queue generation.
  const leases = new Map<Promise<void>, string>();
  const hold = (scope: string, work: Promise<void>) => {
    leases.set(work, scope);
    // The last worker's finally runs before its promise settles. Report after
    // removing that lease too, or a foreground-service owner can remain live.
    const release = () => { leases.delete(work); reportActivity(); };
    void work.then(release, release);
    return work;
  };
  const settle = async (scope?: string) => {
    for (;;) {
      const pending = [...leases].filter(([, profile]) => scope === undefined || profile === scope).map(([work]) => work);
      if (!pending.length) return;
      await Promise.all(pending);
    }
  };
  let owner = options.owner(), active = 0, draining = false, timer: ReturnType<typeof setTimeout> | undefined;
  let preparing: { auth: SubsonicAuth } | undefined;
  let preparationEpoch = 0;
  const profile = () => { const auth = options.owner(); return auth ? options.profile(auth) : ''; };
  const activity = (): DownloadQueueActivity => {
    const scope = profile(), queuePaused = paused.has(scope) || suspended.has(scope);
    let queued = 0, downloading = 0, completed = 0, total = 0, bytesWritten = 0, bytesTotal = 0;
    for (const entry of entries.values()) {
      const item = entry.item;
      if (entry.profile !== scope || entry.hidden || item.status === 'cancelled') continue;
      total++;
      if (item.status === 'queued') queued++;
      if (item.status === 'downloading') downloading++;
      if (item.status === 'completed') completed++;
      bytesWritten += item.bytesWritten;
      bytesTotal += item.bytesTotal;
    }
    const running = !!scope && [...leases.values()].some((value) => value === scope);
    // A paused native transfer/file commit may still be settling. Keep its
    // process lease until settled, but never retain another account or policy.
    const active = !!scope && options.allowed() && (running || !queuePaused && queued + downloading > 0);
    return { profile: scope, active, running, queuePaused, queued, downloading, completed, total, bytesWritten, bytesTotal };
  };
  const reportActivity = () => options.activity?.(activity());
  const publish = (immediate = true) => {
    const flush = () => { timer = undefined; const scope = profile();
      options.update([...entries.values()].filter((entry) => entry.profile === scope && !entry.hidden).map((entry) => {
        const item = entry.item, old = entry.snapshot;
        if (old && old.status === item.status && old.bytesWritten === item.bytesWritten && old.bytesTotal === item.bytesTotal
          && old.error === item.error && old.groups.length === item.groups.length && old.groups.every((group, index) => group === item.groups[index])) return old;
        return entry.snapshot = { ...item, groups: [...item.groups] };
      }), paused.has(scope) || suspended.has(scope)); reportActivity(); };
    if (immediate) { if (timer) clearTimeout(timer); flush(); }
    else if (!timer) timer = setTimeout(flush, 150);
  };
  const interrupt = (entry: Entry, cancel: boolean) => {
    if (terminal(entry.item.status)) return Promise.resolve();
    entry.item.status = cancel ? 'cancelled' : 'paused';
    if (cancel) entry.resolve('cancelled');
    if (cancel) {
      const previous = entry.interrupting ?? Promise.resolve();
      entry.interrupting = hold(entry.profile, previous.catch(() => {}).then(async () => {
        await entry.transfer?.cancel().catch(() => {});
        await entry.cleanup?.().catch(() => {});
      }).finally(() => { entry.interrupting = undefined; kick(); }));
      return entry.interrupting;
    }
    if (entry.interrupting) return entry.interrupting;
    if (!entry.transfer) return Promise.resolve();
    const work = cancel ? entry.transfer?.cancel() : entry.transfer?.pause();
    entry.interrupting = hold(entry.profile, Promise.resolve(work).then(() => {}, () => {}).finally(() => { entry.interrupting = undefined; kick(); }));
    return entry.interrupting;
  };
  const pauseProfile = (scope: string, temporary = false) => {
    preparationEpoch++;
    if (temporary) suspended.add(scope);
    else { suspended.delete(scope); paused.add(scope); }
    return Promise.all([...entries.values()].filter((entry) => entry.profile === scope).map((entry) => interrupt(entry, false)));
  };
  const sync = () => {
    const next = options.owner();
    if (next !== owner) {
      if (owner) void pauseProfile(options.profile(owner));
      owner = next;
    }
    if (next) {
      const scope = options.profile(next);
      if (!options.allowed() && !suspended.has(scope)) void pauseProfile(scope, options.resumeOnReconnect);
      else if (options.allowed() && suspended.delete(scope) && !paused.has(scope)) {
        for (const entry of entries.values()) if (entry.profile === scope && entry.item.status === 'paused' && !entry.policyPaused) {
          entry.item.status = 'queued';
        }
      }
    }
    if (next) for (const entry of entries.values()) if (entry.profile === options.profile(next) && entry.permitted && !terminal(entry.item.status)) {
      if (!entry.permitted(entry.item.groups)) {
        entry.policyPaused = true;
        if (entry.item.status !== 'paused') void interrupt(entry, false);
      } else if (entry.policyPaused) {
        entry.policyPaused = false;
        if (entry.item.status === 'paused' && !paused.has(entry.profile)) entry.item.status = 'queued';
      }
    }
  };
  const kick = () => {
    if (draining) return;
    sync(); const auth = options.owner();
    if (!auth || !options.allowed()) { publish(); return; }
    const scope = options.profile(auth);
    if (paused.has(scope)) { publish(); return; }
    const waiting = () => [...entries.values()].some((entry) => entry.profile === scope && entry.item.status === 'queued'
      && !entry.running && !entry.interrupting && !entry.blocked);
    if (options.preparation && !options.preparation.ready() && waiting()) {
      if (!preparing) {
        const ticket = { auth }; preparing = ticket;
        const epoch = preparationEpoch;
        const current = () => epoch === preparationEpoch && options.owner() === auth
          && options.allowed() && !paused.has(scope) && !draining && waiting();
        const work = Promise.resolve().then(async () => {
          if (!current()) return;
          const ready = await options.preparation!.start(auth, current);
          if (current() && (!ready || !options.preparation!.ready())) await pauseProfile(scope);
        }).catch(async () => {
          // A denied/stale service start keeps the real queue resumable. Do
          // not turn it into failed audio or keep retrying a background start.
          if (current()) await pauseProfile(scope);
        }).finally(() => {
          if (preparing === ticket) preparing = undefined;
          publish(); kick();
        });
        hold(scope, work);
      }
      publish(); return;
    }
    const limit = Math.max(1, Math.min(20, Math.round(options.limit()) || 1));
    for (const entry of entries.values()) {
      if (active >= limit) break;
      if (entry.profile !== scope || entry.item.status !== 'queued' || entry.running || entry.interrupting || entry.blocked) continue;
      active++; entry.item.status = 'downloading'; entry.item.error = undefined;
      const token = {}; entry.token = token;
      const current = () => entries.get(entry.item.key) === entry && options.owner() === auth
        && entry.token === token && options.allowed() && (!entry.permitted || entry.permitted(entry.item.groups))
        && !paused.has(scope) && entry.item.status === 'downloading';
      const check = () => { if (!current()) throw new DownloadInterrupted('Download interrupted'); };
      const context: DownloadContext = { auth, current, check, cancelled: () => entry.item.status === 'cancelled' || entries.get(entry.item.key) !== entry,
        progress: (written, total) => {
          if (!current()) return;
          entry.item.bytesWritten = Math.max(0, written);
          entry.item.bytesTotal = Math.max(0, total); publish(false);
        },
        transfer: (value) => { entry.transfer = value; return () => { if (entry.transfer === value) entry.transfer = undefined; }; },
      };
      entry.running = hold(entry.profile, Promise.resolve().then(() => { check(); return entry.run(context); }).then(() => {
        check(); entry.item.status = 'completed';
        if (entry.item.bytesTotal > 0) entry.item.bytesWritten = entry.item.bytesTotal;
        entry.resolve('completed');
      }).catch((error: unknown) => {
        if (!current() || error instanceof DownloadInterrupted) {
          if (entry.item.status === 'downloading') entry.item.status = 'paused';
          return;
        }
        entry.item.status = 'failed'; entry.item.error = 'Download failed'; entry.resolve('failed');
      }).finally(() => {
        active--; entry.running = undefined; entry.transfer = undefined;
        publish(); kick();
      }));
    }
    publish();
  };
  return {
    sync: kick,
    getActivity: activity,
    add(song: Song, group: string, run: Entry['run'], defer = false, cleanup?: Entry['cleanup'], permitted?: Entry['permitted'],
      initial?: Pick<DownloadQueueItem, 'bytesWritten' | 'bytesTotal'>): Promise<DownloadOutcome> {
      // A bulk caller will sync or pause the entire batch before dispatch.
      // Avoid rescanning every earlier entry for each subsequent song.
      if (!defer || owner !== options.owner() || !options.allowed()) sync();
      const auth = options.owner();
      if (draining || !auth || !options.allowed()) return Promise.resolve('cancelled');
      const scope = options.profile(auth), key = `${scope}|${song.id}`;
      // Offline/policy sync can mark an empty profile paused. A later explicit
      // online download starts a new batch; only unfinished tasks carry a
      // real pause intent that the person must explicitly resume.
      if (paused.has(scope)) {
        let unfinished = false;
        for (const entry of entries.values()) if (entry.profile === scope && !terminal(entry.item.status)) { unfinished = true; break; }
        if (!unfinished) paused.delete(scope);
      }
      const old = entries.get(key);
      if (old && old.item.status !== 'failed' && old.item.status !== 'cancelled') {
        if (!old.permitted && permitted) old.permitted = permitted;
        if (!old.item.groups.includes(group)) old.item.groups.push(group);
        if (!defer) kick(); return old.promise;
      }
      let resolve!: Entry['resolve'];
      const promise = new Promise<DownloadOutcome>((yes) => { resolve = yes; });
      const entry: Entry = { profile: scope, run, promise, resolve, cleanup, permitted,
        item: { key, song, status: paused.has(scope) ? 'paused' : 'queued',
          bytesWritten: initial?.bytesWritten ?? 0, bytesTotal: initial?.bytesTotal ?? 0, groups: [group] } };
      if (old?.running || old?.interrupting || old?.blocked) {
        const blocked = hold(scope, Promise.all([old.running, old.interrupting, old.blocked]).then(() => {}));
        entry.blocked = blocked;
        void blocked.finally(() => { if (entry.blocked === blocked) entry.blocked = undefined; kick(); });
      }
      entries.set(key, entry); if (!defer) kick(); return promise;
    },
    async pauseAll() { const work = pauseProfile(profile()); publish(); await work; },
    async resumeAll() {
      sync(); const scope = profile();
      if (!scope || !options.allowed()) { publish(); return; }
      paused.delete(scope);
      for (const entry of entries.values()) if (entry.profile === scope) {
        if (entry.item.status === 'failed') {
          entry.promise = new Promise<DownloadOutcome>((resolve) => { entry.resolve = resolve; });
          entry.item.error = undefined; entry.item.status = 'queued'; entry.item.bytesWritten = 0;
        } else if (entry.item.status === 'paused') entry.item.status = 'queued';
      }
      kick();
    },
    async cancelAll() {
      preparationEpoch++;
      const scope = profile();
      const work = [...entries.values()].filter((entry) => entry.profile === scope).map((entry) => interrupt(entry, true));
      paused.delete(scope); suspended.delete(scope); publish(); await Promise.all(work);
    },
    cancelGroup(group: string, targetScope = profile()) {
      // Cleaning an old account's RSS group must not revoke a promotion the
      // newly selected account has already begun.
      if (targetScope === profile()) preparationEpoch++;
      const scope = targetScope;
      for (const entry of entries.values()) if (entry.profile === scope && entry.item.groups.includes(group)) {
        entry.item.groups = entry.item.groups.filter((value) => value !== group);
        if (!entry.item.groups.length) void interrupt(entry, true);
      }
      publish(); kick();
    },
    // A large library need not pin every completed song and native callback
    // in the queue. Keep any row also belonging to an ordinary user action.
    compactCompleted(group: string) {
      const current = profile();
      for (const [key, { item, profile: scope }] of entries) {
        if (scope === current && item.status === 'completed' && item.groups.length === 1 && item.groups[0] === group) entries.delete(key);
      }
      publish();
    },
    forget(ids: string[]) {
      preparationEpoch++;
      const scope = profile();
      const settled: Promise<unknown>[] = [];
      for (const id of ids) {
        const key = `${scope}|${id}`, entry = entries.get(key);
        if (entry) {
          const stopping = interrupt(entry, true);
          entry.item.status = 'cancelled'; entry.hidden = true;
          // Keep a non-visible file lease until old commit/cleanup ends. A
          // new download of this ID must wait even after Delete hides its row.
          const done = Promise.all([entry.running, entry.blocked, stopping]).finally(() => { if (entries.get(key) === entry) entries.delete(key); });
          settled.push(done);
        }
      }
      publish();
      return Promise.all(settled).then(() => {});
    },
    async removeProfile(scope: string) {
      preparationEpoch++;
      const own = [...entries.values()].filter((entry) => entry.profile === scope);
      await Promise.all(own.map((entry) => interrupt(entry, true)));
      await settle(scope);
      for (const entry of own) if (entries.get(entry.item.key) === entry) entries.delete(entry.item.key);
      paused.delete(scope); suspended.delete(scope); publish();
    },
    async drainAndClear(work?: () => Promise<void>) {
      preparationEpoch++;
      draining = true;
      try {
        const current = [...entries.values()];
        await Promise.all(current.map((entry) => interrupt(entry, true)));
        await settle();
        entries.clear(); paused.clear(); suspended.clear(); publish();
        await work?.();
      } finally { draining = false; publish(); kick(); }
    },
  };
}
