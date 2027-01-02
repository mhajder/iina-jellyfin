# Project Instructions

An IINA (macOS video player) plugin for Jellyfin: a media browser, playback progress sync, subtitles, autoplay, intro/credits skipping and version switching. Plain JavaScript with no build step; IINA runs the files in `src/` as they are.

## Commands

```sh
pnpm install
pnpm test                                       # all tests (node --test)
node --test tests/web-links.test.js             # one file
node --test --test-name-pattern="Libraries" tests/sidebar-media-methods.test.js   # tests by name
pnpm run test:coverage
pnpm run check                                  # ESLint and Prettier, as CI runs them
pnpm run lint:fix && pnpm run format:fix
/Applications/IINA.app/Contents/MacOS/iina-plugin link .     # try it in IINA; restart IINA after changes
```

`prek install` sets up the commit hooks (ESLint, Prettier, tests, typos, Conventional Commits check). CI runs the same hooks.

## Architecture

The code runs in separate JavaScript contexts that share no state and talk only through messages:

- **Global entry** (`src/global.js`): one per IINA launch. Creates player windows and decides whether to open the browser on launch.
- **Main entry** (`src/index.js`, `src/lib/`): one per player window, in JavaScriptCore. Owns playback, preferences, the menu and the stored servers.
- **Browser webview** (`src/ui/sidebar/`): the same page serves the player sidebar and the standalone window.
- **Overlay webview** (`src/ui/overlay/skip-button.html`): the Skip button over the video.
- **Settings and help pages** (`pref.html`, `help.html`).

### Main entry

`src/index.js` is the composition root. Each `src/lib/` module exports a `create…` factory that receives its IINA APIs and helpers as arguments; only the two entries read the `iina` global. `index.js` wires the factories together and holds the event handlers.

Playback is driven by the playing URL, not by what the browser sent: `parseJellyfinUrl` takes the server, item id and token from it. The order for each file:

1. `on_load` hook: swaps a Jellyfin web link for its stream URL, applies a version switch's start position, and sets the title.
2. `on_preloaded` hook: optionally writes the media segments as chapters.
3. `iina.file-loaded` → `onFileLoaded`: starts tracking, track selection, autoplay, segments and subtitles, each behind its own preference.
4. `mpv.end-file`: tells a real end from a file being replaced, autoplay moving on, or a failed version switch. Only some of these send a stop report.

Requests can outlive the file they were made for, so modules use counters or generations to drop late results. `sharedPerFile` lets the modules share one metadata, playback-info and segments request per file. Playback tracking deliberately uses the uncached metadata fetch.

`reportingTarget` picks the account for progress, Watched and Favorite: the URL's token, or the signed-in account with `use_connected_account`.

### Browser webview

`sidebar.js` defines `JellyfinSidebar` and mixes three method sets into its prototype: `auth-server-methods.js` (sign-in, servers), `media-methods.js` (requests, lists, cards, playback messages) and `view-methods.js` (detail page, Back, keyboard). They call each other through `this`.

- The page calls Jellyfin itself with `fetch`. Its client returns `status` and does not throw on 4xx/5xx; `iina.http` in the main entry uses `statusCode`.
- It cannot read preferences or plugin files. Strings, the device id and the debug flag arrive in the `client-identity` message, servers in `servers-list`.
- Every list load takes a ticket (`nextRequestId`, `isLatestRequest`), so a slow reply cannot replace newer content. `silent` loads refresh a list in place and keep it if they fail.
- Messages are registered in `registerBrowserHandlers` for both surfaces; `play-media` and `play-media-list` are registered separately for each.

### IINA constraints

These cause silent failures, freezes or crashes. The comments in the code explain each one:

- Never reply synchronously inside a `global.onMessage` handler; post from a `setTimeout`.
- Call `menu.forceUpdate()` only from a timer (`scheduleMenuUpdate`). From an `iina.http` callback it can freeze IINA.
- `standaloneWindow.loadFile()` clears the window's message handlers, so register them after each call. Overlay handlers only register after `iina.plugin-overlay-loaded`.
- IINA waits for `next()` in an mpv hook only if the callback is an `async` function.
- JavaScriptCore has no `URL` class; parse URLs with regular expressions.
- IINA does not observe every mpv property: there are no change events for `time-pos`, `seeking` or `eof-reached`.

### Jellyfin

- Jellyfin ties tokens to the DeviceId, so each server address gets its own (`deviceIdForServer`). Pass the server URL when building headers for a server other than the connected one, or signing in can revoke another token.
- Item and media source ids may come with dashes or in upper case. Normalize them before comparing.
- Tokens appear in URLs and headers. Log through `debugLog`, which redacts them. The sidebar has its own copy of that redaction.

## Tests

Plugin files are CommonJS or plain scripts while `package.json` sets `"type": "module"`, so tests cannot import them. Load them with `loadCommonJs` or `runScript` from `tests/helpers/load-commonjs.js`, which run them in a `vm` context. Values created there have other prototypes: copy them (the `plain` helpers) before `deepEqual`.

`tests/index.test.js` runs the whole main entry against a fake `iina`. The sidebar tests use small hand-written DOM fakes, so a new DOM call may need support there. `tests/sidebar-shell.test.js` replaces the media and view mixins with recorders: add any new mixin method that `sidebar.js` calls to `MEDIA_METHODS` or `VIEW_METHODS`, and any new tab to `TABS`.

## Translations

Strings live in `src/i18n/locales/<code>.js`, help text in `src/i18n/help/<code>.js`, for en, pl, de, pt (European) and es. Change English first, then every other language; the tests fail on missing keys or different placeholders or tags. On the settings and help pages, a string with markup needs `data-i18n-html`, as `data-i18n` shows tags as text. Only `sidebar.*` keys reach the browser. CONTRIBUTING.md lists the files to change for a new language.

## Releases and docs

- release-please builds the version and `CHANGELOG.md` from Conventional Commits. Do not edit by hand the changelog, the versions in `package.json` and `Info.json`, `ghVersion`, or `CLIENT_VERSION` in `src/lib/jellyfin-api.js`.
- A new preference needs a default in `Info.json` (`preferenceDefaults`), a control in `pref.html` and its strings in every language.
- Update the README when a setting or behavior changes.
