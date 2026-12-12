/** Local database pages for Android Auto; never refresh RSS or enumerate a feed at startup. */
import { episodeToSong, listAddedChannels, podcastCover, type PodcastChannel } from '@/api/podcasts';
import type { Song } from '@/api/subsonic';
import { isManualOffline } from '@/api/netGate';
import { profileScopeId } from '@/store/auth';
import { playbackUserSeekVersion, usePlayerStore } from '@/store/player';
import { getPodcastEpisodeFiles } from '@/store/podcastDownloads';
import { tg } from '@/i18n';
import { captureLyricOwner } from './lyricOwner';
import { hashKey } from './localLibrary';
import { listEpisodePage, listLibraryEpisodes, listPodcastSmartListEpisodes, listPodcastSmartLists, type PodcastSmartList } from './podcastDb';
import { podcastListeningState, readPodcastShowProgress } from './podcastLibrary';
import type { CarNode, CarTree } from './carAuto';
const PAGE = 20;
const SMART_FRESH_MS = 30_000;
export const CAR_SMART_PODCAST_FOLDER = 'podcast:smart-lists';
export const CAR_PODCAST_TAB: CarNode = { id: 'tab:podcasts', title: '', playable: false, contentStyle: 'list', artworkUrl: 'res://ic_car_library' };
type Shelf = 'continue' | 'unplayed' | 'downloaded';
interface Snapshot {
  profile: string;
  current: () => boolean;
  channels: Map<string, PodcastChannel>;
  smartLists: Map<string, PodcastSmartList>;
  pages: Map<string, { songs: Song[]; created: number }>;
}
let snapshot: Snapshot | undefined, generation = 0, playGeneration = 0;
const pending = new Map<string, { task: Promise<{ tree: CarTree; current: () => boolean } | undefined>; current: () => boolean }>();
export function resetPodcastCarTree() { generation++; snapshot = undefined; pending.clear(); }
function owned() { const profile = profileScopeId(), epoch = captureLyricOwner(profile), token = generation; return { profile, current: () => epoch() && generation === token && profileScopeId() === profile }; }
const shelfId = (shelf: Shelf, offset = 0) => `podcast-shelf|${shelf}|${offset}`;
const showId = (channelId: string, offset = 0) => `podcast-show|${encodeURIComponent(channelId)}|${offset}`;
const smartId = (key: string, offset = 0) => `podcast-smart|${key}|${offset}`;
const smartKey = (profile: string, rule: PodcastSmartList) => `${rule.id}:${hashKey(JSON.stringify([profile, rule]))}`;
const title = (shelf: Shelf) => tg(shelf === 'continue' ? 'Continue listening' : shelf === 'unplayed' ? 'Unplayed' : 'Downloaded');
function folder(id: string, title: string, image?: string): CarNode { return { id, title, artworkUrl: image, playable: false, contentStyle: 'list', mediaType: 'podcast' }; }
const itemId = (parent: string, id = '') => `podcast-track|${encodeURIComponent(parent)}|${encodeURIComponent(id)}`;
function nodes(parent: string, songs: Song[]): CarNode[] { return songs.map((song) => ({ id: itemId(parent, song.id), title: song.title, subtitle: song.artist,
  artworkUrl: song.coverArt, playable: true, mediaType: 'episode' })); }
export async function buildPodcastCarBase(): Promise<CarTree> {
  const owner = owned();
  const [channels, rules] = await Promise.all([listAddedChannels(), listPodcastSmartLists(hashKey(owner.profile))]);
  if (!owner.current()) throw new Error('Podcast car profile changed');
  const smartLists = new Map(rules.map((rule) => [smartKey(owner.profile, rule), rule]));
  const value: Snapshot = { ...owner, channels: new Map(channels.map((channel) => [channel.id, channel])), smartLists, pages: new Map() };
  snapshot = value;
  return { profile: owner.profile, partial: true, nodes: {
    'tab:podcasts': [folder(shelfId('continue'), title('continue')), folder(shelfId('unplayed'), title('unplayed')), folder(shelfId('downloaded'), title('downloaded')),
      folder(CAR_SMART_PODCAST_FOLDER, tg('Podcast smart lists')), folder('podcast:shows', tg('Subscribed podcasts'))],
    [CAR_SMART_PODCAST_FOLDER]: [...smartLists].map(([key, rule]) => folder(smartId(key), rule.name)),
    'podcast:shows': channels.map((channel) => folder(showId(channel.id), channel.title, podcastCover(channel))),
  } };
}
type PodcastParent = { kind: 'show'; channel: string; offset: number } | { kind: 'shelf'; shelf: Shelf; offset: number }
  | { kind: 'smart'; key: string; offset: number };

function parseParent(parent: string): PodcastParent | undefined {
  const parts = parent.split('|'); if (parts.length !== 3 || !/^\d{1,9}$/.test(parts[2])) return;
  const offset = Number(parts[2]); if (offset % PAGE || offset > 100_000) return;
  if (parts[0] === 'podcast-show') { try { const channel = decodeURIComponent(parts[1]); if (channel && channel.length <= 2048) return { kind: 'show', channel, offset }; } catch {} }
  if (parts[0] === 'podcast-shelf' && ['continue', 'unplayed', 'downloaded'].includes(parts[1])) return { kind: 'shelf', shelf: parts[1] as Shelf, offset };
  if (parts[0] === 'podcast-smart' && /^[1-9]\d*:[a-z0-9]{1,7}$/.test(parts[1])) return { kind: 'smart', key: parts[1], offset };
}
/** Called by native only when the driver opens a folder. Results notify that same folder. */
export function requestPodcastCarPage(parent: string): Promise<{ tree: CarTree; current: () => boolean } | undefined> {
  const parsed = parseParent(parent); if (!parsed) return Promise.resolve(undefined);
  const key = JSON.stringify([profileScopeId(), generation, parent]), previous = pending.get(key); if (previous?.current()) return previous.task;
  const requestOwner = owned();
  const task = (async () => {
    if (!snapshot?.current()) await buildPodcastCarBase();
    if (!requestOwner.current() || !snapshot?.current()) return;
    const value = snapshot, cached = value.pages.get(parent);
    if (cached && (parsed.kind !== 'smart' || Date.now() - cached.created < SMART_FRESH_MS)) return;
    const current = () => requestOwner.current() && value.current() && snapshot === value;
    let songs: Song[], next: string | undefined;
    const scope = hashKey(value.profile);
    if (parsed.kind === 'show') {
      const channel = value.channels.get(parsed.channel); if (!channel) return;
      const result = await listEpisodePage(scope, channel.id, { limit: PAGE, offset: parsed.offset, order: channel.showType === 'serial' ? 'added' : 'recent' }, current);
      songs = result.items.map((episode) => episodeToSong(episode, channel)); if (result.nextOffset != null) next = showId(channel.id, result.nextOffset);
    } else if (parsed.kind === 'smart') {
      const rule = value.smartLists.get(parsed.key); if (!rule) return;
      const result = await listPodcastSmartListEpisodes(scope, rule, isManualOffline(), { limit: PAGE + 1, offset: parsed.offset });
      songs = result.slice(0, PAGE).map(({ episode, channel }) => episodeToSong(episode, channel));
      if (result.length > PAGE) next = smartId(parsed.key, parsed.offset + PAGE);
    } else {
      const result = await listLibraryEpisodes(scope, parsed.shelf, PAGE + 1, parsed.offset); if (!current()) return;
      songs = result.slice(0, PAGE).filter((row) => value.channels.has(row.channel.id)).map((row) => episodeToSong(row.episode, row.channel));
      if (result.length > PAGE) next = shelfId(parsed.shelf, parsed.offset + PAGE);
    }
    if (!current()) return;
    const children = nodes(parent, songs);
    if (parsed.kind === 'smart' && parsed.offset === 0 && songs.length) {
      children.unshift({ id: itemId(parent), title: tg('Play all episodes'), playable: true, artworkUrl: 'res://ic_car_playlists' });
    }
    if (next) children.push(folder(next, tg('Next episodes')));
    value.pages.delete(parent);
    value.pages.set(parent, { songs, created: Date.now() });
    // A bounded working set: old pages remain browsable in the native tree and
    // can be reconstructed on a tap; JS does not retain an entire long feed.
    while (value.pages.size > 48) value.pages.delete(value.pages.keys().next().value!);
    return { tree: { nodes: { [parent]: children }, profile: value.profile, partial: true }, current };
  })(); pending.set(key, { task, current: requestOwner.current }); void task.finally(() => { if (pending.get(key)?.task === task) pending.delete(key); }).catch(() => {}); return task;
}
export async function handlePodcastCarPlay(mediaId: string): Promise<boolean> {
  const play = ++playGeneration;
  if (!mediaId.startsWith('podcast-track|')) return false;
  const parts = mediaId.split('|'); if (parts.length !== 3) return true;
  let parent: string, id: string; try { parent = decodeURIComponent(parts[1]); id = decodeURIComponent(parts[2]); } catch { return true; }
  const requestOwner = owned(), parsed = parseParent(parent); if (!parsed) return true;
  const ownsPlay = () => requestOwner.current() && play === playGeneration;
  if (parsed.kind === 'smart') {
    await playSmartList(parsed.key, id, { profile: requestOwner.profile, current: ownsPlay });
    return true;
  }
  if (!snapshot?.current()) await buildPodcastCarBase(); if (!ownsPlay() || !snapshot?.current()) return true;
  const value = snapshot, current = () => ownsPlay() && value.current() && snapshot === value;
  if (!value.pages.has(parent)) await requestPodcastCarPage(parent); if (!current()) return true;
  const songs = value.pages.get(parent)?.songs ?? [], index = songs.findIndex((song) => song.id === id); if (index < 0) return true;
  // A stale native tree must never play a removed subscription.
  const subscribed = await listAddedChannels(); if (!current() || !subscribed.some((channel) => channel.id === songs[index].podcastChannelId)) return true;
  const progress = await readPodcastShowProgress(songs[index].podcastChannelId!, value.profile); if (!current()) return true;
  const resume = podcastListeningState({ id, channelId: songs[index].podcastChannelId!, title: songs[index].title, url: songs[index].url!, duration: songs[index].duration }, progress.get(id)).resume;
  await usePlayerStore.getState().playQueue(songs, index, songs[index].artist ?? tg('Podcasts'), `/podcast/${encodeURIComponent(songs[index].podcastChannelId!)}`, { ordered: true });
  if (current()) { const state = usePlayerStore.getState(); if (resume > 0 && state.queue[state.index]?.id === id) state.seekTo(resume); }
  return true;
}

async function playSmartList(key: string, id: string, owner: ReturnType<typeof owned>) {
  const scope = hashKey(owner.profile);
  const rules = await listPodcastSmartLists(scope);
  if (!owner.current()) return;
  const rule = rules.find((candidate) => smartKey(owner.profile, candidate) === key);
  if (!rule) return;
  const offline = isManualOffline();
  const rows = await listPodcastSmartListEpisodes(scope, rule, offline);
  if (!owner.current()) return;
  const files = offline ? getPodcastEpisodeFiles(owner.profile) : undefined;
  const playable = files ? rows.filter(({ episode }) => files[episode.id]) : rows;
  const index = id ? playable.findIndex(({ episode }) => episode.id === id) : 0;
  const start = playable[index]; if (!start) return;
  const songs = playable.map(({ episode, channel }) => episodeToSong(episode, channel));
  const resume = podcastListeningState(start.episode, start).resume;
  const seekVersion = playbackUserSeekVersion();
  const ok = await usePlayerStore.getState().playQueue(songs, index, rule.name, `/podcast-smart-lists?listId=${rule.id}`, { ordered: true });
  if (!ok || !resume || !owner.current() || playbackUserSeekVersion() !== seekVersion) return;
  const state = usePlayerStore.getState();
  if (state.queue === songs && state.index === index) state.seekTo(resume);
}
