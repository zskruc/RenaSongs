# RenaSongs 205 follow-up / 205 上游适配与修复

Base: RenaSongs 204 (`6eb3d430`), with Resonus `d599c1cf` as the upstream review point.
Candidate: `0.8.8.1-preview.26`, Android versionCode `205`.

| Source | Adaptation |
| --- | --- |
| 204 Samsung test and [#376](https://github.com/juananzzz/resonus/pull/376) | Lyrics selection counts lines. Two Home shelves share their ten-item limits with settings. Newly saved mixed queues retain mix origin, seed and per-track marks. Earlier history remains readable. |
| [#377](https://github.com/juananzzz/resonus/issues/377), `20084b8e` | Sort server and local directory names naturally; preserve the order of the songs inside. |
| `b4b0971c`, `348e08bc` | Show guest credits in the artist's popular rows and fit genre titles/counts within existing cards. |
| `c36bddd7`, [#364](https://github.com/juananzzz/resonus/pull/364) | Upcoming/played queue rows support swipe removal with Undo. The current track still requires its explicit control. Android Fabric's queue and playlist reorder surfaces use smaller edge-autoscroll steps at the same configured rate. |
| [#356](https://github.com/juananzzz/resonus/pull/356) | Show downloaded favorites as an optional filter for favorite albums and podcasts. One downloaded track qualifies an album, and one downloaded episode qualifies a show. Playlist and navigation structure stays under RenaSongs' existing settings. |
| [#329](https://github.com/juananzzz/resonus/pull/329) | Keep the current focus policy. On the Samsung speaker, both controlled Android focus requests were granted: music stayed playing for a duck-allowed interruption, and paused/resumed for one requiring a pause. Bluetooth routing requires a separate device test. |

Queue history saved by 204 cannot reconstruct provenance it never recorded.
The edge-autoscroll configuration is 25.6 points per 16 ms on Android Fabric,
compared with the library default of 80 points per 50 ms. These values define
the configured rate. They do not measure handset frame pacing.
