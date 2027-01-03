import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createStore } from 'zustand/vanilla';
import type { Song } from '../src/api/subsonic';
import type { AuditionState } from '../src/lib/duplicateAudition';

const js = ts.transpileModule(readFileSync(new URL('../src/lib/duplicateAudition.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const a: Song = { id: '1', title: 'A', localUri: 'content://test/a' };
const b: Song = { id: '2', title: 'B', localUri: 'file:///test/b' };

function fixture(playing = true, fade = 0) {
  let intent = 0, seek = 0, streams = 0, failure = 0, blocked = false;
  const app = { currentState: 'active' };
  const owner = createStore(() => ({ auth: { username: 'a' }, offline: false, offlineSource: 'one' }));
  const routing = createStore(() => ({ remote: false }));
  const folders = createStore(() => ({ disabled: ['a'] }));
  const settings = createStore(() => ({ pauseFadeMs: fade, applicationVolumeEnabled: true, applicationVolume: 0.33 }));
  const player = createStore(() => ({
    queue: [a, b], index: 1, isPlaying: playing, volume: 0.48, positionSec: 23, sleepEndsAt: null,
    toggle: () => { intent++; player.setState({isPlaying: !player.getState().isPlaying}); },
  }));
  const instances: Preview[] = [];
  const timers = new Set<() => void>();
  const notifications: (AuditionState | undefined)[] = [];
  class Preview {
    volume = 1;
    audible = false;
    removed = false;
    released = false;
    notify!: (status: Record<string, unknown>) => void;
    readonly source: { uri: string; clipStartSec: number; clipEndSec: number };
    constructor(source: Preview['source']) { this.source = source; instances.push(this); }
    addListener(_: string, callback: Preview['notify']) { this.notify = callback; return { remove() {} }; }
    play() { this.audible = true; }
    pause() { this.audible = false; }
    remove() { this.removed = true; }
    release() { this.released = true; }
  }
  const modules: Record<string, unknown> = {
    'expo-audio': { createAudioPlayer: (source: Preview['source']) => new Preview(source) },
    'react-native': { AppState: app },
    '@/api/backend': { streamUrl: (_auth: unknown, id: string, bitrate: number, _sec: number, format: string) => {
      streams++; return 'stream/' + [id, bitrate, format].join('/');
    } },
    '@/api/netGate': { isOfflineMode: () => blocked },
    '@/lib/cueDeletionLease': { cueDeletionBlocked: (song: Song) => song.id === 'deleting' },
    '@/store/auth': { useAuthStore: owner, profileScopeId: () => owner.getState().auth.username },
    '@/store/libraries': { useLibraries: folders },
    '@/store/upnp': { useUpnp: routing, isUpnpConnected: () => routing.getState().remote },
    '@/store/jukebox': { useJukebox: routing, isJukeboxActive: () => false },
    '@/store/player': {
      localPlaybackVolume: () => settings.getState().applicationVolumeEnabled ? settings.getState().applicationVolume : 1,
      usePlayerStore: player, playbackIntentVersion: () => intent, playbackUserSeekVersion: () => seek,
      localSourceFor: (song: Song) => song.localUri, streamTargetFor: () => ({bitRate: 128, format: 'opus'}),
    },
    '@/store/settings': { useSettings: settings },
  };
  const api = {} as typeof import('../src/lib/duplicateAudition');
  runInNewContext(js, {
    exports: api, require: (id: string) => { assert.ok(id in modules, id); return modules[id]; },
    setTimeout: (fn: () => void) => { timers.add(fn); return fn; }, clearTimeout: (fn: () => void) => timers.delete(fn),
  });
  const context = api.createDuplicateAudition((s, error) => { notifications.push(s); if (error) failure++; });
  return {
    context, stop: api.stopDuplicateAudition, settings, player, owner, folders, routing, app, instances, timers, notifications,
    blocked() { blocked = true; }, seek() { seek++; player.setState({positionSec: 60}); },
    streams: () => streams, errors: () => failure, toggles: () => intent,
    tick() { for (const fn of [...timers]) { timers.delete(fn); fn(); } },
  };
}

test('A/B audition owns one player, never rewrites a queue and restores the original play state once', () => {
  const h = fixture(), before = h.player.getState();
  h.context.toggle(a);
  const first = h.instances[0];
  assert.equal(first.source.uri, a.localUri);
  assert.equal(first.source.clipEndSec, 15);
  assert.equal(first.volume, h.settings.getState().applicationVolume);
  h.settings.setState({ applicationVolumeEnabled: false });
  assert.equal(first.volume, 1, 'a renderer volume cannot leak into a local preview');
  h.settings.setState({ applicationVolumeEnabled: true });
  assert.equal(first.volume, 0.33);
  assert.equal(h.notifications.at(-1)?.loading, true);
  first.notify({ playing: true, isLoaded: true });
  assert.equal(h.notifications.at(-1)?.loading, false);
  h.context.toggle(b);
  assert.equal(h.toggles(), 1);
  assert.ok(first.removed && first.released && !first.audible);
  first.notify({ didJustFinish: true });
  assert.equal(h.notifications.at(-1)?.id, b.id);
  assert.equal(h.player.getState().isPlaying, false);
  h.instances[1].notify({ didJustFinish: true });
  h.stop();
  h.context.dispose();
  assert.equal(h.toggles(), 2);
  assert.ok(h.instances[1].released);
  assert.equal(h.timers.size, 0);
  assert.deepEqual(h.player.getState(), before);
  assert.equal(h.player.getState().queue, before.queue);
});

test('explicit stop, cleanup, decoder failure or timeout leave an already paused song paused', () => {
  const h = fixture(false);
  h.context.toggle(a);
  h.context.toggle(a);
  h.context.toggle(b);
  h.stop();
  h.context.toggle(b);
  h.instances.at(-1)!.notify({ error: 'native error' });
  h.context.toggle(a);
  h.tick();
  assert.equal(h.errors(), 2);
  assert.equal(h.toggles(), 0);
  assert.ok(h.instances.every(p => p.released && !p.audible));
  assert.equal(h.timers.size, 0);
});

test('streaming follows current network quality and never runs offline or for an unsafe local URL', () => {
  const h = fixture();
  const remote = { id: 's', title: 'network' };
  h.context.toggle(remote);
  assert.equal(h.instances[0].source.uri, 'stream/s/128/opus');
  h.stop();
  h.blocked();
  h.context.toggle(remote);
  h.context.toggle({ ...a, localUri: 'https://example.invalid/' });
  h.context.toggle({ ...a, url: 'https://example.invalid/' });
  assert.equal(h.streams(), 1);
  assert.equal(h.errors(), 3);
  h.owner.setState({ offline: true });
  h.context.toggle(a);
  assert.equal(h.instances.length, 1, 'old source must not audition');
  const local = fixture();
  local.blocked();
  local.context.toggle({ ...a, cueSourceId: 'album', cueStartSec: 15, cueEndSec: 24 });
  assert.equal(local.instances[0].source.clipStartSec, 15);
  assert.equal(local.instances[0].source.clipEndSec, 24);
  local.stop();
  local.context.toggle({ ...a, id: 'deleting' });
  assert.equal(local.instances.length, 1);
});

test('interruptions, account changes, remote output, queue and seek changes invalidate an owned pause', () => {
  for (const reason of ['account', 'folder', 'output', 'interrupted', 'queue', 'seek', 'background', 'system-pause']) {
    const h = fixture();
    h.context.toggle(a);
    const p = h.instances[0];
    if (reason === 'account') h.owner.setState({auth: {username: 'b'}});
    if (reason === 'folder') h.folders.setState({disabled: []});
    if (reason === 'output') h.routing.setState({remote: true});
    if (reason === 'interrupted') p.notify({playWhenReady: false});
    if (reason === 'queue') h.player.setState({queue: [b]});
    if (reason === 'seek') h.seek();
    if (reason === 'background') { h.app.currentState = 'background'; h.context.dispose(); }
    if (reason === 'system-pause') { p.notify({isLoaded: true, playing: true}); p.notify({playing: false}); }
    assert.ok(p.released && !p.audible, reason);
    h.stop();
    assert.equal(h.toggles(), 1, reason);
  }
});

test('switching copies during the pause ramp, manual play, and unmount cancel pending starts', () => {
  const h = fixture(true, 300);
  h.context.toggle(a);
  h.context.toggle(b);
  assert.equal(h.instances.length, 0);
  h.tick();
  assert.equal(h.instances[0].source.uri, b.localUri);
  h.player.getState().toggle();
  assert.ok(h.instances[0].released);
  h.context.toggle(a);
  h.context.dispose();
  h.tick();
  assert.equal(h.instances.length, 1);
  assert.equal(h.player.getState().isPlaying, true);
  assert.equal(h.timers.size, 0);
});
