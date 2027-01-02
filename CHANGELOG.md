# Changelog

## [0.12.0](https://github.com/mhajder/iina-jellyfin/compare/v0.11.0...v0.12.0) (2027-01-02)


### 🚀 Features

* **sidebar:** browse every library and its folders in a Libraries tab ([372d9ce](https://github.com/mhajder/iina-jellyfin/commit/372d9cef6fc4812cf11ce72033c900cd18a843ba)), refs [#178](https://github.com/mhajder/iina-jellyfin/issues/178)


### 🐛 Bug Fixes

* **sidebar:** keep the folder card buttons in the narrow sidebar ([a35a9e1](https://github.com/mhajder/iina-jellyfin/commit/a35a9e1d01c56e84a86dbb673ef90b41857d9886))


### 📚 Documentation

* add project instructions for coding agents ([ed22507](https://github.com/mhajder/iina-jellyfin/commit/ed225074faf937e0d9ad137a135d816abfecce60))


### 📦 Build

* **deps:** bump minimatch from 11.0.10 to 11.0.31 ([#177](https://github.com/mhajder/iina-jellyfin/issues/177)) ([0c514f1](https://github.com/mhajder/iina-jellyfin/commit/0c514f12456948f5e97e7cebf8a62fd92686a094))

## [0.11.0](https://github.com/mhajder/iina-jellyfin/compare/v0.10.1...v0.11.0) (2026-12-19)


### 🚀 Features

* add an option to open the browser when IINA starts ([#169](https://github.com/mhajder/iina-jellyfin/issues/169)) ([5f2f2d0](https://github.com/mhajder/iina-jellyfin/commit/5f2f2d04ba1327d3a7083830ba7f6d63459e9cb8))
* **sidebar:** artwork-first layout for the Jellyfin Browser ([#171](https://github.com/mhajder/iina-jellyfin/issues/171)) ([8081c1a](https://github.com/mhajder/iina-jellyfin/commit/8081c1a87b6768245f5a4a5c53d587cab7a6a1b6))


### 🐛 Bug Fixes

* keep every address of a server signed in ([#168](https://github.com/mhajder/iina-jellyfin/issues/168)) ([8d98fe5](https://github.com/mhajder/iina-jellyfin/commit/8d98fe5837dfe405ca677cb4b006366552c933a3))
* keep the playlist when switching to another version ([b0148b6](https://github.com/mhajder/iina-jellyfin/commit/b0148b61380cc7d9066594a70b39cb2bc4055e4e))
* keep the server's stream index out of the subtitle file path ([4631fe7](https://github.com/mhajder/iina-jellyfin/commit/4631fe7f74c2bd02e182d03791c37113b5a4aea2))
* match a MediaSourceId written with dashes or in upper case ([bb3756d](https://github.com/mhajder/iina-jellyfin/commit/bb3756d8636235d4fe5263e13ca6e314e0859a25))
* open only web pages from the browser's external links ([a576bcb](https://github.com/mhajder/iina-jellyfin/commit/a576bcb911c64c7192f1d0ddb05a3afa31548666))
* **sidebar:** count a server as reached only when it answers with JSON ([0e72437](https://github.com/mhajder/iina-jellyfin/commit/0e7243730664454497bf562ccdf59dc8d54d6c5d))
* **sidebar:** keep a sign-in under way open when a connect finishes ([c0b4ae0](https://github.com/mhajder/iina-jellyfin/commit/c0b4ae0bb20be0d2ec36a892698692da5424417b))
* **sidebar:** keep the sign-in sheet, Load more pages and songs in place ([ba172d1](https://github.com/mhajder/iina-jellyfin/commit/ba172d101b8a523ddba4ccd1e03bbd067a7f4264))
* **sidebar:** list a new series once in Recently Added ([#172](https://github.com/mhajder/iina-jellyfin/issues/172)) ([1f2e19e](https://github.com/mhajder/iina-jellyfin/commit/1f2e19ec8282cc415a833de49633acae0ff4eae4))
* version switch edge cases with autoplay, slow loads and web links ([27ea114](https://github.com/mhajder/iina-jellyfin/commit/27ea114c13b38afe224c91c73c56634b038aee06))
* wait for the stop report however the item and server are written ([ea750f6](https://github.com/mhajder/iina-jellyfin/commit/ea750f60ea35488d4ebe062a3048b255d7111731))


### 🧪 Tests

* cover the browser page controls and the credits button's next item ([57662a9](https://github.com/mhajder/iina-jellyfin/commit/57662a9ad6d195cce3ce9b47e6062245a76fd28d))

## [0.10.1](https://github.com/mhajder/iina-jellyfin/compare/v0.10.0...v0.10.1) (2026-12-08)


### 🐛 Bug Fixes

* **menu:** refresh the menu from a timer so IINA does not freeze ([365e665](https://github.com/mhajder/iina-jellyfin/commit/365e66539777f8c68e83a0e4c034cd40f24293b0)), closes [#164](https://github.com/mhajder/iina-jellyfin/issues/164)


### 📦 Build

* **deps:** bump minimatch from 11.0.8 to 11.0.10 ([#160](https://github.com/mhajder/iina-jellyfin/issues/160)) ([2b02ea1](https://github.com/mhajder/iina-jellyfin/commit/2b02ea19de8fe8fcb3ba0014a5a67d68b7244722))


### 🧪 Tests

* encode every "#" in the web link test ([378caed](https://github.com/mhajder/iina-jellyfin/commit/378caed48d2a739d318e71c3fd7e6b7a8718b4be))

## [0.10.0](https://github.com/mhajder/iina-jellyfin/compare/v0.9.2...v0.10.0) (2026-12-01)


### 🚀 Features

* mark items watched and favorite from the menu and the browser ([#157](https://github.com/mhajder/iina-jellyfin/issues/157)) ([5687964](https://github.com/mhajder/iina-jellyfin/commit/56879641894f0e72b3f591c72a5f4aed682f0cbb))
* open a series on the season of its next episode ([c2413b6](https://github.com/mhajder/iina-jellyfin/commit/c2413b61071efb884514111fd1337f3cda10049e))
* play Jellyfin web page links opened in IINA ([9b12728](https://github.com/mhajder/iina-jellyfin/commit/9b12728beeeaf820e9bc29cdc4bafa5c2dc0f068))
* refresh the browser quietly when it is shown again ([a7ee1c0](https://github.com/mhajder/iina-jellyfin/commit/a7ee1c0fafcf8b5d1f7c416ecd1c1f364ddeea1d))
* report a seek to Jellyfin as soon as it lands ([1f2b6c1](https://github.com/mhajder/iina-jellyfin/commit/1f2b6c1d8bcc42f74af814292ff9f116ef9a33b4))
* skip intros and credits using Jellyfin media segments ([#152](https://github.com/mhajder/iina-jellyfin/issues/152)) ([d8f12a4](https://github.com/mhajder/iina-jellyfin/commit/d8f12a4ec3ef3128ac01828ec73601102a17d040))
* translate the plugin into Polish, German, Portuguese and Spanish ([#154](https://github.com/mhajder/iina-jellyfin/issues/154)) ([597bb53](https://github.com/mhajder/iina-jellyfin/commit/597bb53799b39f7bbd6d6c262b548f58a54ef85d))


### 🐛 Bug Fixes

* **sidebar:** keep clicks and picked episodes across quiet refreshes ([02e0f55](https://github.com/mhajder/iina-jellyfin/commit/02e0f55a86ee96f90e6607ac53069f418ca63e68))


### 📦 Build

* **deps:** bump cross-spawn from 7.0.6 to 7.1.2 ([#158](https://github.com/mhajder/iina-jellyfin/issues/158)) ([fdce233](https://github.com/mhajder/iina-jellyfin/commit/fdce2334cc1ae884a4ca229377758ea8732cb4bc))


### 🧪 Tests

* use made-up titles instead of real films, series and music ([88de390](https://github.com/mhajder/iina-jellyfin/commit/88de39099da1b301cd622a8b8ed449119423f016))

## [0.9.2](https://github.com/mhajder/iina-jellyfin/compare/v0.9.1...v0.9.2) (2026-11-29)


### 🐛 Bug Fixes

* stop IINA crashing after opening media in a new window ([#150](https://github.com/mhajder/iina-jellyfin/issues/150)) ([d39c64f](https://github.com/mhajder/iina-jellyfin/commit/d39c64f14918dc3c14f90d88de6564524bc771d2))

## [0.9.1](https://github.com/mhajder/iina-jellyfin/compare/v0.9.0...v0.9.1) (2026-11-15)


### 🐛 Bug Fixes

* **autoplay:** keep the viewer's playlist and queue episodes in airing order ([69d1516](https://github.com/mhajder/iina-jellyfin/commit/69d15166691be211e1a4d36182563d37d04a9527))
* encode API keys in request URLs and keep subpaths with media routes ([60978ec](https://github.com/mhajder/iina-jellyfin/commit/60978ecf12c5d19f7154d97abed508095582ca0c))
* keep stored servers in step across browser views and played links ([4b6e8cf](https://github.com/mhajder/iina-jellyfin/commit/4b6e8cf2c7a76fde55dd7560fb027c0291cad704))
* keep the standalone browser's size and position when reopened ([63b6155](https://github.com/mhajder/iina-jellyfin/commit/63b61557f131ffa16274918e4e0f6d0019a4f7db))
* match subtitle languages across all of ISO 639-1 ([474a833](https://github.com/mhajder/iina-jellyfin/commit/474a833084c33528e4ba7a388c93bcf041d381f2))
* resume re-watched items and keep tracking after a seek back from the end ([0521607](https://github.com/mhajder/iina-jellyfin/commit/0521607a42b4ed9f32a863e425c2e44f860effc3))
* **sidebar:** hide series that have no episodes ([f16cb40](https://github.com/mhajder/iina-jellyfin/commit/f16cb4081bdf59c0cf2aa0d08c4c48335ac518b4))
* **sidebar:** page long lists and show episodes and links correctly ([6829dec](https://github.com/mhajder/iina-jellyfin/commit/6829dec7031bf159068d459df23577061523a981))
* **sidebar:** sign in, disconnect and switch servers without losing the wrong one ([f409baf](https://github.com/mhajder/iina-jellyfin/commit/f409baf60a21b28776f9dd6564195503533722a3))
* stop applying a previous item's subtitles and title to other files ([86625df](https://github.com/mhajder/iina-jellyfin/commit/86625df88c15526adf28c182c0ecbd20af4bd500))


### 🧩 CI

* set Dependabot commit messages and group its updates ([c1da04f](https://github.com/mhajder/iina-jellyfin/commit/c1da04f5647f877e0f54f56c1b41233b34812ec6))

## [0.9.0](https://github.com/mhajder/iina-jellyfin/compare/v0.8.0...v0.9.0) (2026-11-07)


### 🚀 Features

* add an "Always show subtitles" option ([#136](https://github.com/mhajder/iina-jellyfin/issues/136)) ([7eeb0d2](https://github.com/mhajder/iina-jellyfin/commit/7eeb0d2527173f6124c21a5d735ec63751914d07))


### 🐛 Bug Fixes

* bugs found by raising test coverage to 98% ([#138](https://github.com/mhajder/iina-jellyfin/issues/138)) ([97fdbd4](https://github.com/mhajder/iina-jellyfin/commit/97fdbd46c2483468860f593fb4b691528afcce3b))


### 🧩 CI

* pin actions to commit SHAs at latest versions ([#139](https://github.com/mhajder/iina-jellyfin/issues/139)) ([c2d2850](https://github.com/mhajder/iina-jellyfin/commit/c2d2850145962257ce03223c042243d4f08aa478))
* queue release runs instead of cancelling them ([fa2879b](https://github.com/mhajder/iina-jellyfin/commit/fa2879b01e16b33a819dfd4be46291f1e669b1c7))
* replace softprops/action-gh-release with the gh CLI ([db7e972](https://github.com/mhajder/iina-jellyfin/commit/db7e97217f5a83f9478237dc4c8a653e11f8d6eb))


### 📦 Build

* add typos pre-commit hook ([680605d](https://github.com/mhajder/iina-jellyfin/commit/680605dffa2e7fac7af673a155a933062aeab427))

## [0.8.0](https://github.com/mhajder/iina-jellyfin/compare/v0.7.5...v0.8.0) (2026-11-01)


### 🚀 Features

* select preferred-language tracks on play ([#131](https://github.com/mhajder/iina-jellyfin/issues/131)) ([581ebd6](https://github.com/mhajder/iina-jellyfin/commit/581ebd696810fcb45f43bda3e382850c53f297f6))
* switch between Jellyfin media versions during playback ([#133](https://github.com/mhajder/iina-jellyfin/issues/133)) ([9bfdafc](https://github.com/mhajder/iina-jellyfin/commit/9bfdafcde89378e652432d97f7024668c65c35ed)), closes [#8](https://github.com/mhajder/iina-jellyfin/issues/8)


### 🐛 Bug Fixes

* load the viewer's other plugins in new Jellyfin windows ([#134](https://github.com/mhajder/iina-jellyfin/issues/134)) ([8b5ffbe](https://github.com/mhajder/iina-jellyfin/commit/8b5ffbe5ec21dd1d528ab0ab939d3dd13b16c8e6))
* rank preferred-language tracks and stop forcing subtitles on ([#132](https://github.com/mhajder/iina-jellyfin/issues/132)) ([e87c01d](https://github.com/mhajder/iina-jellyfin/commit/e87c01df09a8b94da3019d4cb44e8266800d6acc))


### 📚 Documentation

* add security policy and contributing guide, refresh README ([#126](https://github.com/mhajder/iina-jellyfin/issues/126)) ([b013a78](https://github.com/mhajder/iina-jellyfin/commit/b013a78c82f28ca5d6624c55acdc1dbe97f669af))
* refresh the help and preferences pages ([#135](https://github.com/mhajder/iina-jellyfin/issues/135)) ([0069f7d](https://github.com/mhajder/iina-jellyfin/commit/0069f7d1b66e973d3c234215214336d3f7c32647))


### 🧩 CI

* release with the default GITHUB_TOKEN ([#128](https://github.com/mhajder/iina-jellyfin/issues/128)) ([2f02721](https://github.com/mhajder/iina-jellyfin/commit/2f02721b9bd52481e8e502b176a5acb7e7adcead))
* run the checks on pnpm 12 and Node.js 26 ([#129](https://github.com/mhajder/iina-jellyfin/issues/129)) ([02a0558](https://github.com/mhajder/iina-jellyfin/commit/02a0558f3de39b4802a8d2146bb762ba3112e111))

## [0.7.5](https://github.com/mhajder/iina-jellyfin/compare/v0.7.4...v0.7.5) (2026-10-11)


### 🐛 Bug Fixes

* give Jellyfin items their title before they load ([#123](https://github.com/mhajder/iina-jellyfin/issues/123)) ([56e8e3b](https://github.com/mhajder/iina-jellyfin/commit/56e8e3bcf494517f6eec9ddb0c42ff83864e0686))
* keep resume points when nothing has played yet ([#117](https://github.com/mhajder/iina-jellyfin/issues/117)) ([a47a393](https://github.com/mhajder/iina-jellyfin/commit/a47a393046847fea784f967096906b14c18a69a2))
* match one server across URL spellings ([#118](https://github.com/mhajder/iina-jellyfin/issues/118)) ([eecefd4](https://github.com/mhajder/iina-jellyfin/commit/eecefd4c71594127cc67864677413caeac46c23b))
* **sidebar:** keep the season list in step with the series ([#119](https://github.com/mhajder/iina-jellyfin/issues/119)) ([fc9abe6](https://github.com/mhajder/iina-jellyfin/commit/fc9abe63b4690cda8f784416c8d021791261df18))


### 🧹 Refactoring

* share item requests per file and the browser handlers ([#120](https://github.com/mhajder/iina-jellyfin/issues/120)) ([2311e01](https://github.com/mhajder/iina-jellyfin/commit/2311e0197e1dab47770099a2081dc84732378d8f))

## [0.7.4](https://github.com/mhajder/iina-jellyfin/compare/v0.7.3...v0.7.4) (2026-10-04)


### 🐛 Bug Fixes

* declare a sidebar tab so the browser opens in IINA 1.5 ([#105](https://github.com/mhajder/iina-jellyfin/issues/105)) ([322def0](https://github.com/mhajder/iina-jellyfin/commit/322def0af3baefdae52eda4df018632454d1e538))
* drop late async results and stop titles leaking to later files ([#107](https://github.com/mhajder/iina-jellyfin/issues/107)) ([0c06ed0](https://github.com/mhajder/iina-jellyfin/commit/0c06ed09ee5b72d3118b5bef61202794afa3896a))
* keep the sidebar's server state consistent across logins and switches ([#111](https://github.com/mhajder/iina-jellyfin/issues/111)) ([73c8756](https://github.com/mhajder/iina-jellyfin/commit/73c8756a593416f7d76a5ae31317cb19de73b55d))
* make sidebar debug logging follow the preference ([#109](https://github.com/mhajder/iina-jellyfin/issues/109)) ([4e429b1](https://github.com/mhajder/iina-jellyfin/commit/4e429b1ce7ab9cb991e117ba6d1e02b4d1bad815))
* match subtitle languages and Jellyfin URLs precisely ([#112](https://github.com/mhajder/iina-jellyfin/issues/112)) ([24472ac](https://github.com/mhajder/iina-jellyfin/commit/24472acda9f603db8d78fc4cb73202245ac315d9))
* queue the next episode again when an episode is reopened ([#110](https://github.com/mhajder/iina-jellyfin/issues/110)) ([23cdef0](https://github.com/mhajder/iina-jellyfin/commit/23cdef0632263f24c86bc8471d1da4d5fb78f118))
* stop a replaced item at its own position ([#108](https://github.com/mhajder/iina-jellyfin/issues/108)) ([eeef4d7](https://github.com/mhajder/iina-jellyfin/commit/eeef4d7a5e7d33e3a5bcfbf2ea632807cadc1705))


### 🧹 Refactoring

* drop the application-will-terminate handler IINA never fires ([#113](https://github.com/mhajder/iina-jellyfin/issues/113)) ([322146f](https://github.com/mhajder/iina-jellyfin/commit/322146f3ae7ffb3d9873eebfe7d780e50f6f8769))

## [0.7.3](https://github.com/mhajder/iina-jellyfin/compare/v0.7.2...v0.7.3) (2026-09-16)


### 🐛 Bug Fixes

* support Jellyfin 12 authorization ([#94](https://github.com/mhajder/iina-jellyfin/issues/94)) ([2881473](https://github.com/mhajder/iina-jellyfin/commit/2881473c23dd4fc4523afdfb7db1cf1b2e74cc81))


### 🧩 CI

* run the test suite in prek ([#97](https://github.com/mhajder/iina-jellyfin/issues/97)) ([c77c151](https://github.com/mhajder/iina-jellyfin/commit/c77c151748ba4b125930ea45569e4e7803e188b7))
* track pre-commit hook updates with dependabot ([#98](https://github.com/mhajder/iina-jellyfin/issues/98)) ([3cb5d5d](https://github.com/mhajder/iina-jellyfin/commit/3cb5d5dfb7b439683e6bd35e14063bf67b339e84))

## [0.7.2](https://github.com/mhajder/iina-jellyfin/compare/v0.7.1...v0.7.2) (2026-08-14)


### 🐛 Bug Fixes

* actually hide the media area when disconnecting ([e0d4dbc](https://github.com/mhajder/iina-jellyfin/commit/e0d4dbc5c1396fb0d099298bd2c6d6d73e323e2e))
* authenticate the sidebar with the plugin's own Jellyfin device id ([#84](https://github.com/mhajder/iina-jellyfin/issues/84)) ([09d6299](https://github.com/mhajder/iina-jellyfin/commit/09d6299bf1c3957a265e1325352d282eac47e121))
* bind the browser shortcut to Cmd+Shift+J, not Shift+J ([8fad4c4](https://github.com/mhajder/iina-jellyfin/commit/8fad4c4f023550c37d99dcb5ad04c262194f98c2))
* continue autoplay across gaps in episode numbering ([a144e88](https://github.com/mhajder/iina-jellyfin/commit/a144e886d48755b549b54d5d0fa44794a167ff6f))
* discard a playback session whose start request went stale ([#86](https://github.com/mhajder/iina-jellyfin/issues/86)) ([cc6e8f1](https://github.com/mhajder/iina-jellyfin/commit/cc6e8f19781d3a792bcc97f025774460d94142a8))
* do not add a second entry for an already signed-in server ([a2ff1ec](https://github.com/mhajder/iina-jellyfin/commit/a2ff1ecc40da27cae6282a8707c8e033978da22d))
* do not apply a stale resume position to a newly loaded file ([#83](https://github.com/mhajder/iina-jellyfin/issues/83)) ([094a406](https://github.com/mhajder/iina-jellyfin/commit/094a4062f598fb5e9309b65f1961a9ebc26c6e34))
* do not require Path on subtitles or /Items/ in queued URLs ([3996e5a](https://github.com/mhajder/iina-jellyfin/commit/3996e5ae08dd2fc70c8aa4a4a54653571de902b7))
* download only external subtitles, over a route that exists ([25f4641](https://github.com/mhajder/iina-jellyfin/commit/25f464195aae4a17a35272f30ac559fa1808f5ac))
* drop stale sidebar responses instead of rendering them ([#88](https://github.com/mhajder/iina-jellyfin/issues/88)) ([33b3b55](https://github.com/mhajder/iina-jellyfin/commit/33b3b55a08cdf7870aa577e7a5982dacbb8e0dcb))
* drop stored credentials when disconnecting from a server ([#85](https://github.com/mhajder/iina-jellyfin/issues/85)) ([9e29716](https://github.com/mhajder/iina-jellyfin/commit/9e29716d1697ddd022b4e8ce593cc0dc6396b0db))
* drop subscriptions to mpv events that never fire ([881b8c0](https://github.com/mhajder/iina-jellyfin/commit/881b8c04e74c810f500c99471f4d7d466da855ee))
* escape server-provided values before injecting into sidebar HTML ([#79](https://github.com/mhajder/iina-jellyfin/issues/79)) ([1d787eb](https://github.com/mhajder/iina-jellyfin/commit/1d787ebbc4530cebf1f030ad68ccabba71f2fb71))
* expire the playback replacement guard ([2926111](https://github.com/mhajder/iina-jellyfin/commit/29261110d48c10c7fb22ba570903c9581b255342))
* guard Quick Connect, ignore local paths, notify both browser views ([8d40fcf](https://github.com/mhajder/iina-jellyfin/commit/8d40fcfb4a43926ff5752c6223f65a289cbb0039))
* guard the selected-item lookup in the sidebar ([9786a32](https://github.com/mhajder/iina-jellyfin/commit/9786a323648e33accc7edf119809df52009269f8))
* honour reverse proxy subpaths and other spellings of the token ([360a96d](https://github.com/mhajder/iina-jellyfin/commit/360a96d34acebef89a93b317904aaba76e257260))
* honour the auto_login_enabled preference ([#87](https://github.com/mhajder/iina-jellyfin/issues/87)) ([d80dad7](https://github.com/mhajder/iina-jellyfin/commit/d80dad7bf8679aaf958263a65bcd6b7d65937fa9))
* judge episode availability without filesystem paths ([22e04c1](https://github.com/mhajder/iina-jellyfin/commit/22e04c1d7c7428b4ed6729ff5de3ba0dfdd14419))
* keep sessions captured from played Jellyfin URLs ([929c572](https://github.com/mhajder/iina-jellyfin/commit/929c5725d9c401d91c8f67a286686086a784c9b4))
* keep the rest of an album in the playlist ([95f8064](https://github.com/mhajder/iina-jellyfin/commit/95f80646d07b3ebf28aae521296a5dff1ed91484))
* keep URL credentials when the connected account is on another server ([51293b9](https://github.com/mhajder/iina-jellyfin/commit/51293b98682e30d58fa591b7cf80a51603448283))
* label specials as season 0 ([d8d65d3](https://github.com/mhajder/iina-jellyfin/commit/d8d65d3723cd3dfd6fb87c7e0c77088470a68996))
* mark an item watched when the tick detects the end of playback ([fa60476](https://github.com/mhajder/iina-jellyfin/commit/fa60476a212cc6b9f99cc7b94774a25fedbba9a1))
* open the browser again after a player window has been closed ([5d406f4](https://github.com/mhajder/iina-jellyfin/commit/5d406f4d4a733407578edd8b1a299ec30c3c6bdb))
* pass the shapes standaloneWindow.setFrame and setProperty expect ([ea6b639](https://github.com/mhajder/iina-jellyfin/commit/ea6b639251044f488f3507f706995f21d935280b))
* queue the whole album when playing all tracks ([#89](https://github.com/mhajder/iina-jellyfin/issues/89)) ([a1fa55e](https://github.com/mhajder/iina-jellyfin/commit/a1fa55eb906fa99b04408b08093fe8dc90bd24c0))
* reach standalone browser fallback when sidebar API is missing ([#82](https://github.com/mhajder/iina-jellyfin/issues/82)) ([28d01bc](https://github.com/mhajder/iina-jellyfin/commit/28d01bce8fe96d54fc6efe48901db66f20b1f34f))
* really clear the playlist before opening new media ([688625b](https://github.com/mhajder/iina-jellyfin/commit/688625b36295eb3366284a11aa2f0db25b96cbd0))
* redact credentials from debug logs ([c3e5c5c](https://github.com/mhajder/iina-jellyfin/commit/c3e5c5cf822f370370cf3c4b0c3e7ee5dc40e601))
* register global entry reply handlers once instead of patching onMessage ([#81](https://github.com/mhajder/iina-jellyfin/issues/81)) ([79ae1ab](https://github.com/mhajder/iina-jellyfin/commit/79ae1ab76a9f28edd711cd35b56d0c931752a4d1))
* register standalone window handlers only once ([9e4c4cc](https://github.com/mhajder/iina-jellyfin/commit/9e4c4cc4d8ad68927439ee616e18fb98c4e93e67))
* report a rewind to the start, and stop subtitle files colliding ([e621034](https://github.com/mhajder/iina-jellyfin/commit/e6210342d37fe4e81a981079c4a034523b082538))
* resolve the server id from either payload shape ([f82d75f](https://github.com/mhajder/iina-jellyfin/commit/f82d75f95f29e7e1fba373630503c1f7de43e49e))
* restore standalone window messaging ([b8de230](https://github.com/mhajder/iina-jellyfin/commit/b8de230c38f60e42036700f5e8b840b87429cfff))
* retry sidebar auto-connect when the first server list is empty ([6c9355f](https://github.com/mhajder/iina-jellyfin/commit/6c9355fef814e1ecd467e38585f6b644063b6f24))
* show an error when the login server URL is invalid ([5d2f465](https://github.com/mhajder/iina-jellyfin/commit/5d2f46514c0121e18c6fe3f84eed0cb5ef82b90a))
* stop calling the core API from the sidebar webview ([62a736c](https://github.com/mhajder/iina-jellyfin/commit/62a736cfb627b06731a006dc86e67a15b4ac6293))
* stop writing autoplay preferences nothing reads ([3eeca44](https://github.com/mhajder/iina-jellyfin/commit/3eeca4423aded5e8e66cb8cb97b80f8e095f4918))
* stream media instead of downloading it ([210767f](https://github.com/mhajder/iina-jellyfin/commit/210767f09b8e15b309706e8077fd0dfc945c63ad))
* use the current Jellyfin item routes in the sidebar ([6f6feb3](https://github.com/mhajder/iina-jellyfin/commit/6f6feb3cb67092d8a8cee561e30c65674726f2cf))


### 🧹 Refactoring

* drop the clipboard fallback that cannot run ([505ab52](https://github.com/mhajder/iina-jellyfin/commit/505ab52b6f49991c7f0a954f616393a2360a37d8))
* drop the core.status.path fallback that never resolves ([e612a0d](https://github.com/mhajder/iina-jellyfin/commit/e612a0ddb81db7cd6043ab30ea01581be2c29c73))
* make sidebar init idempotent and submit forms on Enter ([85a19cb](https://github.com/mhajder/iina-jellyfin/commit/85a19cb250356dc4cc798eaad49cb6945e57c1cc))
* remove unreachable logout and global playMedia paths ([e200f6b](https://github.com/mhajder/iina-jellyfin/commit/e200f6bd08816dfb52c6affa9353040ce4d9188e))

## [0.7.1](https://github.com/mhajder/iina-jellyfin/compare/v0.7.0...v0.7.1) (2026-08-07)


### 🐛 Bug Fixes

* remove deprecated sidebar permission ([#76](https://github.com/mhajder/iina-jellyfin/issues/76)) ([e2143c3](https://github.com/mhajder/iina-jellyfin/commit/e2143c3c5cc00e8c3143763b172a7c2fc4417bef))

## [0.7.0](https://github.com/mhajder/iina-jellyfin/compare/v0.6.2...v0.7.0) (2026-07-02)


### 🚀 Features

* report playback to the connected account instead of URL api_key ([#67](https://github.com/mhajder/iina-jellyfin/issues/67)) ([bf09128](https://github.com/mhajder/iina-jellyfin/commit/bf0912810d2dab73d508cf5c381986fef9681b30))

## [0.6.2](https://github.com/mhajder/iina-jellyfin/compare/v0.6.1...v0.6.2) (2026-05-22)


### 🐛 Bug Fixes

* resolve macOS sleep prevention and stale title bugs during playback ([#56](https://github.com/mhajder/iina-jellyfin/issues/56)) ([7a8a8d8](https://github.com/mhajder/iina-jellyfin/commit/7a8a8d8c6360e0ddf7bde9a2473a8ac536f64b32))

## [0.6.1](https://github.com/mhajder/iina-jellyfin/compare/v0.6.0...v0.6.1) (2026-04-06)


### 🐛 Bug Fixes

* ensure correct episode transitions ([#45](https://github.com/mhajder/iina-jellyfin/issues/45)) ([37fc964](https://github.com/mhajder/iina-jellyfin/commit/37fc9647c9ce473c24042af4af3c407b64fa7bee))

## [0.6.0](https://github.com/mhajder/iina-jellyfin/compare/v0.5.0...v0.6.0) (2026-02-27)


### 🚀 Features

* add music library browsing and album track support ([#33](https://github.com/mhajder/iina-jellyfin/issues/33)) ([6bb0368](https://github.com/mhajder/iina-jellyfin/commit/6bb0368340f939956477d7e178a30d534ddc684a))
* add pre-commit/prek configuration for code quality ([#36](https://github.com/mhajder/iina-jellyfin/issues/36)) ([d021c68](https://github.com/mhajder/iina-jellyfin/commit/d021c686cf76d3fc3aec4c6e7a9866f8e04130bf))
* **sidebar:** add filter and sort controls for movies/series ([#26](https://github.com/mhajder/iina-jellyfin/issues/26)) ([fe8f4fc](https://github.com/mhajder/iina-jellyfin/commit/fe8f4fce977bb6031742789ea3b3493ccb6dfe9d))
* **sidebar:** add search type filter chips for media search ([#31](https://github.com/mhajder/iina-jellyfin/issues/31)) ([6d8aab8](https://github.com/mhajder/iina-jellyfin/commit/6d8aab84c8197d1ad635c94b865173e6a98be24f))


### 🐛 Bug Fixes

* **sidebar:** clear media content and state on server disconnect/logout ([#34](https://github.com/mhajder/iina-jellyfin/issues/34)) ([c070eae](https://github.com/mhajder/iina-jellyfin/commit/c070eaee2f1504322eeb2f57eeafba1803ec2b6c))
* **ui:** clear stale episode and season state on series change ([#32](https://github.com/mhajder/iina-jellyfin/issues/32)) ([0ab792d](https://github.com/mhajder/iina-jellyfin/commit/0ab792da59c1361bf6e4e8ca7619fe8d1ad6799d))


### 🧹 Refactoring

* **logging:** improve debug log clarity and structure ([#29](https://github.com/mhajder/iina-jellyfin/issues/29)) ([cf5fd88](https://github.com/mhajder/iina-jellyfin/commit/cf5fd88da107cff519ed8ab6a1d03025bc976185))
* migrate inline styles to CSS file with theme vars ([#30](https://github.com/mhajder/iina-jellyfin/issues/30)) ([dbf543d](https://github.com/mhajder/iina-jellyfin/commit/dbf543df72fc83c954bca8aa55935839da684f06))
* modularize plugin logic and improve sidebar ([#28](https://github.com/mhajder/iina-jellyfin/issues/28)) ([3e2533a](https://github.com/mhajder/iina-jellyfin/commit/3e2533ac155e8b1ba00544f9843db8b85fb34df8))


### 🧩 CI

* update client version using release please ([#35](https://github.com/mhajder/iina-jellyfin/issues/35)) ([3ced64a](https://github.com/mhajder/iina-jellyfin/commit/3ced64a403420b27ea66f47c4afb47eed3bf6ee0))

## [0.5.0](https://github.com/mhajder/iina-jellyfin/compare/v0.4.0...v0.5.0) (2026-02-11)


### 🚀 Features

* Adds Jellyfin authorization header builder ([dc4aef5](https://github.com/mhajder/iina-jellyfin/commit/dc4aef5b994ae27c15e6d9c42719b47879a919bd))
* **playback:** Improves playback progress tracking ([713ce72](https://github.com/mhajder/iina-jellyfin/commit/713ce72ea48726d81688a229b16c3da9c36c0362))
* **sidebar:** Add Home, Movies, and Series tabs to sidebar ([2462dc7](https://github.com/mhajder/iina-jellyfin/commit/2462dc73630e91deecdd505c9de99773402de2cd))
* **sidebar:** add thumbnails and durations ([70a2c6b](https://github.com/mhajder/iina-jellyfin/commit/70a2c6b2c37d92c1d2d2af09fb7aad142d34f8f8))
* **sidebar:** Adds multi-server support and Quick Connect ([c876964](https://github.com/mhajder/iina-jellyfin/commit/c8769641cafdecea2a3a8565abda54071e7f9323))


### 🐛 Bug Fixes

* enhance playlist entry titles and clear previous entries before opening media ([#21](https://github.com/mhajder/iina-jellyfin/issues/21)) ([c8977f4](https://github.com/mhajder/iina-jellyfin/commit/c8977f492dfc49ce105cf23ab0849305d87b7d0d))


### 📚 Documentation

* Adds multi-server, auth, and usage docs ([03238b0](https://github.com/mhajder/iina-jellyfin/commit/03238b05f24549a453d8155b55c91327e6bfe0e8))


### 🧩 CI

* Removes workflow concurrency ([23732bb](https://github.com/mhajder/iina-jellyfin/commit/23732bb6ddb029dad17312c568ed99556c25c705))

## [0.4.0](https://github.com/mhajder/iina-jellyfin/compare/v0.3.0...v0.4.0) (2026-02-03)


### 🚀 Features

* Adds Jellyfin playback progress sync ([54d4b33](https://github.com/mhajder/iina-jellyfin/commit/54d4b335632358093353669108e35229a825f5fe))


### 🐛 Bug Fixes

* updates lint workflow triggers ([1df8b45](https://github.com/mhajder/iina-jellyfin/commit/1df8b450948527d1f8e58dc55e77c36cfa92f1e5))


### 🧩 CI

* migrate to release-please and improve workflows ([#18](https://github.com/mhajder/iina-jellyfin/issues/18)) ([9ae5172](https://github.com/mhajder/iina-jellyfin/commit/9ae5172d769006589c7add3f1950ae40c82f0bf3))
