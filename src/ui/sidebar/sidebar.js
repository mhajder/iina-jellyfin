/**
 * Jellyfin Sidebar Interface
 * Handles authentication and media browsing
 */

/**
 * Debug logging helper function
 * Only logs if debug logging is enabled in preferences. The webview cannot read
 * preferences, so the plugin sends the flag along with the client identity.
 */
const MAX_DEBUG_LOG_LENGTH = 600;
let debugLoggingEnabled = false;

// Credentials travel in URLs (ApiKey=...) and in the MediaBrowser
// Authorization header (Token="..."). Strip them from anything we log.
const SECRET_QUERY_PARAM = /([?&](?:api_key|apikey|api-key|x-emby-token|secret)=)[^&\s"']+/gi;
const SECRET_TOKEN_FIELD = /((?:token|accesstoken|api_key)"?\s*[:=]\s*"?)[A-Za-z0-9._-]{8,}/gi;

function redactSecrets(value) {
  return String(value)
    .replace(SECRET_QUERY_PARAM, '$1[redacted]')
    .replace(SECRET_TOKEN_FIELD, '$1[redacted]');
}

function truncateDebugText(value, maxLength = MAX_DEBUG_LOG_LENGTH) {
  if (value.length <= maxLength) {
    return value;
  }

  return `${value.slice(0, maxLength)}…[truncated ${value.length - maxLength} chars]`;
}

function serializeDebugArg(arg) {
  if (arg === null || arg === undefined) {
    return String(arg);
  }

  if (typeof arg === 'string') {
    return truncateDebugText(arg);
  }

  if (typeof arg === 'number' || typeof arg === 'boolean' || typeof arg === 'bigint') {
    return String(arg);
  }

  if (arg instanceof Error) {
    return `${arg.name}: ${arg.message}`;
  }

  if (Array.isArray(arg)) {
    return `[Array(${arg.length})]`;
  }

  if (typeof arg === 'object') {
    const keys = Object.keys(arg);
    const preview = keys.slice(0, 8).reduce((acc, key) => {
      const value = arg[key];
      if (
        value === null ||
        value === undefined ||
        typeof value === 'number' ||
        typeof value === 'boolean'
      ) {
        acc[key] = value;
      } else if (typeof value === 'string') {
        acc[key] = truncateDebugText(value, 120);
      } else if (Array.isArray(value)) {
        acc[key] = `[Array(${value.length})]`;
      } else if (typeof value === 'object') {
        acc[key] = '[Object]';
      } else {
        acc[key] = String(value);
      }
      return acc;
    }, {});

    if (keys.length > 8) {
      preview.__extraKeys = keys.length - 8;
    }

    return truncateDebugText(JSON.stringify(preview));
  }

  return truncateDebugText(String(arg));
}

function debugLog(...parts) {
  if (debugLoggingEnabled) {
    console.log(`DEBUG: ${redactSecrets(parts.map(serializeDebugArg).join(' | '))}`);
  }
}

debugLog('Jellyfin Sidebar loaded');

/**
 * Interface strings. The webview cannot read the plugin's files or
 * preferences, so the plugin sends the strings for the chosen language with
 * the client identity. Until they arrive a key is shown as it is; the page's
 * own text is English.
 */
let i18nStrings = {};

// The least time between two reloads of the shown content on focus.
const FOCUS_REFRESH_INTERVAL_MS = 15000;
// How long a quiet reload waits for a held mouse button before it renders
// anyway: the release can happen outside the window and never arrive.
const POINTER_RELEASE_MAX_WAIT_MS = 2000;

function t(key, params) {
  const template = Object.prototype.hasOwnProperty.call(i18nStrings, key) ? i18nStrings[key] : key;
  if (!params) return template;
  return String(template).replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match
  );
}

/**
 * Translate the page's static text: data-i18n (text), data-i18n-placeholder
 * and data-i18n-title. An element whose text the sidebar has changed since
 * (a status line, a button reading "Logging in...") keeps it.
 */
function applyTranslations(root) {
  root.querySelectorAll('[data-i18n]').forEach((el) => {
    const current = el.textContent.trim();
    if (el.i18nShown === undefined) el.i18nShown = current;
    // Text the sidebar set before the strings arrived is only the key.
    if (current !== el.i18nShown && current !== el.dataset.i18n) return;
    const text = t(el.dataset.i18n);
    if (text === el.dataset.i18n) return;
    el.textContent = text;
    el.i18nShown = text;
  });
  root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const text = t(el.dataset.i18nPlaceholder);
    if (text !== el.dataset.i18nPlaceholder) el.placeholder = text;
  });
  root.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const text = t(el.dataset.i18nTitle);
    if (text !== el.dataset.i18nTitle) el.title = text;
  });
}

/**
 * Remember the page's own text before the sidebar changes any of it, so the
 * first translation also leaves text set before the strings arrived alone.
 */
function rememberStaticText(root) {
  root.querySelectorAll('[data-i18n]').forEach((el) => {
    if (el.i18nShown === undefined) el.i18nShown = el.textContent.trim();
  });
}

/** Take the strings sent with the client identity and translate the page. */
function setTranslations(i18n) {
  if (!i18n || !i18n.strings || typeof i18n.strings !== 'object') return;
  i18nStrings = i18n.strings;
  if (i18n.locale && document.documentElement) document.documentElement.lang = i18n.locale;
  applyTranslations(document);
  debugLog(`Interface language: ${i18n.locale}`);
}

class JellyfinSidebar {
  constructor() {
    debugLog('JellyfinSidebar constructor called');

    this.currentUser = null;
    this.currentServer = null;
    this.selectedItem = null;
    this.selectedSeason = null;
    this.selectedEpisode = null;
    this.selectedAlbum = null;
    this.selectedTrack = null;
    this.albumTracks = [];
    this.searchTimeout = null;
    this.pendingSessionData = null;

    // Jellyfin client identity (device id + version), pushed by the plugin
    this.clientIdentity = null;
    this.fallbackDeviceId = null;

    // Multi-server state
    this.servers = []; // Array of stored server objects
    this.activeServerId = null;
    this.initialAutoConnectDone = false;

    // Quick Connect state
    this.qcSecret = null;
    this.qcPollingInterval = null;
    this.qcServerUrl = null;

    this.init();
  }

  getHttpClient() {
    // Use browser fetch API since sidebar runs in webview context
    return {
      get: (url, options = {}) => this.fetchHttpRequest('GET', url, options),
      post: (url, options = {}) => this.fetchHttpRequest('POST', url, options),
      delete: (url, options = {}) => this.fetchHttpRequest('DELETE', url, options),
    };
  }

  async fetchHttpRequest(method, url, options = {}) {
    try {
      const fetchOptions = {
        method,
        headers: options.headers || {},
      };

      if (method === 'POST' && options.data) {
        fetchOptions.body = options.data;
      }

      debugLog(`${method} request to: ${url}`);
      const response = await fetch(url, fetchOptions);

      const responseData = await response.text();
      let parsedData;
      try {
        parsedData = JSON.parse(responseData);
      } catch (parseError) {
        debugLog('Failed to parse JSON response:', parseError);
        parsedData = responseData;
      }

      return {
        data: parsedData,
        status: response.status,
        statusText: response.statusText,
        headers: Object.fromEntries(response.headers.entries()),
      };
    } catch (error) {
      debugLog('HTTP request failed:', error);
      throw {
        message: error.message,
        status: 0,
        statusText: 'Network Error',
      };
    }
  }

  init() {
    this.setupEventListeners();
    this.setupTabNavigation();
    this.setupMessageHandlers();
    this.setupRefreshOnFocus();
    this.setupUseReport();

    // Show login form initially (will be hidden if auto-login succeeds).
    // First: opening it ends the hiding a startup connect puts on it.
    this.showLoginForm();

    // Request session data from main plugin
    this.requestSessionData();
  }

  setupEventListeners() {
    // Connection management
    document.getElementById('connectBtn').addEventListener('click', () => {
      this.showLoginForm();
    });

    document.getElementById('addServerBtn').addEventListener('click', () => {
      this.showLoginForm();
    });

    document.getElementById('logoutBtn').addEventListener('click', () => {
      this.logoutActiveServer();
    });

    // Login form
    document.getElementById('loginBtn').addEventListener('click', () => {
      this.login();
    });

    document.getElementById('cancelLoginBtn').addEventListener('click', () => {
      this.hideLoginForm();
    });

    // Quick Connect
    document.getElementById('qcStartBtn').addEventListener('click', () => {
      this.startQuickConnect();
    });

    document.getElementById('qcCancelBtn').addEventListener('click', () => {
      this.cancelQuickConnect();
      this.hideLoginForm();
    });

    // Login method tabs
    document.querySelectorAll('.login-method-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        this.switchLoginMethod(tab.dataset.method);
      });
    });

    // Search
    document.getElementById('searchInput').addEventListener('input', (e) => {
      this.debounceSearch(e.target.value);
    });

    // Search type filter chips
    document.querySelectorAll('.search-type-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        chip.classList.toggle('active');
        // Re-run search with current input value if there's a term
        const term = document.getElementById('searchInput').value;
        if (term.trim()) {
          this.debounceSearch(term);
        }
      });
    });

    // Filters: the panel is always shown in a wide window; in a narrow one
    // its button opens and closes it.
    ['movies', 'series', 'music'].forEach((section) => {
      document.getElementById(`${section}FilterBtn`).addEventListener('click', () => {
        const panel = document.getElementById(`${section}FilterPanel`);
        panel.style.display = panel.style.display === 'none' ? 'flex' : 'none';
      });
    });

    ['moviesSortSelect', 'moviesFilterSelect', 'moviesGenreSelect'].forEach((id) => {
      document.getElementById(id).addEventListener('change', () => this.loadMovies());
    });

    ['seriesSortSelect', 'seriesFilterSelect', 'seriesGenreSelect'].forEach((id) => {
      document.getElementById(id).addEventListener('change', () => this.loadSeries());
    });

    ['musicViewSelect', 'musicSortSelect', 'musicGenreSelect'].forEach((id) => {
      document.getElementById(id).addEventListener('change', () => this.loadMusic());
    });

    // Albums, Artists or Songs: the switch sets the select the list reads.
    document.querySelectorAll('#musicViewSwitch .view-switch-btn').forEach((segment) => {
      segment.addEventListener('click', () => {
        const select = document.getElementById('musicViewSelect');
        if (select.value === segment.dataset.view) return;
        select.value = segment.dataset.view;
        select.dispatchEvent(new window.Event('change'));
      });
    });

    // A series page's season picker. Its play, album and Open in Jellyfin
    // buttons are drawn with the page and bound there.
    document.getElementById('seasonSelect').addEventListener('change', (e) => {
      this.loadEpisodes(e.target.value);
    });

    this.setupViewControls();

    // Enter submits from any field of the form it belongs to
    const submitOnEnter = (id, submit) => {
      const field = document.getElementById(id);
      if (!field) return;
      field.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') {
          submit();
        }
      });
    };

    ['serverUrl', 'username', 'password'].forEach((id) => submitOnEnter(id, () => this.login()));
    submitOnEnter('qcServerUrl', () => this.startQuickConnect());
  }

  setupTabNavigation() {
    const tabButtons = document.querySelectorAll('.tab-button');
    const tabContents = document.querySelectorAll('.tab-content');

    tabButtons.forEach((button) => {
      button.addEventListener('click', () => {
        const tabName = button.dataset.tab;
        const listShown = button.classList.contains('active') && !this.isDetailOpen();
        // A tab leaves any open page for its list.
        this.closeDetail({ restore: false });
        this.closeAccountPanel();
        document.getElementById('mainContent').style.display = this.currentUser ? 'block' : 'none';

        // Update active button
        tabButtons.forEach((btn) => btn.classList.remove('active'));
        button.classList.add('active');

        // Update active content
        tabContents.forEach((content) => content.classList.remove('active'));
        document.getElementById(tabName + 'Tab').classList.add('active');

        // A list already shown stays on screen, its Load more pages included,
        // and is quietly reloaded with what watching changed: progress, the
        // watched ticks and what the Unwatched filter lets through.
        const shown = (id) => Boolean(document.querySelector(`#${id} .media-item`));
        if (tabName === 'home' && this.currentUser) {
          if (shown('recentList')) {
            this.loadContinueWatching({ silent: true });
            this.loadNextUp({ silent: true });
          } else {
            this.loadHomeTab();
          }
        } else if (tabName === 'movies' && this.currentUser) {
          this.loadMovies(0, null, { silent: shown('moviesList') });
        } else if (tabName === 'series' && this.currentUser) {
          this.loadSeries(0, null, { silent: shown('seriesList') });
        } else if (tabName === 'music' && this.currentUser) {
          this.loadMusic(0, null, { silent: shown('musicList') });
        } else if (tabName === 'libraries' && this.currentUser) {
          // The tab keeps the folder it was in; a click on it there leaves
          // for the library list.
          if (listShown) this.showLibraryList();
          else this.loadLibraries(0, null, { silent: shown('librariesList') });
        } else if (tabName === 'search') {
          const input = document.getElementById('searchInput');
          input.focus();
          input.select();
        }
        this.scrollToTop();
      });
    });
  }

  /**
   * Watching something changes Continue Watching, Next Up and the watched
   * marks, so the browser quietly reloads what it shows when it is looked at
   * again: the window regains focus or the page becomes visible. At most once
   * per FOCUS_REFRESH_INTERVAL_MS, counted from start-up, which just loaded.
   */
  setupRefreshOnFocus() {
    this.setupPointerTracking();
    this.lastFocusRefresh = Date.now();
    const refresh = () => {
      const now = Date.now();
      if (now - this.lastFocusRefresh < FOCUS_REFRESH_INTERVAL_MS) return;
      this.lastFocusRefresh = now;
      Promise.resolve(this.refreshVisibleContent()).catch((error) => {
        debugLog('Error refreshing the browser after it was shown again:', error);
      });
    };

    if (typeof window.addEventListener === 'function') {
      window.addEventListener('focus', refresh);
    }
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') refresh();
    });
  }

  /**
   * Tells the plugin once, on the first key or mouse press, that the user is
   * using this page, so a browser opened at launch is not closed under them
   * when a file arrives late. Captured, like the pointer tracking below.
   */
  setupUseReport() {
    if (typeof iina === 'undefined' || !iina.postMessage) return;
    let reported = false;
    const report = () => {
      if (reported) return;
      reported = true;
      iina.postMessage('browser-used');
    };
    document.addEventListener('keydown', report, true);
    document.addEventListener('mousedown', report, true);
  }

  /**
   * Tracks whether a mouse button is held in the page, for
   * whenPointerReleased. Captured, so no handler that stops propagation
   * hides a press or a release.
   */
  setupPointerTracking() {
    this.pointerDown = false;
    this.pointerWaiters = [];
    const release = () => {
      if (!this.pointerDown) return;
      this.pointerDown = false;
      const waiters = this.pointerWaiters.splice(0);
      // After the click that follows mouseup has been handled.
      setTimeout(() => waiters.forEach((resume) => resume()), 0);
    };
    document.addEventListener(
      'mousedown',
      () => {
        this.pointerDown = true;
      },
      true
    );
    document.addEventListener('mouseup', release, true);
    // A release the page never saw (a native select menu takes the mouseup)
    // shows on the next move with no button held.
    document.addEventListener(
      'mousemove',
      (e) => {
        if (e.buttons === 0) release();
      },
      true
    );
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('blur', release);
    }
  }

  /** Resolves once no mouse button is held, or after the longest wait. */
  whenPointerReleased() {
    if (!this.pointerDown) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const resume = () => {
        if (done) return;
        done = true;
        resolve();
      };
      this.pointerWaiters.push(resume);
      setTimeout(resume, POINTER_RELEASE_MAX_WAIT_MS);
    });
  }

  setupMessageHandlers() {
    if (typeof iina !== 'undefined' && iina.onMessage) {
      iina.onMessage('client-identity', (data) => {
        debugLoggingEnabled = Boolean(data?.debugLogging);
        debugLog('Received client-identity: ' + JSON.stringify({ ...data, i18n: undefined }));
        setTranslations(data && data.i18n);
        this.handleClientIdentity(data);
      });

      // Legacy session messages (backward compatible)
      iina.onMessage('session-available', (data) => {
        debugLog('Received session-available message: ' + JSON.stringify(data));
        this.handleSessionAvailable(data);
      });

      iina.onMessage('session-data', (data) => {
        debugLog('Received session-data message: ' + JSON.stringify(data));
        this.handleSessionData(data);
      });

      iina.onMessage('session-cleared', () => {
        debugLog('Received session-cleared message');
        this.handleSessionCleared();
      });

      // Multi-server messages
      iina.onMessage('servers-list', (data) => {
        debugLog('Received servers-list: ' + JSON.stringify(data));
        this.handleServersList(data);
      });

      iina.onMessage('servers-updated', (data) => {
        debugLog('Received servers-updated: ' + JSON.stringify(data));
        this.handleServersList(data);
      });

      iina.onMessage('user-data-changed', (data) => {
        debugLog('Received user-data-changed for ' + (data && data.itemId));
        this.handleUserDataChanged(data);
      });

      iina.onMessage('server-switched', (data) => {
        debugLog('Received server-switched: ' + JSON.stringify(data));
        this.handleServerSwitched(data);
      });
    } else {
      debugLog('iina.onMessage not available, session auto-login disabled');
    }
  }

  requestSessionData() {
    debugLog('Requesting server data from main plugin');
    if (typeof iina !== 'undefined' && iina.postMessage) {
      // Client identity is needed before any authentication request
      iina.postMessage('get-client-identity');
      // Request multi-server list first
      iina.postMessage('get-servers');
      // Also request legacy session for backward compatibility
      iina.postMessage('get-session');
    } else {
      debugLog('iina.postMessage not available, cannot request session data');
    }
  }
}

Object.assign(JellyfinSidebar.prototype, window.createSidebarAuthServerMethods(debugLog, t));
Object.assign(JellyfinSidebar.prototype, window.createSidebarMediaMethods(debugLog, t));
Object.assign(JellyfinSidebar.prototype, window.createSidebarViewMethods(debugLog, t));

// Expose for main plugin communication
window.JellyfinSidebar = JellyfinSidebar;

// Constructing twice would attach a second set of DOM listeners, so make
// initialization idempotent rather than relying on which branch runs.
function initJellyfinSidebar() {
  if (window.jellyfinSidebar) {
    debugLog('Jellyfin sidebar already initialized');
    return;
  }
  rememberStaticText(document);
  window.jellyfinSidebar = new JellyfinSidebar();
  debugLog('Jellyfin sidebar initialized');
}

if (document.readyState === 'loading') {
  debugLog('DOM still loading, waiting for DOMContentLoaded');
  document.addEventListener('DOMContentLoaded', initJellyfinSidebar);
} else {
  debugLog('DOM already loaded, initializing immediately');
  initJellyfinSidebar();
}
