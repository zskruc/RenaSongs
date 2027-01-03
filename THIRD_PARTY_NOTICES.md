# Third-party notices

## Native button-to-menu liquid morph

Menu and popup motion adapts [rit3zh/expo-glass-custom-menu](https://github.com/rit3zh/expo-glass-custom-menu),
pinned revision `0021efd8ab0d068f155bbdac62c5f673ccc39a24`.
Its MIT copyright notice is Copyright (c) 2015-present 650 Industries, Inc. (aka Expo).
The complete original license is preserved in
[modules/liquid-glass/EXPO_GLASS_CUSTOM_MENU_LICENSE](./modules/liquid-glass/EXPO_GLASS_CUSTOM_MENU_LICENSE).

`GlassSpring`, `GlassMotion`, `GlassMorphTuning`, `GlassMorphFrame`,
`GlassGaussianField` and `RoundedField` are ported to
`modules/liquid-glass/android/src/main/java/expo/modules/liquidglass/menumotion/`
with package/import adjustments. `GlassMorphOutline` and `MenuMorphView` adapt
the upstream field and motion to arbitrary React Native content and the existing
Resonus glass renderer. Source geometry, default spring channels, shape fusion
and independent content reveal run on Android's frame callback. The upstream
demo app, menu data model and material shader are not bundled; existing material
profiles, saved optical parameters and final popup layouts remain in use.
The follow-up also ports the upstream foreground portal shader, field texture,
scale-corrected content blur and frame-clock policy, with a RenderNode bridge
for arbitrary RN content and an ownership-safe snapshot of plain triggers.
See [integration notes](./docs/MENU-MORPH-181.md) for coverage and limitations.

## Optional official artist-name artwork

Artist-name wordmarks are optional runtime artwork from the verified artist's
public Apple Music metadata, not bundled fonts, generated imitations or APK
assets. Original PNG color, texture and alpha are preserved. A matching photo
asset or bounded local same-photo verification is required before accepting
metadata behind a server proxy. Artwork remains the property of its respective
rights holders; absence or cache/network failure falls back to the normal name.
The app's independent resolver and renderer are not Apple SDK implementations.

## Volta-inspired optional Apple Music browse style

The optional `Apple Music style` layout references
[countervolts/Volta](https://github.com/countervolts/Volta), pinned commit
`c627a89c703e06101e105e672999ae6e6f303e57` (GPL-3.0). The original GPL license
is retained in [licenses/VOLTA-GPL-3.0.txt](./licenses/VOLTA-GPL-3.0.txt).

Resonus adapts the artwork-led Home and classified Library layout, the
`ArtistHeroComposition` clear-image/blurred-image/gradient arrangement from
`Sources/Volta/Views/ArtistDetailView.swift`, and the centered artwork,
metadata and action hierarchy from `AlbumDetailView.swift` to React Native.
Implementation lives in the optional branches of the browse routes,
`TrackListView.tsx` and `src/components/volta/`. The original SwiftUI app and
its playback, downloads and server implementations are not bundled. Resonus
retains its own data sources, virtualized lists and existing player/dock.
No Volta screenshots, artist photos, Apple fonts or Apple image assets are
included in the APK by this adaptation. Existing third-party notices and
their licenses remain applicable.

## Optional Primuse album and playlist presentation

The selectable `Primuse` album/playlist styles adapt
[chenqi92/primuse](https://github.com/chenqi92/primuse), pinned commit
[`294e3f55b2625832a2118cb2a19f15996a87f3f5`](https://github.com/chenqi92/primuse/tree/294e3f55b2625832a2118cb2a19f15996a87f3f5).
Copyright (c) 2026 Welape. The complete upstream MIT license is retained
unchanged in [licenses/PRIMUSE-MIT.txt](./licenses/PRIMUSE-MIT.txt).

`AlbumDetailView`, `CoverTintProvider`, `ThemeService`,
`ArtworkAccentPixelPolicy` and `LibraryDetailTintPolicy` inform the centered
cover, album/artist metadata hierarchy, local artwork field and album color
mapping in `src/components/primuse/`, `src/lib/primuseAlbumLayout.ts`,
`src/lib/primuseAlbumPalette.ts`, `src/hooks/usePrimuseAlbumPalette.ts`, and
`modules/amll-background/android/src/main/java/expo/modules/amllbackground/PrimuseAlbumArtwork*.kt`.
The playlist presentation and personal frequently played section are Resonus
integrations using existing library/playback data.

This React Native/Kotlin adaptation does not embed Primuse's SwiftUI runtime,
playback/server stack, fonts, artist photos or album art. Static Android image
sampling, color quantization and Gaussian blur are platform adaptations, not
a claim of pixel equivalence to SwiftUI or Apple's private implementation.
Existing playback, recycled lists, dock and saved glass profiles remain in
use. These MIT portions do not replace the separate licenses for Resonus,
glass, AMLL controls or other existing components. Scope and validation:
[preview.14 release notes](./docs/RELEASE-0.8.5.2-preview.14.md).

## Automatic theme color from album artwork

The artwork theme in `src/lib/artworkAccentPalette.ts` and its contrast
adjustment in `src/theme/index.ts` adapt the hue-selection and readability
policies from the MIT-licensed Primuse revision
[`1287334d22c00bbf864f35928ed67f1afd427de8`](https://github.com/chenqi92/primuse/tree/1287334d22c00bbf864f35928ed67f1afd427de8).
Copyright (c) 2026 Welape. The [Primuse MIT notice](./licenses/PRIMUSE-MIT.txt)
covers this reference. This adaptation uses TypeScript and RenaSongs' own
artwork cache, theme settings and playback state.

## Duplicate song review

The metadata grouping, retention choices, and audition controls independently
implement the behaviour of [Primuse's duplicate songs view](https://github.com/chenqi92/primuse/blob/74ad58d9dba33e92538ba3284cbdb6e942e28125/Primuse/Views/Settings/DuplicateSongsView.swift)
by Welape. The Android app uses its own local visibility index and download
catalogue. No Swift code or assets are bundled.

## Primuse lyric preferences and playback

The lyrics settings sections, current-line artwork tint, word timing estimates,
interlude cues, syllable effects, word-level source discovery, and playback
checks adapt [Primuse at 74ad58d9](https://github.com/chenqi92/primuse/tree/74ad58d9dba33e92538ba3284cbdb6e942e28125).
Copyright (c) 2026 Welape. The [MIT notice](./licenses/PRIMUSE-MIT.txt) applies.
The Android implementation uses RenaSongs' existing local storage, rendering,
metadata and on-device translation services.

## Primuse lyric motion and depth effect

The word-level lyric sweep and bounce in `src/components/KaraokeWords.tsx`,
and the inactive-line blur policy in `src/lib/lyricMotion.ts`, are adapted
from the Primuse project:

Copyright (c) 2026 Welape

MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## AM++ phone dock input, geometry and selected material

The optional AM++ reference appearance adapts phone mini-player/navigation
geometry, spring rebound, content cross-fades and capsule material rules from
[Zennmn/AM-plus-plus](https://github.com/Zennmn/AM-plus-plus), commit
`36dd119950b001883d3e31e17586f545d404a7c1`. The earlier adaptation used
[Kifranei/AM-plus-plus](https://github.com/Kifranei/AM-plus-plus), commit
`97fa2e4efc9ec7476daca383221f55b5d10f847c`.
Those AM++ changes are licensed under GPL-3.0, compatible with this project's
GPL-3.0-or-later distribution under GPLv3; see LICENSE. Original Kyant
Backdrop/catalog code remains Apache-2.0, with its existing notices retained.

Ported files include GlassBarCollapse.kt, GlassBarCollapseLayout.kt,
GlassTabGeometry.kt, GlassScrollCollapse.kt and GlassTouchCollapseTracker.kt,
with their source regression tests. GlassBarCollapseInput/Controller's page,
boundary, velocity and fling ownership is adapted in AmPlusDockScrollInput.kt.
NativeLiquidButton.kt, GlassNavigation.kt and LiquidBottomTabs.kt supply the
native material/refraction-row adaptation; integration and control ownership
are implemented for Resonus rather than Apple Music/Xposed. No Apple image
resources or AMLL tablet-media implementation is included in this adaptation.

Source-to-integration mapping at the pinned Zennmn commit:

| Source | Integration in this repository |
| --- | --- |
| `app/.../GlassBarCollapseInput.kt` and `GlassBarCollapseController.kt` | `modules/liquid-glass/.../AmPlusDockScrollInput.kt` adapts window/page ownership, scroll boundaries and fling intent. `TabsMotionHosts.kt`, `LiquidGlassModule.kt`, `modules/liquid-glass/index.tsx` and `src/hooks/useLiquidDock.tsx` connect these decisions to Resonus's shared UI-thread spring through scalar JSI calls. |
| `app/.../GlassScrollCollapse.kt` and `GlassTouchCollapseTracker.kt` | Native policies with the same file names retain the source's signed accumulator, axis/slop tracking, reversal and release-velocity behavior. |
| `glass/.../GlassBarCollapse.kt`, `GlassBarCollapseLayout.kt` and `GlassTabGeometry.kt` | Native policies with the same file names and `AmPlusDockGeometry.kt` map the source's continuous capsule, mini-player, search and tab geometry onto Resonus views. |
| `glass/.../LiquidBottomTabs.kt` | `LiquidBottomTabsMaterial.kt` and `AmPlusSelectionMotion.kt` adapt the independent refraction row and velocity × press deformation. `AmPlusTabForeground.kt` records real RN labels/glyphs; `AmPlusSelectionOverlay.kt` draws the selected lens after that visible row. |
| `backdrop/.../ViewBackdrop.kt` | The hardware foreground bridge in `AmPlusTabForeground.kt` follows the source's `RenderNode` recording approach. The original Kyant/Backdrop portions remain Apache-2.0, including the upstream `65ab177e90e5c1d8c62e70cf7755841982da65f6` attribution retained by AM++. AM++ additions retain their GPL-3.0 attribution. See the retained [AndroidLiquidGlass license](./modules/liquid-glass/ANDROID_LIQUID_GLASS_LICENSE). |

Native destination files above are under
`modules/liquid-glass/android/src/main/java/expo/modules/liquidglass/`.
Host playback, navigation, window observation and event ownership are adapted
to Resonus. Existing Custom parameters and non-AM++ appearances remain in use.
This is a source adaptation, not execution of the complete Xposed module,
Apple Music host or Apple resource bundle. AM++ lyric blur was not ported;
the existing Resonus/Primuse-derived lyric treatment remains in use.

## AM++ media companion and full-player palette

Floating popup recipes in `src/theme/playerGlassRecipes.ts` and the native
media popup/menu material variants, plus
`modules/media-controls/android/src/main/java/expo/modules/mediacontrols/SystemAudioOutput.kt`,
are adapted from [Kifranei/AM-plus-plus-media-plugin](https://github.com/Kifranei/AM-plus-plus-media-plugin),
commit `b9e043c10ee8bdba62f155acba296be566b9b71d` (GPL-3.0).
Resonus implements its own playback integration, system-volume lifecycle and
quality card. The light popup fill follows the current theme rather than the
reference plugin's always-dark popup host. No Apple speaker/AirPods images,
Apple Music code, Xposed hooks or companion resource bundles are copied.

The optional full-player Oklab roles and stable-artwork timing in
`src/lib/playerPalette.ts` are adapted from
[Kifranei/AM-plus-plus-monet-plugin](https://github.com/Kifranei/AM-plus-plus-monet-plugin),
commit `0408c9f9dc7d6f4f893e22f847f60dc443cf9f70` (GPL-3.0).
Oklab conversion credits Björn Ottosson's public-domain reference. Resonus
reuses its existing cover-color extraction; it does not duplicate the plugin's
24×24 quantizer, resource hooks or global theme injection. These additions are
distributed under GPLv3 with the rest of this GPL-3.0-or-later project; see LICENSE.

## AMLL player controls and artwork-background reference

The player control adaptation uses
[amll-dev/applemusic-like-lyrics](https://github.com/amll-dev/applemusic-like-lyrics),
pinned commit [`5fee356362353dbb24ce9bea3a62536478040de7`](https://github.com/amll-dev/applemusic-like-lyrics/tree/5fee356362353dbb24ce9bea3a62536478040de7).
`packages/react-full/package.json` declares **AGPL-3.0-only**. No separate
MIT/Apache license for this package or its bundled control SVGs was found.
The complete upstream license is retained in
[licenses/AMLL-AGPL-3.0.txt](./licenses/AMLL-AGPL-3.0.txt).

The following native portions are adaptations of that AGPL source:

- `src/components/AmllPlayerControls.tsx` and `src/lib/amllPlayerControls.ts`:
  `PrebuiltLyricPlayer/index.tsx`, `PrebuiltLyricPlayer/index.module.css`,
  `MediaButton/index.tsx` and CSS,
  `ToggleIconButton/index.tsx` and CSS, `MenuButton/index.tsx` and CSS, and the
  horizontal layout's footer ordering. Original copyright remains with the
  AMLL contributors.
- `assets/amll-controls/`: the selected upstream transport, shuffle/repeat,
  lyrics, queue, output and More SVGs. `PROVENANCE.json` records each exact
  source path, fixed commit, original SHA-256 and adapted SHA-256.

SVG provenance is limited to the files published by AMLL: its source and the
original toggle-icon addition commit
[`208ac5124022ff4c61348472bbeb158770919826`](https://github.com/amll-dev/applemusic-like-lyrics/commit/208ac5124022ff4c61348472bbeb158770919826)
(Steve-xmh, 2024-09-11) contain no separate icon attribution/license or Apple/SF
export metadata. Their original drawing/font source has not been independently
established. The package's AGPL declaration is not represented as an Apple
permission or a new license for Apple's SF Symbols. No Apple symbol package,
font or private asset archive was imported.

The AGPL-derived portions retain AGPL-3.0-only. Resonus's existing sources retain
their GPL-3.0-or-later notices and the root LICENSE is preserved. Combining the
GPLv3 and AGPLv3 portions uses their section 13 permission; the combination must
satisfy the AGPL's source-availability requirements, including its network-use
requirement where applicable. Distributions of this combined preview must
provide the complete corresponding source and both applicable license texts;
this notice does not relicense the remaining original Resonus code.

Native adaptation boundaries:

- Existing Resonus playback, queue, lyrics and output callbacks remain in use;
  AMLL's web runtime and playback/state-management dependencies are not embedded.
- Expo Image's existing AndroidSVG support draws the original SVG paths; no
  WebView, icon-font substitution or full upstream asset/source tree is added.
  The static native assets replace only `currentColor` paint values with
  `#FFFFFF`, since Expo Image's Android SVG tint adapter does not replace that
  paint type. Existing explicit white paint, path geometry, viewBox, transparent
  areas and fill/clip rules remain unchanged; the controls need no runtime tint.
- Control sizing and spacing retain the compact Resonus layout rather than the
  upstream desktop CSS scales. SVG whitespace is accounted for so phone skip
  arrows are about 36dp, play about 46dp, modes about 22–28dp and utility artwork
  about 24dp. Selected plates retain the actual upstream cutout artwork.
- Short native press/release feedback uses 80/140ms timing, with callbacks
  dispatched immediately on the confirmed press. The source's long click bounce
  and skip-arrow entrance animation are not included. Reduced-motion preferences
  are respected and stale/inactive control callbacks are rejected.
- Hit targets are at least 44dp and very narrow rows can scroll. Earlier
  previews deliberately used a requested five-button portrait arrangement,
  differing from upstream; that arrangement is historical. The current `.15`
  retains `.14`'s three transport buttons in portrait and landscape, with
  shuffle/repeat modes available in More. Native seek/system-volume slots and
  accessibility text sizing remain Resonus integrations.

The artwork field and the other previously reviewed native player components
were visually informed by the same project's layouts and Mesh treatment. Their
independently written native implementation does not import AMLL's renderer,
shader, control-point preset arrays or lyric animation engine. This paragraph
does not apply to the newly adapted control files/assets listed above.

Source boundaries and preview validation are documented in
[AMLL player preview](./docs/AMLL-PLAYER-PREVIEW.md). This adaptation does not imply
AMLL or Apple endorsement, or use of Apple's private rendering implementation.

## AppleMusicStylePlayer artwork transition

The optional mini-player/full-player transition adapts geometry and gesture
rules from [f728743/AppleMusicStylePlayer](https://github.com/f728743/AppleMusicStylePlayer),
pinned commit [`a0b5631417dec05d092c3c61df4679ed361743bf`](https://github.com/f728743/AppleMusicStylePlayer/tree/a0b5631417dec05d092c3c61df4679ed361743bf).
Copyright (c) 2025 Alexey Vorobyov. The complete upstream MIT license is retained
unchanged in [licenses/APPLE-MUSIC-STYLE-PLAYER-MIT.txt](./licenses/APPLE-MUSIC-STYLE-PLAYER-MIT.txt).

`ExpandableNowPlaying.swift`, `CompactNowPlaying.swift`,
`RegularNowPlaying.swift` and `NowPlayingBackground.swift` inform
`src/lib/appleMusicPlayerTransition.ts`, `src/hooks/useAppleMusicPlayerMotion.ts`,
`src/components/PlayerArtworkOverlay.tsx` and
`src/components/PlayerUnderlayTransform.tsx`, with integration into the existing
mini/player route lifecycle. The adaptation uses one artwork overlay between
measured endpoints, an independently clipped fixed-layout background and the
source's 300ms/no-extra-bounce intent. Reanimated's critically damped timing is
an approximation of SwiftUI smooth, not the same solver. Source window-depth
geometry is applied only to the originating screen, not the entire navigation
Stack or the player. The native background-only clip container is a Resonus
integration; it imports no SwiftUI/UIKit runtime or private display API.

The existing upward pull from mini-player is a Resonus extension, not a feature
claimed from this demo. Primuse's rejected whole-player transition remains
removed. These MIT portions do not change the separate AGPL/GPL notices for
the existing controls, glass and lyrics. Scope and pending preview validation:
[Apple Music transition](./docs/APPLE-MUSIC-TRANSITION.md).

## LNPopupUI / LNPopupController presentation adaptation

The `.25` Android player presentation adapts the open/close geometry, content
phases and Automatic interaction model of [LeoNatan/LNPopupController](https://github.com/LeoNatan/LNPopupController),
pinned commit [`2e20c7e1bc8990d58d81c74b8a17df9b5b433a1a`](https://github.com/LeoNatan/LNPopupController/tree/2e20c7e1bc8990d58d81c74b8a17df9b5b433a1a).
It was evaluated through [LNPopupUI](https://github.com/LeoNatan/LNPopupUI), its
SwiftUI wrapper at `60853564423524c9ed15cc74c5969d3e1ca666f1`.
Copyright (c) 2015-2025 Léo Natan. The complete upstream MIT license is retained
unchanged in [licenses/LNPOPUPCONTROLLER-MIT.txt](./licenses/LNPOPUPCONTROLLER-MIT.txt).

`Private/LNPopupController.mm` and `Private/TransitionAnimators/` inform the
new LNPopup helpers in `src/lib/appleMusicPlayerTransition.ts`, the shared
presentation progress in `src/hooks/useAppleMusicPlayerMotion.ts`, the parent
header gesture and Mini Player's upward Snap. Geometry helpers from the earlier
AppleMusicStylePlayer adaptation remain attributed above. Full-layout content
and its independently retained background share native clipping bounds; artwork
keeps one measured overlay and the existing atomic endpoint handoff. Optical
profiles and settled player layout are unchanged. Android Reanimated approximates
the 500ms spring intent and maps keyframe phases onto reversible progress; no
UIKit runtime, private portal view or Apple glass implementation is imported.
See [the LNPopup preview scope](./docs/LNPOPUP-TRANSITION.md) for limitations.

## Expo Image static artwork and disk prefetch patch

`patches/expo-image@57.0.3.patch` modifies Expo Image 57.0.3, using the existing Glide bitmap decoders and pool ownership for opt-in first-frame artwork. It separates static and animated cache keys, makes disk-only prefetch download data without a drawable, clears completed/cancelled targets and makes animation starts idempotent. The preview builds `expo-image` from source so the patch is included. Expo Image and the modified files retain the following MIT terms:

The MIT License (MIT)

Copyright (c) 2015-present 650 Industries, Inc. (aka Expo)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Backdrop source capacity backport and FlashList

The preview builds the original Backdrop 1.0.0 source with the pinned AM++
minimum-layer-size and clip-compositing backport. Original Apache-2.0 source,
GPL-3.0 additions, exact commits, modified-file boundaries and complete licenses
are retained in the [vendor provenance](./modules/liquid-glass/android/vendor/backdrop-1.0.0/UPSTREAM.md).

Song-list recycling uses [Shopify FlashList](https://github.com/Shopify/flash-list),
version 2.0.2, distributed under the following MIT license retained from that package:

```text
Copyright 2022-present, Shopify Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

## Optional Minidisc album presentation

The selectable `Minidisc` album page references
[Loriage/Minidisc](https://github.com/Loriage/Minidisc), pinned commit
[`09789242135b6f63a51cab1f3f6207986bb72c3d`](https://github.com/Loriage/Minidisc/tree/09789242135b6f63a51cab1f3f6207986bb72c3d),
`Minidisc/Views/Browse/AlbumDetailView.swift` and
`Minidisc/DesignSystem/MinidiscSpacing.swift`.

Minidisc is Copyright (c) 2026 NO HIT Dev, based on Cassette,
Copyright (c) 2024–2026 Mathieu Dubart, and distributed under MPL-2.0.
The complete license, including its standard exhibits, is preserved in
[licenses/Minidisc-MPL-2.0.txt](./licenses/Minidisc-MPL-2.0.txt).
The referenced source does not attach an Incompatible With Secondary
Licenses notice. The palette/layout adaptations in
`src/lib/minidiscAlbumPalette.ts` and
`src/components/volta/MinidiscAlbumHeader.tsx` retain MPL-2.0 notices.

The React Native adaptation preserves the centered artwork, metadata rhythm,
shuffle/play/download arrangement, grouped favorite/menu toolbar and
cover-derived gradient. Local text contrast is checked at both gradient ends;
artwork is sampled once and scrolling uses the existing recycled list.
No Minidisc image assets, screenshots, app icons, fonts or Swift binaries
are bundled. Spotify pages, Volta album pages, playback presentation and saved
glass parameters remain independently selectable.

## Player layout editor

The controls editor takes design cues from the
[Primuse player controls editor](https://github.com/chenqi92/primuse/blob/74ad58d9dba33e92538ba3284cbdb6e942e28125/Primuse/Views/Settings/NowPlayingControlsEditorView.swift)
(AGPL-3.0). The React Native preview, per-profile layouts, validation and
actions are implemented in RenaSongs and use the existing AMLL-inspired controls.

## Song comments

The Android comment sheet uses
[Primuse's iOS comments layout](https://github.com/chenqi92/primuse/blob/74ad58d9dba33e92538ba3284cbdb6e942e28125/Primuse/Views/NowPlaying/SongCommentsView.swift),
its stream controls and comment rows as design references. The referenced
revision of Primuse is licensed under AGPL-3.0. RenaSongs implements the sheet
independently with React Native Screens, Reanimated and a local blurred artwork
texture. No Primuse executable, account or comment service credentials are bundled.

## Optional library discovery and personal tools

The optional discovery, personal-backup, lyric editing, metadata display correction,
listening-session, shuffle-link and chapter workflows reference the behavior of
[chenqi92/primuse](https://github.com/chenqi92/primuse) at
[`1916718e0acb8706cc8a84d2495503c749d8d47d`](https://github.com/chenqi92/primuse/tree/1916718e0acb8706cc8a84d2495503c749d8d47d).
They are independently implemented for this app's React Native, Android, Subsonic
and local-library contracts; no SwiftUI framework, iOS binary, private Apple API,
Primuse media asset or user library is bundled. The referenced revision identifies
Primuse as AGPL-3.0; its current licensing is distinguished from the earlier MIT
artwork reference documented above. Resonus Glass's own source and existing
third-party notices remain available with the build.

Chinese library search uses [pinyin-pro](https://github.com/zh-lx/pinyin-pro),
version **3.29.5**, by zh-lx. Its MIT license is reproduced in
[licenses/pinyin-pro-MIT.txt](./licenses/pinyin-pro-MIT.txt). Transliterations are
built in explicit background metadata-index batches, not in list-row drawing.

Online radio discovery reads [Radio Browser's public API](https://api.radio-browser.info/).
Directory metadata and station streams remain provided by their respective
operators; discovery does not bundle or redistribute radio audio.

## Optional metadata and audio tools (2026-11-11)

The metadata/source/job and listening tools reference Primuse revision
`a7bcb332d3a7bc5ab66d92819c11f483b17c7ccd` and are independently adapted to
Android and this application's local, source-partitioned data. Metadata edits,
artwork, lyric corrections, CUE copies and analysis results are stored inside
the application. No remote music files or server tags are rewritten.

Custom response parsers use **Mozilla Rhino 1.8.0**, distributed under MPL-2.0,
inside an Android isolated process without network or filesystem bridge access.
Its source is available from [Mozilla Rhino](https://github.com/mozilla/rhino/tree/Rhino1_8_0_Release);
the license is reproduced in [licenses/MOZILLA-RHINO-MPL-2.0.txt](./licenses/MOZILLA-RHINO-MPL-2.0.txt).

Optional on-device lyric translation uses **Google ML Kit Translate 17.0.3**.
Translation is powered by Google Translate. Models are downloaded only after an
explicit action; lyric text is processed locally. See the [ML Kit usage guidelines](https://developers.google.com/ml-kit/language/translation/translation-terms),
[Translation attribution requirements](https://docs.cloud.google.com/translate/attribution)
and [Google Translate](https://translate.google.com).
The unmodified attribution badge files under `assets/google-translate/` are the
files provided in Google's official attribution archive. Google Translate marks
remain Google's trademarks; their inclusion does not imply endorsement.

Word alignment uses only a compatible endpoint configured by the user. Primuse's
private relay, account authentication, paid service or App Attest identity is not
bundled or reused.

## Home editing and settings previews

RenaSongs uses [Primuse's settings views](https://github.com/chenqi92/primuse/tree/2f4d2eea16c3bd385363341987a049f415324036/Primuse/Views/Settings)
and its home editor, section arrangement sheet, hero carousel and
[playback panel order](https://github.com/chenqi92/primuse/blob/2f4d2eea16c3bd385363341987a049f415324036/PrimuseKit/Sources/PrimuseKit/Interface/NowPlaying/NowPlayingCarouselPolicy.swift)
as design references. The referenced Primuse revision identifies its license as
AGPL-3.0-only. The editor and previews are implemented in React Native using
RenaSongs' library, artwork, player settings and Android integrations. The
launcher variants use the existing RenaSongs mark. No Primuse executable,
artwork, account credentials or private services are included.
