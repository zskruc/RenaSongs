import type { Release } from './appUpdate';
import { GITHUB_REPOSITORY, REPOSITORY_URL } from './project';
import { parseReleaseNotes } from './releaseNotes';

export interface ReleaseHighlight { title: string; imageUrl: string }
const ownPath = `/${GITHUB_REPOSITORY.toLowerCase()}/`;

/** Release content may show only images hosted in this project's own source or
 * release assets. Generic image hosts and user-attachments cannot prove owner. */
export function ownReleaseMediaUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 4096) return;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.hash || !/\.(png|jpe?g|webp)$/i.test(url.pathname)) return;
    const path = decodeURIComponent(url.pathname).toLowerCase();
    if (!path.startsWith(ownPath) || path.includes('/../')) return;
    if (url.hostname === 'github.com' && path.startsWith(`${ownPath}releases/download/`)) return url.toString();
    if (url.hostname === 'raw.githubusercontent.com' && /\/(release-notes|assets\/screenshots)\//.test(path)) return url.toString();
  } catch { /* An invalid or external image is simply omitted. */ }
}

export function releaseHighlights(body?: string): ReleaseHighlight[] {
  if (!body) return [];
  const result: ReleaseHighlight[] = [], seen = new Set<string>();
  for (const match of body.slice(0, 200_000).matchAll(/!\[([^\]\n]{0,200})\]\((https:\/\/[^\s)]+)\)/g)) {
    const imageUrl = ownReleaseMediaUrl(match[2]);
    if (!imageUrl || seen.has(imageUrl)) continue;
    seen.add(imageUrl); result.push({ title: match[1].trim(), imageUrl });
    if (result.length === 8) break;
  }
  return result;
}

/** Plain text is shown with React Text, never rendered as remote HTML. */
export function readableReleaseBody(body: string): string {
  return body.slice(0, 200_000).replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/^#{1,6}\s*/gm, '').replace(/[*`]/g, '').trim();
}

/** The unpublished test APK has its own accurate notes; never substitute the
 * latest published release and call it the installed version. */
export function bundledInstalledRelease(version: string, language: string) {
  if (version === '0.8.10.1-preview.3') {
    const body = language.startsWith('zh') ? `### Fixed
- 核对本机播客的单集 ID，把可确认的旧播客播放记录归入播客统计。
- 年度音乐榜和艺人电台按修正后的音乐记录计算。`
      : `### Fixed
- Match identifiable older plays with on-device episode IDs and count them in podcast statistics.
- Music year-in-review and artist radios now use the corrected music records.`;
    return { version, body, notes: parseReleaseNotes(body), pageUrl: `${REPOSITORY_URL}/releases/tag/v${encodeURIComponent(version)}` };
  }
  if (version === '0.8.10.1-preview.2') {
    const body = language.startsWith('zh') ? `### Added
- 在下载设置中独立补齐或刷新离线封面。
- 探索页可组合使用收藏与下载筛选。
- 首页可开启艺人电台。播放统计可查看年度回顾并分享本机生成的海报。
### Changed
- 播放器设置优先使用本机最近播放的歌曲和已缓存封面。
### Fixed
- 播放前先恢复并应用 Android 均衡器设置，避免首次输出与均衡器初始化相互抢占。`
      : `### Added
- Repair or refresh offline artwork in download settings.
- Combine favorites and downloaded filters in Explore.
- Enable artist radios on Home, and view or share an on-device listening year in review.
### Changed
- Player settings preview uses recent listening and cached covers when available.
### Fixed
- Restore and apply Android equalizer settings before preparing the first audio output.`;
    return { version, body, notes: parseReleaseNotes(body), pageUrl: `${REPOSITORY_URL}/releases/tag/v${encodeURIComponent(version)}` };
  }
  if (version !== '0.8.10.1-preview.1') return null;
  const body = language.startsWith('zh') ? `### Added
- 首页新增“最近播放的歌曲”，读取本机历史，可调整顺序、数量或隐藏。
- App 内可查看当前版本的更新说明，并在更新卡片中查看下载进度。
- 增加 Navidrome API 密钥登录入口。
### Changed
- 优化队列定位和拖动自动滚动，完善睡眠选项与历史记录控制。
### Fixed
- 修复离线专辑定位、专辑与歌单播放／暂停、启动封面取色和 DLNA 恢复播放等问题。`
    : `### Added
- Home has a configurable Recently played songs shelf, using on-device history.
- Read this installed version's notes in the app and follow download progress in its update card.
- Sign in to Navidrome with an API key.
### Changed
- Improve queue positioning and edge autoscroll, sleep options and history controls.
### Fixed
- Correct offline album lookup, album/playlist play-pause, startup artwork colors and DLNA resume.`;
  return { version, body, notes: parseReleaseNotes(body), pageUrl: `${REPOSITORY_URL}/releases/tag/v${encodeURIComponent(version)}` };
}

/** Once published, that installed tag owns its full notes/cards; before then
 * the exact-version bundled summary is the only truthful fallback. */
export function installedReleaseContent(version: string, language: string, fetched?: Release | null): Release | null {
  return fetched?.version === version ? fetched : bundledInstalledRelease(version, language);
}
