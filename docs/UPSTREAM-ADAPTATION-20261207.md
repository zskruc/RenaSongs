# Resonus upstream adaptation / Resonus 上游适配

Candidate `0.8.8.1-preview.25`, Android versionCode `204`.
The review covers `abcdd8d2e51c917c20a708cfb1ed7ed18b7cabaa` through
`d599c1cf71c1f0112150f3a6b2e943e8a618e962` on upstream `main`.

| Upstream | RenaSongs |
| --- | --- |
| `6093aa39` | Play Next retains the insertion order of individually added tracks. |
| `b05e0b32` | Playlist permissions and ownership labels use the same case-insensitive comparison. The account and fresh tracklist guards still apply. |
| `0ac91b76` | Recover a silent local resume once under the originating playback operation. |
| [#372](https://github.com/juananzzz/resonus/pull/372) | Each podcast episode row subscribes to its own download state. |
| `4ae55b2d` | Retry a confirmed transcode refusal with the original file through the existing download queue. |
| [#374](https://github.com/juananzzz/resonus/pull/374) | Show unfinished and new episodes from favorited podcasts in the configurable Home shelf. |
| `81f37d16` | Select lyric lines and share them as plain text in the full lyrics views. |
| `00726a58` | Count natural track endings for the sleep timer. A manual skip does not consume a track. |
| `af371903..d599c1cf` | Add a live preview for Player, Lyrics and Queue with shared settings and player-appearance defaults. |
| `58fb0f57` | Add four song shortcuts to RenaSongs' existing glass menu with its registered press and drag targets. |
| [#376](https://github.com/juananzzz/resonus/pull/376) | Keep bounded, local, account-scoped queue history with restore, explicit save and removal. A bounded saved window includes the actual playing occurrence. |
| [#371](https://github.com/juananzzz/resonus/pull/371) and `183a53fc` | The cover-path and color caches are already bounded, and playlist headers already show the owner. |

The reported fixes were adapted from the existing RenaSongs release. The upstream
password change was reverted on its own branch. Discord identity, upstream
default settings, and unrelated layout and localization changes were excluded.
The repository's older global review marker was retained because this review
covered the range above.

The local shelf keeps up to ten queues per profile and up to 500 tracks
per queue, including the exact playing occurrence when the source is longer.
The card resumes at the saved position. Manual saves use the same storage cap.
Multiple-song sleep timers apply to local playback of music with a known
duration. Remote outputs retain their existing timer capabilities.

Android motion, real playback and device installation are separate from the
unit-test and build checks for this candidate.
