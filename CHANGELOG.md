# Changelog

All notable changes to Resonus and Resonus Glass are documented here. The format
is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Upstream
release history follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Glass releases are maintained independently. Their first three version numbers
follow the reviewed upstream baseline; an optional fourth number identifies a
Glass-only revision. Matching the upstream version does not imply that every
upstream feature has been merged. The Unreleased and older entries below are
preserved upstream history.

Releases before 0.2.1 are only listed on the
[GitHub releases page](https://github.com/juananzzz/resonus/releases).

## [0.8.16.1] - 2027-01-02

Android 正式版 / Stable · ARM64 · versionCode `253`

本版将 252 的功能带入稳定更新通道。已安装 252 的用户可直接覆盖安装，无需卸载。跨多个版本升级前，建议先备份个人设置和本地资料。

This release brings build 252 to the stable channel. Install it over the existing app. Back up settings and local data before upgrading from older releases.

> 为兼容已有安装，GitHub 版沿用公开的测试签名。签名本身无法确认来源，请只从 [RenaSongs 官方发布页](https://github.com/zskruc/RenaSongs/releases/tag/v0.8.16.1) 下载并核对 SHA-256。
>
> For compatibility, this APK uses the existing public test key. The signature alone cannot prove origin. Download only from this repository and verify the SHA-256 below.

### Added

- 可在「设置 → 首页与浏览 → 首页按钮」开关或排序云朵、队列、搜索、历史和设置。隐藏齿轮后点首页标题即可进入设置。
- Show, hide or reorder the five Home buttons. Tap the Home title to open Settings when the gear is hidden.
- 首页、播放器和歌词布局支持实时预览。曲库工具支持重复歌曲试听、元数据规则和分类备份恢复。
- Preview Home, player and lyrics layouts. Compare duplicate tracks, manage metadata rules and restore selected backup categories.

### Changed

- 玻璃菜单展开与收回时减少重复裁剪和纹理上传，保留玻璃材质和图标回弹。
- Glass menus reuse textures and reduce redundant clipping while keeping the existing finish and icon bounce.
- 默认仅检查正式版。可在「版本与更新」中选择同时接收预发布版。
- Update checks default to stable releases. Opt in to previews under Version & updates.

### Fixed

- 首页「最新节目」会刷新过期的播客订阅。重启后保留修正的歌单曲目数，下载续传前会先核对文件版本。
- Home refreshes stale podcast subscriptions. Corrected playlist counts persist across restarts, and downloads check the file version before resuming.

### Validation

2,847 项自动化测试通过。Android 15 模拟器分别从 132、252 覆盖升级至 253，测试账号均保留，252 的首页按钮偏好也保留。253 与三星实测的 252 使用相同的 Hermes 应用脚本，253 未另做三星实测。

All 2,847 automated tests passed. In-place upgrades from 132 and 252 on an Android 15 emulator retained the test profile and the Home button preferences configured in 252. The Hermes bundle matches the Samsung-tested build 252. Build 253 was tested on the emulator only.

本版选择性适配 Resonus 0.8.16，独立 Jam 实验包未包含在内。

Includes selected changes from Resonus 0.8.16. The separate Jam experiment is excluded.

## [0.8.16.1-preview.25] - 2027-01-02

Android 预发布 / Android preview · ARM64 · versionCode `252`

### Added

- 在「设置 → 首页与浏览 → 首页按钮」独立开关和拖动排序服务器状态（云朵）、播放队列、搜索、播放历史和设置。隐藏齿轮后，点首页标题或问候语即可重新打开设置。
- In **Settings → Home & browsing → Home buttons**, toggle and reorder server status (cloud), queue, search, history and settings. If you hide the gear, tap the Home title or greeting to reopen Settings.
- 首页、播放器和歌词设置支持实时预览。可分别编排播放器与歌词页按钮，配置兼容的评论服务后可在播放时查看热评和最新评论。
- Preview Home, player and lyrics changes as you edit. Arrange player and lyrics controls separately and read top or recent comments after connecting a compatible comment service.
- 新增重复歌曲试听与筛选、元数据规则、分类备份与恢复，以及曲库健康检查。
- Audition and filter duplicate tracks, configure metadata rules, back up or restore selected categories, and check library health.

### Changed

- 默认只检查稳定版。想接收预发布更新，可在「设置 → 版本与更新 → 更新通道」选择「稳定版和测试版」。
- Updates default to stable releases. To include previews, go to **Settings → Version & updates → Update channel** and select **Stable and preview releases**.
- 减少玻璃菜单展开与收回时的重复裁剪和纹理上传，保留原有材质与图标回弹。
- Glass menus reuse textures and avoid redundant clipping during opening and closing while retaining the existing glass finish and icon bounce.

### Fixed

- 改进首页「最新节目」对已订阅播客的刷新，修复重启后歌单曲目数回退的问题。下载续传前会先核对文件版本。
- Home refreshes stale podcast subscriptions, corrected playlist counts persist across restarts, and interrupted downloads check the file version before resuming.

### Validation

- 2,847 项自动化测试通过。三星从 251 覆盖升级至 252，验证了五个图标全部隐藏后冷启动、从自定义标题进入设置、重新启用和拖动排序。安装包与实测文件的 SHA-256 一致。
- All 2,847 automated tests passed. On a Samsung phone upgraded from build 251 to 252, all five buttons stayed hidden after a cold start. Tapping the custom title reopened Settings, where the buttons could be restored and reordered. The APK matches the installed build byte for byte.

本版选择性适配了 Resonus 0.8.16 的改动。独立 Jam 实验包不在本次发布范围内。

This preview includes selected Resonus 0.8.16 changes. The standalone Jam experiment is excluded.

## [0.8.15.1-preview.2] - 2026-12-27

Android 测试版 / Android preview · versionCode `226` · ARM64

- 修复断网冷启动后点播放无声的问题。恢复连接后重新加载当前歌曲，从原暂停位置继续，并保留队列顺序。
- Retry a failed Android audio source when Play is pressed after an offline cold start. Resume the selected track at its saved position and keep the queue order.

### Validation

- 三星断网冷启动后恢复网络，单次点按从 49.501 秒续播，121 首队列顺序保留。设备媒体音量为零，验收核对了音频流请求、Android 音轨启动和播放进度。2,383 项回归测试通过。
- On Samsung, one Play tap after reconnecting resumed at 49.501 seconds in the same process, with all 121 tracks in order. With device media volume at zero, validation used the stream request, Android AudioTrack state, and playback progress. All 2,383 regression tests passed.

## [0.8.15.1-preview.1] - 2026-12-27

Android 测试版 / Android preview · versionCode `225` · ARM64

- 适配 Resonus 0.8.15 及后续稳定性提交。改进局域网登录、连接恢复、账号切换和播放队列还原。
- Adapt Resonus 0.8.15 and subsequent fixes for LAN sign-in, reconnecting, profile changes and queue restoration.
- 歌单批量添加按每批 40 首提交。搜索时保留已选歌曲，已加载列表可在刷新或下一页请求失败时继续使用。
- Add tracks to playlists in batches of forty. Keep selections across search and retain loaded lists when refreshes or later pages fail.
- 下载过程中保留正在写入的专辑资料。本地曲库可识别文件标签变更，导出已转码的 MP3、AAC、Opus 下载时补回标签和封面。
- Keep album metadata while downloads are in progress, detect tag edits in local folders, and restore tags and artwork when exporting converted MP3, AAC and Opus downloads.
- 减少长播客目录写入的开销，并接入 Jellyfin 电台列表与播放。
- Reduce database work for long podcast feeds and add Jellyfin tuner station listing and playback.

## [0.8.14.1-preview.4] - 2026-12-27

Android 测试版 / Android preview · versionCode `224` · ARM64

### Changed

- 设置页统一为轻分组。设置首页支持页内搜索，播放器与歌词精简重复说明，开关和滑条统一跟随主题色。
- Use compact grouped settings with inline search, clearer player and lyric settings, and one accent color for switches and sliders.
- 自动主题色从正在播放的专辑封面选取主色，按深浅模式调整对比度。黑白或无封面时使用保存的备用色。
- Choose the automatic accent from the currently playing album cover and adapt it for light and dark themes. Monochrome or missing artwork uses the saved fallback.

### Fixed

- 合入已评审的 Resonus 0.8.12 和 0.8.14 修复，改善重启后的下载任务恢复、长队列拖动落点保存，以及离线歌单改动重连后同步。
- Integrate reviewed fixes from Resonus 0.8.12 and 0.8.14 for download recovery after restart, queue drop positions, and syncing offline playlist edits after reconnecting.

### Validation

- 三星覆盖安装并实测本版。红色封面切到蓝色封面时，新歌名首次出现在录屏画面时主题色已更新。切到黑白封面后，主题色回到备用色。2,363 项应用回归测试通过。
- Installed and tested this build on Samsung. The first captured frame with the new track title already showed the blue accent after switching from red artwork. Monochrome artwork restored the fallback color. All 2,363 app regression tests passed.

## [0.8.11.1-preview.7] - 2026-12-22

Android 测试版 / Android preview · versionCode `217` · ARM64

### Changed

- 年度听歌海报使用固定字号，预览和导出图版式一致。
- Keep text sizes fixed for the listening-year poster in preview and export.
- 混播和艺人电台优先选取匹配流派的候选曲目。候选不足时，每批最多用两首属于同艺人或相关艺人的无流派歌曲补位。
- Prioritize genre matches in mixes and artist radios. When a batch is short, use up to two untagged tracks from the seed artist or related artists.

### Validation

- 三星已覆盖安装本版，验证系统字号 180%、App 字号 130% 下的海报版式与 PNG 导出、混播候选不足时的补曲顺序，以及艺人电台在候选充足和不足时的曲序。2,322 项应用回归测试通过。
- Installed on Samsung and validated poster layout and PNG export at 180% system and 130% app text size, fallback order in a sparse mix, and artist radio track order with both sparse and sufficient pools. All 2,322 app regression tests passed.

## [0.8.11.1-preview.6] - 2026-12-21

Android 测试版 / Android preview · versionCode `216` · ARM64

- 松手后立即关闭播放队列时，已完成的拖动排序仍会保存。
- Save completed queue reorders when the queue is closed immediately after a drop.

## [0.8.11.1-preview.5] - 2026-12-21

Android 测试版 / Android preview · versionCode `215` · ARM64

- 离线专辑列表和搜索过滤还没有歌曲的记录。长队列的拖动落点在松手时确定。
- Filter albums without downloaded tracks from offline browsing and search. Preserve the selected queue position when dropping a dragged track.
- 改善 DLNA 曲末续播。Android Auto 在同一队列内切歌时只更新索引，新连接时同步完整队列。
- Improve DLNA playback at the end of a track. Send only the new queue index to Android Auto between tracks and send the full queue when a car connects.
- 新增歌曲图片分享、服务器账号维护、捷克语，以及专辑版本的显示位置设置。
- Add song image sharing, server account management, Czech, and a setting for where album versions appear.

## [0.8.11.1-preview.4] - 2026-12-16

Android 测试版 / Android preview · versionCode `214` · ARM64

- 改善长歌单和播放队列的边缘拖动滚动与落点。多选时操作栏占用迷你播放器的位置，给最后一行留出空间。
- Improve edge scrolling and drop positions in long playlists and queues. Put selection actions in the mini player's slot so the last row remains reachable.
- 本地扫描复用标签读取的文件句柄。经典播放器按手势和三键导航分别计算歌词卡、艺人卡的底部留白。
- Reuse file handles while scanning tags and adjust the classic player's card spacing for gesture and three-button navigation.
- 首次启动跟随手机语言。补齐部分译文并缩短底栏标签。均衡器渐入随实际音频输出启动。
- Follow the phone language on first launch, fill in translations, and shorten tab labels. Start the equalizer fade with audio output.

## [0.8.11.1-preview.3] - 2026-12-15

Android 测试版 / Android preview · versionCode `213` · ARM64

- 下载目录启动读取遇到临时错误时会重试，读取和诊断按账号隔离。本地文件夹扫描使用 Android 目录批量查询。
- Retry transient download-catalog reads per account and batch reads from Android local folders.
- 均衡器冷启动时平滑提升音量。收到可降低音量的音频焦点请求时继续播放，并在焦点恢复后还原音量。
- Ramp up audio on equalizer cold starts and lower the volume temporarily during duckable audio focus loss.
- 艺人完整歌曲列表支持仅看收藏；音乐库各分类可切换全部与收藏。首页可查看服务器连接状态并打开已下载歌曲。
- Filter an artist’s full song list to favorites, switch between all items and favorites by Library category, and open downloaded songs from the Home connection status.
- 新增罗马尼亚语，暂未翻译的界面文字继续显示英文。
- Add Romanian with English fallback for untranslated strings.

## [0.8.11.1-preview.2] - 2026-12-13

Android 测试版 / Android preview · versionCode `212` · ARM64

- 搜歌时显示收录曲目的歌单，点入后定位并高亮歌曲。歌单分组、隐藏和恢复设置按账号保存在本机。
- Show matching playlists in song searches and highlight the song when the playlist opens. Store playlist groups and visibility per profile on this device.
- 网络电台断流后限次重连，有广播曲目信息时保存历史并支持 CSV 导出。
- Retry interrupted live radio streams and export announced tracks to CSV.
- 音质徽标支持图标、文字与分档配色。可选全屏封面，以及随机时优先使用已保存的转场。
- Choose audio-quality badge styles, full-screen artwork, and whether shuffle follows saved transitions.
- 音乐搜索索引支持按专辑刷新。新增 OpenList 音乐源，可连接账号或用游客身份分页浏览、搜索索引和串流播放。
- Refresh the music search index by album. Connect to OpenList as a guest or with credentials to browse, index, search, and stream files.

## [0.8.11.1-preview.1] - 2026-12-12

Android 测试版 / Android preview · versionCode `211` · ARM64

- 本地曲库与服务器账号分别恢复上次选择，下载和缓存按账号隔离。
- Restore the selected local or server library after restarting, with account-scoped downloads and cached audio.
- 歌单建议曲目可在主播放器完整播放，保留之前的待播顺序。歌单和电台按艺人及流派筛选候选。
- Play suggested songs in the main player while keeping the existing upcoming order. Limit playlist and radio suggestions by artist and genre.
- 播放队列靠近队尾时按完整行对齐。从播放器打开队列时，导航栏玻璃不再遮住列表。
- Align the queue to a complete row near the end and hide the navigation glass while the queue covers the player.
- 改善经典播放器、歌词及专辑页的封面背景对比度。可调应用字号和列表密度。
- Improve artwork contrast on classic player, lyric and album screens. Add adjustable text size and list density.
- 网络地址行显示连接状态。曲库显示服务器提供的最近扫描时间。减少歌曲菜单重复跳转，均衡器关闭时禁用频段控件。
- Show connection status beside each active address and the last library scan when available. Remove redundant song-menu navigation and disable inactive equalizer controls.

## [0.8.10.1-preview.5] - 2026-12-11

Android 测试版 / Android preview · versionCode `210` · ARM64

- 播放器菜单可按媒体类型自定义。专辑页和搜索显示曲库提供的发行版本。
- Customize the player menu for each media type and show library-provided album editions in search and album details.
- 播客支持从节目简介补齐章节，并在 Android Auto 中播放智能列表。播客与有声书可分别记住倍速、开启人声增强和缩短静音停顿。
- Derive missing podcast chapters from show notes, browse smart lists on Android Auto, and remember speed, speech enhancement, and silence skipping per show or audiobook.
- 新增歌曲「不喜欢」。智能随机考虑近期的收听与跳过记录，播放时可选补齐缺失封面和提示检查歌词时间。
- Dislike songs, account for recent listening and skips in Smart shuffle, and optionally resolve missing artwork and flag mismatched lyric timings during playback.
- 本地音乐和已下载歌曲支持自定义双曲转场。播放器可显示实时音频频谱。
- Edit and audition transitions between local or downloaded tracks. The player can display a live audio spectrum.

## [0.8.10.1-preview.4] - 2026-12-11

Android 测试版 / Android preview · versionCode `209` · ARM64

- 增加原文与译文混在同一轨时的歌词配对，保留原文逐字时间。
- Pair original and translated lines in single-track lyrics and preserve word timings.
- 诊断页可开启帧率浮层。报告记录前台窗口帧时间和玻璃菜单动画阶段。
- Add an optional frame-rate overlay and report native window timings and glass menu milestones.
- 按实际数据变化更新离线收藏和歌单缓存。歌曲、流派和歌单增加当前歌曲定位，已播放队列可右滑重新排队。
- Update the offline library cache by data changes. Locate the current song in music lists and swipe previous queue entries to requeue them.
- 播客增加智能列表和整表播放。智能随机可以打散同一艺人或专辑的曲目。
- Add podcast smart lists with ordered playback and a Smart shuffle mode that spreads out artists and albums.

## [0.8.10.1-preview.3] - 2026-12-10

Android 预发布 / Android prerelease · versionCode `208` · ARM64

### Added

- 下载设置支持补齐和刷新离线封面。探索页可叠加「仅收藏」和「仅显示已下载内容」，切换筛选时保留搜索文字。
- Repair or refresh offline artwork in download settings. Combine favorites and downloaded filters in Explore while keeping the search text.
- 首页可开启艺人电台和「最近播放的歌曲」。播放统计新增本机年度回顾，可生成 PNG 海报。
- Home can show artist radios and recently played songs. Listening statistics can generate an on-device year in review and a PNG poster.
- 支持 OpenSubsonic API 密钥登录，以及在「关于」中查看已安装版本的更新说明。
- Sign in with an OpenSubsonic API key and see the installed version's release notes in About.

### Changed

- 播放器设置预览优先显示最近播放的歌曲与已缓存封面。长队列打开时定位到当前曲目，拖过列表边缘时继续滚动。
- Player settings prefer recent songs and cached artwork in previews. Long queues open at the current track and keep scrolling during an edge drag.

### Fixed

- 按同一账号的播客单集 ID 重新归类可确认的历史播放记录。年度音乐榜和艺人电台排除这些播客，原收听时长和次数计入播客统计。
- Match older listening records against episode IDs from the same profile. The corrected plays and listening time appear in podcast statistics and stay out of music rankings and artist radios.
- 修复 Android 均衡器冷启动的初始化时序、首页最近播放栏闪烁、离线专辑定位及 DLNA 不支持定位时的播放回退。
- Fix Android equalizer startup ordering, recent-song flicker, offline album lookup, and DLNA playback when a renderer rejects seeking.

### Validation

- 2,209 项自动化测试通过。三星用 206 验证了长队列边缘拖动，用 207 验证了筛选、预览、艺人电台、年度海报和均衡器启动顺序。208 的历史播客归类已通过 Android 模拟器覆盖升级对照。
- All 2,209 automated tests passed. Samsung checks used build 206 for long queue edge dragging and build 207 for filters, the player preview, artist radios, the year-in-review poster and equalizer startup ordering. Build 208's legacy podcast fix passed an in-place Android emulator upgrade from 207.
- 本包可覆盖安装同签名的预发布版，可从本页手动下载。 / Install this APK manually over a prerelease signed with the same key.

## [0.8.8.1-preview.26] - 2026-12-07

Android 测试版 / Android preview · versionCode `205` · ARM64

- 统一歌词选行计数和首页栏目的显示上限。新保存的混合队列保留来源及待播顺序。
- Correct lyric selection counts and Home shelf limits. Preserve mix provenance and upcoming order in newly saved queues.
- 文件夹按名称自然排序。热门歌曲的署名突出合作艺人，流派卡片文字可适配较长名称。
- Sort folders naturally, show guest credits on artist pages, and fit long genre labels.
- 播放队列支持左滑移除后撤销，改善长歌单在拖动接近屏幕边缘时的自动滚动。
- Swipe to remove upcoming or previously played tracks with Undo, and smooth edge autoscroll during reordering.
- 收藏专辑及播客增加「仅已下载」筛选。
- Filter favorite albums and podcasts by their offline downloads.

## [0.8.8.1-preview.25] - 2026-12-07

Android 测试版 / Android preview · versionCode `204` · ARM64

### Added

- 首页可展示已收藏播客的下一集和本机保存的播放队列，两个栏目均可调整顺序或隐藏。
- Home can show the next episodes of favorite podcasts and locally saved queues. Both shelves can be reordered or hidden.
- 播放器设置新增播放器、歌词和队列预览，歌词可选行分享纯文本。歌曲菜单加入歌单、下一首、队列和收藏快捷按钮。
- Preview player, lyrics and queue settings, share selected lyric lines as text, and use shortcuts for playlist, Play next, queue and favorites.
- 睡眠定时可按实际播完的歌曲数暂停。
- A sleep timer can pause after a chosen number of completed songs.

### Fixed

- 连续「下一首播放」按加入顺序排队，恢复播放遇到静默停滞时做一次受控重试。
- Preserve insertion order for Play next and retry a stalled local resume once.
- 已有歌单允许所有者姓名大小写不同。播客单集只跟踪自己的下载状态。服务端明确拒绝转码时，下载可回退到原文件。
- Match playlist owners case-insensitively, isolate each podcast row's download subscription, and retry with the original file when the server explicitly refuses transcoding.

## [0.8.8.1-preview.24] - 2026-11-19

Android 预发布 / Android prerelease · versionCode `203` · ARM64

### Added

- 加入仅保存在 App 内的批量元数据刮削、曲库选择，以及更多聆听工具。
- Add app-local batch metadata scraping, library selection and listening tools.

### Changed

- 更名为 RenaSongs，重组设置和播放统计页面，适配部分上游 0.8.8 改动。
- Rename the app to RenaSongs, reorganize settings and listening statistics, and selectively adapt upstream 0.8.8 changes.
- 菜单形变和拖选适配自 [expo-glass-custom-menu](https://github.com/rit3zh/expo-glass-custom-menu)，沿用 RenaSongs 的玻璃材质。
- Adapt native menu morphing and drag selection from [expo-glass-custom-menu](https://github.com/rit3zh/expo-glass-custom-menu) with RenaSongs glass materials.

### Fixed

- 歌单工具栏的整排图标在菜单收回时同步恢复并回弹。三星的排序、下载和更多菜单回归录像中未复现图标消失或收尾闪亮。
- Restore and rebound the playlist toolbar as a group on menu dismissal. Samsung recordings of Sort, Download and More showed no missing icons or bright flash at handoff.

### Validation

- 在同一台三星的 120Hz 模式下，预跑后的播放器菜单展开和收回中，接近 8.33ms 的呈现间隔分别占 80.1% 和 97.8%；原 Demo 分别为 96.4% 和 96.9%。播放器展开头 400ms 仍有掉帧。复测没有确认收益的实验路径默认关闭。
- On the same Samsung in 120 Hz mode, 80.1% of warm player-menu opening intervals and 97.8% of closing intervals were near 8.33 ms. The original demo measured 96.4% and 96.9% in its own menu workload. The first 400 ms of opening can still stutter. Experimental paths that did not show repeatable gains are disabled by default.
- 使用既有 RenaSongs 包名和签名，已在三星覆盖安装。请从本页手动下载 APK。/ Signed for in-place updates to an existing RenaSongs installation and installed on Samsung. Download the APK manually from this page.

## [0.8.8.1-preview.8] - 2026-11-18

### Fixed

- 修复菜单恢复原分辨率时，取样、布局与逆缩放分开生效导致的背景短暂放大，以及原生布局缓存可能造成的持续玻璃偏移。
- 原生视图保持物理尺寸与恒定缩放；分辨率、密度、取样、模糊与合成缩放使用同一份 Compose epoch。
- 初次进入菜单及真实视口变化时直接建立绘制视口，避免相同父布局规格跳过必要的子视图布局。

### English

- Keep native menu view geometry at identity and commit raster density, sampling, layout and composition scale as one immutable Compose epoch.
- Establish the physical drawing viewport directly when its geometry changes, avoiding cached parent layouts that could retain stale native bounds.

## [0.8.8.1-preview.7] - 2026-11-18

### Fixed

- 菜单动画的主玻璃与透明度合成使用固定容量的临时绘制层，稳定展开后恢复完整分辨率；保持背景取样的屏幕坐标及现有玻璃参数。
- 正文透明度在 Portal 小图层中合成，避免 Android 为整张正文再次建立完整尺寸的透明图层。
- 补偿临时缩放的像素舍入与模糊半径，避免背景原点漂移；关闭结束时跳过不可见的全分辨率恢复。

### English

- Bound menu-only material raster work during animation and move group opacity into the bounded drawing layers; restore original resolution after expansion settles.
- Preserve physical sampling coordinates, Gaussian blur scale and resting optical settings, with checkerboard coverage for placement rounding and start/end transitions.

This is a locally verified candidate APK. Physical frame-time and interaction
acceptance are deferred until the user's next Samsung test.

## [0.8.8.1-preview.6] - 2026-11-18

### Fixed

- 移除原生菜单中被外层轮廓裁掉的阴影绘制，减少动画中无效的大尺寸滤镜图层。
- 同一段菜单动效使用固定的前景滤镜容量，避免随每帧尺寸变化反复分配纹理；保留屏幕坐标映射和稳定态清晰度。
- 主玻璃的圆角、高光和折射边缘跟随同一份动画轮廓变化，完成后保留原来的圆角与折射参数。
- 普通弹窗在同一次原生状态提交中提供展开参数，由原生实际布局检查决定起步；自然高度选择框仍等待内容测量。

### English

- Remove menu-only shadow work that is discarded by the outer morph clip, and stabilize transient foreground filter allocations for each presentation.
- Drive menu material corners, lens and highlight from the current native morph radius while preserving the resting optical profile.
- Avoid a redundant JavaScript readiness round trip for ordinary popups while retaining native layout guards and explicitly deferred content measurement.

## [0.8.8.1-preview.5] - 2026-11-18

### Fixed

- 可信的单层玻璃弹窗直接记录 Activity 与遮罩，避免离屏 GPU 捕获阻塞；复杂叠层继续采用原有安全路径。
- 临时滤镜按实际面板裁剪并限制纹理像素，合并等效高斯模糊；稳定态仍以完整分辨率绘制。
- 弹簧按实际经过时间推进，减少掉帧时的慢动作感；设置和安全的本地选项即时应用，退出动画独立清理窗口。

### English

- Add an acyclic recorded source for trusted single-card windows and bound transient portal work; retain the guarded image-capture fallback for stacked/unknown windows.
- Keep animation time tied to elapsed wall time and apply safe selections immediately while retaining the popup through its exit.

## [0.8.8.1-preview.4] - 2026-11-18

### Fixed

- 普通按钮不再被额外画成玻璃圆块；补齐上游材质淡出、原控件显隐与复原，避免文字已经消失但圆影仍停留。
- 使用原项目默认的触发控件轨迹、固定采样步长、系统动效倍率及正文 RenderNode 折射／连续模糊；保持展开完成后的玻璃配置。
- 减少平移动画中的材质子树测量，并标记弹窗采样造成的跨窗口重绘，避免底层页面将采样恢复误判为新内容而重复捕获。

### English

- Match upstream nonglass-trigger opacity, trigger-origin motion, fixed field grid and duration scale; add the upstream foreground portal rendering phases.
- Restore the original trigger safely, reduce translation remeasurement, and prevent foreign capture staging from feeding redundant backdrop captures.

## [0.8.8.1-preview.3] - 2026-11-18

### Changed

- 应用名称改为 RenaSongs，使用用户选定的酒红／米白 R 音符图标；关于、更新地址、中英介绍与 GitHub 仓库名称同步更换。保持现有包名、签名、深链接和媒体目录，支持保留数据的覆盖更新。

### Fixed

- 菜单形变时不再缩放、拖动已采样的整张背景；玻璃材质在实际屏幕位置按物理尺寸绘制，捕获范围固定，轮廓与内容独立运动，避免背景像贴在面板里一起拉伸。

### English

- Rename the app and repository to RenaSongs with the approved artwork, preserving existing application identities and installed data.
- Keep menu backdrop pixels aligned to the screen throughout the morph, without scaling the sampled image or changing the saved optical settings. Local Android test build, no new Release.

## [0.8.8.1-preview.2] - 2026-11-18

### Added

- 移植 expo-glass-custom-menu 原生弹簧、形变和液态轮廓，将歌曲／专辑／艺人菜单、分享、输出设备、设置选择器、编辑及确认窗口统一接入从触发位置展开和收回的动效。
- 面板实际完成布局后才开始运动；退出完成后移除窗口并执行选项，防止快速重复点击、重开窗口时误执行旧操作。
- 保留当前页面布局、播放器／底栏动效与已保存的玻璃材质参数；不增加逐帧 JavaScript 通知或逐帧页面截图。

### English

- Port the pinned expo-glass-custom-menu spring and field implementation into the existing Android glass module, using native frame callbacks and separate material/content tracks.
- Share retained popup lifetimes and one-shot trigger geometry across functional menus, settings selectors and dialogs, with a Reanimated fallback on older native builds and other platforms.
- Local Samsung preview; no GitHub publication or release. Scope and validation: [menu morph integration](./docs/MENU-MORPH-181.md).

## [0.8.8.1-preview.1] - 2026-11-17

### Added

- 收藏播客在启动／回到前台时低频检查新集，按账号去重，保留已有流式首屏、订阅、播放进度与下载管理。
- 本机音乐增加目录封面与艺人图、文件夹浏览、目录内 M3U／M3U8 歌单发现、增量扫描和扫描信息；不修改 Navidrome 的离线下载目录。
- Jukebox 把一段后续队列交给服务器自行续播，减少锁屏后对手机 JavaScript 计时器的依赖。

### Fixed

- 返回之前的播放队列或加载失败回滚时，一并恢复电台／混播与随机状态。
- 离线流派查询返回有效空结果，避免无连接时仍请求服务器。
- 删除下载在操作结束后反馈结果，区分没有可删除的下载与已处理的内容。

### English

- Selectively adapt upstream player snapshots, daily favorite-podcast refresh, offline genre guards and download-removal feedback.
- Add the standalone local-music refresh/folder-artwork/M3U bundle and bounded server-driven Jukebox continuation, preserving the current Glass layouts and saved tuning.
- Local preview only; physical Samsung and Jukebox-receiver verification are pending. See `docs/UPSTREAM-ADAPTATION-20261117.md` for scope and validation.

## [0.8.7.1-preview.6] - 2026-11-09

### Added

- 艺人页「热门歌曲」使用与「常听歌曲」一致的圆角背景面板与行间分隔，适配两种界面风格和深浅模式。
- 艺人页新增「所有歌曲」七首预览和完整列表入口；预览按专辑曲序读取足够的歌曲后停止，不为展示七首而下载整个艺人曲库。
- 完整艺人歌曲列表增加播放次数、实际添加日期、发行日期、时长、名称等双向排序，保存每位艺人的排序选择；缺失日期不以访问时间或文件修改时间代替。

### English

- Match the artist's popular tracks to the existing frequently played panel, and add a seven-song library preview with a full-list link.
- Add persisted, bidirectional artist song sorting while keeping the full list virtualized and preview loading bounded.

## [0.8.7.1-preview.5] - 2026-11-09

### Added

- 播客节目页采用现有 Primuse 专辑页的封面布局、取色、柔和背景、整页显隐和圆角单集面板，主操作改为播放／继续收听与订阅。
- 增加未播、听到一半、已下载及分季筛选；播客库增加跨节目的继续收听、最新未播和下载列表，分页读取。
- 增加单集详情、富文本笔记与可点击时间点；支持订阅源提供的内嵌章节、按需 JSON 章节及文字稿链接。
- 增加 OPML 文件预览、去重导入、逐项进度、停止／失败重试及订阅导出。
- 增加单集下一集播放／加入队列、确认后批量标已播、每节目片头／片尾跳过和连续播放设置。已保存的音乐播放器布局、玻璃参数及离线下载保留。

### Fixed

- 播客已播批量更新在一个事务中完成，取消或切换账号时回滚；返回同一账号不会恢复过期播放回调。
- 节目偏好保存、账号切换和删除按持久化顺序处理，避免未完成写入覆盖新选择或恢复已删除的偏好。

### English

- Restyle podcast shows using the existing Primuse album cover, palette, backdrop and unified scene, with podcast-specific subscription, resume and episode panels.
- Add progress and season filters, paged cross-show listening lists, episode notes with seekable timestamps, publisher-provided chapters and transcript links, OPML exchange and per-show playback options.
- Keep the existing audio/download engines, music layouts and saved glass tuning. This is a local preview; no GitHub push or Release was requested.

## [0.8.7.1-preview.4] - 2026-11-09

### Added

- 播客新增 Primuse 风格的「发现」页：热门榜、19 类分类、地区切换、名称搜索及 Apple 播客分享链接查找。先预览节目，再明确订阅；沿用已有单集播放和下载。

### Fixed

- 播客 RSS 原生读取超时或封面下载停滞时会及时结束等待，封面缓存失败不阻止打开节目。
- 歌词全文索引数据库关闭时保留 SQLite 自有语句的生命周期，修复首次打开歌词来源可能出现的原生崩溃。
- 歌词预览保存按钮在浅色模式下显示主题色背景；专辑年份筛选显示明确的选中状态，推荐卡片沿用专辑封面圆角。

### English

- Add Primuse-inspired podcast discovery: ranked charts, 19 categories, region selection, search and Apple Podcasts show links, with preview before explicit subscription. Existing episode playback and downloads are reused.
- Respect SQLite FTS5 statement ownership on close and keep the lyric-selection action readable in light mode; clarify year-filter selection and album-shaped recommendation artwork.
- Includes all eight tools from preview.3. Existing player layouts and saved glass parameters remain. This local preview has not been published to GitHub or Releases.

## [0.8.7.1-preview.3] - 2026-11-09

### Added

- 设置搜索支持中英与常用拼音、最近访问、实际选项定位；专辑新增年代／年份浏览。
- 首页新增每日精选、旧曲重温、近期发行卡片，按日缓存并支持换一批；随机播放支持常听／少听歌曲及艺人偏好。
- 逐曲歌词候选预览与来源选择，保留文件／服务器自带译文和罗马音；全文检索本机已缓存歌词。
- 长音频逐曲位置记忆、回退继续播放与备注书签，按账号／本地来源保存。

### English

- Search actual settings in Chinese, English or common pinyin and navigate to matching controls; browse albums by decade/year.
- Add daily cached recommendation cards and weighted music shuffle preferences.
- Preview/select lyric sources, show supplied translations/romanization and search cached lyric text.
- Opt in to per-track long-audio progress, rewound Continue and note bookmarks.
- Existing page/player layouts and saved glass parameters are retained. See the [preview guide](./docs/PRIMUSE-FEATURES-PREVIEW-149.md).

## [0.8.7.1-preview.2] - 2026-11-09

### Added

- 探索「已下载」改为歌曲、专辑、艺人和歌单的本机筛选，完整下载的歌单增加下载标记。
- 设置 → 外观新增「音乐库分类」，可以排序和隐藏分类；专辑浏览增加「专辑艺人」排序。
- 播客可以按新旧或标题排序，并按显示顺序播放；下载整档节目先确认实际缺失集数及已知总时长。

### Fixed

- 修复逐字歌词在同一英文单词内部换行，以及取消 Mini Player 上拉后可能留下透明触摸遮挡的问题。
- 播放速度随当前账号／本地模式的队列保存，恢复期间的新手动速度不被旧磁盘结果覆盖；保持现有音调校正。
- 下载诊断记录安全的失败分类和格式信息，暂停及取消不误报，避免报告包含服务器链接或凭据。
- DLNA 补齐刚加载歌曲的重复播放保护、更多曲终判定和对应诊断。
- 修复玻璃弹窗关闭按钮把点击事件误当作完成回调时可能出现的崩溃；补齐播客下载操作的简体中文及仅翻译更新时的构建刷新。

### English

- Expand Downloaded to a local filter across songs, albums, artists and playlists; mark fully downloaded playlists.
- Reorder/hide library categories, sort albums by album artist, and sort podcast episodes with matching playback order.
- Confirm a whole-show podcast download with missing-episode counts and known duration.
- Preserve playback speed with the saved queue, guarded by profile identity; guard cancelled player reveals, keep timed syllables of one word together, and add credential-safe download failure diagnostics.
- Improve DLNA repeat-play and end detection. Existing page layouts, glass parameters and artwork palette remain.
- Guard shared glass-card close callbacks against native press events, translate podcast download actions, and refresh bundled dictionaries for translation-only builds.

## [0.8.7.1-preview.1] - 2026-11-03

### Added

- 探索新增「已下载」专辑筛选；在线也可浏览本机离线专辑，沿用当前封面、列表／网格与滚动联动。
- 播客节目／单集收藏、收听进度、断点续播、已播标记、手动下载及逐节目「下载新单集」。播客下载接入现有统一队列、1–20 并发、进度、暂停／继续／取消和后台工作保护。
- 有声书书架、按账号保存的章节位置与可跨章节回退的「继续播放」，设置中提供保存开关、回退时间和清除进度。

### Changed

- 歌单排序使用独立覆盖层，落下后自动串行保存最新顺序；普通 FlashList 和详情背景保持挂载，保留原布局与玻璃参数。
- 音乐库刷新失败保留已有内容；补齐离线可用性、下载标识、艺人长按菜单、过滤与返回搜索，创建歌单后直接打开。
- 设置页根据实际底栏／Mini Player 和安全区动态预留底部空间。

### Fixed

- 本地播放次数按账号隔离，安全继承旧记录并保留恢复副本；记录有界，延迟保存与失败重试不再覆盖更新的计数。
- 歌单编辑重新核对权限、完整序列、重复歌曲和账号；离线排序保留未下载条目，延迟删除与撤销不覆盖新账号或后续编辑。
- 成组适配 DLNA 投放状态与切曲修复；播放器恢复队列和下载目录读取增加归属／代际校验，拒绝旧异步结果。

### Notes

- 本地 ARM64 测试包，Android `versionCode 147`。保留 Glass 包名、签名、现有布局、AMLL 播放器及玻璃参数；不表示完整合并上游 0.8.7。
- 播客自动下载仅针对启用后发现的新单集，每批最多 3 集。启动、回到前台或刷新节目时检查，不是 App 被终止后的持续 RSS 轮询；手动离线和下载全暂停仍有效。
- 本轮未发布 GitHub Release；设备验收结果另行记录，不以自动检查代替三星／真实投放设备验证。来源与完整范围见[适配说明](./docs/UPSTREAM-0.8.7-ADAPTATION-20261103.md)。

### English

- Adds downloaded-album browsing, podcast favorites/resume/downloads/new-episode automation through the existing managed queue, and a profile-owned audiobook shelf/resume workflow.
- Adapts playlist drag auto-save without replacing the normal FlashList, improves library refresh/offline behavior and dynamic settings padding, and retains all current page styles and glass profiles.
- Fixes profile-owned play counts, stale queue/catalog results, playlist mutation safeguards and DLNA queue progression. Local ARM64 preview, code `147`; not a complete upstream merge. No GitHub publication or device acceptance is implied. See the adaptation notes for sources and limits.

## [0.8.5.2-preview.14] - 2026-11-02

### Added

- 可独立选择的 Primuse 专辑／歌单页：居中封面、专辑取色、柔和静态背景、重排的标题和艺人信息，以及半透明歌曲底板；原布局可随时切回。
- 艺人和专辑页的「常听歌曲」，最多显示 5 首有真实个人播放记录的歌曲；不以热门或随机歌曲填充空历史。
- Primuse 来源及完整 MIT 许可证说明。

### Changed

- 汇总 `136–145` 的歌单 1200px 取图与旧缓存升级、批量任务启动修复、歌词缓存并行处理、外部服务有限退避及失败项补跑修复。
- 详情页封面、模糊背景、标题与内容协调显隐；缓存重验时保留已显示画面，高清换源时保留页头尺寸以避免永久等待；搜索展开后的模糊区域向上延伸，调整推荐区可读性。
- 保留播放器布局、Mini Player／底栏交互、已保存的玻璃参数、登录与离线资料；这是选择性适配，不是上游完整合并。

### Fixed

- 移除碟片标题附近额外的硬边横线；Primuse 歌曲底板跨碟片时不再增加重复分隔。
- 保留正常歌曲行分隔、碟片标题、列表回收、搜索、选择和播放回调。

### Notes

- ARM64 预发布，Android `versionCode 146`；使用现有 Glass 包名和签名，可覆盖更新。正式更新渠道仍为 `0.8.5.1`。
- 已有三星证据覆盖 `142` 的专辑进出／常听区及 `145` 的 ASMR 页面、搜索和推荐区。`146` 仅完成安装与版本确认，横线修复尚未实机视觉复核。
- 自动检查和详细限制见[本版说明](./docs/RELEASE-0.8.5.2-preview.14.md)。预览不保证持续 120 fps、全页面无闪烁或长期内存恒定；外部歌词服务仍可能失败，原失败项保留为可重试。

### English

- Adds independently selectable Primuse album/playlist pages with centered artwork, album colors, a soft static background, revised metadata and translucent track panels. Previous layouts remain available. Artist and album pages show up to five personally played tracks, never global-popularity or random substitutes.
- Collects codes `136–145`: HD playlist artwork/cache upgrades, bulk-cache startup fixes, parallel lyric processing, bounded external-service backoff and failed-item recovery. Coordinates detail appearance, HD replacement and search-background gradients while preserving the player, dock, glass profiles and offline data. This is a selective adaptation, not a full upstream merge.
- Removes redundant disc-group lines while preserving normal row dividers and list behavior. ARM64 prerelease, code `146`, using the existing Glass package/signature; stable update checks remain on `0.8.5.1`.
- Samsung evidence covers code `142` album transitions/frequently played songs and code `145` ASMR/search/recommendations. Code `146` was installed and version-verified only; its line fix still needs a device visual check. See the [release notes](./docs/RELEASE-0.8.5.2-preview.14.md) for checks and limits. No sustained 120 fps, universally flash-free navigation or constant long-session memory is claimed.

## [0.8.5.2-preview.8] - 2026-11-02

### Fixed

- NAS 歌词读取加入两请求配额，实际发出后才开始有限的 30 秒等待；普通交互请求仍为 15 秒。
- 批量失败保留安全的错误分类诊断，帮助区分主服务器读取与外部歌词回退；不记录凭据、歌词正文、错误消息或原始堆栈。

### Notes

- 本地 ARM64 测试版，Android `versionCode 140`；包含 preview.7 的外部服务退避和纯音乐识别修复。未发布 Release。

## [0.8.5.2-preview.7] - 2026-11-02

### Fixed

- 外部歌词请求按 LRCLIB 当前要求独立串行、节流，并对临时过载和限流遵守 `Retry-After` 做有限重试；网络排队和退避不再占用请求自身的超时预算。
- 精确匹配确认纯音乐后直接保留无歌词结果，不再额外搜索而误记失败；超长录音不向接口发送超出范围的时长参数。
- 服务器无词时，先核对该曲已下载的旁档或内嵌歌词，再查询外部来源，避免忽略手机已有的歌词副本。
- 保留 NAS 歌词并行、逐词时间信息和原有缓存，失败项通过原队列补跑。

### Notes

- 本地 ARM64 测试版，Android `versionCode 139`；未发布 Release。

## [0.8.5.2-preview.6] - 2026-11-02

### Fixed

- 批量歌词缓存使用最多 3 个并行请求，慢查询不再挡住其余歌词；封面仍逐项处理，共享网络配额保留。
- 去除批量歌词路径的重复缓存读取和完整歌词写入；保留逐词时间轴、原任务断点及来源设置。
- 暂停、网络变化或连续失败停止时，关闭未完成请求的缓存写入资格，未完成项目留待继续。
- 主服务器已确认无词后，外部歌词回退失败按单项失败保留，不再错误停止整个健康服务器的缓存队列；主服务器和写盘连续失败保护保留。

### Notes

- 本地 ARM64 测试版，Android `versionCode 138`；包含 preview.4/5 修复。未发布 Release。

## [0.8.5.2-preview.5] - 2026-11-01

### Fixed

- 批量封面与歌词任务启动、继续时实时核验网络，避免陈旧的断网或蜂窝网络状态阻止已恢复的连接；仍保留离线模式和仅 Wi-Fi 限制。
- 无法启动任务时显示明确原因，准备期间显示加载反馈；保留现有缓存文件及继续任务的原检查点。

### Notes

- 本地 ARM64 测试版，Android `versionCode 137`；包含 preview.4 的歌单高清取图与旧缓存升级。三星已验证离线点击反馈、原检查点续跑及后台进度推进；任务仍运行，个别失败独立保留。未发布 Release。

## [0.8.5.2-preview.4] - 2026-11-01

### Fixed

- 歌单详情、编辑预览及放大查看使用 1200px 封面，在线时不再将旧的低清本地图当作高清图。
- 正常载入歌单时自动升级旧封面缓存；新图使用独立文件路径，成功保存后切换，失败及离线时保留旧图。

### Notes

- 本地 ARM64 测试版，Android `versionCode 136`；沿用现有 Glass 包名和签名。三星已验收 16 张旧 600px 缓存自动升级为实际 1200px，离线冷启动及放大查看通过，原登录和离线文件清单保留。未发布 Release。

## [0.8.5.1] - 2026-11-01

### Changed

- 限制较旧页面的图片、遮罩与原生句柄保留；页面数据、滚动与选择状态继续保留，当前／前一内容页及播放器、歌词下层继续显示。

- 将此前 preview.6 的可切换 Apple Music／Spotify 界面、艺人式专辑／歌单页、下载管理、音乐工具及选择性上游 0.8.5 适配纳入正式渠道。
- 艺人封面按参考画面约以内容 0.4 倍的速度移动；完整照片、静态模糊场和共同遮罩移至列表外的持久层。使用艺人页布局的专辑／歌单同步采用。
- 大名字与官方名字图按实测底边平滑交接顶栏标题；保留现有播放器布局、保存的玻璃参数与离线文件。

### Fixed

- 修正原先叠加反向补偿导致照片上移过快、固定边界裁掉渐变延伸及回收 Header 后背景提前消失的问题。
- 调整 Worklets 依赖函数的初始化顺序，避免进入艺人页时出现 `undefined is not a function`，并补充真实生产转换回归。
- Android MaskedView 脱离窗口时释放大尺寸遮罩位图，重新连接时重建；遮罩元素移除时也清理旧位图，减少导航保留页面时的无效资源持有。

### Notes

- ARM64 正式版，Android `versionCode 132`；使用现有 Glass 包名与签名，可覆盖安装保留资料。
- 从已发布 `.preview.6` 单独移植艺人上滑修复与原生遮罩生命周期补丁；React Native Screen Transitions／Gorhom Bottom Sheet 的本地实验不在本版范围内。
- 1005 项测试、类型及翻译检查、原生构建与签名核验通过。三星 12 对艺人／专辑跳转的 Bitmap 分配保持约340MiB，跨三页返回滚动位置一致；726帧记录多数呈现间隔接近120Hz。深历史的总内存仍增长，返回首页可释放大量视图；不声称长期内存恒定或持续120fps，详见[本版说明](./docs/RELEASE-0.8.5.1.md)。

### English

- Bounds retained-page image, mask and native-handle ownership while preserving page/scroll/selection state and the current/previous content and modal underlays.

- Promotes preview.6's selectable Apple Music/Spotify layouts, artist-style album/playlist pages, download management, music tools and reviewed upstream 0.8.5 adaptations to the stable channel.
- Artist photos now move at the reference-derived 0.4× content ratio. The full photo, static blur field and common mask persist outside recycled headers; title/wordmark handoff follows measured bounds.
- Corrects worklet initialization order and releases native Android mask bitmaps on view detachment, rebuilding on return. Player layout, stored glass profiles and downloaded files are retained.
- Stable ARM64 release, version code 132, using the existing Glass package/signature. RN Screen Transitions and Gorhom's local experiment are excluded. All 1005 tests, type and translation checks pass; the APK is built and package/source-verified. Samsung checks cover 12 artist/album pairs, stable bitmap allocation, exact retired-page scroll restoration and a 726-frame capture with mostly near-120Hz presentation intervals. Total memory still grows with deep route history; root return frees substantial resources. Sustained physical 120fps and long-session memory stability are not established.

## [0.8.5.1-preview.6] - 2026-11-01

### Added

- 专辑与歌单新增艺人页式满幅封面、局部取色和滚动顶栏；外观设置可立即切回 Volta／Minidisc 专辑或紧凑歌单布局。
- 手动／封面自动主题色、紧凑首页和统一设置行高。
- 歌词校时与 PNG 歌词海报、M3U／M3U8／JSON 歌单交换、真实听歌统计与年度回顾、规则智能歌单、只读重复／多版本检查。
- 默认关闭的本地首尾静音分析与跳过；兼容三星 ALAC/M4A 的有限片段识别和定位。
- 中英 README 增加近期真实 App 界面截图与功能入口介绍。

### Changed

- 选择性适配已审查的上游 0.8.5 播放加载优先级、网络错误本地化、搜索网格、歌单成员管理和外部媒体切歌指令；不是上游全部变更的整体合并。
- 艺人页优先使用目标尺寸图片与缓存，减少低清缩略图再替换高清的跳变；继承官方名字图、下载管理和批量封面／歌词缓存。
- 保留目前播放器布局、LNPopup 风格展开／收合、底栏交互、保存的玻璃参数和离线文件。

### Fixed

- 详情页局部取色下的文字、歌曲行、流派和版权信息对比；共享页头保留艺人跳转及封面查看。
- 歌单布局回切与主题变化保留列表、滚动宿主、重复条目身份及选择；顶栏同源副本在搜索收合时保持挂载。
- 已适配的上游请求与播放修正、专辑队列播放／暂停归属，以及三星静音分析兼容问题。

### Notes

- ARM64 测试预发布，Android `versionCode 128`；包名 `com.zskruc.resonus.glasspreview`、签名与现有 Samsung Glass 安装一致，可覆盖更新。请勿卸载以免丢失资料。
- 当前源码 980 项测试、类型与翻译检查通过。三星已验证艺人式歌单／专辑页、滚动顶栏、搜索、艺人跳转、封面查看及旧布局回切；此前工具及 ALAC/M4A 验证见对应预览文档。短时检查不代表持续 120 fps 或长期稳定性承诺。
- 统计从启用后真实播放开始；首尾静音仅分析本地／已下载音频。音频未完成下载队列仍为会话级，已有完整下载保留。
- 本版未包含 React Native Screen Transitions 或 Gorhom Bottom Sheet；这两项将在独立本地实验版验证。

### English

- Adds reversible artist-style album/playlist heroes, artwork-based local colors, compact Home, manual/artwork accents, lyric timing and PNG posters, playlist exchange, listening statistics, smart playlists, duplicate inspection and opt-in local silence trimming.
- Selectively adapts reviewed upstream 0.8.5 playback/network/search/membership/media-command changes; this is not a full upstream merge. Artist image loading is refined. Existing player layout, dock/glass profiles and downloaded music remain.
- All 980 tests, type and translation checks pass. Samsung checks cover the new headers, scrolling, search, artist links, artwork viewer and layout rollback. This ARM64 prerelease uses code 128 and the existing package/signature. Short tests do not establish sustained 120 fps or long-session stability.
- Statistics start with real playback after enabling; silence analysis requires local/downloaded audio. Unfinished audio queues remain session-only. The new Screen Transitions / Gorhom motion experiment is excluded from this release.

## [0.8.4.1-amll.38] - 2026-10-31

### Added

- 可切换的 Apple Music／Spotify 界面风格，Apple Music 风格参考 Volta；专辑页另可选择 Volta／Minidisc。
- 经官方来源及同图核验的艺人名字图；不可用时回退普通名字。
- 设置 → 下载与离线新增封面／歌词批量缓存，支持分项扫描、进度、暂停、继续及失败重试。
- 独立音频下载管理，显示总队列、总进度及逐曲进度，提供全部开始／暂停／取消和 1–20 首并发选择。

### Changed

- 重新整理艺人页取色、照片向下延伸、渐变模糊与滚动顶栏；Volta 专辑操作排为同一行。
- 选择性适配上游 #304、#302、#301、#299，补充预热与播放请求的并发归属保护，以及播放器收藏按钮长按加入歌单。
- 保留现有播放器布局、LNPopup 风格展开／收合、玻璃配置及已下载音乐。

### Fixed

- 底栏与 Mini Player 在后台返回后重新同步现有展开／折叠状态，丢弃旧窗口与旧手势的迟到更新。
- 修复艺人艺术字与普通名字叠加、首帧尺寸不稳定，以及 Android 照片按钮焦点高亮形成整块暗边的问题。
- 修复空队列离线恢复后，首次主动添加的下载误继承暂停状态；已有手动暂停任务仍需主动继续。
- 下载取消与重新添加之间等待旧文件写入结束，防止旧任务删除新任务的文件。

### Notes

- ARM64 测试预发布：`0.8.4.1-amll.38` / Android `121`，与现有 Samsung Glass 安装使用相同包名和签名。
- 已实测艺人页、照片查看、Volta 操作布局、展开／折叠底栏后台返回，以及真实下载进度、暂停、继续和中途取消。未自动启动整库缓存；本记录不代表持续 120 fps 验收。
- 同步发布前，最终源码的 813 项应用测试及 canonical ID 检查全部通过；类型检查、原生构建及相关静态检查已通过。
- 音频下载队列暂存于本次 App 会话，重启后未完成任务需重新添加；已完成音频保留。封面／歌词批量任务另有持久检查点。
- 构建、自动检查与实机证据范围见 [预览记录](./docs/PREVIEW-35-36-CACHE-AND-DOWNLOADS.md)，第三方来源与许可见 [声明](./THIRD_PARTY_NOTICES.md)。

### English

- Adds optional Volta-inspired Apple Music browsing alongside Spotify style, selectable Volta/Minidisc album pages, verified official artist wordmarks, bulk artwork/lyrics caching and a real download manager with overall/per-song progress and 1–20 concurrent downloads.
- Refines artist colors, photo extension and header transitions, aligns Volta actions, and adapts upstream #304/#302/#301/#299 with extra playback/warming ownership guards. Existing player layout, LNPopup-style presentation, glass profiles and offline files are retained.
- Fixes dock restoration, duplicate/unstable artist names, Android photo focus dimming, stale idle download pause state and cancellation/file-cleanup races.
- This ARM64 prerelease uses Android code 121 and the existing Glass signing key. Device checks cover artist/album UI, expanded/compact background restoration and real transfers with pause/resume/cancel. Bulk library caching was not started; sustained 120 fps is not claimed. Unfinished audio queues are session-only; completed audio and separate bulk-cache checkpoints persist.
- All 813 app tests and canonical ID checks passed on the final source before publication, alongside prior type checks, the native build and scoped static checks.

## [0.8.4] - 2026-10-26

### Added

- 通过本仓库 GitHub Releases 提供 Resonus Glass 的 ARM64 APK 下载。

### Changed

- 设置 → 关于显示 Glass 版本 0.8.4；版本号跟随已审查的上游基线，保留独立的 Glass 修订规则。
- 关于页的 GitHub、检查更新和更新内容统一指向 zskruc/resonus-glass；更新提示读取本仓库的 Release 说明和 APK。
- 隐藏关于页中的“支持 Resonus”和 Discord 入口；保留源码许可证及上游贡献者署名。
- 保留现有玻璃外观、保存的材质参数、mini player 与底栏折叠交互。本版本选择性移植修复，不包含上游 0.8.4 的全部新功能。

### Fixed

- 合入选定的后台恢复、转码播放进度、歌词时间排序、搜索容错、服务器响应超时及媒体封面地址隐私修复。
- 更新已有 Glass 安装后，原版仓库的检查记录不再延迟首次检查本仓库更新。

## [Unreleased]

### Fixed

- Albums and playlists fade their colour in instead of flashing grey first.
- Screens no longer wait behind slow similar-song, top-song and artist-info requests, or behind the Android Auto library filling in.
- A shelf with a title in Japanese, Chinese or with an emoji is no longer taller than the rest.

## [0.8.1] - 2026-10-04

### Added

- The player's ⋯ menu always opens the queue, and devices and speed when their buttons are hidden (#248).
- An optional Queue button at the top of Home, off by default.
- An empty queue offers to bring over the server's saved queue.

### Fixed

- Local M4A and FLAC files show their titles, artists, albums and covers (#249).
- Casting to a TV moves on to the next song on time with the screen off (#246).
- On phones that freeze apps in the background, the player no longer shows the old song for seconds on return (#192).
- Offline, a song whose cover is not downloaded no longer breaks the lock screen and the car.
- Playlists open without waiting behind the suggested tracks of the last one, on servers slow to find similar songs.

## [0.7.14] - 2026-10-03

### Added

- The update prompt sums up what the new version brings.

### Changed

- The player shows only the Devices and Queue buttons by default.

### Fixed

- Starting an album no longer refetches the whole Android Auto library.
- The diagnostics report no longer counts frames while the app is in the background.
- Home redraws its album cards less often.
- Genre cards load their covers with one request each, even with several libraries.
- Long queues redraw fewer rows when the song changes.
- With several libraries on Navidrome, album lists load in one request instead of one per library.
- Lyrics redraw only when the line or the word changes.

## [0.7.13] - 2026-10-02

### Added

- Settings > About > Share diagnostic report, for bug reports.
- The diagnostics report counts late frames per screen and row redraws.
- Remixers show up as artists, with their remixes under Appears on (#215).

### Changed

- Settings drop descriptions that only repeated the option.
- Settings > Appearance shows the chosen theme mode.
- The app always reopens where you left it; the Keep where you were switch is gone (#225).

### Fixed

- Fragmented M4As no longer stop after two seconds (#242).
- Offline, songs not on the phone are greyed out again.
- Offline changes no longer go to another profile's account.
- Offline listens are no longer scrobbled twice.
- One profile's albums and playlists no longer leak into another's offline library.
- Skipping while casting no longer leaves the speaker on the previous song.
- Casting retries a track the TV refuses while another is playing (#246).

## [0.7.12] - 2026-10-01

### Added

- Brazilian Portuguese, thanks to @vicsantus (#240).
- Settings > Home chips has a switch on top that turns every chip on or off at once.
- Settings > About can export your settings to a file and import them on another phone or someone else's, without accounts or passwords (#243).

### Changed

- The chips and the quick grid on Home start turned off on a new install; existing setups keep theirs.
- The greeting and buttons at the top of Home scroll away with the rest instead of staying pinned.
- The buttons under the player controls are spread across the width by default on a new install.
- The Ukrainian translation is complete again, thanks to @albedych (#245).

### Fixed

- Opening Search no longer makes the page jump down a moment after it appears.
- A cover opened full screen is now shown with square corners, whatever the cover corners setting (#241).
- Dragging the seek bar in a fragmented M4A, such as the ones many downloaders save from streaming services, no longer starts the song over (#242).
- Home no longer offers the song paused on this same phone as playing on Resonus.
- "Don't remind me" on the battery optimization warning now keeps it from coming back on the next launch (#238).

## [0.7.11] - 2026-09-27

### Added

- Settings > Theme lets you make an accent color of your own, next to the palette, with a color picker and a hex code.
- A scheduled theme in Settings > Theme, light from one hour and dark from another.
- Settings > Player lets you choose the size and alignment of the lyrics.
- The names under the navigation bar icons can be hidden.
- The mini player can show next, previous and next, or no button beside play instead of the heart, and its progress bar can be hidden.
- Tapping the time at the right of the seek bar switches between the song's length and the time left.
- Settings > Appearance lets you make the corners of every cover in the app square, rounded or more rounded.
- Podcasts: search for a show or paste its feed, and its episodes play from Explore, a Home chip and a Recent episodes row on Home, with no server needed (#239).
- Gapless playback on iOS (#237).

### Changed

- Settings drop the descriptions under options whose name already says what they do.
- The light theme is no longer experimental.
- The player buttons no longer take the hue of the background shade.
- The dark theme is called just Dark, without (default).
- The rows of each settings section sit in one card, under smaller headings.
- The colour at the top of an album or playlist fades into the page more smoothly.
- The blur behind the navigation bar and the one behind the mini player are now two separate switches, the second in Settings > Player next to Colored mini player.
- Settings > Appearance groups Explore sections and Folder browsing under Explore, and Quality & playback puts Keep screen on and the battery warning under System.
- The times under the progress bar are lighter and easier to read over the cover (#237).
- On iOS the keyboard, alerts and system sheets follow the app's theme instead of the phone's (#237).
- More of the app is translated to Italian (#237).

### Removed

- The Typewriter font. A profile that had it goes back to the default one.
- Resonus links, for now: sharing them from the ⋯ of an album, artist or playlist, and opening them.

### Fixed

- Pulling the player up from the mini player no longer shows its title, controls and cover jumping into place.
- On iOS, seeking in FLAC, MP3 and other non-M4A files lands where you asked, and the animated cover's blurred backdrop no longer smears at the edges nor stutters on the lock screen (#237).
- In the light theme, the Android navigation bar buttons are dark instead of white on white.
- In the light theme, the fade under an artist photo and under the animated cover no longer passes through a grey band.

## [0.7.10] - 2026-09-26

### Added

- Settings > Player > Bottom row can spread the buttons under the player controls across the width with equal gaps, instead of grouping them in the middle.
- Sign out in Settings is now Change profile, since the password is kept and the next screen is the list of saved profiles.

### Fixed

- Going back from an album, a playlist, Favorites or an artist fades straight into the screen before instead of flashing an empty page first; the bar at the top of those screens is a solid colour again rather than blurred.
- The player opens in one piece, with its cover already in place, instead of the cover and the stars arriving a moment after the rest, and the controls no longer shift when the next song has no album or no audio details (#155).
- Pulling down for the search box in a playlist, an album or Favorites no longer leaves a grey strip at the top of the screen.
- The play icon sits in the middle of its button instead of a little to the right.

## [0.7.9] - 2026-09-25

### Added

- Settings > Theme > Pure black puts the dark appearance on a true black background, for OLED screens.
- A gray accent colour, after the rest in Settings > Theme.
- Settings > Theme > Background picks the shade of the greys in the dark and light appearances: blue, the new default, the neutral grey from before, purple, green, warm, teal, rose or olive.
- The navigation bar, the mini player and the bar at the top of albums, playlists and artists blur what scrolls under them, with a hairline marking where the navigation bar starts, on iOS and on Android 12 or newer, and Settings > Appearance > Blur behind the bars turns it off.
- Swiping the mini player up brings the player up with your finger, and letting go early sends it back down.
- Settings can be a tab in the navigation bar, turned on in Settings > Appearance > Navigation bar.
- Home shows what is playing in your other apps and devices on the same account, like Feishin on the computer, or paused or left there, with a button to carry on here from where it was, on Navidrome and other OpenSubsonic servers. Settings > Appearance turns it off.
- On Android, a heart on the notification, the lock screen and Android Auto adds the song playing to your favorites or takes it out.
- On Android 13 or newer, Resonus shows up in the system's per-app language settings, and a language chosen there or in the app is the same everywhere.
- On Android, a Now playing widget for the home screen in two sizes, a strip and a square with the cover filling it, both with previous, play and next buttons, a Resonus tile in Quick Settings to play and pause, and Shuffle favorites, Continue listening and Search on a long press of the app icon.
- Share Resonus link, in the ⋯ menu of albums, artists and public playlists, sends a resonus:// link that opens it in the Resonus of someone with an account on the same server, asking which profile to use when more than one fits; pasting the link into Search opens it too (#176).
- Settings > Downloads > Song cache keeps a copy of the songs you stream, up to a size you choose, so they play again without using data or a connection, and the next song in the queue is fetched ahead so it plays from the phone; Cached songs lists them and deletes them one by one or all at once (#180).
- Transcode lossless files only, in Settings > Quality & playback and in Settings > Downloads, streams or downloads MP3, AAC, Opus and other lossy files as they are and only transcodes files like FLAC (#216).

### Changed

- New icons throughout the app, from Phosphor.
- Text is lighter throughout the app, with only action buttons left semibold, and the dark theme sits on greys with a touch of blue instead of neutral ones.
- Album and playlist headers carry more of the cover's colour, further down the page, and the player lets more of it through behind the controls.
- The navigation bar stays on every screen by default; Settings > Appearance > Always show the navigation bar turns it back to the tabs only.
- The chips at the top of Home scroll away with the page instead of staying on screen.
- The mini player floats as a card, with rounder corners, a soft shadow and a little air above the navigation bar.
- The quick access tiles at the top of Home have rounder corners, with the cover flush against them.
- Settings cards have rounder corners, and the lines between their rows are finer and start where the text does.
- The account at the top of Settings is a card, with offline mode as a switch and signing out as a row in it, instead of the two black buttons at the bottom, and the category names are lighter.
- Search boxes are fully rounded throughout the app, like the one for adding songs to a playlist.
- Home shows its name next to the buttons at the top, like Explore and Your library, and the greeting starts off.
- Search opens on your recent searches instead of the genres, which stay in Explore, and says what it searches when there are none yet.
- The row under the player controls has lyrics, playback speed and a sleep timer that shows the minutes left, next to devices and the queue, and Settings > Player > Bottom row turns each one on or off and puts them in any order.
- The play button and the progress bar take the hue of the background shade chosen in Settings > Theme, and on the light theme the controls are a deep tone of it instead of black.

### Fixed

- Resonus uses less data and battery on Android: the song lists for Android Auto are only fetched on phones that have been connected to a car, and a signal change on mobile data no longer makes the app check the server again (#221).
- A car connected by Bluetooth gets each song's cover along with its title, instead of only for the first song (#139).
- A long title on the queue screen, like the German one, no longer runs under the buttons next to it (#232).
- On iOS the lock screen and the Dynamic Island show the song's length and progress while the server transcodes it, instead of --:--.
- A suggested track previewed in a playlist stops when you leave the playlist, put the app in the background or play something else, instead of playing on with no way to stop it (#234).

## [0.7.8] - 2026-09-23

### Added

- Your library can show Favorites and your playlists again when no chip is pressed, instead of everything mixed together, with Settings > Appearance > Start on your playlists (#217).
- Lyrics timed word by word light up each word as it is sung, from TTML or enhanced LRC files on Navidrome 0.63 or newer, on Jellyfin, or next to your own music, and downloads keep them for offline (#165).
- An album shows its description under its name, as a playlist already did, taken from the overview on Jellyfin or from the comment tag the album's files share, and the switch for it is now Settings > Appearance > Song lists > Show description (#223).
- Diagnostics counts every request made to the server, says how the time since it started measuring splits between the screen being on and the app being away, and how much of that time away the app was actually being run (#221).
- Settings > Appearance > Keep where you were leaves the app on the screen you left when you come back to it, instead of going to the tab it opens on; it starts off, which is what it has always done (#225).
- Swedish, thanks to @NickWick13 (#228).
- A playlist ends with a few suggested songs picked from the ones already in it, each with a preview you can listen to before adding it and a Refresh button for others, from @Anakin-bb8 (#227).
- Settings > Appearance > Font can load a .ttf or .otf file of your own, from @Anakin-bb8 (#227).
- Home has a Random songs section, off to begin with, under Settings > Appearance > Home sections (#227).

### Changed

- You can pin up to 50 items instead of 25 (#217).
- A long playlist or album description is cut to two lines with a Show more under it, instead of filling the whole header (#223).
- The Artists, Albums and Songs lists remember the order you picked instead of going back to Recently played every time you open them (#226).
- Most played songs on Home is a list of songs three to a column instead of a row of covers (#227).
- Lyric lines already sung stay lit instead of fading back out (#227).
- The name of an album or playlist sits centred in the bar that appears when you scroll down it (#227).
- The progress bar of the mini player is a little thicker and rounded (#227).

### Fixed

- Deleting a playlist or a radio station, or taking an album out of your favourites with its heart, no longer leaves a hidden pin that still counts toward the limit (#217).
- Previous goes to the track before in the album or playlist that is playing, and only back to what you played before it once you reach the first track (#219).
- On a UPnP or Sonos speaker the volume starts from the speaker's own level and follows changes made on it, instead of jumping near full at the first press (#218).
- Offline, a track with its own embedded cover shows it in the album, the queue and the player instead of the album's, also for albums downloaded before 0.7.7 (#214).
- On Navidrome 0.64 or newer, albums, artists and playlists with no artwork show Resonus' own placeholder instead of Navidrome's, and are no longer asked for it.
- A Sonos queue that failed to load part way is sent again in full the next time, instead of being taken as already there (#220).
- Casting to a UPnP or Sonos speaker goes back to the phone, paused where it was, when the phone moves to mobile data or loses the network, but not when only the internet drops (#220).
- A playlist you have never played no longer rises to the top of the home grid for having been created or edited recently on the server (#222).
- Songs play and covers show again on Jellyfin 12, where browsing worked but nothing would play (#229).
- A failed Jellyfin sign-in explains why in the app's language instead of always in Spanish.
- On iOS the fonts in Settings > Appearance > Font apply, and Share, Go to artist, Go to album and Song information in the menus open (#227).

## [0.7.7] - 2026-09-13

### Added

- Chips under the search box narrow the results to songs, artists, albums, playlists or radio. They show up as soon as you type, and pressing the one already lit gives you everything back.
- An animated cover can fill the player behind the controls, with a still copy of it beside the title, instead of playing inside the square; it starts off, under Settings > Player > Cover art, and comes from @Anakin-bb8 (#190).
- Ukrainian is complete again, thanks to @albedych (#191).
- The sections of Explore can be shown or hidden as well as reordered, from Settings > Appearance > Explore sections. The last one on stays on: Explore is the only way into the whole of a library, so a tab with no chips would be a catalogue with no way in.
- A playlist can be a favourite, with the heart its albums and artists already have. It needs Navidrome 0.64 or newer, which is where playlist favourites start existing, and the heart simply isn't there on a server that has no way to remember it.
- Polish, a complete translation, thanks to @pegaz19803-spec (#200). It also made the Language screen's own three lines translatable, which they were not in any language: they were English sitting in the code.
- Navidrome 0.64 gives every song, album and playlist a new id, and the music already on the phone is filed under the old ones. Resonus now notices a server that has renumbered and rewrites the downloads, the offline library, the queue, the pins and the listens still waiting to be sent, so nothing has to be downloaded again. It only acts on proof: the server has to answer to the new id and refuse the old one, since a song that was simply deleted looks the same from outside. A server that has not migrated is left alone.

### Changed

- Home opens with every section on. Five of them used to start off to keep it short, which mostly kept them secret: a section nobody has seen is one nobody knows to look for in the settings. Turn off what you do not want from Settings > Appearance > Home sections. Anyone who has already set these keeps what they chose.
- "Your library" opens on everything you have, playlists, favourite albums and favourite artists in one list saying which is which, and the chips narrow it from there instead of being the only way to see any of it.
- The chip you press in "Your library" is now the only one left in the row, behind an X that gives the whole library back, and Playlists brings Yours and Public with it, each when it has something to leave out; picking one of those leaves the two words sitting together as one answer.
- The search box of Explore is now behind the same magnifier "Your library" has, at the top right, where it becomes the X that puts the box away; Back closes it too, and a section opens on its list rather than on a box you were not looking for.

### Fixed

- "On cover tap" keeps what you picked. "Go to album", "Play or pause" and "Add to favorites" were thrown away when the app reopened and came back as "Open lyrics screen"; the same went for the double tap, which came back off unless it was set to play/pause or favorites. Reported by BrawlReturns.
- An animated cover no longer stutters in the player: only the copy you are looking at plays, and the blurred background behind it holds still.
- The popular songs on an artist's page are that artist's, where two of them share a name. They were asked for by name alone, so whichever one the server happened to reach first answered for both.
- "Start mix" works with repeat turned on. It used to answer that it could not find anything to mix with the song, whichever song it was, and nothing had been looked for: the queue never runs out with repeat on, so the search that fills a mix was skipped before it began. Starting a mix now also turns repeat off, the way it already turned shuffle off (#197).
- A downloaded track with a sleeve of its own shows it offline, instead of the record's. Its picture was never saved, so offline had nothing to show but the album's; downloading now brings it along, and a track without one still gets the album's as before. Albums already on the phone keep the album cover until they are downloaded again (#214).
- The colour an artist's page is tinted with comes from their photo and not from the grey square standing in for it while the server is still looking the photo up, which it could keep doing for as long as the picture stayed in the cache.

## [0.7.6] - 2026-08-26

### Added

- The row playing in a list shows a set of bars that move while it plays and settle when you pause it.
- One tap and two on the player's artwork now offer the same actions, the album among them, so play or pause on one and the lyrics on the other is a choice you can make either way round.
- Holding a playlist on the Home shelf opens the same menu the library gives it (#182).
- The tabs at the bottom can be reordered, and all but Home hidden, from Settings > Appearance > Navigation bar.
- A fourth tab, Explore, holds everything the server has: all albums, all artists, all songs, the genres, the radio stations and the folders, each with its own search and orders.
- Italian is complete again, and Explicit, Clean and Lyrics read as Italian instead of English, thanks to @Anakin-bb8 (#189).
- On iOS the app wears an icon of its own, also from @Anakin-bb8 (#189).
- Playlists are the first section of Explore, with their own search, order and rows-or-cards button, so the server's public ones are reachable from the tab that holds its catalogue.
- The icons at the top of Home can be reordered, and all but the gear hidden, from Settings > Appearance > Home buttons. There is a new one among them, a search button that opens the box with the cursor already in it; it starts off, since searching already has a tab of its own.

### Removed

- The setting that picked which actions a song's ⋯ menu shows: every action is back in it, and each one is still only there when it applies.
- The avatar on Home, and the setting that showed it: it was never a button, and the account is one tap away behind the gear beside it.

### Changed

- Song, album and artist rows dim under the finger, late enough that scrolling past one never lights it up.
- Corners are rounder throughout, sheets and panels most of all. Covers keep the corner they had: letting it grow with the artwork ate into the picture on the big ones.
- Every sheet rises with the same rounded top; half of them used to be less rounded than the other half.
- The library tab is now called "Your library", at the bottom of the screen and at the top of the tab itself.
- The row of chips on Home is now called "Home chips" and not "Explore chips", which named the Explore tab it has nothing to do with; the order you put them in survives the rename.
- "Pick up the queue from other players" starts on, so a queue left on another device is taken as well as sent; it was only ever sent before (#188).
- Albums and artists start as rows rather than as a grid, in Explore and anywhere else they are browsed, and the view button still switches them.
- "Your library" is the last tab at the bottom rather than the third, behind Explore, and it can still be dragged anywhere from Settings > Appearance > Navigation bar.
- Browsing all albums, all artists and all songs picks its order from a menu that says which one is on, instead of a scrolling row of pills, and the albums and the songs gained play and shuffle beside it.
- A genre card now says how many albums it holds and fans out the covers of its first two, in Search and in the genres screen alike.
- The album and year line in the player scrolls when it does not fit, so a long album name no longer keeps the year off the screen (#183).
- Folders moved out of Your library and into the new Explore tab, which is where the rest of the server's own catalogue now lives.
- Settings > Appearance > "Open the app on" can pick the new tab.

### Fixed

- "Add to queue" puts what you add at the end of the queue, where "Play next" already put things right after the current song (#184).
- The queue's headings say where each stretch of it came from, instead of leaving songs you added under the name of a record none of them are on (#184).
- The dropdowns in Settings open flush against their row again, instead of a status bar's height below it.
- Opening Your library for the first time no longer draws it under the status bar for an instant before dropping it into place.
- "New releases" shows the newest records instead of a slice of the alphabet: the list goes by the day each record came out, and by when it reached the server for those tagged with a year and nothing more.
- Offline mode no longer looks for a new version of Resonus by itself, since asking GitHub is still using the network somebody said not to use (#179).
- The queue Resonus saves on the server no longer overwrites a newer one another player left there, and a queue that has only been restored, never played, is not sent at all (#188).

## [0.7.5] - 2026-08-24

### Added

- The local profile can read from more than one folder, added and removed in Settings > Local music, and adding one reads the tags of the new folder only instead of the whole library again (#158).
- Home can show a "New releases" shelf, off by default in Settings > Home sections, with the albums ordered by the year they came out rather than by when the server got hold of them (#173).
- The theme can follow the phone's own light or dark setting, from Settings > Appearance > Theme, and changes with it while the app is open (#173).
- The accent colour is now remembered per appearance: the swatches set the colour of the theme you are in, and switching between dark and light brings back the one chosen there (#173).
- The queue another player left on the server can be brought over from the ⋯ of the queue screen, and taken on its own with the new switch in Settings > Playback: with it on, opening the app with nothing playing picks up that queue when it is the newer of the two.
- Tapping the player's artwork twice can play, pause or favourite the song, from a new setting in Settings > Player that starts off (#156).
- An album, a playlist or the favourites can be played next from their ⋯ menu, instead of only going to the end of the queue.

### Fixed

- The server's Now Playing panel follows the song instead of sitting at 0:00: the position was only reported when something changed, so a track nobody touched stayed at the second it started on.
- Dragging the progress bar now moves the time under it, so the number says where you are about to land instead of where the song still is.
- On iOS the buttons to skip to the next and the previous song work from the lock screen, the Dynamic Island, Bluetooth and the car, where they were greyed out, thanks to @Anakin-bb8.
- On iOS the accent colour reads the whole cover instead of a sample of it and takes the colour the cover is made of, so a green sleeve no longer comes out grey, thanks to @Anakin-bb8.
- The sleep timer's "When the song ends" no longer leaves the player describing one song while holding another: the track it stops on is the one that plays when you press play again (#177).

### Changed

- The local profile no longer keeps its library in memory: it asks its catalog for the rows a screen is about to draw, the way a server's downloads already did, so opening the app and moving around it stop costing what the whole library costs.
- The local profile no longer stops at five thousand songs per folder: what is left is a guard against a scan pointed at a whole card, far above any music library, and a scan that ever reaches it says so in Diagnostics instead of quietly leaving the rest out.
- Folders are followed ten levels deep instead of six, so a library filed under more folders than usual is read whole.

## [0.7.5-beta.1] - 2026-08-22

### Added

- The player can show a card with the artist's photo and biography below the controls, off by default in Settings > Player, thanks to @Anakin-bb8.
- Italian is much more complete: over 140 strings that were missing or read unnaturally, thanks to @Anakin-bb8.
- A selection of songs can be exported to a folder, or have its downloads deleted, from the ⋯ of the selection bar (#164).

### Changed

- The selection bar keeps two buttons and a ⋯ that opens the rest, so favouriting and unfavouriting several songs at once are finally somewhere you would look for them, instead of hidden in the "Add to a playlist" sheet (#164).
- Headings and screen titles are lighter: Android draws Roboto's 800 as a real ExtraBold, which closes the letters up, so they sit at 600 instead.
- The genre grid on Search no longer carries a "Browse all" heading above it.
- Expo SDK 57 and React Native 0.86 underneath, with media3 unchanged at 1.9.0.

### Fixed

- Casting to an ordinary UPnP renderer no longer stops after a few tracks with the screen locked: the queue and the move to the next track now live in the native module, which keeps running while Android suspends the app's JavaScript, and the next track is handed to the renderer in advance where it supports it.
- Listens saved while offline reach the server on reconnect: the upload read the outbox as it was before the file on disk was opened, so a queue restored on a cold start went up empty.
- ALAC files play on devices whose own decoder cannot handle them, several Samsung phones among them, through a bundled decoder that only steps in when the system refuses the format (#134).
- Casting to Sonos survives editing the queue: moving the song that is playing, or any row around it, is now mirrored on the speaker instead of leaving the connection unable to play, pause or seek for the rest of the session.
- Sonos turns off shuffle in one piece: the whole queue goes back to album order, not just the part after the song playing.
- Skipping to another song already in the Sonos queue is immediate, because the queue is no longer torn down and sent again song by song.
- Crossfade set in Resonus is passed on to Sonos, both on connecting and when the setting is changed while casting.
- The last song in the queue no longer sits under the navigation bar: the screen clears whatever height that bar actually has instead of guessing a fixed gap, which fell short with three-button navigation.

## [0.7.4] - 2026-08-19

### Added

- **Editing the whole queue:** the song playing and the ones behind it are dragged and removed like any other row, so a queue can be trimmed into shape without jumping elsewhere first (#157).
- **Favorites from the add-to-playlist sheet:** picking songs and choosing to add them offers Favorites above the playlists, and the row is gone when they are all favorites already.
- **Sorting a discography:** the full lists an artist's shelves open into have a sort button beside the view one, with year or name in either direction, and the choice is remembered.

### Changed

- **Cold start:** the saved track goes into the player as the app opens again, so Play answers the first press; what waits is the handful of requests behind it, which is what the opening was actually spending its second on.

### Fixed

- **The player assembling itself on open:** it remembers what it measured last time, so the artwork is there with everything else instead of turning up a fifth of a second later (#155).
- **Headers that stuttered while music played:** the artist photo, the album cover fading out and the bar coming in follow the scroll from the native side now, so they no longer wait behind whatever the app is doing twice a second (#154).
- **A song that will not play:** the player now hears the failure instead of sitting on it, so a stream cut off by a bad connection or a download that is no longer readable is answered with the other copy of the song, then with a second go, and only then with a message.
- **A stream that stops arriving:** fifteen seconds of a song that is not coming in, with the album downloaded on the phone, and the file takes over from where it stopped.
- **Downloads that are not there:** one whose file has gone stops being offered by the catalog the moment the player finds out, instead of being promised by its badge for good.
- **Artists offline:** their picture is downloaded along with their music and what kind of record each release is no longer gets lost on the way into the catalog, so the artist page is the same one after closing the app.
- **The artist's two names:** an artist opened by the id the other mode uses — a recent search made online, a downloaded album offline — lands on their page instead of on an empty one.

## [0.7.3] - 2026-08-17

### Added

- **Light theme:** experimental, in Settings › Appearance › Theme, with dark still the default.

### Changed

- **Local profile:** it no longer wears a phone icon in Home's header.
- **All releases in the artist menu:** it is offered whatever their records are tagged as.

### Fixed

- **Bold text:** Android's setting no longer cuts words off, at the price of the app's text no longer following it.
- **Player navigation:** the app no longer freezes after opening an artist or an album from the full player and then tapping the mini player.
- **Deleted playlists:** one removed on the server stops showing in Home's quick grid and in the car's Recents (#152).
- **Update checks:** "Check for updates automatically" asks again at most every six hours, instead of once per app process.
- **Tapping a search result:** it opens with one tap while the keyboard is up, in Search and in the lists with a filter box.
- **Cold start:** the app opens without waiting on the server.
- **Restored track:** it goes back into the player once the app is up, at the position it was left at.
- **Large libraries:** the download catalog is read in pages, so opening with tens of thousands of songs is no longer one long freeze.
- **Seeking from the car:** it no longer kills the sound a few seconds later, which was the app giving up the audio focus every time the player stopped to buffer.
- **Dragging the car's progress bar:** it no longer springs back to where the song was before.
- **Saved queue:** press play and it starts where it was left, instead of from the beginning.

## [0.7.2] - 2026-08-15

### Added

- Playback speed, from half to double, and the song keeps its pitch (#151). Its button sits under the player controls and starts off, in Settings › Player.
- The chips on Home can go without their icons and be their name alone, in Settings › Explore chips.

### Fixed

- The app no longer freezes on the way back out of album → artist → album → the same artist. Going to a screen already open stopped moving it up the history, which is what left the screen painted but dead to the touch.

## [0.7.1] - 2026-08-15

### Added

- Casting the music on the phone. The local profile could not cast at all; it serves its own files now, seeking included.
- The cover of a local album reaches the speaker's screen.
- The sleep timer follows the music onto a Sonos speaker, and repeat travels in both directions. Thanks to @garrit-schroeder (#149).
- The E next to a title, for anything tagged with a parental advisory. Turns off in Settings › Appearance › Song lists.
- An artist's ⋯ menu offers All releases, the discography as one list again.
- A FAQ, reachable from Settings › About.

### Changed

- The icons in the ⋯ menus are all outlined. The heart still fills when the song is a favourite.
- The local profile stops offering what it can never use: streaming quality, autoplay, downloads, export, rating, mixes, the Genres and Radio chips, and folder browsing.
- Favorites opens on Recently added, which is what that order is.
- The orders that are the server's idea of recently played say so.
- The devices button is never disabled. Downloads cast from the phone now.
- An artist whose records are all of one kind gets that kind as the heading.

### Fixed

- Albums in Android Auto opened onto nothing. Plugging in a car now fetches what the tree is missing, and starred albums are fetched first.
- Songs on the phone whose cover every other player finds and Resonus did not. The tag reader was too strict for what real files contain. Reported by @kshbeat28-ui (#141).
- A queue cast to Sonos and then changed drifted away from the app's. Thanks to @garrit-schroeder (#149).
- Jellyfin was told it was talking to version 1.0 of something on a device called Android. Thanks to @garrit-schroeder (#150).
- Two quick taps on the bar at the bottom opened two players. Opening something already open brings it forward.
- The Home grid mixed the profiles, and leaving one through the login screen carried its recents into the next.
- One downloaded song in the queue was enough to leave a Sonos playing none of it.
- A file on the phone was announced to the renderer as MP3 whatever it really was.
- Going offline while casting left the cast on with no way to end it.
- The Playlists source of the quick grid was greyed out as though there were none without a server.
- Favorites in the local profile came back alphabetical instead of by when each one was marked.

## [0.7.0] - 2026-08-13

What to try first is the car. Android Auto was taken apart and rebuilt from the
root down: three tabs instead of two, covers instead of lists of words, and
every row that leads somewhere carrying an icon. Home is a shuffle button that
plays on the tap and two shelves of records underneath. Recents is what you
listened to last, whatever kind of thing it was. What needs a real car to
confirm is the pausing and the resuming, so try those before anything else.

Sonos works too, and it never had. The reason was not a bug so much as a wrong
assumption: a speaker that is not the coordinator of its group refuses to be
told what to play, and Resonus was telling whichever one you tapped. The whole
UPnP layer was rebuilt around that — finding devices, talking to them and
reading a Sonos system's own idea of which rooms are grouped with which — by
@garrit-schroeder, who also brought Jellyfin's session reporting. Rooms can now
be joined to what is playing and taken out again from the output sheet itself.

Playlists and starred albums were reaching the car empty. A library kept
offline has every cover stored as a local file, and those cannot be read from
outside the app, so each one travels inside the item that carries it; twenty
of them at full size is more than a single transaction can hold, and the
system drops the whole answer rather than part of it. They go at tile size
now, within a budget, so a long list arrives even if the last covers in it do
not.

Pausing from the car stopped nothing but the screen. The pause is what waits
on the end of the volume fade, and a fade is a timer, and timers stop running
once the phone puts the app to sleep in your pocket. So the head unit said
paused while the speakers kept going, and pressing play afterwards started the
song at volume zero, with the progress bar moving and nothing coming out.

Two more things had been quietly broken. Scanning the whole phone in the local
profile found nothing at all, on every phone, since the move to Expo SDK 56:
the media library kept the old function names as stubs that warn and then
throw, so nothing stopped compiling and the scan simply came back empty.
Changing the cover of a playlist or a radio station failed the same way, from
the same kind of change — the multipart upload was built with React Native's
own file part, which the new networking layer does not accept, and the failure
looked exactly like the server being unreachable.

Resonus also tells you when there is a new version, and installs it for you.
The artist screen holds every song by an artist in one list. And a discography
sorts into every kind of record MusicBrainz defines rather than six, with empty
shelves never drawn, so an artist with one demo and one remix album gets those
two rows and no others.

### Added

- Android Auto: a Home tab that starts music without choosing anything, a
  Recents tab of what was played last, and a Library of playlists and starred
  albums as grids of covers.
- Shuffle and repeat on the car's playback screen, lit to match what the
  player is actually doing.
- Casting to Sonos, and grouping: a room can be added to whatever is playing or
  taken out of the group, from the output sheet (#121).
- Jellyfin reports what is playing to the server, so Resonus shows up in its
  dashboard, and plays are counted against the app's own listen threshold.
- Resonus checks for new versions and installs them from inside the app. The
  prompt links to what changed. Under Settings › About, and it can be turned
  off.
- Every song by an artist in one list, and their records split into shelves:
  albums, EPs and singles, and every other release type MusicBrainz defines —
  soundtracks, remixes, DJ-mixes, mixtapes, demos, broadcasts, spoken word,
  interviews, audiobooks, audio dramas and field recordings.
- Rate an artist from its ⋯ menu, and reach the artist from an album's.
- Keep playback paused when skipping tracks, off by default, in Settings ›
  Player.
- Order the albums of a genre the way playlists are ordered, direction and
  all, on Navidrome and on Jellyfin. Most played is among the options here and
  in Albums, Songs and Artists.
- Home shelves say Show all and land on the list they came from. Most played
  songs and Random artists lead somewhere too, and holding a song opens its
  menu.
- Diagnostics says how the cover of what is playing was arrived at, and what
  the player was doing while the app was minimized.
- Russian, German and Catalan are complete for this release.

### Changed

- The car's browse tree is three tabs rather than a menu of four words, and
  what a driver taps is covers rather than the names of folders.
- Playlists and starred albums are ordered by what was played last, and the
  songs fetched ahead of time follow that same order.
- Playing something from the car is written down as recently played, which it
  never was, so it shows up in Recents, in the Library's order and in the
  phone's grid.
- The output picker looks like the rest of the app: outputs are a list with the
  one playing marked, and the search line only claims to be searching while it
  is.
- A playlist's sort says Default and Recently added, which is what those two
  orders are called everywhere else. Default is honest about smart playlists
  too, where the order is the server's and not yours.
- Restoring the default settings is drawn in red, like the other actions that
  cannot be taken back.
- The update prompt hands the version number over bare, so a language can put
  its own word for "version" in front of it.

### Fixed

- Playlists, starred albums and search results opened onto nothing in the car
  when the covers were stored offline (#140).
- Pausing from the car left the speakers playing, and resuming from it played
  silently with the progress bar moving (#140).
- Every track reached the car, the watch and the Bluetooth stack under the
  same empty name, so a head unit that decides whether to fetch the cover
  again by that name never fetched a second one (#139).
- Warming the next track hung up at four seconds, which on some servers
  undid the warm entirely and left the track to be fetched from scratch
  (#137).
- Scanning the whole phone in the local profile found no music at all, on any
  phone, since 0.6.5.
- The cover of a playlist or a radio station could not be changed, on any
  server.
- The heart and the ⋯ menu disappeared from the player, and stayed gone until
  the queue was replaced.
- The blurred background jumped back to the cover you started from when
  skipping through a queue, and the player could show the cover of the track
  that had just finished after a spell away from the app.
- The server's own speakers had no row in the output sheet, so jukebox mode
  could not be reached.
- A renderer that rejects FLAC gets offered MP3 instead of being given up on
  (#70).
- A tag read that came back short left the cover out of a scanned file.
- Reading whether a Jellyfin server is there is one request again, not two.
- One untagged record no longer undoes the whole split of an artist's
  releases.
- The multi-select bar and the toast sit above the mini player instead of
  under it, and the bar no longer hangs in the air when nothing is playing.
- The play button follows the chosen accent again, and so does the select-all
  tick on a genre.
- The search box gives up focus when you leave the tab, and pressing Search
  while already there puts the cursor back in it.
- Most played agrees with what it is counting.

## [0.6.5] - 2026-08-10

Underneath everything else, this release moves the whole app onto Expo SDK 56
and React Native 0.85. Everything native was rebuilt on top of that, including
the five modules Resonus has of its own and the patched audio engine.

The rest is mostly what the app was telling the notification, the lock screen
and the car, which for a while was nothing at all whenever the player decided
something by itself. A track the server transcodes sat at 0:00 for its whole
length, a repeat or a gapless jump left the progress bar at the end of the
song, and the cover could be the one from the track that had just finished.
Android Auto can be searched now, and Shuffle went back to meaning shuffle.

### Added

- Search in Android Auto, including "play <something>" by voice, answered
  natively from the browse tree so it works with the screen off and with no
  connection. Reported by @dayofr (#103).
- Playlists in the car's Library, with the songs inside each one, so they can
  be browsed and not only played whole.
- A Home shelf for the songs played most, as songs rather than as the records
  they came from. Off until you turn it on, in Settings › Home sections. Asked
  for by a user.
- Seeking from the notification, the car and the lock screen on a stream the
  server transcodes on the fly. Such a stream has no seek table, so those
  controls drew a bar nobody could drag; the app gets there by asking the
  server for the stream starting at that second.
- Genres can be saved, ordered and counted. A genre page says how many albums
  and songs it holds, has the same actions row as an album or a playlist, and
  can be downloaded whole after counting what it really weighs.
- Ordering a genre's songs and albums, where the server can do it, which today
  means Navidrome through its own API. Elsewhere the control is simply absent:
  an order that only sorts the page you happen to have loaded is not one.
- A "While minimized" section in Diagnostics, measuring the player's own
  heartbeat and how stale it was the moment you came back. Needs "Measure
  performance" turned on.
- A switch under Diagnostics for the repair that follows a server renumbering
  its ids (Navidrome 0.64). Off until it has met a server that really migrated.

### Changed

- Expo SDK 56, React Native 0.85, React 19.2.3, and media3 1.9.0 underneath
  the audio.
- Shuffle on an album, playlist, artist or from a long press deals the queue
  instead of turning on shuffle mode, which is remembered between sessions and
  left the next thing you played shuffled too. The mode stays in the player.
- The lyrics card under the player controls starts off. It shows up when you
  turn it on.
- The warning about adding songs already in a playlist says the numbers, and
  "Add anyway" moved over the confirm. Raised by @ztx-lyghters (#132).
- The quality badge names the codec a stream is being turned into, and shows
  up when a codec is forced on a file that was already under the bitrate
  limit, which is a transcode it used to keep quiet about.

### Fixed

- The progress bar in the notification, the lock screen and anything else
  reading the media session, for a track the server transcodes on the fly.
  Seeking one no longer leaves it counting from zero either. Reported by
  @Trip7274 (#135).
- The notification, the lock screen and the car no longer show the cover,
  title and album of the track that has just ended when the player moves on to
  the one queued behind it by itself.
- The progress bar no longer sits at the end of a song that is repeating, or
  of one the player joined the next track to.
- Repeating one song over a transcoded stream no longer replays only its last
  few seconds forever, and no longer skips "stop at end of song".
- The play button, on a phone that is not on normal ringer. The ringer switch
  is about being interrupted, not about the album you just pressed play on.
- Requests made while the app is in the background no longer hang forever,
  which is why a lyrics lookup could stop coming back with the screen off.
- A song put next, or added to the queue, is warmed up in advance like the
  rest. Preloading only ever went out on a track change, so the song somebody
  had just asked for was the one nobody had requested ahead. Reported by a
  user (#137).
- Tapping a song no longer shows one and plays another, which happened when a
  queue was rewritten while the track was loading.
- Songs that are not on the phone no longer look playable in offline mode, in
  any list, and playing a list that cannot load no longer leaves the app
  showing one song while the speakers are still on the last one. Both reported
  by @ztx-lyghters.
- The cover comes back when the app does, and no longer disappears from the
  player after coming back from the queue or the lyrics, taking the swipe
  between tracks with it. Reported by @ztx-lyghters.
- The Library's search bar and the new-playlist dialog open with the keyboard
  up.
- The quick grid on Home shows what you played even when the server has not
  caught up with it.
- The player no longer settles into place a moment after opening.
- The shuffle button of an album or a playlist lights up when what is playing
  is that list, shuffled.
- Emptying the queue no longer forgets shuffle and repeat after a restart.
- Android Auto is told how to draw the top level of the browse tree. The hints
  were being set where the car never reads them.
- The icon and the launcher show the same drawing at the same size.
- Two questions the app asks a server on the first track are no longer asked
  twice each.

## [0.6.4] - 2026-08-08

This one is mostly about listens, and about the app not deciding things on
your behalf.

What counts as a listen is yours to set now, on a screen of its own under
Quality & playback, and the reporting around it has been taken apart and put
back together. A listen the network refuses is kept instead of dropped, which
matters most on a profile with nothing downloaded, since that one never enters
offline mode at all and every song played away from the network used to
disappear. The outbox no longer loses what it was handed in the seconds before
it had finished loading. And the server hears the pause, so a song stops
standing in the Now Playing panel long after you stopped it.

Shuffle stays on. Two separate things were turning it off by themselves,
emptying the queue and tapping any album, so a setting that survives closing
the app was lost to the most ordinary thing there is.

The rest is a lot of small ground. Playlists tell one copy of a song from
another, so removing one row removes that row, and adding a list that overlaps
offers to add only what is missing. Every grid gets a menu instead of a
two-state toggle, rows or cards two, three or four across, and each screen
keeps its own choice. The language can be changed from the sign-in screen,
before there is a profile to change it in. German is complete, Simplified
Chinese has arrived, and the player no longer tells you which of your files is
the good one.

### Added

- Adding songs to a playlist that already has some of them offers to add only
  the ones that are not in it yet. The warning had one way forward, putting
  every one of them in a second time, so the only way to add the rest without
  duplicating anything was to work out which were which by hand. It is a third
  button rather than a switch inside the warning: a switch is state to read and
  understand before pressing a button that no longer does what it says. Asked
  for by @ztx-lyghters (#132).

- When a song counts as played is now yours to set, on a screen of its own in
  Settings › Quality & playback › Scrobbling. Two rules, a share of the song and
  a plain time, either of which can be turned off, and the earlier one is what
  fires. The defaults are what the app has always done, half the song or four
  minutes, and there is a button to put them back. With both off nothing is
  reported at all, not even to your own server, which is also a thing somebody
  may want. Asked for by @ztx-lyghters (#126).

- How a grid is laid out is a menu now, on a genre's albums, on the three chips
  off Home and on an artist's discography. The button in the header used to
  flip between the only two things it could say, and on a wide screen, or for
  anybody who would rather see more at once, two across was simply the wrong
  number. It opens rows, or cards two, three or four across, with a tick on the
  one you are looking at, and choosing a density while the rows are showing
  brings the cards back, so it stays one gesture. Each screen keeps its own
  choice, and every one of them starts where it already was, so nothing moves
  for anybody until they ask. The icon shows where you are rather than what one
  more tap would give you, which is how a button that opens a menu reads. What
  it costs is the flip between rows and cards, which was one tap and is two.
  Library still has the old toggle. Asked for by @ztx-lyghters (#109).

- Simplified Chinese. Thanks to @xcdmrCHP (#133).

### Changed

- The language can be changed from the first screen, before signing in. It was
  only in Settings, which is behind a profile, so somebody who could not read
  the sign-in screen had to get past it in a language they do not speak in
  order to change the language of it. The button sits in the corner and says
  the current language in its own name, and the list gives each one in its own
  too.

- The player's header names the queue while a song you added by hand plays.
  "Playing from" described how the queue was built rather than what is playing,
  so queueing one song left it announcing an album that song is not in. It says
  "Queue" for as long as that song lasts and goes back to the source, with its
  link, on the next one that is not yours; tapping it opens the queue, since
  that is where the header now says the song comes from. The mark goes on the
  song rather than on the queue, so it undoes itself and survives a restart,
  and a song added inside a mix no longer passes for the seed the mix was grown
  from. Not the "Custom queue" that was proposed: naming the source that is
  playing and then letting it go keeps the way back to the album for the rest
  of the queue. Asked for by @ztx-lyghters (#65).

- Restoring every setting has moved to the bottom of Settings › About. It was a
  row in the Settings index, styled like the categories above it, which made it
  look like one more place to go into rather than something that happens when
  you touch it, and it sat directly over the pill that puts the app in offline
  mode, which is the one people press on their way out of the house. About is
  where it belongs anyway: it reaches every setting instead of any one
  category, and the screen is already the app talking about itself. The
  confirmation it always had comes with it.

- German is complete, and reads better than it did: the strings that were still
  in English are translated, and a good number of the ones that were not have
  been reworded to say the same thing in plainer German, with the technical
  words swapped for the ones people use. Thanks to @CraftoHohenvels.

- The player no longer labels a song "Lossless" or "Hi-Res". The line under the
  cover still says the format, the bitrate and the sample rate, which is the
  same information without the verdict on top of it. The argument, made by
  @ztx-lyghters and @CraftoHohenvels on Discord, is that the badge tells whoever
  already reads sample rates nothing they cannot see, and tells everybody else
  that one file is simply better than another, which is how a person ends up
  filling a phone with copies they cannot hear the difference in. Contributed by
  @CraftoHohenvels (#125).

### Fixed

- Removing one copy of a song that is in a playlist twice removes that one,
  not both. Selecting was done by song, not by row, so with the same track in
  the list more than once every one of its rows was the same row: ticking one
  ticked them all, and the remove that followed took all of them, leaving none
  where there should have been one. Rows are told apart by which time the song
  appears now, which is what the queue screen already did. Reported by
  @ztx-lyghters (#132).

- The server hears the pause too, not only the first note. The classic API can
  only say that a track has started, so Navidrome gave that entry the rest of
  the track to live and never heard another word: pausing, emptying the queue
  or closing the app all left the song running in its Now Playing panel until
  it would have ended. Servers that announce the OpenSubsonic `playbackReport`
  extension now get the state and the position instead, and the states are read
  from the player itself rather than hooked onto each action, so the six ways
  of pausing that the app already has are all covered. A server without the
  extension keeps the announcement, which is all the classic API can say, and
  Jellyfin reports sessions its own way and is unaffected. Reported by
  CuteDragon on Discord.

- "Report a bug" in About opens the bug form, with the version already in it.
  It landed on the page that asks which kind of issue this is, which is the one
  question the button had already answered, and then asked for the version,
  which is the form's one required field and the one thing the app knows for
  certain. A report that arrives with a guess at it costs a round trip to find
  out it was fixed two releases ago.

- Listens are kept again when the connection drops mid-song. The previous
  release had them go to the outbox instead of being dropped, and that never
  ran: the network error it was waiting for was being swallowed one layer down,
  in the call itself, so the listen looked as though it had gone up and nothing
  was ever queued. The call reports what happened now, and the "now playing"
  announcement, which really is disposable, says so where it is made.

- The share button stops disappearing for the rest of the session. Whether the
  server lets an account share is asked once and then remembered, since the
  answer does not change while the app is open, and a lookup that failed to
  reach the server was being remembered as "this account cannot share". One bad
  moment, and there is a window for exactly that between a server going away
  and the app noticing, took the button off every song menu until the app was
  reopened, in online mode with everything else working. A server that answers
  and says no is still a no; a connection that never got there is now a failure
  that is tried again.

- Lyrics opened part way through a song scroll to the line that is playing
  straight away, instead of sitting at the top until the song moves on a line
  and only then travelling. The scroll waits to be told where that line is, and
  the lines report it into a place that re-renders nothing, so when the answer
  arrived nobody was listening any more and the next line change was the first
  thing to run it again. The measurement now says so itself, and the journey is
  the same animated one as any other. Reported by @juananzzz.

- The player stops jumping when it opens with the star rating on. The row of
  stars is measured on the first pass and its height is taken off the cover, so
  until it had been measured the cover was drawn a row too tall and then shrank,
  taking the stars with it. The cover was already held back until its slot was
  settled; the stars were not, and they were shown from the first frame, which
  is why they were the part that visibly moved. Both now wait for the same
  thing, and there is one place that decides when that is. Reported by
  @juananzzz.

- Starting a mix stops saying it found nothing while the mix plays. Loading the
  song sends one round of the search off on its own, and "start mix" then asked
  again so it could tell you whether anything turned up: the second ask saw the
  first had already claimed that song and came back empty, which is what the
  message was reporting, a moment before the first round arrived and filled the
  queue. It now waits for the round already in the air, so the answer is the
  real one. Reported by @juananzzz.

- Shuffle stays on. Two things were turning it off by themselves: emptying the
  queue, through a rule written for changing account, where the modes belong
  with the profile that is leaving and its own saved queue; and starting any
  album or playlist, which played it in order however the button was set. So a
  setting that survives closing the app was lost to the most ordinary thing
  there is, which is tapping an album. A list started with shuffle on is now
  dealt: the song you tapped plays first and the rest follow in a new order,
  the same as the button does, and turning shuffle off puts the album back in
  its own order. Reported by @ztx-lyghters (#102).

- A song played away from the network reaches the server when it comes back,
  even if the app never noticed it had lost it. Listens were only put in the
  outbox while offline mode was on, and that mode is a guess: it takes two
  failed probes to change its mind, and it will not change it at all on a
  profile with nothing downloaded to fall back to. Every listen in that gap
  went to a request nobody was waiting on and disappeared the moment it failed,
  which is a whole trip's music on a profile without downloads. A listen the
  network refuses now goes into the same outbox an offline one goes into, with
  the time it happened. Reported by @CraftoHohenvels and confirmed by
  @ztx-lyghters (#126).

- The outbox stops losing what it was given before it had finished loading.
  It is read off disk a few seconds after launch, and until then it wrote
  nothing and then replaced whatever had piled up in memory with the file that
  did not know about it. A queue restored mid-song can cross the halfway mark
  in those seconds, so it was a real listen each time.

- On Jellyfin, a favourited artist no longer says it has no albums. Jellyfin
  does not put counts on an item unless they are asked for, and nothing asked,
  so every artist arrived without one and every row read "0 albums": in
  favourites, in the library, in a search and under similar artists. The four
  requests that fetch artists now ask for the count, and the artist's own screen
  takes it from the albums it has just fetched, so that one is right whatever
  the server fills in. Reported by @jaredm4 (#129).

- Turning the Wi-Fi back on brings the app back online. It went offline by
  itself when the connection dropped, which was the half that worked, and then
  stayed there: a rule added to stop the mode flapping made it hold still for a
  minute after every change, and the moment the server answered again fell
  inside that minute. The switch was refused, nothing asked a second time, and
  the app sat in offline mode with the Wi-Fi visibly back on until it was
  reopened. Coming back is no longer held back at all, and the rule still does
  its job, since a return only ever follows a fall and the fall is still gated.
  A fall that does get held back is now retried instead of dropped. Found from a
  diagnostics report by @juananzzz on 0.6.3 (#122).

## [0.6.3] - 2026-08-05

This one is mostly about what the app does when the server is not there.

Nothing disappears from Settings any more. Streaming quality and its codec,
everything about downloading, autoplay, folder browsing, the chips on Home:
all of it used to vanish without a connection, so looking for a setting meant
walking through every screen that could plausibly hold it before working out
that it had never been there. It all stays in its place now, dimmed and not
answering. Server addresses go one better and still work, because a wrong
address is exactly the kind of thing that puts the app offline, and that screen
was hidden behind the problem it exists to fix.

Falling to offline mode notices more, too. It used to look only when the app
started and when the phone's network changed, and a VPN going down while you
were away is neither, so coming back left the app asking a server that was not
there. And a downloaded song can be dragged through: a download made at a
bitrate is a transcode with no index in it, and the player was answering every
seek by starting the track over, in the car as well as in the app.

The rest is tidying. Streaming settings are two named sets, Wi-Fi and mobile
data, instead of four rows you told apart by reading to the end of each label;
Appearance is a screenful shorter; the lyrics screen comes with the blurred
artwork behind it, like the player it opens from; and "Playing from" stops
naming an album once the queue has grown past it into a mix. Casting to a Sonos
that is grouped, or is one half of a stereo pair, should work, fixed without a
Sonos to try it on.

### Added

- A way to support Resonus, at the bottom of Settings › About. The app asks for
  nothing to work and that is not changing; this is one row, out of the way of
  everything else, for whoever wants to.

### Fixed

- Dragging the slider on a downloaded song no longer starts it again from the
  beginning. A server transcoding on the fly writes into a pipe, so what comes
  out is a bare run of frames with no index in it: Navidrome's AAC is raw ADTS,
  and an MP3 made that way carries a header it never got to go back and fill
  in. Downloading at a bitrate saves exactly that on the phone, and the player
  will not seek a file it cannot index. It answered every seek by starting the
  track over, in the app and in the car alike. Those files are now seeked by
  working out where a second lives from the length of the file and the bitrate,
  which is only consulted when the file itself offers nothing better, so
  anything with a seek table of its own keeps using it. Downloads made without
  a bitrate limit are the server's own file and were never affected. Reported
  by @CraftoHohenvels (#123).

- Automatic offline mode also looks when the app is opened again. What makes a
  server unreachable usually happens while nobody is watching —a VPN dropped, a
  tunnel expired, a server rebooted— and none of that changes the phone's
  network, so the watcher that probes on a network change never heard about it,
  and the only other probe runs when the app starts. An app whose process
  outlived the trip was left asking a server that was not there: the spinner,
  and then the message saying it could not be reached, with the downloads
  sitting right there. It now probes when the app comes to the foreground too,
  a probe asked for while another one is running is no longer dropped but run
  after it, which is exactly when a screen asks for one, and one asked for
  before the session has been read off disk waits for it instead of being
  thrown away. Reported by @CraftoHohenvels (#122).

- Casting to a Sonos speaker that is grouped, or is one half of a stereo pair,
  should work. Those speakers are driven through one of them, and the others
  are perfectly happy to be discovered, to appear in the list and to answer for
  their volume, and then refuse to be handed a track: casting to whichever one
  was not in charge failed every time with nothing to say about why. Which one
  it is comes from the group topology, which is now asked for, and only after a
  refusal, so a speaker that took the track never pays for the question. A
  renderer that turns down the track description is also offered the track
  without it, since the description is what tells it the track is audio and not
  a video, and it is better to lose it than the song. Reported by @hui1848
  (#121), fixed without a Sonos to try it on.

- The battery optimization warning stops coming back after leaving a profile and
  going back in. It is meant to ask once per launch, and answering it, or
  turning it off in Settings › Playback, is meant to be the end of it. But it is
  only on screen with a profile open, so it was built again on the way back in,
  and at that moment the settings on hand are still the ones of the profile that
  left, or the factory ones: it asked again, against an answer it could not see.
  It now counts the launch rather than the screen, and the settings say plainly
  that they are not the new profile's yet until they have been read.

- The player stays at the same height from one song to the next. The room for
  the lyrics card peeking below was only kept for songs that actually had
  lyrics, so skipping through a queue where some do and some don't resized the
  cover and slid the title, the slider and the controls up and down on every
  track. The room is now kept for every song that could have lyrics, and what
  is under a song without them is a strip of empty background, which is quieter
  than the whole screen moving.

### Changed

- Streaming settings come in two named sets, Wi-Fi and mobile data, instead of
  four rows in a row that you told apart by reading to the end of each label.
  The labels keep saying which network they are about, since a row read on its
  own still has to. What decides whether a downloaded song streams at all, and
  the preloading, now come first: they are not about either network, and under
  a heading they would have looked like they were.

- Settings › Appearance is shorter. What a song shows in a list, seven switches
  with a line of explanation each, was a screenful sitting in the middle of it,
  between the language and the navigation bar, so everything below was a scroll
  away for anyone who had not come looking for exactly that. It is now a row
  that opens its own screen, "Song lists", like the quick grid and the home
  sections already were.

- The lyrics screen comes with the blurred artwork behind it, the same as the
  player it opens from, instead of the flat tint. Only for a profile that has
  never said otherwise: anyone who picked a background keeps the one they
  picked, in Settings › Player.

- "Measure performance" comes switched off, and no longer explains itself. It
  is turned on when somebody is being walked through a slowdown, and until then
  it was measuring for a report nobody was going to send. Same rule as above:
  a profile that already has it on keeps it on until it is turned off.

- "Playing from" says the mix once the queue has become one. When an album or a
  playlist runs out, autoplay keeps it going with similar songs, and from the
  moment one of those starts the header was still naming the album: songs that
  are not in it, under a heading that was also a link, so tapping it walked to
  a place that had nothing to do with what was sounding. It now reads "Mix of
  «song»", after the song the mix was grown from, and stops leading anywhere
  until the queue goes back into the album. The queue screen separates the two
  the same way, with the mix under its own heading. Skipping back into the
  album puts the album's name back, and a queue extended with more albums by
  the artist you were listening to keeps naming the artist, because that is
  still where it comes from. Asked for by @ztx-lyghters (#65).

- Settings keep every setting where it is without a connection, greyed out
  instead of taken away. Streaming quality and its codec, everything about
  downloading, autoplay, the devices button, folder browsing, the playlists of
  the quick grid, the chips on Home, "Start mix" and "Rate" in the song menu:
  all of them vanished offline, so looking for one meant walking through every
  screen that could plausibly hold it before working out that it had never been
  there. They now stay in their place, dimmed and not answering, and that is
  all the explaining it takes: a line at the top of each section saying they
  apply once there is a connection said the same thing a second time, so it is
  gone (@ztx-lyghters). The values are still shown, since what they say will
  happen is still what will happen. "Library" goes the same way, dimmed and quiet: everything it holds is
  the server's, and what can be done about downloads with no connection already
  lives in the section above it. Asked for by @jaredm4.
- Server addresses can be reached without a connection, which is the one place
  where being shown is not enough. A wrong address, or a server that moved, is
  exactly what puts the app offline, and Settings › Network was hidden there:
  the way out was to delete the profile and sign in again, or to walk to the
  network the old address works on. It is now a normal screen in offline mode,
  and it works, because checking an address is a ping and that is one of the
  two requests offline mode lets through. Reported by @jaredm4.

## [0.6.2] - 2026-08-04

Offline mode now means it. The rule that the app asks nobody anything without a
connection was repeated at every place that talks to the server, and several of
them had forgotten it: the queue went up every twenty seconds, the addresses
were probed on every network change, the lyrics were looked up, and the covers
of albums you had not downloaded were fetched one by one. On a metered
connection that is somebody's money. The rule now lives underneath, in the one
place that makes requests, where there is nothing left to forget. Browsing
without a connection is only worth as much as the pictures that come with it,
so those covers are now kept on the phone on purpose instead of borrowed from
a cache that throws them out.

The app also stops getting slower the longer you use it. A screen you had left
kept re-rendering behind the one you were on, which is what made the half
second between screens grow as you went, and a tab you had opened once kept
redrawing for the rest of the session.

Jellyfin catches up on three things it could not do: taking songs out of a
playlist, moving around inside a track that is being transcoded, and saying how
far into that track you are on the lock screen.

And what you listen to away from the network reaches the server when it comes
back, carrying the time it happened, so an evening's music lands where it
belongs in the history instead of arriving all at once the minute the phone
finds a signal.

### Added

- When a downloaded song plays from the file is now yours to decide, in
  Settings › Quality & playback. It always played from the file, which is what
  a download is for and what nearly everyone wants, but a library downloaded
  small to save room is a worse copy than the one on the server, and whether
  that matters depends on what the connection costs. So: always, on mobile data
  only, only when the download is the original file rather than a transcode, or
  never. Without a connection the file is used whatever it says, since it is
  the only thing there is. The quality badge under the player follows the same
  answer, so it never claims a smaller copy while playing the good one. Asked
  for by @CraftoHohenvels and @ztx-lyghters.
- A way out of a deep pile of screens. An artist, one of its albums, another
  artist off a track, a genre from there: getting back was four taps, and there
  was no shorter way. Holding the back arrow now drops the whole pile at once,
  and leaves you where you came in: screens opened from the Library end at the
  Library, screens opened from a search end at Search. Not the tab the app
  happens to open on, so nobody lands in a list of albums they never asked for.
  Nothing announces a long press, so for whoever wants the way out in plain
  sight there is "Always show the navigation bar" in Settings › Appearance ›
  Navigation, off by default, which keeps Home, Search and Library at the
  bottom of every screen and clears the stack on the way there too. Raised by
  @ztx-lyghters, and by justtrife in the Discord.
- Shuffle and repeat are still on when you come back. Both were forgotten on a
  cold start, so whoever listens shuffled had to say so again every morning,
  which is not a setting anyone means to give twice. They travel with the queue
  that is already saved for each profile, so they come back with it and with
  the song it was left on. What is not kept is the order the list had before
  being shuffled: it would double what a queue weighs on disk, and turning
  shuffle off after a restart simply keeps the order that is playing instead of
  going back to the album's. Asked for by @ztx-lyghters, on behalf of another
  user.
- What you listen to offline reaches the server anyway. Away from the network
  the play could only be counted on the phone, for its own "Most played", and
  as far as the server was concerned a whole trip's music had never been
  played: nothing in the history, nothing in the counters, nothing scrobbled on
  to Last.fm or ListenBrainz. Each listen now waits in the same outbox that
  already held favourites, ratings and playlist edits, and goes up on
  reconnection carrying the time it happened, so an evening's music lands in
  the right place in the history instead of arriving all at once the minute the
  phone finds a signal. The rule for what counts as a listen has not changed:
  half the song or four minutes, whichever comes first, so skipping through an
  album still inflates nothing. Asked for by @CraftoHohenvels.
- A playlist shows its description, between the name and the line that counts
  the songs and in the same quiet type: what it says about itself belongs with
  the rest of what it says. Whole, however long it runs, because a description
  cut short with the rest hidden behind a tap nothing announces is barely
  better than one not shown at all; whoever prefers the header bare turns it
  off in Settings › Appearance › Song lists. The app could already write that
  field and never showed it. Jellyfin's, which allows markup, arrives as plain
  text. Asked for by @ztx-lyghters.
- Volume normalization has a pre-amp, right under it in Settings › Quality &
  playback and only there while normalization is on. ReplayGain aims at -18
  LUFS and the apps everyone else on the phone uses aim at -14, so turning
  normalization on left the music noticeably quieter than everything around it,
  and the fix was riding the system volume up and down between apps. The slider
  moves the level the whole library normalizes to, from -10 to +10 dB in half
  dB steps, and takes effect on the song already playing; tapping the value
  opens a small pad with arrows that move it a tenth at a time, which is the
  precision a finger on a slider can't reach. A song already close
  to its peak takes less of the boost than asked, because the rest would be
  distortion rather than volume. Asked for by @jaredm4.
- A server address can be edited, in Settings › Network. There was a pencil's
  worth of work missing there: a domain that changes, a server that moves to
  another port, and the only way through it was adding the new address and
  deleting the old one. That worked for every address except the first, which
  could not be deleted at all, and the first is the one an account is most
  likely to have only. It could not be deleted because it was what the profile
  was filed under: its settings, its downloads, its queue and its history all
  hang off that address, so changing it would have hidden the lot. What a
  profile is called is now written down once and kept, whatever happens to the
  addresses afterwards, which is what lets any of them be edited or removed as
  long as one is left. A new address still has to answer with your account
  before it is accepted, same as when adding one. Asked for by @jaredm4.

### Changed

- Counting songs is inflected properly in every language. "{n} songs" was a
  template with the noun written into each translation, so a language whose
  plural is not a simple two-way split could only pick one form and be wrong
  the rest of the time: in Russian a playlist of two read as "2 композиций",
  the form for five and up. It now goes through the same plural forms the rest
  of the app already used, which Russian fills in with three. On a playlist
  card, in the queue's header, under a playlist in search and while a local
  library is being scanned. Reported by @ztx-lyghters.
- "Song information" opens the cover, browses the genre, and lets itself be
  read. The art in its header is the song's own, which on a live album or a
  compilation need not be the album's, and there was no way to see it without
  playing the track: tapping it opens it full screen like every other cover.
  The genre is now the same chips the album header has, so it is somewhere to
  go and not a line of text. And with the list long enough to scroll, pulling
  down to get back to the top was closing the sheet instead: the drag only
  belongs to the sheet at the top of the list now, and the header still closes
  it from anywhere, the way the song menu already worked. Raised by
  @ztx-lyghters.
- Taking a favourite off a song in a list can be undone. The toast that says so
  carries "Undo", and until it goes nothing has been asked of the server, so
  undoing is not a second request but the first one never leaving. In a list
  the heart is small and sits where a finger scrolls, and a tap given by
  accident had to be put right through the song's menu. The swipe gesture goes
  the same way. Elsewhere the heart is on a screen about that one song, artist
  or album, where it is not hit by accident, and it still answers at once, as
  does marking a favourite anywhere. Raised by @ztx-lyghters.
- The app no longer asks for the microphone, the camera or drawing over other
  apps. It never used any of the three: the recording permission came in with
  the audio library, the camera with the image picker (both places that pick an
  image go to the gallery), and the overlay one with the project template,
  where it belongs to React Native's development tools. None of them was a
  hole, since Android asks before granting any of them and the app never asked.
  They were a reason to distrust a music player, which is worse: whoever reads
  the permission list before installing deserves one that only holds what the
  app does. Debug builds keep the overlay so the developer tools still work.

### Fixed

- Offline, an album shows its artist's photo, and its tracks show a cover. The
  covers kept for browsing without a connection were filed under the name each
  thing calls its own picture, and the screens ask for them under other names:
  an album asks for its artist's photo by the artist's id, and a track row asks
  by whatever cover id the server gave that one song, which on some servers is
  a different one per track. Both are answered now, one from the artist's photo
  saved under both its names and the other from the album's cover, which is the
  same picture in all but the rarest case and is one file instead of one per
  song.
- The player leaves no gap under a song that has no lyrics. Room for the
  lyrics card was kept for every song, whether or not there were any to put in
  it, so a song without them sat pushed up with an empty strip below, and
  turning the card off in Settings was the only way to get that space back. It
  is now kept only once there are lyrics in hand: without them, and while they
  are still being looked for, the player looks exactly as it does with the card
  turned off, and the cover uses the room. Lyrics arriving while you are
  looking at the player settle the cover a touch smaller, which is the price of
  not leaving the gap the rest of the time; they are usually found before the
  player is even opened.
- Online lyrics search works again. Every lookup on Android was being turned
  away by LRCLIB with an error, so a song the server had no lyrics for simply
  showed none, whatever the setting said. The app was not saying who it was:
  React Native sends the name of the HTTP library it is built on, and that is
  what was refused. It now introduces itself, which is what their API asks for
  anyway. Nothing about the setting changed; it had never been the setting.
- Lyrics are looked up again when the app has fallen back to offline on its
  own. Making offline mode offline took LRCLIB with it, which is right when
  somebody chose that mode and wrong when the app chose it for them: falling
  back means one server stopped answering, not that the phone lost its
  connection, and the lyrics are somewhere else entirely. Whoever never noticed
  the mode had changed just saw lyrics stop working. An offline you asked for
  still asks nobody anything.
- Tapping a song in the history that is not downloaded, offline, no longer
  leaves the player telling a lie. It could not play, which is right, but the
  queue had already been replaced: the mini player showed that song, and
  pressing play resumed whichever downloaded track had been loaded before it.
  The history now dims what it cannot reach and says so when tapped, like every
  other list, and a queue with nothing playable in it is refused outright
  rather than shown, so whatever was playing keeps playing.
- The history is there offline, and it is the same history. It is written on
  this phone as each song plays and needs nobody to read it back, yet it was
  hidden from Home without a connection, so a screen that worked could not be
  reached. It was also filed by mode rather than by account: everything played
  offline, by any profile, went into one shared list, which is the mixing that
  keeping them apart was for. An account's listening is its own now, connection
  or not. Nothing has been deleted, but plays made offline before this will
  stay where they were, which is the list a local profile shows.
- Search no longer offers what it cannot open offline. "Browse all" laid out
  its genres, or rather the grey shapes of them, and radio stations were
  searched for too: both are the server's to answer, and offline the answer was
  a request that failed, leaving the loading shapes behind. A genre in
  particular has nowhere to go there, since the app keeps no index of them
  without a server. They are simply not offered until there is a connection.
- The covers of what you can browse offline are kept on the phone. They were
  only ever an address on the server, so without a connection they came out of
  the image loader's cache or not at all, and that cache is not the app's: it
  has a size and it throws out the oldest, so on a library of any size the
  shelves were mostly grey squares. Now, while online, whatever is written to
  the offline copy has its cover saved once, small, right next to it. Nothing
  is crawled ahead of time: it follows what you were already looking at, which
  is the same rule the offline copy itself follows, and it goes when that
  profile's data goes. Albums, playlists and artists, which is what the shelves
  are made of.
- Offline mode makes no network requests at all. It was built as a rule
  repeated at every place that asks the server something: each one checked the
  mode and went to the copy on the phone instead. That holds for as long as
  nobody forgets, and several things had: the queue was pushed to the server
  every twenty seconds and every time the app went to the background, the
  server's addresses were probed on every network change and at every cold
  start, lyrics were looked up on LRCLIB, and the covers of albums that were
  not downloaded were fetched one by one, which is what made album art appear
  slowly on a screen that should not have been loading anything. On a metered
  connection that is somebody's money.
  The rule now lives underneath, in the one place that makes requests: with
  offline mode on, a request fails before it reaches the network, and it starts
  that way at launch until the saved mode has been read, so a cold start cannot
  leak either. Forgetting a check somewhere is now a bug that shows itself
  rather than one that quietly uses data. Two things still go out, and both are
  asked for: checking whether the server is back, which is the only way out of
  an automatic offline, and the "test" button in Settings › Network.
  What changes on screen: nothing, in the end. The covers of what you can
  browse offline are now saved on purpose rather than fetched when you look at
  them, so the shelves fill the same way they did (see below).
  Found by @ztx-lyghters with a packet capture, after @aona noticed the album
  art loading.
- A song whose file says nothing about its album no longer files it under
  "Álbum desconocido", in Spanish, whatever language the app is in. The same
  went for an artist. Those two names are how the local library groups what
  arrives untagged, and they doubled as the album's and the artist's id, which
  is why they were never translated: the id is written into the catalog on the
  phone and into the name of every cover saved with it, so changing it would
  have orphaned all of it and forced a rescan. They stay as they are underneath
  and are translated on the way to the screen, so a library already scanned
  reads correctly without being scanned again. Downloads on a server account
  did the same thing and are fixed with it.
- The list of devices to play to no longer offers things that cannot play. A
  search for speakers has to go out to the whole network, so everything on it
  answers, and almost nothing in a house plays music: the router is the usual
  one, since it speaks UPnP to open ports, and for anyone without a DLNA
  speaker it was the only thing on the list. A device is now asked whether it
  can be played to at all, and the ones that answer that they cannot are left
  out. The ones that answer nothing still show: not having been able to ask is
  not a no, and a speaker missing from the list is worse than a router on it.
- Resonus no longer asks the system for the audio the way an interruption
  asks for it. Playing anything requested the audio "for a moment", which is
  what a navigation prompt, a notification or a call asks for, and the request
  never said what it was for. A car reads exactly that to decide which of its
  channels an app belongs on, and the one for something short and unnamed is
  the one calls come out of: the volume shows a phone rather than a speaker,
  and the music arrives with the bandwidth of a phone call. It now asks the way
  a music player does, for as long as the music lasts, and says it is music.
  This is the second half of what 0.6.1 fixed on the same report: the first
  stopped the app from taking over the phone's call route, and the symptom
  stayed. What it changes elsewhere: an app paused to let Resonus play is no
  longer told to expect the audio back, so it will not resume on its own when
  the music stops, which is how every other music player behaves. Reported by
  @CraftoHohenvels and @Anakin-bb8, still to be confirmed from a car.
- Going back a song no longer turns shuffle off by itself. The back button
  restores where you were along with everything that came with it, shuffle
  included, so pressing it after shuffling a list undid the shuffle: the list
  had been reordered underneath, and the position it went back to belonged to
  the order from before. Changing the shuffle of a list now forgets those
  positions, for the same reason starting the list again does.
- Shuffling a list twice left the first shuffle within reach of the back
  button. Pressing "Shuffle play" again builds a new queue, but the old one
  stayed in the history that ⏮️ walks, so going back from the first song
  dropped you into the queue that had just been thrown away, and from there
  the songs that followed were the old ones, not the ones the queue on screen
  showed. Starting a list that is already playing now forgets where you were
  in it, since there is nowhere to go back to: it is the same list. Going back
  to a different album or playlist, the one you were listening to before this
  one, works as it did. Reported by @CraftoHohenvels, and seen on artists too
  by @ztx-lyghters.
- An album's genre chips show every genre it is tagged with. The row stopped at
  six, which is a number a well tagged record reaches without trying, and the
  rest were simply not there: nothing said so, so the album looked like it
  carried fewer tags than it does. There is still a ceiling, at fifty, but only
  so a library with a tag per track can't fill the header with a thousand
  chips; the row scrolls sideways, so however many there are nothing below it
  moves. Two genres on the same track were also being read as one, since only
  the first was taken from each: on Jellyfin the others were dropped as the
  song was read, which left "Song information" showing a single tag as well.
  Reported by @ztx-lyghters.
- The player screen could be scrolled a little with the lyrics card turned off,
  which made it look like something was hanging past the bottom edge. Nothing
  was: the card is the one thing that reaches below the first page, and the
  room left for it at the bottom of the scroll was being kept whether or not
  there was a card to put there. Without one the player is exactly one screen
  tall again and stays put. Reported by @ztx-lyghters.
- "Nothing here is downloaded" greeted a cold start in offline mode. The saved
  queue is restored as soon as the session is, which is before the list of
  downloaded files has been read out of the database, so every song in it
  looked like it was only on the server. The queue now waits for that list,
  and the message is only given when playing was actually asked for, not when
  the app is putting itself back together on its own.
- Songs can be taken out of a playlist on Jellyfin. The track went, the way it
  should, and came back a moment later with "Couldn't complete the action",
  and the server had no record of having been asked anything. It hadn't been:
  removing a song is done by handing the server the playlist as it should end
  up, which is one call in Subsonic and no call at all in Jellyfin, and that
  one request was going out in Subsonic's words to a server that doesn't speak
  them. Jellyfin gets it in three steps instead, over the entries a playlist is
  actually made of. Which also means playlists can be reordered there now, by
  holding a track and dragging it, an option that was hidden on Jellyfin for
  the same reason. Reported by @jaredm4.
- The notification and the lock screen show how far into the song you are while
  streaming transcoded. They showed the times and the progress bar for a file
  arriving untouched and nothing at all for one being converted on the way,
  which is the same song and looks like the controls half broke. A server
  transcoding on the fly can't say how long the result will be before making
  it, so it sends no length, and the player had no duration to hand over. It
  does not need to guess: the app knows the song's length from the library, and
  now passes it along with the title and the cover. Only as a fallback, so a
  file, or anything that does know its own length, still answers for itself.
  Reported by @jaredm4.
- Moving around inside a track works on Jellyfin while streaming transcoded.
  Touching the bar started the song over, every time. A transcode is made as it
  is sent, so there is nothing behind or ahead to jump to: the only way through
  it is asking the server to start the stream at that second instead, which the
  app already did for the Subsonic servers that offer it. Jellyfin has it in
  its streaming endpoint and was never asked, so it kept sending the track from
  the top. Downloads and untranscoded streams were never affected, since those
  can be moved around like any file. Reported by @jaredm4.
- The cover in the player belongs to the song that is playing, however fast you
  swipe. Two or three quick swipes and it settled one track ahead: the cover of
  the song after, with the right title under it and the right music playing,
  and it stayed that way for every song after that. The strip of covers and the
  queue count the same swipes, but not at the same instant: a swipe reaches the
  screen one render later, and one that landed before that render measured its
  travel from a count one behind, leaving the strip parked a cover away from
  where the music was. It now counts them where they happen. A swipe toward an
  end of the queue that has nowhere to go gives the travel back instead of
  counting it. Reported by @ztx-lyghters.
- The app no longer gets slower for the rest of the session the first time you
  open Search. Tabs are never closed once visited, only hidden, so they are
  meant to stop working while you are elsewhere, and they were not: asking for
  a fade between tabs turned that off, quietly and completely, the day it was
  added. Every visited tab kept redrawing on every screen change, and Search
  lays out the whole genre list of the library at once, with nothing recycling
  it, so from the first visit on it was rebuilt on every navigation, on a
  library with hundreds of genres. Both halves are fixed: a tab you are not on
  stops, and the genre grid is built once. The tabs no longer crossfade, which
  is what the fade cost. Reported by @ztx-lyghters.

## [0.6.1] - 2026-08-01

Songs get a place of their own: a chip on Home opens the library's songs with a
search box, rows or covers, and the same orders browsing albums and artists
already had. Which of those the server can actually do varies, so on Navidrome
they are asked of its own API, which is the only way an alphabetical listing of
a large library is possible at all.

Sharing now says when a link should stop working, and on Navidrome whether it
can be downloaded from and not only listened to.

And Resonus no longer takes over the phone's call audio while it plays, which is
what could make music arrive in the car sounding like a phone call.

### Added

- A "Songs" chip on Home, next to Albums and Artists, opening the library's
  songs the way those two open theirs: a search box, rows or a grid of covers,
  the same orders on pills, and infinite scroll. Holding one starts selecting,
  so a playlist can be built out of loose tracks in one go. Sorting them is the
  server's business and not every one can: Navidrome is asked through its own
  API, which sorts and pages a six-figure library a page at a time, and Jellyfin
  and a local library sort by everything too. A plain Subsonic server cannot
  sort songs at all, so there recent, recently added and most played are arrived
  at through the albums it does sort, A-Z is not offered, and its own order
  stands in that place. The chip can be hidden or moved like every other one, in
  Settings › Appearance › Explore chips. Asked for by @rdnamil.
- Sharing asks how long the link should last: never, an hour, a day, a week, a
  month, or a date off the calendar. Choosing is what creates it, so it is one
  tap more than before, and the last answer comes back marked for the next time.
  On Navidrome the sheet also decides whether the link can be downloaded from,
  not only listened to, which is not something the Subsonic API can say and has
  to be asked of Navidrome itself. Asked for by @ztx-lyghters.
- Internet radio shows what is playing. Stations that announce their tracks put
  the song and the artist where the station's name used to sit, on the player,
  the mini player, the notification, the lock screen and in the car, and they
  update as the broadcast moves on. One that announces nothing looks exactly as
  it did. Asked for by @ztx-lyghters.
- Tapping an artist's photo opens it full screen, uncropped, the way album
  covers already did. The header has to crop photos to fill its space, and
  faces were ending up outside it. Asked for by @ztx-lyghters.
- 256 kbps, for streaming and for downloads, asked for by @CraftoHohenvels.
- The streaming codec can be chosen per network, as the quality already was:
  the file as it is over Wi-Fi, so the server is not re-encoding what was
  already fine, and something smaller on mobile data. Asked for by
  @ztx-lyghters.

- "Song information" in a song's ⋯ menu: what the server knows about the track,
  and where there is no server, what its own tags say. Album, year, track,
  genre, format and sample rate, size on disk, plays, rating, and the comment
  tag, which people use for notes about a recording and which nothing in the
  app showed until now. The format reads exactly as it does on the player,
  arrow and all, so a downloaded transcode says the same thing in both places.
  Only the fields the song actually has are listed. It can be hidden like every
  other action, in Settings › Appearance › Song menu. Asked for by
  @ztx-lyghters.

### Changed

- An artist's album rows hold fifty covers instead of ten, and "Appears on"
  got the same "Show all" the discography already had, with its own screen for
  the whole list. Asked for by @ztx-lyghters.
- The play button on an artist always has something to play. With no popular
  tracks it plays the discography from the earliest album on, which is what a
  server that keeps no play counts leaves you with, and until now the button
  did nothing at all. Raised by @ztx-lyghters.
- When an artist's popular tracks run out the queue carries on with the rest of
  that artist, album by album, and only then does the mix of other people get
  its turn.
- The equalizer no longer touches the audio while it is switched off. Its
  effect used to be attached to every song either way, which keeps Android from
  handing playback to the low power path: battery and heat spent on something
  most people never turn on.
- Home says when you are offline, with the same quiet cloud the other tabs
  already had in their headers. It was the one screen that showed you a shorter
  library without a word about why.
- "Library copy", in Settings › Downloads, is now "Library metadata copy". It
  sits under the bar that counts your downloads and read as a second copy of
  the music, which it is not.
- The transcode codec is greyed out while its quality is "Original". At that
  quality the file arrives exactly as it is on the server, so the codec had
  nothing to do and was ignored without saying so: picking Opus there looked
  like a setting that did nothing. It now says as much instead of showing a
  codec that is not being used, and stays in view so it can still be found. In
  Settings › Downloads the two have also swapped places, quality first and the
  codec under it, which is the order they already had for streaming. Raised by
  @ztx-lyghters and @CraftoHohenvels.
- Home's greeting changes over at the hours the language actually uses. The four
  greetings were translated but the clock behind them was Spanish for everybody,
  so English, German, Italian and Russian were told good afternoon at eight in
  the evening. They now switch at midday and at six, which is what those
  languages are closer to, and Spanish and Catalan keep the later hours they had.
  The greeting also changes while the screen is open, which it did not before.
  Translators can ask for their own hours, see TRANSLATING.md.
- "Original" streaming quality says what it actually does. It read as "uses the
  highest quality", which describes a result rather than what happens, and left
  room to read it as the highest the codec can manage or the highest available
  for that track. What it means is that the file arrives exactly as it sits on
  the server, untouched, which is the whole reason to pick it. The warning that
  the other options can cost quality you hear was missing too. Raised by
  @ztx-lyghters.
- Two strings that could not be translated properly. The row that creates a
  local profile said "Local", an adjective with no noun behind it, and now says
  "Local profile", the name that profile carries on every other screen; and
  "Original", the quality option, was written into the app in English and never
  reached the translators. Reported by @ztx-lyghters.

### Fixed

- Resonus no longer claims the phone's call audio for itself. Starting
  playback took over the route calls use, which the app has no reason to touch,
  and it kept it for as long as it was open. On a car that is the kind of thing
  that gets music treated as a phone call, which is what it sounds like: narrow,
  crackly, nothing like the file. It also now says what it plays is music, which
  is what lets Android send it down the low power path instead of mixing it on
  the CPU. Raised by @CraftoHohenvels and @Anakin-bb8.
- Cover art reached the notification and nothing else. What a car shows over
  Bluetooth, what Android Auto shows and what the system's own controls show
  all come from the track, and nothing was ever attached to it, so all they had
  were the tags inside the file: an original FLAC carried its cover, a
  transcode arrived stripped of it, and downloads in Opus had none at all. The
  cover also comes off the disk when the album is downloaded, so it is there
  with no connection. Reported by @jaredm4 and @ztx-lyghters.
- Casting to a UPnP or DLNA speaker answered "this song can't be cast", every
  song and every device. Tracks went out announced as video, which a TV plays
  anyway and a speaker refuses. They now say what they are, and the cover, the
  artist and the album go with them. Reported by @kebbob.
- On Jellyfin every transcode came out as mp3 whatever the codec setting said,
  and downloads were saved under the name of the codec that had been asked for.
  Files downloaded before this are still mp3 and have to be downloaded again.
  Reported by @jaredm4.
- The blurred background went black for an instant between one song and the
  next, on the player and on the lyrics screen. The previous cover now stays up
  until the next one is ready and they dissolve into each other.
- The lyrics card on the player stopped short of the bottom of the screen,
  leaving a strip of background under it. It now runs to the edge, and the
  controls above it keep their distance from the navigation bar on their own.
  Found and fixed by @Anakin-bb8.
- The heart said nothing. Marking a favourite from the swipe or from a menu
  confirmed it, but tapping the heart itself, on the player, the mini player,
  a song row or an artist, did not, and if the server refused the heart quietly
  went back to how it was, which looked like a mistyped tap.

## [0.6.0] - 2026-07-30

Your downloads and your offline library move out of the JSON files they lived
in and into a database. Nothing is lost in the move: the old files are kept,
renamed, and only after everything they held has arrived.

Note that this is a one way trip. Going back to 0.5.6 or earlier after
installing this will show no downloads at all, because the files those versions
read have been renamed.

### Added

- Gapless playback, for real this time and with no setting to find: an album
  that was recorded to run without pauses now plays that way. Thanks to
  @haccersmakker, who tracked down the gap that was left on the first change of
  track.
- Favourited albums and artists open offline even if you have never downloaded
  a song from them.
- Radio stations can be pinned to the top like playlists and albums, and once
  there are enough of them the screen offers a search box.
- German and Italian are complete, thanks to @Psychotoxical and @Anakin-bb8.

### Changed

- The offline copy of your library no longer has size limits. Playlists over
  five hundred songs used to be dropped, as were albums you had downloaded in
  full; both are kept now. Saving one playlist writes one playlist instead of
  rewriting the whole copy.
- Only the profile you are using has its downloads read when the app starts,
  instead of every profile you have ever added.
- Up to twenty five things can be pinned, rather than four.
- Choosing an order in the sort menu closes it, the way the one in the Library
  already did.

### Fixed

- Original quality played lossless files at double speed and an octave up,
  with heavy clipping, on phones whose decoder answers a request for 32-bit
  audio without saying that it did. It reached the 0.6.0 pre-release only, and
  transcoding is no longer needed to get around it.
- Downloading a library asked the server twice for the lyrics of every song
  that has none, doubling the requests queued in front of the screens.
- Switching profiles could leave the offline library unreadable, showing
  playlists with names like `dl_obp32J49` and no favourites.
- Deleting a discography could fail on a large one.
- Counted playlists read "1 playlists" in every language.
- With Android's "Bold text" turned on, the last letter of a word was dropped
  all over the app: "MP3" read "MP", "2.6 GB" read "2.6". The app no longer
  takes that setting, so it renders at its usual weight instead.
- Removing a profile now asks first, and takes its downloads and its offline
  copy of the library with it instead of leaving them on disk for good.
- Random songs and the mix took the same amount from every library whatever
  its size, and the mix could still draw on a library you had disabled.

## [0.5.6] - 2026-07-27

Mostly a performance release. On large libraries the app was doing a great deal
of work nobody asked for, and the bigger the library the worse it got.

### Added

- Delete the downloads of your favourites from their ⋯ menu, as albums,
  playlists and discographies already allowed.
- Settings › Downloads shows what the offline copy of your library takes up,
  next to what the downloads themselves take.

### Changed

- The ⋯ menus of playlists, favourites, the queue and artists, and the sort
  sheet, now slide in and out and close by dragging them down, with the same
  grabber the song menu has.
- The song ⋯ menu opens showing one more action before you have to scroll.
- The offline copy of your library no longer grows without end. It keeps your
  playlists, your favourites and whatever has downloads, and it is tidied up
  when the app starts.

### Fixed

- Downloading no longer drags the whole app down. Each finished song was
  recounting every album by walking every song, which on a large library is
  millions of comparisons per song, on the thread that answers your taps.
- Deleting downloads did the same twice over, and asked every screen in the app
  to reload before it had actually deleted anything.
- The app no longer downloads the full contents of every playlist you own on
  every start. It was tens of MB before the first screen had finished loading.
- Android Auto's browse list is no longer built within a second of opening the
  app, fetching the songs of every album on your shelves and every favourite,
  whether or not a car is ever plugged in.
- Storage used no longer measures every downloaded file one at a time, which
  froze the app while it counted and did not even stop when you left the screen.
- The Library no longer sorts its lists again on every redraw and every letter
  typed into its search box.
- Cover art is kept in memory once decoded, instead of being decoded again
  every time it scrolls back into view.
- The full screen player no longer repaints itself twice a second while music
  is playing.
- With more than one library active, shelves ask for what they show instead of
  five times as much, and "Random albums" now takes each library's size into
  account rather than giving them equal turns.
- A large install could open showing placeholders that never resolved, and the
  switch to offline mode could be missing from Settings while the downloads
  were still being read.
- Lyrics are asked for once per song rather than twice, and the next song's are
  no longer requested at the exact moment a track changes.

## [0.5.5] - 2026-07-26

### Added

- Share a song, album or playlist as a link, on servers that allow it.
- Genre screens now have a Songs tab next to the albums, with play and shuffle
  for the whole genre, a grid/list switch and multi-select on the songs.
- Genre chips on album screens; tap one to browse it. Off by default, under
  Appearance.
- Search finds radio stations too.
- Search your playlists, albums and artists from the Library.
- Radio stations show the image the server holds for them, and changing it in
  Resonus uploads it, so every client and Navidrome itself show the same one.
- Delete the downloads of an album, a playlist or a whole discography from its
  ⋯ menu — offline included, and half-downloaded ones too.
- A warning when Android's battery optimization is restricting the app, which
  is what usually stops playback in the background. Switch under Playback.
- Grid or list in an artist's full discography, remembered.
- "Play discography" in chronological order, from the artist's ⋯ menu.
- "Good night" as a greeting in the small hours.
- The Russian translation is complete again.

### Changed

- The song ⋯ menu opens showing the actions most used and grows when pulled up;
  its grabber closes it from anywhere in the list.
- Search asks what you want to listen to instead of listing what it can find —
  it finds more than it used to say.
- The search bar in Browse albums and artists is simply there, instead of
  appearing when you pull the grid down.
- Removing a download, turning on auto-download and clearing an album's
  downloads ask first. Downloading from a ⋯ menu now says how much space it
  will take, as the album's own screen already did.
- The player's background is blurred cover art by default.
- Shuffle sits next to play on the artist screen and lights up when it's on.
- «Rate» shows in the song menu by default.
- "Help translate" opens the translation guide.

### Fixed

- Downloading no longer rewrites the entire download catalog for every single
  song, which froze the app on large libraries and left deletions looking like
  they had done nothing until a restart.
- With more than one library active, album lists no longer read every library
  whole just to show twenty albums.
- Finishing a download no longer sends the app off to re-fetch everything from
  the server.
- Cover art is no longer downloaded twice, once to show and once for the colour.
- A mix stays anchored to the song it started from instead of drifting further
  from it with every batch.
- Mixes range across artists instead of turning into one artist's discography.
- A mix that finds nothing says so instead of announcing it started.
- Home shelves order across libraries instead of taking turns, so a small
  library no longer crowds out a big one.
- The saved library filter no longer arrives too late to be applied, which
  showed libraries you had disabled for the rest of the session.
- "Recently played" no longer pads itself with albums you have never played.
- Offline search ranks by what actually matched: an artist by name comes before
  one that merely has a song with that word in the title.
- One search history per account instead of one per mode, so the same artist no
  longer shows up twice with only one of them opening.
- Album, artist and playlist screens keep a way back while they load or fail.
- Playback survives the screen turning off.
- Seeking works on streams the server transcodes on its own.
- A profile's settings, pins and downloads are no longer wiped by another
  profile's.
- Multi-disc albums keep their order and disc subtitles offline.
- The cover swipe no longer wraps past the ends of the queue.
- The cover and controls no longer jump when the player opens.
- The progress bar recovers after a track changes with the app in the
  background.
- Casting a lossless track to a speaker that only takes MP3 — Sonos among
  them — no longer fails outright, and a speaker that waits to be told to
  play is now told, instead of sitting silent while the app showed it
  playing.
- The same speaker no longer appears twice in the cast list.

## [0.5.4] - 2026-07-24

### Added

- The Russian translation is now complete.

### Changed

- Resonus is now released under the GPL-3.0-or-later license, so anything built
  on it stays free under the same terms.

### Fixed

- A long value on the right of a settings row squeezed the label until it
  wrapped one letter per line. Most visible in Russian, where the strings run
  longest.

## [0.5.3] - 2026-07-24

### Added

- Blurred cover art as a background for the player and the lyrics screen.
- Show non-square artwork whole instead of cropped to a square.
- Swap the player's favourite and ⋯ buttons, putting the menu within reach.
- Album and year on their own line in the player.
- Refresh a playlist from its ⋯ menu, so smart playlists pick again.
- Close a song's ⋯ menu by swiping it down.
- A ⋯ menu on Favourites, with the same actions as a playlist's.
- Italian translation, and fixes to the Russian one.

### Changed

- Player, Quality & playback and Appearance settings regrouped by what they
  affect.
- The artist's shuffle now covers the whole discography, not just top tracks.
- Dragging the player down reveals the screen behind it.
- Library chips scroll when they don't fit.

### Fixed

- "Appears on" was empty on servers that list collaborations in the discography.
- Playlist covers were replaced by a track's album art offline.
- Starting a mix from the current song restarted it.
- The "playing from" header vanished once Android killed the app.
- Queue covers blinked on every track change.
- Headphone next/previous buttons now skip through the queue.
- Casting finds devices more reliably, and fixes the volume overlay and
  skipping from a Bluetooth device.
- Various smaller fixes and polish throughout.

## [0.5.2] - 2026-07-22

### Added

- Russian translation.

### Fixed

- Big performance fix: opening an album, artist or playlist no longer freezes
  the app while it saves a copy of your library for offline. This was the main
  reason the app felt laggy or "stuck" on large libraries, and it got worse the
  more you browsed — those writes are now batched instead of happening on every
  screen. Going offline is much faster too.
- Switching between online and offline no longer wipes the whole cache, so
  screens you've already opened come back instantly.
- The mini player and song lists re-render far less while music is playing,
  cutting jank when the track changes while you're looking at a list.

## [0.5.1] - 2026-07-22

### Added

- Add a whole album, artist, playlist or the current queue to a playlist, from
  its ⋯ menu.
- Auto-download playlists: mark a playlist and the songs you add to it download
  automatically.
- Choose the streaming and download codec separately — Opus, AAC, MP3 or the
  server default — with a new 160 kbps option.
- Optional album and release year line under the title on the player (off by
  default).
- Multi-disc albums now show disc separators with their titles.
- Optional plain-text password authentication, for Subsonic servers that don't
  support token auth.
- Option to hide unavailable (not downloaded) songs in offline mode.

### Changed

- UPnP/DLNA casting now advances the queue, shows lock-screen controls and
  responds to the volume keys.
- All server playlists are cached for offline, not just the downloaded ones.
- Swapped the positions of the star rating and the audio-quality label on the
  player.
- The offline cloud icon was removed from the Home header.
- Contributing a translation is now much easier: languages live in a single
  place, with a contributor guide and a status helper for translators.

### Fixed

- Seeking a transcoded stream no longer restarts the track when you seek right
  after it loads, and it recovers safely if the server support check hiccups.
- The mini player's swipe direction now matches the full player: swipe left for
  the next track, right for the previous.
- The "Show rating" toggle now appears in the player settings in offline mode,
  where ratings already work.
- Favorited albums now appear in offline mode even when none of their songs are
  downloaded.
- Slow, laggy scrolling in long playlists.
- The mini player no longer covers the last row in tab lists.
- Track preloading now warms the original source instead of the transcode.

## [0.5.0] - 2026-07-20

### Added

- Offline mode now mirrors your whole server library, not just downloads:
  favorites, playlists, starred albums and artists all appear. Songs you haven't
  downloaded show greyed out, with their cover, and can still be selected in
  multi-select, so you see everything and play what's on the device.
- Offline edits sync back when you reconnect: favorites, star ratings and
  playlist changes (add, remove, reorder, create, delete, rename) you make
  offline are pushed to the server the next time it is reachable.
- Radio stations can be managed from the app — add, edit and delete — with a
  radio-aware player and custom station artwork stored on the device.
- Quick grid customization: choose its sources (favorites, albums, playlists),
  its size (4, 6 or 8 cards), and turn it off, all from its own settings.
- Choose which tab the app opens on (Home, Search or Library), returning there
  when you reopen the app after a few minutes away.
- Playlists can now appear as a Home section (off by default).
- Star ratings in song lists, with an optional Rate action in a song's ⋯ menu to
  rate without opening the player.
- Subsonic Jukebox mode, to play through the server's own audio output.
- Previous-button behavior setting.
- "Recently added" sort when browsing Albums and Artists.
- "Downloaded" sort that groups downloaded songs together in playlists and
  favorites.
- Optional Favorites explore chip, and a hidden-by-default "Recently played"
  chip on Home.
- Server accounts now go offline automatically and seamlessly when the server
  can't be reached, including falling back to offline when a saved profile is
  unreachable at login; the auto-switch has a toggle.

### Changed

- Downloads and settings are now per account/profile, and offline behavior is
  sturdier.
- The offline indicator is a single subtle crossed-cloud icon next to the
  greeting; the offline toast just says "Offline"; and the switch-to-offline and
  sign-out pills are lighter.
- Discover shows first among the default Home sections.
- The Recent chip on Albums sorts by recently played and refreshes when you
  enter the screen.
- The repeat button now cycles off → repeat one → repeat all, so the first tap
  repeats the current song.
- Switching server address refreshes the library and hands off the currently
  playing track seamlessly.
- Delete is separated from the other playlist-menu actions by a divider.
- The Downloads settings section is hidden in the local profile.

### Fixed

- Playlist song removal is hardened against index drift, so the right song is
  removed even if you go offline mid-edit.
- Random artists and Discover reshuffle on pull-to-refresh on Home.
- The password field no longer forces an uppercase keyboard, and revealing
  search gives a single haptic.

## [0.4.0] - 2026-07-17

### Added

- Built-in equalizer, with the device's presets, a slider per band and a reset
  to flat (Quality & playback).
- Home sections can now be shown, hidden and reordered, with three new rows off
  by default: Discover (albums you played a while ago but not lately), Random
  albums and Random artists.
- The Home explore chips can now be shown, hidden and reordered too, and a new
  Shuffle chip plays random songs from your library straight away.
- Start mix on a song's ⋯ menu: the song plays at once and the queue keeps
  filling with music like it. The queue header shows a button to stop it.
- Shuffle button on the genre screen, to play a genre at random.
- Choose which actions appear in a song's ⋯ menu (Appearance).
- Configurable swipe actions on song rows, in both directions: add to queue,
  play next, add to favorites or open the options menu.
- Network settings (experimental): several server addresses with automatic
  switching.
- Choose what tapping the player cover does, including showing the lyrics in
  place.
- Lyrics entry in the player's ⋯ menu.
- Bulk downloads can be stopped, keeping whatever already finished, and they
  start downloading almost immediately instead of after a long scan.
- Browsing artists now shows a grid of artist cards with sorting by name,
  recently played, most played or random.
- Grid or list when browsing albums and artists, from a button in the header.
  Each screen remembers its own.
- Search when browsing albums: pull down at the top of the list to find an album
  anywhere in your library.
- Download an artist's whole discography from their page, with progress and the
  option to stop it.
- The Home greeting can be hidden, or replaced with your own text, under
  Appearance › Home › Greeting.
- More accent colors in the palette.
- Pressing the Search tab when you are already on Search brings up the keyboard,
  so you can start typing without reaching for the box. Arriving from another
  tab it takes two presses, which leaves Browse all in peace on the first one.
- Preload upcoming tracks (Quality & playback, off by default): the next few
  tracks are requested ahead of time so they start instantly, even when you skip
  several ahead. Aimed at proxy servers like Octo-Fiesta, or slow sources that
  only fetch a track the first time you play it.

### Changed

- The "Show explore chips" switch is replaced by a switch per chip. If you had
  the chips hidden they stay hidden after updating.
- Online lyrics lookup is now on by default.
- The cover-tap and skip-button settings are now dropdowns instead of long
  lists of options.
- Only favorited albums can be pinned.
- Recently played now appears on Home in local mode, and an artist's Popular
  songs are ordered by your play count there.
- Settings screens no longer offer switches for things that don't exist in
  local mode.
- The artist's Popular songs line up with the rest of the lists instead of
  running edge to edge.
- The filter when browsing artists now stays out of the way until you pull down
  at the top of the list, the same gesture playlists and favorites use.
- The sleep timer fades the music out over its last seconds instead of cutting
  it dead.
- Download confirmations now estimate how much space they need, and say so when
  the device may not have enough.
- The sleep timer says how long is left rather than the length you picked, and
  starts counting down from the first second.
- Scanning your device or folder for music is faster: it no longer reads the
  embedded cover of every single song only to keep one per album.
- The local scan's progress bar moves steadily instead of in jumps, counts
  files while it is still finding them, and stays up until the covers are ready
  rather than leaving you on a full bar with nothing happening.
- Browsing albums and browsing artists now offer the same sort chips in the
  same order, and both open on Recent. Sorting albums by artist is gone; browse
  by artist from Artists instead.

### Fixed

- The accent color now repaints Settings immediately instead of waiting for you
  to leave and come back, and the toast's Undo, the error screen's Retry button
  and the login button no longer stay stuck on the default green.
- Settings dropdowns now open flush against their row instead of floating above
  it, and scroll when there isn't room.
- The artist Shuffle button now really shuffles instead of starting with the
  artist's top track every time.
- A mix no longer runs out quietly: it falls back to the artist's tracks and
  then to the genre, and it survives closing the app.
- Clearing the queue now stops a running mix instead of leaving it on but
  unable to grow.
- The artists grid in random order no longer reshuffles itself while music
  plays.
- The favorite heart no longer sticks on album rows after unfavoriting.
- Downloaded cover art now shows offline in server mode.
- Long-pressing a song to enter multi-select now keeps that song selected.
- Bigger tap target on the song row's ⋯ button.
- German and Catalan translations for the newest screens.
- The Autoplay setting no longer claims something a mix contradicts.
- Home and the other screens show a local scan's new music and covers as soon
  as it finishes, instead of waiting for you to pull down and refresh.
- A failed download is no longer saved as if it were the song. Servers report
  some failures with a success code, so the error text was being written to
  disk as the track — and as the album art — marked as downloaded and never
  retried. You would only have found out with no signal, which is when it
  matters most.
- Removing the last downloaded song of an album now leaves that album's screen
  instead of stranding you on an empty page with an internal id for a title.
- Crossfade no longer goes silent in the background. The incoming track's volume
  ramp ran on a timer that Android freezes while the app is backgrounded, so the
  next song came up muted until you reopened the app; it now keeps fading
  correctly with the screen off.
- Playback now pauses when you unplug headphones or a Bluetooth device
  disconnects, instead of suddenly blaring out of the speaker. It used to pause
  only sometimes, on some Bluetooth disconnects, and never on a wired unplug.

## [0.3.1] - 2026-07-12

### Added

- Separate streaming quality for Wi-Fi and mobile data, with new 96 and 64 kbps
  options for tighter data caps.
- Skip back/forward buttons in the player, with a choice of 5, 10 or 30 seconds
  (off by default).
- Press and hold the play button to stop and clear the current playback.
- Setting to show or hide the explore chips on Home.

### Changed

- Reorganized Settings into clearer sections across Player, Quality & playback,
  Downloads, Library and Appearance, with Font moved to its own screen.
- The add-to-playlist sheet is now taller so long playlist lists aren't cramped.

### Fixed

- Downloaded songs now play from disk in server mode, so downloads work
  offline.
- Sorting a playlist by album now respects disc numbers on multi-disc albums
  instead of interleaving tracks.
- The colored-lyrics setting is now honored by the lyrics card in the player,
  not just the full-screen lyrics.
- The player rating row no longer pushes content off screen when every element
  is enabled.
- The keyboard no longer covers the search bar on the add-to-favorites screen.
- Centered the sort chip labels on the Albums screen.

[0.5.2]: https://github.com/juananzzz/resonus/releases/tag/v0.5.2

[0.5.1]: https://github.com/juananzzz/resonus/releases/tag/v0.5.1

[0.5.0]: https://github.com/juananzzz/resonus/releases/tag/v0.5.0

[0.4.0]: https://github.com/juananzzz/resonus/releases/tag/v0.4.0

[0.3.1]: https://github.com/juananzzz/resonus/releases/tag/v0.3.1

## [0.3.0] - 2026-07-11

### Added

- Reorder playlists by dragging, with per-list sort options (Custom / Recent)
  that are remembered.
- Haptic feedback on key actions (off by default, under Appearance).
- App font picker with six fonts, including Typewriter and Casual.
- Folder browsing for Subsonic servers (optional, in Settings).
- Search inside playlists and favorites by pulling down at the top of the list.
- Add-to-favorites screen to star your most played, recent or suggested songs
  in batch.
- Multi-select in playlists, favorites and albums, with undo for destructive
  actions.
- An "Appears on" section on the artist screen.
- ReplayGain volume normalization.
- Change playlist covers from the fullscreen viewer, marquee titles in the mini
  player, queue whole albums or playlists from their menu, a keep-screen-on
  option, a download-over-Wi-Fi-only setting, and more visibility toggles in
  Settings.
- Catalan translation.

### Changed

- Playlists default to Custom sort, like Spotify.
- Song duration is hidden in lists by default.

### Fixed

- Tapping a lyrics line to seek now responds reliably, and the auto-scroll
  animates smoothly on phones with reduced system animations.
- Seeking in transcoded streams.
- The audio quality badge reflects the transcoded stream instead of the source
  file.
- The mini player's dynamic color now matches the player screen.
- Honest scrobbling: correct now-playing updates and Last.fm threshold.

[0.3.0]: https://github.com/juananzzz/resonus/releases/tag/v0.3.0

## [0.2.2] - 2026-07-07

### Added

- Per-library visibility toggles for multi-library servers: pick which
  Navidrome libraries appear across the app (Home, Library, Search, Favorites).
- 1–5 star rating bar in the player (opt-in; off by default).
- Grid view mode for the Library.
- New Theme settings section with an accent color picker.
- German translation.
- Loading skeletons on the Genres screen and the browse and home album/artist
  lists.

### Changed

- The audio quality label is now a player-only toggle instead of appearing on
  every song row.
- Audio fades in and out when you pause or resume inside the app.
- More breathing room between the settings section rows.

### Fixed

- Shuffle play could show a different track than the one actually playing, and
  the shuffle button stayed lit on unrelated albums and playlists.
- The About screen no longer labels the version as beta.

### Removed

- Chromecast support, removing the last proprietary dependency (a step toward
  F-Droid). Casting to UPnP/DLNA devices is unaffected.

[0.2.2]: https://github.com/juananzzz/resonus/releases/tag/v0.2.2

## [0.2.1] - 2026-07-06

### Added

- Tap the cover art in the player to open the full-screen lyrics.
- Artist picker for songs and albums with more than one artist.
- Loading skeleton for the genre cards in Search.

### Changed

- Reworked the mini player gestures: swipe down to dismiss, swipe sideways to
  skip tracks.
- Split the queue into clear sections (now playing, next in queue, next from
  the source).
- Polished the lyrics screen with Apple Music-style line focus and previous /
  next controls.
- Full-screen lyrics now start centered instead of pinned to the top.
- Opening the lyrics now jumps straight to the current line instead of doing a
  fast scroll from the top.
- Softened the cover-derived background color so text and controls stay legible
  on any artwork.

[0.2.1]: https://github.com/juananzzz/resonus/releases/tag/v0.2.1
