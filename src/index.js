/**
 * IINA Jellyfin Plugin
 */

'use strict';

const { createDebugLogger } = require('./lib/debug-log.js');
const { createJellyfinApi, isSameJellyfinServer } = require('./lib/jellyfin-api.js');
const { createServerSessionStore } = require('./lib/server-session-store.js');
const { createPlaybackTrackingManager } = require('./lib/playback-tracking.js');
const { createAutoplayManager } = require('./lib/autoplay-manager.js');
const {
  createMediaActionsManager,
  mediaTitleOption,
  titleFromMetadata,
} = require('./lib/media-actions.js');
const { createWebLinkResolver, parseJellyfinWebLink } = require('./lib/web-links.js');
const { createMediaSegmentsManager, segmentChapters } = require('./lib/media-segments.js');
const {
  withMediaSourceId,
  listVersions,
  createVersionSwitchState,
} = require('./lib/media-versions.js');
const { resolveLocale, createTranslator, pickStrings } = require('./lib/i18n.js');
const { createUserDataApi } = require('./lib/user-data.js');

// One file per language, kept in step by tests/i18n.test.js.
const LOCALES = {
  en: require('./i18n/locales/en.js'),
  pl: require('./i18n/locales/pl.js'),
  de: require('./i18n/locales/de.js'),
  pt: require('./i18n/locales/pt.js'),
  es: require('./i18n/locales/es.js'),
};

const {
  core,
  console,
  menu,
  event,
  http,
  utils,
  preferences,
  mpv,
  sidebar,
  overlay,
  global,
  standaloneWindow,
} = iina;

// Guard to prevent spurious stop reports during a file switch. Stored as a
// timestamp and expired after REPLACEMENT_GUARD_MS: if the expected end-file
// never arrives (e.g. core.open failed), a stale guard must not swallow the
// stop report of the next file that really does finish.
let replacingPlaybackAt = 0;
const REPLACEMENT_GUARD_MS = 10000;

function markReplacingPlayback() {
  replacingPlaybackAt = Date.now();
}

function consumeReplacementGuard() {
  if (!replacingPlaybackAt) {
    return false;
  }

  const age = Date.now() - replacingPlaybackAt;
  replacingPlaybackAt = 0;

  if (age > REPLACEMENT_GUARD_MS) {
    debugLog(`Ignoring replacement guard set ${age}ms ago (expired)`);
    return false;
  }

  return true;
}

const debugLog = createDebugLogger(preferences, console);

// The interface language: the interface_language preference, or with "auto"
// IINA's own language when the plugin has a translation for it. Read on
// every use, so a change in the preferences applies to the next message.
// IINA before 1.5 has no preferredLocalizations and stays in English.
let translator = null;

/**
 * The language "auto" stands for: IINA's own (preferredLocalizations is the
 * localization IINA matched), or English without a translation for it. Kept
 * in the auto_language preference, as the settings and help pages cannot ask
 * IINA and the system language list they can read may disagree with it.
 */
function getAutoLocale() {
  let preferred = [];
  try {
    if (typeof utils.preferredLocalizations === 'function') {
      preferred = utils.preferredLocalizations() || [];
    }
  } catch (error) {
    debugLog(`Could not read the preferred localizations: ${error.message}`);
  }
  const locale = resolveLocale('auto', preferred);
  if (preferences.get('auto_language') !== locale) {
    preferences.set('auto_language', locale);
    preferences.sync();
  }
  return locale;
}

function getTranslator() {
  const locale = resolveLocale(preferences.get('interface_language'), [getAutoLocale()]);
  if (!translator || translator.locale !== locale) {
    translator = createTranslator(LOCALES, locale);
    debugLog(`Interface language: ${locale}`);
  }
  return translator;
}

function t(key, params) {
  return getTranslator().t(key, params);
}

const {
  getClientIdentity,
  buildJellyfinHeaders,
  parseJellyfinUrl,
  isJellyfinUrl,
  fetchPlaybackInfo: fetchPlaybackInfoUncached,
  fetchItemMetadata: fetchItemMetadataUncached,
  fetchMediaSegments: fetchMediaSegmentsUncached,
  secondsToTicks,
  ticksToSeconds,
} = createJellyfinApi({
  http,
  preferences,
  log: debugLog,
});

// Title, autoplay, subtitles and playback tracking each need the loaded
// item's metadata or playback info. They share one request per file and
// credentials, which is forgotten when the file ends (so the title fetched by
// the on_load hook is reused once the file has loaded), when a request fails,
// and when the menu retries an action.
let itemRequests = new Map();

function forgetItemRequests() {
  itemRequests = new Map();
}

function sharedPerFile(kind, fetcher) {
  return (serverBase, itemId, apiKey) => {
    const requests = itemRequests;
    const key = `${kind}|${serverBase}|${itemId}|${apiKey}`;
    if (!requests.has(key)) {
      const request = fetcher(serverBase, itemId, apiKey);
      requests.set(key, request);
      request.catch(() => {
        if (requests.get(key) === request) requests.delete(key);
      });
    }
    return requests.get(key);
  };
}

const userDataApi = createUserDataApi({ http, buildJellyfinHeaders, log: debugLog });

const fetchPlaybackInfo = sharedPerFile('playback-info', fetchPlaybackInfoUncached);
const fetchItemMetadata = sharedPerFile('metadata', fetchItemMetadataUncached);
// Shared by the chapter marks set before the file loads and the skip button
// started once it has.
const fetchMediaSegments = sharedPerFile('media-segments', fetchMediaSegmentsUncached);

// The webviews cannot read preferences, so the debug_logging flag and the
// interface strings travel with the client identity they request on load.
function getWebviewIdentity() {
  const { locale, strings } = getTranslator();
  return {
    ...getClientIdentity(),
    debugLogging: Boolean(preferences.get('debug_logging')),
    i18n: { locale, strings: pickStrings(strings, ['sidebar.']) },
  };
}

const {
  loadStoredServers,
  getActiveServerId,
  setActiveServerId,
  addOrUpdateServer,
  removeServer,
  switchActiveServer,
  storeJellyfinSession,
  clearJellyfinSession,
  getStoredJellyfinSession,
  notifyViews,
} = createServerSessionStore({
  preferences,
  sidebar,
  standaloneWindow,
  isSameJellyfinServer,
  log: debugLog,
});

debugLog('Jellyfin Subtitles Plugin loaded');

// Plays Jellyfin web page links (…/web/#/details?id=…) opened in IINA.
const webLinks = createWebLinkResolver({
  http,
  buildJellyfinHeaders,
  fetchItemMetadata: fetchItemMetadataUncached,
  loadStoredServers,
  getActiveServerId,
  isSameJellyfinServer,
  titleFromMetadata,
  log: debugLog,
});

/**
 * The URL that really plays. A Jellyfin web link is swapped for its stream
 * before loading, but IINA and mpv's path still name the link; the stream
 * is what tracking, subtitles, autoplay and segments need.
 */
function playableUrl(url) {
  // IINA hands plugins its own percent-encoded copy of the URL, where the
  // link's "#" can read as %23, so mpv's path is asked as well.
  if (!parseJellyfinWebLink(url) && !parseJellyfinWebLink(mpv.getString('path'))) return url;
  const stream = mpv.getString('stream-open-filename');
  return stream && !parseJellyfinWebLink(stream) ? stream : url;
}

const {
  startPlaybackTracking,
  stopPlaybackTracking,
  markTrackedFileEnded,
  handlePauseChange,
  handleSeek,
  getCurrentPlaybackSession,
  whenResumeSettled,
  finishCurrentItem,
} = createPlaybackTrackingManager({
  core,
  http,
  preferences,
  buildJellyfinHeaders,
  fetchPlaybackInfo,
  // Never shared: the title hook can fetch the item before the previous
  // session's stop report has landed, and resume needs the position after it.
  fetchItemMetadata: fetchItemMetadataUncached,
  secondsToTicks,
  ticksToSeconds,
  t,
  // The menu's Watched checkmark follows the 95% mark, and so do the
  // browser's cards, also when the mark lands after the next file loaded.
  onMarkedWatched: (itemId, target) => {
    if (!applyUserData(itemId, { played: true }) && target) {
      notifyUserDataChanged(target, itemId, { played: true });
    }
  },
  log: debugLog,
});

const { setupAutoplayForEpisode, cancelPendingSetup, resetForNewFile, clearQueuedFlag, isQueued } =
  createAutoplayManager({
    http,
    mpv,
    core,
    preferences,
    buildJellyfinHeaders,
    fetchItemMetadata,
    mediaTitleOption,
    t,
    onQueued: rememberQueuedTitle,
    log: debugLog,
  });

const {
  applyTitleBeforeLoad,
  setVideoTitleFromMetadata,
  downloadAllSubtitles,
  manualDownloadSubtitles,
  manualSetTitle,
  updateFromFileUrl,
  invalidatePendingResults,
  setTitleForNextItem,
  selectPreferredTracks,
} = createMediaActionsManager({
  core,
  http,
  utils,
  preferences,
  mpv,
  parseJellyfinUrl,
  isJellyfinUrl,
  fetchPlaybackInfo,
  fetchItemMetadata,
  t,
  log: debugLog,
});

const mediaSegments = createMediaSegmentsManager({
  core,
  overlay,
  preferences,
  fetchMediaSegments,
  ticksToSeconds,
  // Segments wait for the resume seek, and a skip over credits that run to
  // the end marks the item watched before mpv ends the file.
  whenResumeSettled,
  onSkipToEnd: finishCurrentItem,
  // Credits that run to the end offer "Next Episode" for the episode autoplay
  // queued, and "Play Next" for any other later playlist entry (a movie or a
  // track from a list may follow, which is not an episode).
  // A version without segments of its own uses the item's only if it is the
  // same cut.
  sameCut: isSameCut,
  t,
  hasNextItem: () => {
    // A looping file starts over at its end instead of going on to the next.
    const loopFile = mpv.getString('loop-file');
    if (loopFile && loopFile !== 'no') return null;
    // keep-open=always (IINA's "play next item automatically" off) stops at
    // the end of every file, so nothing plays next on its own.
    if (mpv.getString('keep-open') === 'always') return null;
    if (isQueued()) return 'episode';
    const count = mpv.getNumber('playlist-count');
    if (mpv.getNumber('playlist-pos') < count - 1) return 'item';
    // A looping playlist goes on from its last entry to its first.
    const loop = mpv.getString('loop-playlist');
    return count > 1 && loop && loop !== 'no' ? 'item' : null;
  },
  log: debugLog,
});

/** An item id in one form, so a GUID with dashes or in upper case still matches. */
function normalizeItemId(id) {
  return String(id || '')
    .replace(/-/g, '')
    .toLowerCase();
}

/** A Jellyfin item id: 32 hex digits, or a GUID with dashes. */
function isItemGuid(id) {
  return /^[0-9a-f]{32}$/.test(normalizeItemId(id));
}

// Versions whose runtimes differ by more than this are different cuts.
const SAME_CUT_MARGIN_SECONDS = 3;

/**
 * Whether the version `versionId` is the same cut as the item `itemId`: both
 * runtimes, from the item's PlaybackInfo (which lists every version), known
 * and within SAME_CUT_MARGIN_SECONDS. Unknown counts as not the same.
 */
async function isSameCut(serverBase, versionId, itemId, apiKey) {
  const playbackInfo = await fetchPlaybackInfo(serverBase, itemId, apiKey);
  const sources = (playbackInfo && playbackInfo.MediaSources) || [];
  const runtimeOf = (id) => {
    const source = sources.find((s) => normalizeItemId(s.Id) === normalizeItemId(id));
    return source && source.RunTimeTicks > 0 ? ticksToSeconds(source.RunTimeTicks) : null;
  };
  const version = runtimeOf(versionId);
  const item = runtimeOf(itemId);
  if (version === null || item === null) return false;
  return Math.abs(version - item) <= SAME_CUT_MARGIN_SECONDS;
}

/**
 * The item whose media segments belong to the file: the version playing
 * (MediaSourceId), which is its own Jellyfin item with its own segments, with
 * the item itself to fall back to. Ids that are not item GUIDs, and the
 * default version's id (the item's own, maybe written differently), use the
 * item directly.
 */
function segmentItemIds(jellyfinInfo) {
  const versionId =
    isItemGuid(jellyfinInfo.mediaSourceId) &&
    normalizeItemId(jellyfinInfo.mediaSourceId) !== normalizeItemId(jellyfinInfo.itemId)
      ? jellyfinInfo.mediaSourceId
      : null;
  return { itemId: versionId || jellyfinInfo.itemId, fallbackItemId: jellyfinInfo.itemId };
}

/**
 * The credentials playback reporting (progress, resume, watched) and the
 * Watched and Favorite toggles use. By default it's the api_key embedded in
 * the playing URL, so it records into whoever owns that key. When
 * "use_connected_account" is on and a server is logged in via the Jellyfin
 * browser sidebar, report to that account instead — the item id still comes
 * from the URL, only the server + token change. This lets several people open
 * the SAME shared link (e.g. over Syncplay) while each records progress into
 * their own account.
 */
function reportingTarget(jellyfinInfo) {
  const target = { serverBase: jellyfinInfo.serverBase, apiKey: jellyfinInfo.apiKey };
  if (!preferences.get('use_connected_account')) return target;

  const session = getStoredJellyfinSession();
  if (!session || !session.accessToken) {
    debugLog('Connected-account mode ON but no logged-in server; falling back to URL api_key');
    return target;
  }
  // Only the credentials may change, never the item id — reporting a URL's
  // item to a different server would 404 on every request.
  if (!isSameJellyfinServer(session.serverUrl, jellyfinInfo.serverBase)) {
    debugLog(
      `Connected-account mode ON but the logged-in server (${session.serverUrl}) is not the one in the URL (${jellyfinInfo.serverBase}); using URL api_key`
    );
    return target;
  }
  debugLog(
    `Connected-account mode: reporting as ${session.username || session.serverName} @ ${session.serverUrl} (ignoring URL api_key)`
  );
  return { serverBase: session.serverUrl, apiKey: session.accessToken };
}

/**
 * Handle file loaded event
 */
function onFileLoaded(loadedUrl) {
  const fileUrl = playableUrl(loadedUrl);
  debugLog(`File loaded: ${fileUrl}`);

  // The previous file's skip button must not stay up on this one.
  mediaSegments.stop();

  // The first item of a queued list is playing now, so the rest can be added
  flushPendingPlaylistQueue(fileUrl);

  // Stop any existing playback tracking from previous file
  stopPlaybackTracking();

  const jellyfinInfo = updateFromFileUrl(fileUrl);
  const switchPosition = versionSwitch.finish(jellyfinInfo);
  // The previous file's Watched and Favorite must not be offered for this one.
  forgetPlayingUserData();
  updateVersionMenu(jellyfinInfo, fileUrl);
  if (jellyfinInfo) {
    const target = reportingTarget(jellyfinInfo);
    const reportServerBase = target.serverBase;
    const reportApiKey = target.apiKey;
    loadPlayingUserData(jellyfinInfo, target);
    // Independent of where progress is reported: the two preferences are
    // separate settings. A server already signed in keeps its account entry.
    if (preferences.get('auto_login_enabled')) {
      storeJellyfinSession(jellyfinInfo.serverBase, jellyfinInfo.apiKey);
    } else {
      debugLog('Auto-login from Jellyfin URLs disabled, not storing the URL credentials');
    }

    // Select preferred-language audio/subtitle tracks if enabled
    if (preferences.get('select_preferred_tracks')) {
      selectPreferredTracks();
    }

    // Start playback tracking for progress sync
    if (preferences.get('sync_playback_progress')) {
      debugLog(`Starting playback tracking for: ${jellyfinInfo.itemId}`);
      startPlaybackTracking(reportServerBase, jellyfinInfo.itemId, reportApiKey, {
        mediaSourceId: jellyfinInfo.mediaSourceId,
        startPosition: switchPosition,
      });
    }

    // Set video title from metadata if enabled
    if (preferences.get('set_video_title')) {
      debugLog(`Setting video title from metadata for: ${jellyfinInfo.itemId}`);
      setVideoTitleFromMetadata(jellyfinInfo.serverBase, jellyfinInfo.itemId, jellyfinInfo.apiKey);
    }

    // Setup autoplay for TV episodes if enabled
    if (preferences.get('autoplay_next_episode')) {
      debugLog(`Setting up autoplay for episode (itemId): ${jellyfinInfo.itemId}`);
      resetForNewFile(jellyfinInfo.itemId);
      setupAutoplayForEpisode(jellyfinInfo.serverBase, jellyfinInfo.itemId, jellyfinInfo.apiKey);
    }

    // Skip intro and credits (Cmd+Shift+K, the button and auto-skip) from the
    // server's media segments. The shortcut works with the button and
    // auto-skip both off, so only the feature's own switch decides.
    if (preferences.get('skip_intro_credits_enabled')) {
      const { itemId: segmentsItemId, fallbackItemId } = segmentItemIds(jellyfinInfo);
      debugLog(`Loading media segments for: ${segmentsItemId}`);
      // Where IINA started the file: past 0 when IINA resumed it itself.
      const playerStart = mpv.getNumber('time-pos');
      debugLog(`File started at ${playerStart}s`);
      mediaSegments.start(jellyfinInfo.serverBase, segmentsItemId, jellyfinInfo.apiKey, {
        fallbackItemId,
        startPosition: switchPosition,
        playerStart,
      });
    }

    // Only auto-download if enabled
    if (preferences.get('auto_download_enabled')) {
      debugLog(`Auto-downloading subtitles for: ${jellyfinInfo.itemId}`);
      downloadAllSubtitles(jellyfinInfo.serverBase, jellyfinInfo.itemId, jellyfinInfo.apiKey, {
        mediaSourceId: jellyfinInfo.mediaSourceId,
      });
    } else {
      debugLog('Auto download disabled, but Jellyfin URL stored for manual download');
    }
  }
}

/**
 * Messages the browser sends the same way from the sidebar and the standalone
 * window. Playback requests are registered by each caller, since only the
 * standalone window closes itself after starting playback.
 */
function registerBrowserHandlers(view) {
  // The webview cannot read preferences, so it asks for the shared Jellyfin
  // client identity (device id + version) it must authenticate with.
  view.onMessage('get-client-identity', () => {
    view.postMessage('client-identity', getWebviewIdentity());
  });

  view.onMessage('get-session', () => {
    view.postMessage('session-data', getStoredJellyfinSession());
  });

  view.onMessage('clear-session', () => {
    clearJellyfinSession();
  });

  // Manual login
  view.onMessage('store-session', (data) => {
    if (data && data.serverUrl && data.accessToken) {
      const server = addOrUpdateServer({
        serverUrl: data.serverUrl,
        accessToken: data.accessToken,
        serverName: data.serverName || '',
        userId: data.userId || '',
        username: data.username || '',
      });
      if (server) {
        setActiveServerId(server.id);
        // Both browser views list the servers, not just the one signed in from.
        notifyViews('servers-updated', {
          servers: loadStoredServers(),
          activeServerId: server.id,
        });
      }
    }
  });

  // Multi-server management messages
  view.onMessage('get-servers', () => {
    view.postMessage('servers-list', {
      servers: loadStoredServers(),
      activeServerId: getActiveServerId(),
    });
  });

  view.onMessage('remove-server', (data) => {
    if (!data) return;
    // The store notifies both webviews itself
    if (data.serverId) {
      removeServer(data.serverId);
      return;
    }
    // A sign-in the view has no stored id for yet. Messages arrive in order,
    // so its store-session has already been handled and the entry exists.
    if (data.serverUrl) {
      const server = loadStoredServers().find(
        (item) =>
          isSameJellyfinServer(item.serverUrl, data.serverUrl) &&
          (item.userId || '') === (data.userId || '')
      );
      if (server) {
        removeServer(server.id);
      } else {
        debugLog(`No stored server for ${data.serverUrl} to remove`);
      }
    }
  });

  // Watched or Favorite changed in the browser: the menu follows when it is
  // the playing item in the same account. The browser's account can differ
  // from the one playback is reported to even on the same server (the URL's
  // api_key), so the token has to match too.
  view.onMessage('user-data-changed', (data) => {
    if (!data || !data.itemId) return;
    const changes = {};
    for (const kind of ['played', 'favorite']) {
      if (typeof data[kind] === 'boolean') changes[kind] = data[kind];
    }
    const current = playingUserData;
    const playingAccount =
      current &&
      data.serverUrl &&
      isSameJellyfinServer(data.serverUrl, current.target.serverBase) &&
      data.accessToken === current.target.apiKey;
    // Anything the menu does not take (another item, or another account) is
    // still passed on, so the other browser view's cards follow too.
    if (!playingAccount || !applyUserData(data.itemId, changes)) {
      notifyUserDataChanged(
        { serverBase: data.serverUrl, apiKey: data.accessToken },
        data.itemId,
        changes
      );
    }
  });

  view.onMessage('switch-server', (data) => {
    if (data && data.serverId) {
      switchActiveServer(data.serverId);
    }
  });

  view.onMessage('open-external-url', (data) => {
    if (!data || !data.url) {
      debugLog('Invalid open-external-url message - missing URL');
      return;
    }
    // Only web pages: utils.open hands any URL to macOS, which would also
    // open file:// paths and app URL schemes.
    if (!/^https?:\/\//i.test(String(data.url))) {
      debugLog(`Not opening a URL that is no web page: ${data.url}`);
      return;
    }

    debugLog(`Opening external URL: ${data.url}`);
    let opened = false;
    try {
      opened = Boolean(utils.open(data.url));
    } catch (error) {
      debugLog(`Failed to open external URL: ${error.message}`);
    }
    debugLog(opened ? 'Successfully opened URL in browser' : 'utils.open did not open the URL');

    // The standalone window is used when there is no player window to show
    // an OSD on, so only the sidebar reports back this way.
    if (view === sidebar) {
      if (opened) {
        core.osd(
          data.title
            ? t('osd.openedInBrowser', { title: data.title })
            : t('osd.openedPageInBrowser')
        );
      } else {
        core.osd(t('osd.openInBrowserFailed'));
      }
    }
  });
}

/**
 * Show Jellyfin Browser - handles the case when no window is available
 */
function showJellyfinBrowser() {
  debugLog('Attempting to show Jellyfin browser');

  // The sidebar lives inside the player window, so it is only useful while that
  // window is on screen. sidebar.show() cannot be used to detect that: it only
  // throws while the window has never been loaded, and IINA keeps window.loaded
  // true after the window is closed. Showing it then succeeds silently on an
  // invisible window and the browser appears to do nothing until IINA restarts.
  let windowAvailable = false;
  try {
    windowAvailable = Boolean(core.window && core.window.loaded && core.window.visible);
  } catch (error) {
    debugLog(`Could not read window state: ${error.message}`);
  }

  if (windowAvailable && sidebar && typeof sidebar.show === 'function') {
    try {
      sidebar.show();
      debugLog('Sidebar shown successfully');
      return;
    } catch (error) {
      debugLog(`Direct sidebar.show() failed: ${error.message}`);
    }
  } else {
    debugLog(`No visible player window (windowAvailable=${windowAvailable}), using standalone`);
  }

  // Sidebar missing or threw — fall back to a standalone window.
  // Check if we have stored session data that could be useful.
  const sessionData = getStoredJellyfinSession();

  debugLog('Opening Jellyfin browser in standalone window');
  openJellyfinStandaloneWindow(sessionData);
}

// Whether the standalone window got its initial size and position. IINA
// creates that window once per plugin instance, like this flag.
let standaloneFrameSet = false;

// Whether the browser now open was opened by the launch option, so a file
// that arrives late may close it. Opening it by hand, or the user pressing a
// key or a mouse button in it, clears this: a browser in use stays open.
let browserOpenedOnLaunch = false;

/**
 * Open Jellyfin browser in a standalone window
 */
function openJellyfinStandaloneWindow(sessionData) {
  browserOpenedOnLaunch = false;
  try {
    debugLog('Creating standalone Jellyfin browser window');

    // Load the same sidebar HTML in standalone window
    standaloneWindow.loadFile('src/ui/sidebar/index.html');

    // Set window properties. setFrame takes four numbers (width, height, x, y)
    // and setProperty a single object; anything else is silently ignored.
    // IINA keeps this window when it is closed (only hidden), so the frame is
    // set on the first open only: a window the user moved or resized opens
    // again where they left it instead of snapping back.
    // Wide enough for the navigation column and a grid of five posters.
    if (!standaloneFrameSet) {
      standaloneWindow.setFrame(1120, 720, 100, 100);
      standaloneFrameSet = true;
    }
    standaloneWindow.setProperty({ title: t('window.browserTitle'), resizable: true });

    // Set up message handlers for standalone window.
    // These must be registered after every loadFile() call and cannot be
    // hoisted out of this function: standaloneWindow.loadFile() clears the
    // window's message listeners (JavascriptAPIStandaloneWindow.loadFile ->
    // messageHub.clearListeners), which would leave the webview unable to
    // reach the plugin at all. Re-registering is safe because the message hub
    // keys listeners by name and replaces the previous callback.
    registerBrowserHandlers(standaloneWindow);

    // Sent once, on the page's first key or mouse press. The page also posts
    // messages on its own while it loads, so any message would not do.
    standaloneWindow.onMessage('browser-used', () => {
      browserOpenedOnLaunch = false;
    });

    standaloneWindow.onMessage('play-media', (data) => {
      handlePlayMedia(data);
      // Close standalone window after starting playback
      standaloneWindow.close();
    });

    standaloneWindow.onMessage('play-media-list', (data) => {
      handlePlayMediaList(data);
      standaloneWindow.close();
    });

    // Open the window
    standaloneWindow.open();

    // Send session data after a brief delay
    setTimeout(() => {
      standaloneWindow.postMessage('client-identity', getWebviewIdentity());
      // Send multi-server list (sidebar will auto-connect to active server)
      const servers = loadStoredServers();
      const activeServerId = getActiveServerId();
      standaloneWindow.postMessage('servers-list', { servers, activeServerId });
      // Also send legacy session for backward compatibility
      if (sessionData) {
        standaloneWindow.postMessage('session-available', sessionData);
      }
    }, 1000);

    debugLog('Standalone Jellyfin browser window opened successfully');
    if (sessionData) {
      core.osd(
        t('osd.standaloneOpenedServer', {
          server: sessionData.serverUrl.replace(/^https?:\/\//, ''),
        })
      );
    } else {
      core.osd(t('osd.standaloneOpenedLogin'));
    }
  } catch (error) {
    debugLog(`Failed to create standalone window: ${error.message}`);
  }
}

// Menu items. The version submenu changes with every file, and IINA menu
// items cannot be added or removed in place, so the whole menu is rebuilt.
// The language the menu was built in. IINA tells the plugin nothing when a
// preference changes, so a menu in another language is rebuilt on the next
// file load.
let menuLocale = null;
// The playing item's versions, listed when there is more than one.
let menuVersions = [];
// Whether the menu offers Watched and Favorite, which only a Jellyfin file has.
let menuHasUserData = false;
// The playing Jellyfin item's Watched and Favorite state, in the account
// playback is reported to: { itemId, target, played, favorite }, or null
// until the server has answered (and for any other file).
let playingUserData = null;

function buildMenu({ update = false } = {}) {
  menuLocale = getTranslator().locale;
  menuHasUserData = Boolean(playingUserData);
  menu.removeAllItems();

  // A retry from the menu must ask the server again, not reuse the response
  // that left the file without subtitles or a title.
  menu.addItem(
    menu.item(t('menu.downloadSubtitles'), () => {
      forgetItemRequests();
      manualDownloadSubtitles();
    })
  );
  menu.addItem(
    menu.item(t('menu.setTitle'), () => {
      forgetItemRequests();
      manualSetTitle();
    })
  );
  menu.addItem(
    menu.item(
      t('menu.showBrowser'),
      () => {
        showJellyfinBrowser();
      },
      // mpv key binding format: Command is "Meta". Unknown modifier names are
      // dropped silently, so "Cmd+Shift+J" would bind plain Shift+J and steal
      // IINA's own "cycle subtitles backward" shortcut.
      { keyBinding: 'Meta+Shift+j' }
    )
  );
  // Does nothing outside an intro, recap, credits, preview or commercial
  // segment, and only says why while the resume seek is still landing.
  menu.addItem(
    menu.item(t('menu.skipSegment'), () => mediaSegments.skip(), { keyBinding: 'Meta+Shift+k' })
  );

  // Checked when set, in the account playback is reported to.
  if (playingUserData) {
    menu.addItem(
      menu.item(t('menu.watched'), () => toggleUserData('played'), {
        selected: playingUserData.played,
      })
    );
    menu.addItem(
      menu.item(t('menu.favorite'), () => toggleUserData('favorite'), {
        selected: playingUserData.favorite,
      })
    );
  }

  // Only items with more than one version get the submenu.
  if (menuVersions.length > 1) {
    const versionMenu = menu.item(t('menu.version'));
    for (const version of menuVersions) {
      versionMenu.addSubMenuItem(
        menu.item(version.label, () => switchVersion(version), { selected: version.current })
      );
    }
    menu.addItem(versionMenu);
  }

  if (update) scheduleMenuUpdate();
}

// Whether a menu refresh is waiting for the main thread.
let menuUpdatePending = false;

/**
 * Show the rebuilt menu. IINA settles `iina.http` promises on a background
 * thread that holds the plugin's JS lock, and forceUpdate() waits for the main
 * thread, which can be waiting for that lock: IINA froze (issue #164). Timers
 * run on the main thread, so the refresh waits for one; rebuilds in the same
 * tick share it.
 */
function scheduleMenuUpdate() {
  if (menuUpdatePending) return;
  menuUpdatePending = true;
  setTimeout(() => {
    menuUpdatePending = false;
    menu.forceUpdate();
  }, 0);
}

buildMenu();

// The Jellyfin file playing and its versions, as listed in the menu.
let versionMenuFile = null;
let versionMenuRequest = 0;
const versionSwitch = createVersionSwitchState();

/**
 * List the versions of the file that just loaded in the menu. The menu is
 * cleared first, so a previous item's versions can never be picked for it.
 */
async function updateVersionMenu(jellyfinInfo, fileUrl) {
  const request = ++versionMenuRequest;
  if (
    versionMenuFile ||
    menuHasUserData !== Boolean(playingUserData) ||
    menuLocale !== getTranslator().locale
  ) {
    versionMenuFile = null;
    menuVersions = [];
    buildMenu({ update: true });
  }
  if (!jellyfinInfo) return;

  try {
    const { serverBase, itemId, apiKey, mediaSourceId } = jellyfinInfo;
    const playbackInfo = await fetchPlaybackInfo(serverBase, itemId, apiKey);
    if (request !== versionMenuRequest) return;

    const versions = listVersions(playbackInfo, mediaSourceId, t);
    if (versions.length < 2) return;

    const playing = versions.find((version) => version.current);
    versionMenuFile = { itemId, url: fileUrl, mediaSourceId: playing.id };
    debugLog(`${versions.length} versions of ${itemId}, playing ${playing.label}`);
    menuVersions = versions;
    buildMenu({ update: true });
  } catch (error) {
    debugLog(`Could not list the versions of this item: ${error.message}`);
  }
}

// Bumped on every file load, so a slow answer for an earlier file is dropped.
let userDataRequest = 0;

function forgetPlayingUserData() {
  userDataRequest++;
  playingUserData = null;
}

/**
 * Read the playing item's Watched and Favorite state from the account
 * playback is reported to, and offer both in the menu. Without user data (an
 * API key that belongs to no user) the menu does without them.
 */
async function loadPlayingUserData(jellyfinInfo, target) {
  const request = ++userDataRequest;
  const { itemId } = jellyfinInfo;
  // The URL's own credentials share the title's request; another account's
  // user data needs its own.
  const sameAccount =
    target.serverBase === jellyfinInfo.serverBase && target.apiKey === jellyfinInfo.apiKey;
  const fetchMetadata = sameAccount ? fetchItemMetadata : fetchItemMetadataUncached;
  try {
    const metadata = await fetchMetadata(target.serverBase, itemId, target.apiKey);
    if (request !== userDataRequest) return;
    const userData = metadata && metadata.UserData;
    if (!userData) {
      debugLog(`No user data for ${itemId}, leaving Watched and Favorite out of the menu`);
      return;
    }
    playingUserData = {
      itemId,
      target,
      played: Boolean(userData.Played),
      favorite: Boolean(userData.IsFavorite),
    };
    buildMenu({ update: true });
  } catch (error) {
    debugLog(`Could not read the user data of ${itemId}: ${error.message}`);
  }
}

/**
 * Take a change to an item's Watched or Favorite state into the menu, when it
 * is the playing item. Returns whether anything changed.
 */
function applyUserData(itemId, changes) {
  const current = playingUserData;
  if (!current || normalizeItemId(current.itemId) !== normalizeItemId(itemId)) return false;
  const next = { ...current };
  for (const kind of ['played', 'favorite']) {
    if (typeof changes[kind] === 'boolean') next[kind] = changes[kind];
  }
  // Only what changed goes to the browser: the other flag here was read when
  // the file loaded, and its cards may know a newer one.
  const changed = {};
  for (const kind of ['played', 'favorite']) {
    if (next[kind] !== current[kind]) changed[kind] = next[kind];
  }
  if (Object.keys(changed).length === 0) return false;
  playingUserData = next;
  buildMenu({ update: true });
  notifyUserDataChanged(current.target, current.itemId, changed);
  return true;
}

/**
 * Tell the browser views about a Watched or Favorite change, so its cards of
 * the item follow when it is signed in to the same account (it compares the
 * token). Only a token the browser already holds (a stored server's) is sent:
 * the URL's api_key must not reach the views when auto-login is off.
 */
function notifyUserDataChanged(target, itemId, changes) {
  const known = loadStoredServers().some(
    (server) =>
      server.accessToken === target.apiKey &&
      isSameJellyfinServer(server.serverUrl, target.serverBase)
  );
  if (!known) return;
  notifyViews('user-data-changed', {
    itemId,
    serverUrl: target.serverBase,
    accessToken: target.apiKey,
    ...changes,
  });
}

// What the OSD says after a toggle, set and cleared.
const USER_DATA_MESSAGES = {
  played: ['osd.markedWatched', 'osd.markedUnwatched'],
  favorite: ['osd.addedFavorite', 'osd.removedFavorite'],
};

// The toggles with a request on the way, per item. A second click before the
// answer would send the same value again instead of flipping it back; the
// next file's toggles are not held up by a request for the previous one.
const togglingUserData = new Set();

/** Flip the playing item's Watched ('played') or Favorite ('favorite') state. */
async function toggleUserData(kind) {
  const current = playingUserData;
  if (!current) return;
  const toggling = `${normalizeItemId(current.itemId)}|${kind}`;
  if (togglingUserData.has(toggling)) return;
  togglingUserData.add(toggling);
  const request = userDataRequest;
  const { serverBase, apiKey } = current.target;
  const setFlag = kind === 'played' ? userDataApi.setPlayed : userDataApi.setFavorite;
  try {
    const value = await setFlag(serverBase, current.itemId, apiKey, !current[kind]);
    // Another file plays now: the browser's cards still have to follow.
    if (!applyUserData(current.itemId, { [kind]: value })) {
      notifyUserDataChanged(current.target, current.itemId, { [kind]: value });
    }
    // Another file has loaded since: its OSD is not the place for this.
    if (request === userDataRequest) core.osd(t(USER_DATA_MESSAGES[kind][value ? 0 : 1]));
  } catch (error) {
    debugLog(`Could not change ${kind} of ${current.itemId}: ${error.message}`);
    if (request === userDataRequest) core.osd(t('osd.userDataFailed'));
  } finally {
    togglingUserData.delete(toggling);
  }
}

/**
 * Reopen the item in another version at the current position. The on_load
 * hook starts it there, and playback tracking skips its resume seek.
 */
function switchVersion(version) {
  const playing = versionMenuFile;
  if (!playing || version.id === playing.mediaSourceId) return;

  const position = Number(core.status.position) || 0;
  debugLog(`Switching ${playing.itemId} to version ${version.id} at ${position}s`);
  versionSwitch.begin(playing.itemId, version.id, position);
  core.osd(t('osd.switchingVersion', { version: version.label }));
  // Reopening replaces the playlist: the entries around this one go back in
  // once the new version has loaded.
  const { before, after } = playlistAroundCurrent();
  pendingPlaylistQueue =
    before.length || after.length
      ? {
          before,
          items: after,
          at: Date.now(),
          itemId: playing.itemId,
          fromVersionSwitch: true,
          mediaSourceId: version.id,
        }
      : null;
  openInCurrentWindow(
    withMediaSourceId(playing.url, version.id),
    mpv.getString('media-title') || null,
    // The next episode autoplay queued comes back with the rest, so it stays
    // queued rather than being looked up and queued a second time. With
    // nothing after this entry nothing comes back, so the flag is cleared:
    // kept, a failed switch would skip the previous item's stop report.
    { keepAutoplayQueue: after.length > 0 }
  );
}

// Whether this player has ever had a file. IINA sets the URL and loads the
// player window as soon as a file is asked to open, and keeps the window
// loaded after it closes; a player that showed only the welcome window has
// neither.
function playerHasMedia() {
  return Boolean(core.status.url) || Boolean(core.window && core.window.loaded);
}

// The launch check's answers from the global entry are registered once at
// load: IINA has no off(), and they can arrive at any time.
if (typeof global !== 'undefined' && global.onMessage) {
  // The global entry decides (see global.js): it answers only the first player
  // to ask, and only when no player has a file by the end of its wait.
  global.onMessage('open-browser-on-launch', () => {
    if (!preferences.get('open_browser_on_launch')) return;
    if (playerHasMedia()) {
      debugLog('A file was opened, not opening the browser on launch');
      return;
    }
    // Opened by hand meanwhile: loading it again would reset a sign-in.
    if (standaloneFrameSet) return;
    debugLog('IINA was launched on its own, opening the browser');
    openJellyfinStandaloneWindow(getStoredJellyfinSession());
    browserOpenedOnLaunch = true;
  });

  // A file reached a player after the browser opened: the launch was for that
  // file, so the browser should not cover it.
  global.onMessage('close-browser-on-launch', () => {
    if (!browserOpenedOnLaunch) return;
    browserOpenedOnLaunch = false;
    debugLog('A file opened after the launch, closing the browser');
    standaloneWindow.close();
  });

  // Asked from a timer, not while this entry loads: IINA cannot deliver a
  // message to a player whose plugins are still loading (it force-unwraps the
  // missing plugin instance and crashes). Every player asks, whatever the
  // setting, so a player opened after the setting was turned on cannot pass
  // for the launch's first, and a player already playing when the plugin is
  // reloaded keeps the browser from opening.
  setTimeout(() => global.postMessage('launch-browser-check', { hasMedia: playerHasMedia() }), 0);
}

/**
 * Open media in a new IINA instance
 */
function openInNewInstance(streamUrl, title) {
  if (typeof global !== 'undefined' && global.postMessage) {
    debugLog('Requesting new player instance from global entry');
    global.postMessage('create-player', { url: streamUrl, title: title });
  } else {
    debugLog('Global entry not available, opening in current window');
    openInCurrentWindow(streamUrl, title);
  }
}

/**
 * Open media in the current window, replacing what is playing
 */
function openInCurrentWindow(streamUrl, title, { keepAutoplayQueue = false } = {}) {
  debugLog('Opening media in current window: ' + streamUrl);

  // Set replacement guard so end-file handler doesn't send spurious stop.
  // A version switch keeping the autoplay queue sets it even without a
  // tracking session (sync off, or still starting): end-file would otherwise
  // clear the queued flag of the next episode that comes back with the rest.
  if (getCurrentPlaybackSession() || keepAutoplayQueue) {
    markReplacingPlayback();
  }

  // Clear any previous playlist entries to prevent stale titles. IINA's
  // playlist API has no clear(), so use mpv's own command — it drops every
  // entry except the one currently playing, which core.open replaces below.
  try {
    mpv.command('playlist-clear', []);
    // Reset autoplay state when starting new playback
    if (!keepAutoplayQueue) clearQueuedFlag();
  } catch (clearError) {
    debugLog(`Could not clear playlist before opening: ${clearError.message}`);
  }

  // We use core.open instead of mpv.command('loadfile') because core.open
  // properly triggers IINA's native lifecycle and sleep prevention checks.
  // Set force-media-title BEFORE core.open so mpv uses it when loadfile runs.
  if (title) {
    // Kept for a version switch made later in the playlist, which puts this
    // entry back in front of the one playing.
    rememberQueuedTitle(streamUrl, title);
    setTitleForNextItem(title, streamUrl);
  }
  core.open(streamUrl);
}

// Items waiting to join the playlist around the one currently being opened:
// `items` go behind it, `before` (a version switch) in front of it.
let pendingPlaylistQueue = null;
const PENDING_QUEUE_TTL_MS = 60000;

// The titles this plugin gave the entries it queued. mpv keeps a per-file
// title option to itself, so a playlist rebuilt after a version switch would
// otherwise show raw URLs.
const queuedTitles = new Map();
const QUEUED_TITLES_LIMIT = 500;

function rememberQueuedTitle(streamUrl, title) {
  if (!streamUrl || !title) return;
  queuedTitles.delete(streamUrl);
  queuedTitles.set(streamUrl, title);
  if (queuedTitles.size > QUEUED_TITLES_LIMIT) {
    queuedTitles.delete(queuedTitles.keys().next().value);
  }
}

/** The playlist entries before and after the one playing, with their titles. */
function playlistAroundCurrent() {
  const before = [];
  const after = [];
  try {
    const count = Number(mpv.getNumber('playlist-count'));
    const position = Number(mpv.getNumber('playlist-pos'));
    if (!Number.isFinite(count) || !Number.isFinite(position) || position < 0) {
      return { before, after };
    }
    for (let index = 0; index < count; index++) {
      if (index === position) continue;
      const streamUrl = mpv.getString(`playlist/${index}/filename`);
      if (!streamUrl) continue;
      const title = queuedTitles.get(streamUrl) || mpv.getString(`playlist/${index}/title`) || null;
      (index < position ? before : after).push({ streamUrl, title });
    }
  } catch (error) {
    debugLog(`Could not read the playlist: ${error.message}`);
  }
  return { before, after };
}

/**
 * A file starts loading while a version switch holds the playlist. The
 * switched version marks the held entries as waiting on its load; any other
 * file replaced the switch (the viewer opened something else), so they are
 * dropped rather than turning up around a later play of the item.
 */
function noteVersionSwitchLoad(isSwitchedVersion) {
  const queue = pendingPlaylistQueue;
  if (!queue || !queue.fromVersionSwitch) return;
  if (isSwitchedVersion) {
    queue.loading = true;
  } else {
    debugLog('Another file replaced the version switch, dropping its held playlist');
    pendingPlaylistQueue = null;
  }
}

/**
 * The switched version ended without loading (a missing or unreachable
 * file): the playlist it replaced goes back around it, as it would have once
 * it loaded. Returns whether the file that ended was such a failed switch.
 */
function restorePlaylistOfFailedSwitch() {
  const queue = pendingPlaylistQueue;
  if (!queue || !queue.fromVersionSwitch || !queue.loading) return false;
  // A failed load stays in the playlist. Without it there, another file
  // replaced the playlist while the switch loaded: it is not the place.
  if (!playlistHasVersion(queue.itemId, queue.mediaSourceId)) {
    debugLog('The playlist was replaced during the version switch, dropping its held entries');
    pendingPlaylistQueue = null;
    return true;
  }
  debugLog('The switched version did not load, putting the playlist back');
  flushPendingPlaylistQueue(null);
  return true;
}

/** Whether a playlist entry plays this version of the item. */
function playlistHasVersion(itemId, mediaSourceId) {
  try {
    const count = Number(mpv.getNumber('playlist-count')) || 0;
    for (let index = 0; index < count; index++) {
      const info = parseJellyfinUrl(mpv.getString(`playlist/${index}/filename`));
      if (
        info &&
        normalizeItemId(info.itemId) === normalizeItemId(itemId) &&
        normalizeItemId(info.mediaSourceId) === normalizeItemId(mediaSourceId)
      ) {
        return true;
      }
    }
  } catch (error) {
    debugLog(`Could not read the playlist: ${error.message}`);
  }
  return false;
}

/**
 * Append the items held back by handlePlayMediaList or a Jellyfin web link.
 * Called once the first item
 * of the list has actually loaded, so mpv's replacing load cannot discard them.
 */
function flushPendingPlaylistQueue(fileUrl) {
  if (!pendingPlaylistQueue) {
    return;
  }

  const {
    items,
    before = [],
    at,
    itemId,
    afterCurrent,
    fromVersionSwitch,
    loading,
  } = pendingPlaylistQueue;
  pendingPlaylistQueue = null;

  // A version switch whose load has started is followed to its end (loaded,
  // failed or replaced), however long the server takes: the TTL would drop
  // the viewer's whole playlist.
  if (!(fromVersionSwitch && loading) && Date.now() - at > PENDING_QUEUE_TTL_MS) {
    debugLog('Queued playlist items are stale, not appending them');
    return;
  }

  // Make sure this is the file the list started with. IINA percent-encodes the
  // URL, so compare on the item id rather than the whole string.
  if (itemId && fileUrl && !String(fileUrl).includes(itemId)) {
    debugLog(`Loaded file is not the queued list's first item (${itemId}), dropping the queue`);
    return;
  }

  // loadfile carries per-file options, so each queued entry keeps its own
  // title instead of showing a raw URL in the playlist. One failing entry must
  // not drop the rest of the list.
  const setTitles = preferences.get('set_video_title');
  // A web link can sit anywhere in the playlist, so its items go right behind
  // it rather than after whatever follows it.
  let insertAt = null;
  if (afterCurrent) {
    const position = Number(mpv.getNumber('playlist-pos'));
    if (Number.isFinite(position) && position >= 0) insertAt = position + 1;
  }
  const queue = (item, args) => {
    try {
      if (item.title && setTitles) {
        if (args[1] === 'append') args.push('-1');
        args.push(mediaTitleOption(item.title));
      }
      mpv.command('loadfile', args);
      rememberQueuedTitle(item.streamUrl, item.title);
      return true;
    } catch (error) {
      debugLog(`Could not append queued item "${item.title}": ${error}`);
      return false;
    }
  };
  // Entries in front of the playing one go back in their order at the start.
  let inserted = 0;
  for (const item of before) {
    if (queue(item, [item.streamUrl, 'insert-at', String(inserted)])) inserted++;
  }
  if (insertAt !== null) insertAt += inserted;
  let appended = 0;
  for (const item of items) {
    const args =
      insertAt === null
        ? [item.streamUrl, 'append']
        : [item.streamUrl, 'insert-at', String(insertAt + appended)];
    if (queue(item, args)) appended++;
  }
  if (before.length) {
    debugLog(`Inserted ${inserted} of ${before.length} earlier item(s) back into the playlist`);
  }
  debugLog(`Appended ${appended} of ${items.length} queued item(s) to the playlist`);
}

/**
 * Handle a request to play several items in order (e.g. a whole album).
 * A playlist only exists within one window, so this always plays in the
 * current window regardless of the open_in_new_window preference.
 */
function handlePlayMediaList(message) {
  const items = (message?.items || []).filter((item) => item && item.streamUrl);
  debugLog(`handlePlayMediaList called with ${items.length} playable item(s)`);

  if (items.length === 0) {
    debugLog('No playable items in list');
    core.osd(t('osd.nothingToPlay'));
    return;
  }

  const [firstItem, ...queuedItems] = items;

  try {
    if (queuedItems.length > 0) {
      core.osd(t('osd.playingTracks', { count: items.length, title: firstItem.title }));
    } else {
      core.osd(t('osd.opening', { title: firstItem.title }));
    }

    // The rest can only be appended once the first item has loaded. core.open()
    // defers its mpv loadfile for network URLs while something is still
    // playing (PlayerCore.open: it stores pendingUrl and closes the window
    // first), and that load replaces the playlist — appending now would be
    // wiped out a moment later.
    // Playback URLs are /Videos/{id}/stream or /Audio/{id}/stream; /Items/ is
    // still matched for links produced by earlier versions.
    const firstItemId =
      (String(firstItem.streamUrl).match(/\/(?:Items|Videos|Audio)\/([^/?]+)/) || [])[1] || null;
    pendingPlaylistQueue =
      queuedItems.length > 0 ? { items: queuedItems, at: Date.now(), itemId: firstItemId } : null;

    openInCurrentWindow(firstItem.streamUrl, firstItem.title);

    debugLog(`Holding ${queuedItems.length} item(s) until the first one loads`);
  } catch (error) {
    debugLog('Error playing media list: ' + error);
    core.osd(t('osd.playTracksFailed'));
  }
}

/**
 * Handle media playback requests from sidebar
 */
function handlePlayMedia(message) {
  debugLog('HANDLE PLAY MEDIA CALLED');
  debugLog('handlePlayMedia called with message', {
    title: message?.title,
    streamUrl: message?.streamUrl,
  });
  const { streamUrl, title } = message || {};
  // Same answer as handlePlayMediaList: never hand core.open an undefined URL.
  if (!streamUrl) {
    debugLog('play-media without a stream URL, nothing to open');
    core.osd(t('osd.nothingToPlay'));
    return;
  }
  debugLog(`Opening media: ${title} - ${streamUrl}`);

  try {
    const openInNewWindow = preferences.get('open_in_new_window');
    debugLog('open_in_new_window preference: ' + openInNewWindow);

    if (openInNewWindow) {
      debugLog('Opening media in new instance: ' + streamUrl);
      core.osd(t('osd.openingInNewWindow', { title }));
      openInNewInstance(streamUrl, title);
    } else {
      core.osd(t('osd.opening', { title }));
      openInCurrentWindow(streamUrl, title);
    }

    debugLog('Successfully initiated media opening: ' + streamUrl);
  } catch (error) {
    debugLog('Error opening media: ' + error);
    core.osd(t('osd.openMediaFailed'));

    // No clipboard API is exposed to plugins, so the URL only goes to the log
    debugLog(`URL that failed to open: ${streamUrl}`);
  }
}

// How long a load waits for a Jellyfin web link to resolve. A playlist takes
// one request per 100 items, but a stalled server must not hold the player.
const WEB_LINK_RESOLVE_TIMEOUT_MS = 15000;

/**
 * Swap a Jellyfin web link about to load for the stream of what it shows, and
 * hold the rest of a playlist, album or season until that has loaded. Returns
 * the entry now loading ({ streamUrl, isLinkedItem, ... }), or null when the
 * URL is no web link or cannot be opened in time (it then loads as it is, and
 * fails as before).
 */
async function openWebLink(url) {
  if (!parseJellyfinWebLink(url)) return null;
  let items;
  try {
    const resolved = await withinTime(
      webLinks.resolve(url).then((result) => ({ result })),
      WEB_LINK_RESOLVE_TIMEOUT_MS
    );
    if (!resolved) {
      debugLog(`Jellyfin link not resolved within ${WEB_LINK_RESOLVE_TIMEOUT_MS}ms: ${url}`);
      core.osd(t('osd.webLinkFailed'));
      return null;
    }
    items = resolved.result;
  } catch (error) {
    debugLog(`Jellyfin link not opened (${error.code || 'error'}): ${error.message}`);
    core.osd(t(error.code === 'noServer' ? 'osd.webLinkNoServer' : 'osd.webLinkFailed'));
    return null;
  }
  if (!items) return null;
  // Another file was asked for while the link resolved.
  if (mpv.getString('stream-open-filename') !== url) return null;

  const [first, ...rest] = items;
  debugLog(`Opening Jellyfin link as ${items.length} item(s), starting with ${first.itemId}`);
  clearQueuedFlag();
  // Replaying the link (Previous, a looping playlist) finds the rest already
  // queued right behind it, and must not append it a second time.
  // Compared on the item: a version switch puts the entry back in another
  // version, whose URL carries its MediaSourceId.
  const nextEntry = mpv.getString(`playlist/${mpv.getNumber('playlist-pos') + 1}/filename`);
  const nextInfo = nextEntry && rest.length ? parseJellyfinUrl(nextEntry) : null;
  const alreadyQueued = Boolean(
    rest.length &&
    nextEntry &&
    (nextEntry === rest[0].streamUrl ||
      (nextInfo && normalizeItemId(nextInfo.itemId) === normalizeItemId(rest[0].itemId)))
  );
  pendingPlaylistQueue =
    rest.length && !alreadyQueued
      ? { items: rest, at: Date.now(), itemId: first.itemId, afterCurrent: true }
      : null;
  if (first.title) setTitleForNextItem(first.title, first.streamUrl);
  mpv.set('stream-open-filename', first.streamUrl);
  core.osd(
    rest.length
      ? t('osd.playingItems', { count: items.length, title: first.title || first.itemId })
      : t('osd.opening', { title: first.title || first.itemId })
  );
  return first;
}

// Event handlers
event.on('iina.file-loaded', onFileLoaded);

// Holds the load until the Jellyfin title is set, so the playlist entry gets
// it too. IINA only waits for next() when the callback is an async function.
mpv.addHook('on_load', 50, async (next) => {
  let url = mpv.getString('stream-open-filename');
  let webLinkEntry = null;
  try {
    webLinkEntry = await openWebLink(url);
    if (webLinkEntry) url = webLinkEntry.streamUrl;
  } catch (error) {
    debugLog(`Could not open the Jellyfin link: ${error.message}`);
  }
  try {
    // A per-file start set here applies before mpv opens the file, and wins
    // over IINA's own resume point, which mpv has already read by now.
    const start = versionSwitch.startPositionFor(parseJellyfinUrl(url));
    noteVersionSwitchLoad(start !== null);
    if (start !== null) {
      mpv.set('file-local-options/start', String(start));
    } else if (webLinkEntry && !webLinkEntry.isLinkedItem) {
      // IINA's resume point is keyed to the link, not to the item it now
      // resolves to: a series' next episode, or a playlist's first item, can
      // change between openings, so it must not apply. A link to the item
      // itself keeps it, which is all the resume there is with sync off.
      mpv.set('file-local-options/start', '0');
    }
  } catch (error) {
    debugLog(`Could not set the version switch start position: ${error.message}`);
  }
  try {
    await applyTitleBeforeLoad(url);
  } catch (error) {
    debugLog(`Could not set the title before loading: ${error.message}`);
  } finally {
    next();
  }
});

// How long loading waits for the media segments to mark them as chapters.
// The marks are a nicety: a slow server must not hold back playback.
const SEGMENT_CHAPTERS_WAIT_MS = 1500;

function withinTime(promise, ms) {
  let timer = null;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Replaces the file's chapters with the intro, credits and other segments, so
// IINA lists them and, with its chapter-position setting on, marks them on
// the seek bar. It has to happen here: mpv has read the file's own chapters
// (which this replaces) by on_preloaded,
// and IINA reads the chapter list once, when the file has loaded (later
// changes are not shown). IINA only waits for next() when the callback is an
// async function.
mpv.addHook('on_preloaded', 50, async (next) => {
  try {
    if (
      !preferences.get('skip_intro_credits_enabled') ||
      !preferences.get('segment_chapters_enabled')
    ) {
      return;
    }
    const jellyfinInfo = parseJellyfinUrl(playableUrl(mpv.getString('path')));
    if (!jellyfinInfo) return;

    const { itemId, fallbackItemId } = segmentItemIds(jellyfinInfo);
    const segments = await withinTime(
      mediaSegments.loadSegments(jellyfinInfo.serverBase, itemId, jellyfinInfo.apiKey, {
        fallbackItemId,
      }),
      SEGMENT_CHAPTERS_WAIT_MS
    );
    if (!segments) {
      debugLog('Media segments too slow to mark as chapters, loading without them');
      return;
    }

    // Replaces the file's own chapters; without segments they stay.
    const chapters = segmentChapters(segments, mpv.getNumber('duration'), t);
    if (!chapters) return;
    mpv.set('chapter-list', chapters);
    debugLog(
      `Marked ${segments.length} media segment(s) as chapters (${chapters.length} in total)`
    );
  } catch (error) {
    debugLog(`Could not mark the media segments as chapters: ${error.message}`);
  } finally {
    next();
  }
});

// Position is sampled by the playback tracking tick. IINA does not observe
// mpv's time-pos property, so there is no mpv.time-pos.changed event to
// subscribe to — it drives its own time display from a periodic timer.

// Pause/unpause state sync
event.on('mpv.pause.changed', handlePauseChange);

// A seek has landed: tell Jellyfin the new position without waiting for the
// next periodic report. seeking is not among the properties IINA observes, so
// there is no mpv.seeking.changed; playback-restart is mpv's own event for a
// finished seek, and reaches plugins like end-file.
event.on('mpv.playback-restart', handleSeek);

// Handle file ending (includes both natural end and replacement)
event.on('mpv.end-file', () => {
  mediaSegments.stop();
  invalidatePendingResults();
  forgetItemRequests();
  cancelPendingSetup();
  const queuedForAutoplay = isQueued();
  const isReplacingPlayback = consumeReplacementGuard();
  const isFailedSwitch = !isReplacingPlayback && restorePlaylistOfFailedSwitch();
  debugLog(
    'mpv.end-file triggered, isReplacingPlayback=' +
      isReplacingPlayback +
      ', autoplayQueued=' +
      queuedForAutoplay
  );
  if (isReplacingPlayback) {
    // File is being replaced (e.g. episode transition) — don't send stop report
    debugLog('File replacement in progress, skipping stop report');
    markTrackedFileEnded();
    return;
  }
  // A failed version switch kept the autoplay flag for a load that never
  // came: nothing advances from it, so the previous item's stop is sent now.
  if (isFailedSwitch) clearQueuedFlag();
  if (queuedForAutoplay && !isFailedSwitch) {
    // Next episode is queued via insert-next — mpv will auto-advance
    debugLog('Autoplay queued, mpv will play next episode — skipping stop cleanup');
    markTrackedFileEnded();
    // Reset for the next cycle (setupAutoplayForEpisode will re-set these)
    clearQueuedFlag();
    return;
  }
  stopPlaybackTracking();
});

// Reaching the end marks the item watched from the playback tracking tick.
// eof-reached is an mpv property, not an event, so there is no
// mpv.eof-reached event to listen for.

// Stop tracking when window closes.
event.on('iina.window-will-close', () => {
  debugLog('Window closing, stopping playback tracking');
  stopPlaybackTracking();
  mediaSegments.stop();
});

// The skip button page has loaded: only now does IINA accept its message
// handlers (overlay.onMessage() before this is silently ignored).
event.on('iina.plugin-overlay-loaded', () => {
  mediaSegments.onOverlayLoaded();
});

// Initialize sidebar when window is loaded
event.on('iina.window-loaded', () => {
  // A file is opening in this player. Tell the global entry, which keeps the
  // browser from opening on launch, or closes it if a launch opened it.
  // IINA loads the window when the file is asked to open, before it loads.
  if (typeof global !== 'undefined' && global.postMessage) {
    setTimeout(() => global.postMessage('player-has-media', {}), 0);
  }

  sidebar.loadFile('src/ui/sidebar/index.html');

  // Its message handlers are registered once the page has loaded, below.
  overlay.loadFile('src/ui/overlay/skip-button.html');

  // Set up message handler for sidebar playback requests
  sidebar.onMessage('play-media', handlePlayMedia);
  sidebar.onMessage('play-media-list', handlePlayMediaList);

  registerBrowserHandlers(sidebar);

  // Send initial server data to sidebar after a brief delay
  setTimeout(() => {
    sidebar.postMessage('client-identity', getWebviewIdentity());
    const servers = loadStoredServers();
    const activeServerId = getActiveServerId();
    if (servers.length > 0) {
      sidebar.postMessage('servers-list', { servers, activeServerId });
    }
    // Also send backward compatible session-available for auto-login
    const sessionData = getStoredJellyfinSession();
    if (sessionData) {
      sidebar.postMessage('session-available', sessionData);
    }
  }, 500);
});
