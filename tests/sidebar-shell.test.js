import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { runScript } from './helpers/load-commonjs.js';
import { englishSidebarI18n } from './helpers/i18n.js';
import { loadCommonJs } from './helpers/load-commonjs.js';

const AUTH_METHODS = 'src/ui/sidebar/lib/auth-server-methods.js';
const SIDEBAR = 'src/ui/sidebar/sidebar.js';

// The media mixin is replaced by recorders so these tests see what the shell
// hands off to it without exercising media-methods.js itself.
const MEDIA_METHODS = [
  'showMainContent',
  'hideMainContent',
  'clearAllMediaContent',
  'loadHomeTab',
  'loadMovies',
  'loadSeries',
  'loadMusic',
  'loadLibraries',
  'showLibraryList',
  'debounceSearch',
  'loadEpisodes',
  'playSelectedEpisode',
  'openSelectedEpisodeInJellyfin',
  'hideEpisodeSelection',
  'playAllAlbumTracks',
  'openAlbumInJellyfin',
  'hideAlbumTracks',
  'scrollToTop',
  'refreshVisibleContent',
  'loadContinueWatching',
  'loadNextUp',
];

// The detail page and account panel live in view-methods.js; the shell only
// hands off to them, so they are recorded the same way.
const VIEW_METHODS = [
  'setupViewControls',
  'isDetailOpen',
  'closeDetail',
  'closeAccountPanel',
  'renderAccount',
];

const flush = () => new Promise((resolve) => setImmediate(resolve));

// Objects built inside the vm context have their own prototypes, so compare
// plain copies of them.
const plain = (value) => JSON.parse(JSON.stringify(value));

function createElement(id, { classes = [], dataset = {}, style = {} } = {}) {
  const listeners = {};
  const classSet = new Set(classes);
  let html = '';
  let children = [];
  const element = {
    id,
    value: '',
    textContent: '',
    disabled: false,
    style: { ...style },
    dataset,
    classList: {
      add: (name) => classSet.add(name),
      remove: (name) => classSet.delete(name),
      contains: (name) => classSet.has(name),
      toggle(name, force) {
        const on = force === undefined ? !classSet.has(name) : force;
        if (on) classSet.add(name);
        else classSet.delete(name);
        return on;
      },
    },
    get innerHTML() {
      return html;
    },
    set innerHTML(value) {
      html = value;
      children = [...value.matchAll(/class="([^"]*)" data-server-id="([^"]*)"/g)].map((match) =>
        createElement(null, {
          classes: match[1].split(/\s+/).filter(Boolean),
          dataset: { serverId: match[2] },
        })
      );
    },
    addEventListener(type, listener) {
      (listeners[type] ||= []).push(listener);
    },
    dispatch(type, event = {}) {
      for (const listener of listeners[type] || []) {
        listener({ target: element, stopPropagation() {}, ...event });
      }
    },
    click() {
      element.dispatch('click');
    },
    focus() {},
    select() {},
    closest(selector) {
      return classSet.has(selector.slice(1)) ? element : null;
    },
    querySelectorAll(selector) {
      return children.filter((child) => child.classList.contains(selector.slice(1)));
    },
  };
  return element;
}

const TABS = ['home', 'movies', 'series', 'music', 'libraries', 'search'];

// The parts of index.html the shell wires up.
function createDom(readyState) {
  const elements = new Map();
  const get = (id) => {
    if (!elements.has(id)) elements.set(id, createElement(id));
    return elements.get(id);
  };
  for (const id of [
    'savedServerList',
    'loginSection',
    'qcCodeSection',
    'mainContent',
    'moviesFilterPanel',
    'seriesFilterPanel',
    'musicFilterPanel',
  ]) {
    elements.set(id, createElement(id, { style: { display: 'none' } }));
  }
  const groups = {
    '.login-method-tab': ['password', 'quickconnect'].map((method) =>
      createElement(null, { classes: ['login-method-tab'], dataset: { method } })
    ),
    '.tab-button': TABS.map((tab) =>
      createElement(null, {
        classes: ['tab-button', ...(tab === 'home' ? ['active'] : [])],
        dataset: { tab },
      })
    ),
    '.tab-content': TABS.map((tab) => {
      const content = createElement(`${tab}Tab`, {
        classes: ['tab-content', ...(tab === 'home' ? ['active'] : [])],
      });
      elements.set(content.id, content);
      return content;
    }),
    '.search-type-chip': ['Movie', 'Series', 'MusicAlbum', 'Audio'].map((type) =>
      createElement(null, { classes: ['search-type-chip', 'active'], dataset: { type } })
    ),
  };
  const documentListeners = {};
  const document = {
    readyState,
    getElementById: get,
    querySelectorAll: (selector) => groups[selector] || [],
    // Lists are drawn by the media mixin, which is recorded here, so none
    // is ever shown yet.
    querySelector: () => null,
    addEventListener(type, listener) {
      (documentListeners[type] ||= []).push(listener);
    },
  };
  const fire = (type, event = {}) =>
    (documentListeners[type] || []).forEach((listener) => listener(event));
  return { document, get, groups, fire };
}

/**
 * Load the sidebar as index.html does: the auth mixin, a recording media
 * mixin, then sidebar.js. `respond(url, init)` plays the server behind
 * `fetch` and returns { status, body, headers }, or throws.
 */
function loadSidebar({ readyState = 'complete', bridge = true, respond } = {}) {
  const dom = createDom(readyState);
  const handlers = {};
  const posted = [];
  const logged = [];
  const fetched = [];
  const mediaCalls = [];

  const fetch = async (url, init) => {
    fetched.push({ url, init });
    // Thrown from the page's realm, as the webview's own fetch would.
    if (!respond) throw vm.runInContext("new TypeError('Load failed')", context);
    const { status = 200, statusText = 'OK', body = '', headers = {} } = await respond(url, init);
    return {
      status,
      statusText,
      text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
      headers: new Map(Object.entries(headers)),
    };
  };

  const windowListeners = {};
  // Timeouts run only when a test says so.
  const timeouts = [];
  const context = vm.createContext({
    window: {
      addEventListener(type, listener) {
        (windowListeners[type] ||= []).push(listener);
      },
    },
    document: dom.document,
    console: { log: (line) => logged.push(line) },
    fetch,
    setInterval: () => 0,
    setTimeout: (callback, ms) => timeouts.push({ callback, ms }),
    clearInterval() {},
  });
  if (bridge) {
    context.iina = {
      onMessage: (name, handler) => (handlers[name] = handler),
      postMessage: (name, data) => posted.push({ name, data }),
    };
  }

  runScript(AUTH_METHODS, context);
  context.window.createSidebarMediaMethods = () =>
    Object.fromEntries(
      MEDIA_METHODS.map((name) => [
        name,
        function (...args) {
          mediaCalls.push({ name, args, receiver: this });
        },
      ])
    );
  context.window.createSidebarViewMethods = () =>
    Object.fromEntries(
      VIEW_METHODS.map((name) => [
        name,
        function (...args) {
          mediaCalls.push({ name, args, receiver: this });
        },
      ])
    );
  runScript(SIDEBAR, context);
  // The plugin sends the interface strings with the client identity.
  if (handlers['client-identity']) handlers['client-identity']({ i18n: englishSidebarI18n() });
  // Start-up only scrolls the login form into view; tests look at what follows.
  mediaCalls.length = 0;

  return {
    window: context.window,
    get sidebar() {
      return context.window.jellyfinSidebar;
    },
    dom,
    handlers,
    fireWindow: (type) => (windowListeners[type] || []).forEach((listener) => listener()),
    timeouts,
    runTimeouts: (filter = () => true) => {
      for (const timeout of timeouts.splice(0).filter(filter)) timeout.callback();
    },
    posted,
    postedNames: () => posted.map((message) => message.name),
    logged,
    fetched,
    mediaCalls,
    mediaCallNames: () => mediaCalls.map((call) => call.name),
  };
}

// A Jellyfin server that accepts any token for saved sessions and password login.
function jellyfin(url, init = {}) {
  const path = new URL(url).pathname;
  if (path === '/System/Info') return { body: { ServerName: 'Home' } };
  if (path === '/System/Info/Public') return { body: { ServerName: 'Home' } };
  if (path === '/Users/Me') return { body: { Id: 'user-1', Name: 'Ann' } };
  if (path === '/Users/AuthenticateByName' && init.method === 'POST') {
    return { body: { AccessToken: 'new-token-value', User: { Id: 'user-1', Name: 'Ann' } } };
  }
  if (path === '/QuickConnect/Enabled') return { body: false };
  return { status: 404, statusText: 'Not Found', body: '' };
}

const savedServer = {
  id: 'srv-a',
  serverUrl: 'https://jf.example.com',
  serverName: 'Home',
  accessToken: 'saved-token-value',
};

// --- Start-up -------------------------------------------------------------

test('the sidebar waits for the DOM, then asks the plugin for its identity and servers', () => {
  const env = loadSidebar({ readyState: 'loading' });

  assert.equal(env.sidebar, undefined);
  assert.deepEqual(env.posted, []);

  env.dom.fire('DOMContentLoaded');

  assert.ok(env.sidebar instanceof env.window.JellyfinSidebar);
  assert.deepEqual(env.postedNames(), ['get-client-identity', 'get-servers', 'get-session']);
  assert.equal(env.dom.get('loginSection').style.display, 'block');
  assert.equal(env.dom.get('passwordLoginForm').style.display, 'flex');
  assert.equal(env.dom.get('quickConnectForm').style.display, 'none');
});

test('starting the sidebar a second time keeps the first instance', () => {
  const env = loadSidebar({ readyState: 'loading' });
  env.dom.fire('DOMContentLoaded');
  const first = env.sidebar;

  env.dom.fire('DOMContentLoaded');

  assert.equal(env.sidebar, first);
  assert.equal(env.postedNames().filter((name) => name === 'get-servers').length, 1);
});

test('with the DOM already loaded the sidebar starts signed out right away', () => {
  const env = loadSidebar();

  assert.ok(env.sidebar instanceof env.window.JellyfinSidebar);
  assert.equal(env.sidebar.currentUser, null);
  assert.equal(env.sidebar.currentServer, null);
  assert.deepEqual(plain(env.sidebar.servers), []);
  assert.deepEqual(env.postedNames(), ['get-client-identity', 'get-servers', 'get-session']);
});

test('the first key or mouse press in the page tells the plugin it is in use, once', () => {
  const env = loadSidebar();
  const used = () => env.postedNames().filter((name) => name === 'browser-used');
  assert.equal(used().length, 0, 'loading the page is not use');

  env.dom.fire('keydown');
  env.dom.fire('mousedown');
  env.dom.fire('keydown');

  assert.equal(used().length, 1);
});

test('the sidebar still starts without the plugin bridge', () => {
  const env = loadSidebar({ bridge: false });

  assert.ok(env.sidebar);
  assert.equal(env.dom.get('loginSection').style.display, 'block');
});

test('the sidebar combines the auth and media mixins on one instance', () => {
  const env = loadSidebar();

  env.dom.get('logoutBtn').click();

  const cleared = env.mediaCalls.find((call) => call.name === 'clearAllMediaContent');
  assert.equal(cleared.receiver, env.sidebar, 'media methods run on the sidebar instance');
  assert.equal(env.dom.get('serverStatus').textContent, 'Not connected');
});

// --- Interface language ---------------------------------------------------

test('the strings sent with the client identity translate the page and its messages', () => {
  const env = loadSidebar();
  const { pickStrings } = loadCommonJs('src/lib/i18n.js');
  const pl = loadCommonJs('src/i18n/locales/pl.js');
  const tab = { dataset: { i18n: 'sidebar.tab.movies' }, textContent: 'Movies' };
  const status = { dataset: { i18n: 'sidebar.status.notConnected' }, textContent: 'Not connected' };
  const search = {
    dataset: { i18nPlaceholder: 'sidebar.search.placeholder' },
    placeholder: 'Search for movies, shows...',
  };
  env.dom.groups['[data-i18n]'] = [tab, status];
  env.dom.groups['[data-i18n-placeholder]'] = [search];
  env.handlers['client-identity']({ i18n: englishSidebarI18n() });
  // The sidebar changed this one after the page loaded: it keeps its text.
  status.textContent = 'Connecting...';

  env.handlers['client-identity']({
    i18n: { locale: 'pl', strings: pickStrings(pl, ['sidebar.']) },
  });

  assert.equal(tab.textContent, pl['sidebar.tab.movies']);
  assert.equal(search.placeholder, pl['sidebar.search.placeholder']);
  assert.equal(status.textContent, 'Connecting...');
  env.dom.get('logoutBtn').click();
  assert.equal(env.dom.get('serverStatus').textContent, pl['sidebar.status.notConnected']);
});

test('an identity without strings keeps the current language', () => {
  const env = loadSidebar();

  env.handlers['client-identity']({ deviceId: 'device-1' });
  env.dom.get('logoutBtn').click();

  assert.equal(env.dom.get('serverStatus').textContent, 'Not connected');
});

// --- Plugin messages ------------------------------------------------------

test('the sidebar listens for identity, session and server messages from the plugin', () => {
  const env = loadSidebar();

  assert.deepEqual(Object.keys(env.handlers).sort(), [
    'client-identity',
    'server-switched',
    'servers-list',
    'servers-updated',
    'session-available',
    'session-cleared',
    'session-data',
    'user-data-changed',
  ]);
});

test('a server list from the plugin reconnects with the plugin device identity', async () => {
  const env = loadSidebar({ respond: jellyfin });

  env.handlers['client-identity']({ deviceId: 'device-1', version: '1.2.3' });
  env.handlers['servers-list']({ servers: [savedServer], activeServerId: 'srv-a' });
  await flush();

  assert.deepEqual(
    env.fetched.map((request) => request.url),
    ['https://jf.example.com/System/Info', 'https://jf.example.com/Users/Me']
  );
  for (const { init } of env.fetched) {
    assert.equal(init.method, 'GET');
    assert.equal(init.body, undefined);
    assert.match(init.headers.Authorization, /DeviceId="device-1-[0-9a-f]{8}", Version="1\.2\.3"/);
    assert.match(init.headers.Authorization, /Token="saved-token-value"/);
  }
  assert.equal(env.sidebar.currentUser.Name, 'Ann');
  assert.equal(env.dom.get('serverStatus').textContent, 'Connected to Home as Ann');
  assert.ok(env.mediaCallNames().includes('loadHomeTab'));
  assert.equal(env.dom.get('savedServerList').style.display, 'flex');
});

test('an updated server list from the plugin re-renders the saved servers', () => {
  const env = loadSidebar({ respond: () => new Promise(() => {}) });
  const other = { ...savedServer, id: 'srv-b', serverUrl: 'https://b.example.com' };

  env.handlers['servers-updated']({ servers: [savedServer, other], activeServerId: 'srv-b' });

  const items = env.dom.get('savedServerList').querySelectorAll('.saved-server-item');
  assert.deepEqual(
    items.map((item) => [item.dataset.serverId, item.classList.contains('active')]),
    [
      ['srv-a', false],
      ['srv-b', true],
    ]
  );
});

test('a switch announced by the plugin connects to the new server', async () => {
  const env = loadSidebar({ respond: jellyfin });

  env.handlers['server-switched']({ server: savedServer, servers: [savedServer] });
  await flush();

  assert.equal(env.sidebar.currentServer.serverId, 'srv-a');
});

test('a stored legacy session from the plugin signs the sidebar in', async () => {
  for (const message of ['session-available', 'session-data']) {
    const env = loadSidebar({ respond: jellyfin });

    env.handlers[message]({ serverUrl: 'https://jf.example.com', accessToken: 'legacy-token' });
    await flush();

    assert.equal(env.sidebar.currentUser?.Name, 'Ann', message);
    assert.match(env.fetched[0].init.headers.Authorization, /Token="legacy-token"/);
  }
});

test('a cleared session from the plugin signs the sidebar out', async () => {
  const env = loadSidebar({ respond: jellyfin });
  env.handlers['servers-list']({ servers: [savedServer], activeServerId: 'srv-a' });
  await flush();

  env.handlers['session-cleared']();

  assert.equal(env.sidebar.currentUser, null);
  assert.equal(env.dom.get('serverStatus').textContent, 'Not connected');
  assert.equal(env.dom.get('connectBtn').style.display, 'block');
  assert.equal(env.dom.get('savedServerList').style.display, 'none');
});

// --- HTTP client ----------------------------------------------------------

test('the HTTP client returns parsed JSON with the status and headers', async () => {
  const env = loadSidebar({
    respond: () => ({
      status: 201,
      statusText: 'Created',
      body: { Id: 'x' },
      headers: { 'content-type': 'application/json' },
    }),
  });

  const response = await env.sidebar
    .getHttpClient()
    .post('https://jf.example.com/Items', { headers: { A: '1' }, data: '{"a":1}' });

  assert.deepEqual(plain(response), {
    data: { Id: 'x' },
    status: 201,
    statusText: 'Created',
    headers: { 'content-type': 'application/json' },
  });
  assert.deepEqual(plain(env.fetched[0].init), {
    method: 'POST',
    headers: { A: '1' },
    body: '{"a":1}',
  });
});

test('the HTTP client returns a body that is not JSON as text', async () => {
  const env = loadSidebar({ respond: () => ({ status: 500, body: 'Internal error' }) });

  const response = await env.sidebar.getHttpClient().get('https://jf.example.com/x');

  assert.equal(response.data, 'Internal error');
  assert.equal(response.status, 500);
  assert.deepEqual(plain(env.fetched[0].init), { method: 'GET', headers: {} });
});

test('the HTTP client turns a failed request into a network error', async () => {
  const env = loadSidebar();

  await assert.rejects(env.sidebar.getHttpClient().get('https://jf.example.com/x'), (error) => {
    assert.deepEqual(plain(error), {
      message: 'Load failed',
      status: 0,
      statusText: 'Network Error',
    });
    return true;
  });
});

// --- Debug logging --------------------------------------------------------

test('debug logs hide credentials and passwords', async () => {
  const env = loadSidebar({ respond: jellyfin });
  env.handlers['client-identity']({ deviceId: 'device-1', debugLogging: true });

  env.handlers['session-data']({
    serverUrl: 'https://jf.example.com',
    accessToken: 'saved-token-value',
  });
  await flush();
  await env.sidebar.getHttpClient().get('https://jf.example.com/Videos/1?api_key=abcdef123456&a=1');
  env.dom.get('serverUrl').value = 'https://jf.example.com';
  env.dom.get('username').value = 'ann';
  env.dom.get('password').value = 'hunter2-password';
  await env.sidebar.login();

  const log = env.logged.join('\n');
  assert.ok(env.logged.length > 0);
  assert.ok(env.logged.every((line) => line.startsWith('DEBUG: ')));
  assert.match(log, /api_key=\[redacted\]&a=1/);
  assert.match(log, /"password":"\[HIDDEN\]"/);
  assert.doesNotMatch(log, /saved-token-value|abcdef123456|hunter2-password|new-token-value/);
});

test('debug logs shorten long values and describe errors', async () => {
  const env = loadSidebar();
  env.handlers['client-identity']({ deviceId: 'device-1', debugLogging: true });

  env.handlers['servers-updated']({ servers: [], note: 'x'.repeat(1000) });
  await env.sidebar
    .getHttpClient()
    .get('https://jf.example.com/x')
    .catch(() => {});

  assert.ok(env.logged.some((line) => /…\[truncated \d+ chars\]$/.test(line)));
  assert.ok(
    env.logged.some((line) => line.endsWith('HTTP request failed: | TypeError: Load failed'))
  );
});

// --- Tabs -----------------------------------------------------------------

test('choosing a tab shows only that tab', () => {
  const env = loadSidebar();
  const [buttons, contents] = [env.dom.groups['.tab-button'], env.dom.groups['.tab-content']];

  buttons.find((button) => button.dataset.tab === 'series').click();

  assert.deepEqual(
    buttons.filter((b) => b.classList.contains('active')).map((b) => b.dataset.tab),
    ['series']
  );
  assert.deepEqual(
    contents.filter((c) => c.classList.contains('active')).map((c) => c.id),
    ['seriesTab']
  );
  assert.deepEqual(
    env.mediaCallNames().filter((name) => name.startsWith('load')),
    [],
    'nothing loads while signed out'
  );
  // A tab leaves an open page and the account panel for its list.
  assert.ok(env.mediaCallNames().includes('closeDetail'));
  assert.ok(env.mediaCallNames().includes('closeAccountPanel'));
});

test('choosing a library tab while signed in loads it', () => {
  const env = loadSidebar();
  env.sidebar.currentUser = { Id: 'user-1', Name: 'Ann' };
  const tab = (name) => env.dom.groups['.tab-button'].find((b) => b.dataset.tab === name);

  for (const name of TABS) tab(name).click();

  assert.deepEqual(
    env.mediaCallNames().filter((name) => name.startsWith('load')),
    ['loadHomeTab', 'loadMovies', 'loadSeries', 'loadMusic', 'loadLibraries']
  );
});

test('the Libraries tab keeps its folder, and a click on it there shows the library list', () => {
  const env = loadSidebar();
  env.sidebar.currentUser = { Id: 'user-1', Name: 'Ann' };
  const tab = (name) => env.dom.groups['.tab-button'].find((b) => b.dataset.tab === name);
  env.dom.document.querySelector = (selector) =>
    selector === '#librariesList .media-item' ? {} : null;
  const calls = () =>
    env.mediaCalls
      .filter((call) => ['loadLibraries', 'showLibraryList'].includes(call.name))
      .map((call) => call.name);

  tab('libraries').click();
  assert.deepEqual(calls(), ['loadLibraries'], 'from another tab: the folder it was in');
  assert.equal(env.mediaCalls.find((call) => call.name === 'loadLibraries').args[2].silent, true);

  tab('libraries').click();
  assert.deepEqual(calls(), ['loadLibraries', 'showLibraryList']);

  // With a page open over the list, the tab goes back to that list.
  env.sidebar.isDetailOpen = () => true;
  tab('libraries').click();
  assert.deepEqual(calls(), ['loadLibraries', 'showLibraryList', 'loadLibraries']);
});

test('choosing a library tab again quietly reloads the list it shows', () => {
  const env = loadSidebar();
  env.sidebar.currentUser = { Id: 'user-1', Name: 'Ann' };
  const tab = (name) => env.dom.groups['.tab-button'].find((b) => b.dataset.tab === name);
  // Movies and Music show items, Series has none yet.
  const shown = ['#moviesList .media-item', '#musicList .media-item'];
  env.dom.document.querySelector = (selector) => (shown.includes(selector) ? {} : null);

  for (const name of ['movies', 'series', 'music']) tab(name).click();

  assert.deepEqual(
    env.mediaCalls
      .filter((call) => call.name.startsWith('load'))
      .map((call) => [call.name, call.args[2].silent]),
    [
      ['loadMovies', true],
      ['loadSeries', false],
      ['loadMusic', true],
    ]
  );
});

// --- Controls -------------------------------------------------------------

test('the page and account controls are wired up once at start', () => {
  const env = loadSidebar();
  env.mediaCalls.length = 0;
  // Start-up already ran; a second shell setup is what a reload would do.
  env.sidebar.setupEventListeners();

  assert.deepEqual(
    env.mediaCallNames().filter((name) => name === 'setupViewControls'),
    ['setupViewControls']
  );
});

test('changing a library sort or filter reloads that library', () => {
  const env = loadSidebar();
  const selects = {
    moviesSortSelect: 'loadMovies',
    moviesFilterSelect: 'loadMovies',
    moviesGenreSelect: 'loadMovies',
    seriesSortSelect: 'loadSeries',
    seriesFilterSelect: 'loadSeries',
    seriesGenreSelect: 'loadSeries',
    musicViewSelect: 'loadMusic',
    musicSortSelect: 'loadMusic',
    musicGenreSelect: 'loadMusic',
  };

  for (const [id, method] of Object.entries(selects)) {
    env.mediaCalls.length = 0;
    env.dom.get(id).dispatch('change');
    assert.deepEqual(env.mediaCallNames(), [method], id);
  }
});

test('choosing a season loads its episodes', () => {
  const env = loadSidebar();
  const select = env.dom.get('seasonSelect');
  select.value = 'season-2';

  select.dispatch('change');

  assert.deepEqual(plain(env.mediaCalls.map(({ name, args }) => ({ name, args }))), [
    { name: 'loadEpisodes', args: ['season-2'] },
  ]);
});

test('focus or a visible page refreshes the shown content at most every 15 seconds', () => {
  const env = loadSidebar();
  const refreshes = () =>
    env.mediaCallNames().filter((name) => name === 'refreshVisibleContent').length;

  // Start-up just loaded everything.
  env.fireWindow('focus');
  assert.equal(refreshes(), 0);

  env.sidebar.lastFocusRefresh -= 15000;
  env.fireWindow('focus');
  env.fireWindow('focus');
  assert.equal(refreshes(), 1);

  env.sidebar.lastFocusRefresh -= 15000;
  env.dom.document.visibilityState = 'hidden';
  env.dom.fire('visibilitychange');
  assert.equal(refreshes(), 1, 'hiding the page refreshes nothing');
  env.dom.document.visibilityState = 'visible';
  env.dom.fire('visibilitychange');
  assert.equal(refreshes(), 2);
});

test('a quiet reload waits for a held mouse button, until the click after it is handled', async () => {
  const env = loadSidebar();
  const resolved = [];
  const wait = (label) => env.sidebar.whenPointerReleased().then(() => resolved.push(label));

  await wait('nothing held');
  assert.deepEqual(resolved, ['nothing held']);

  env.dom.fire('mousedown');
  wait('held');
  await flush();
  assert.deepEqual(resolved, ['nothing held'], 'waits while the button is held');

  env.dom.fire('mouseup');
  await flush();
  assert.deepEqual(resolved, ['nothing held'], 'the click after mouseup goes first');
  env.runTimeouts((timeout) => timeout.ms === 0);
  await flush();
  assert.deepEqual(resolved, ['nothing held', 'held']);
});

test('a held button released outside the page, or never, does not hold a reload for good', async () => {
  const env = loadSidebar();
  const resolved = [];

  env.dom.fire('mousedown');
  env.sidebar.whenPointerReleased().then(() => resolved.push('blur'));
  env.fireWindow('blur');
  env.runTimeouts((timeout) => timeout.ms === 0);
  await flush();
  assert.deepEqual(resolved, ['blur']);

  env.dom.fire('mousedown');
  env.sidebar.whenPointerReleased().then(() => resolved.push('timeout'));
  await flush();
  assert.equal(resolved.length, 1);
  env.runTimeouts((timeout) => timeout.ms === 2000);
  await flush();
  assert.deepEqual(resolved, ['blur', 'timeout']);
});

test('a held button the page never saw released counts as released on the next move', async () => {
  const env = loadSidebar();
  const resolved = [];
  // A native select menu takes the mouseup.
  env.dom.fire('mousedown');
  env.sidebar.whenPointerReleased().then(() => resolved.push('released'));

  env.dom.fire('mousemove', { buttons: 1 });
  env.runTimeouts((timeout) => timeout.ms === 0);
  await flush();
  assert.deepEqual(resolved, [], 'a drag with the button still held keeps waiting');

  env.dom.fire('mousemove', { buttons: 0 });
  env.runTimeouts((timeout) => timeout.ms === 0);
  await flush();
  assert.deepEqual(resolved, ['released']);
  assert.equal(env.sidebar.pointerDown, false);
});

test('a failed refresh on focus is logged, not left unhandled', async () => {
  const env = loadSidebar();
  env.handlers['client-identity']({ debugLogging: true, i18n: englishSidebarI18n() });
  env.sidebar.refreshVisibleContent = async () => {
    throw new Error('episodeList is missing');
  };

  env.sidebar.lastFocusRefresh -= 15000;
  env.fireWindow('focus');
  await flush();

  assert.ok(
    env.logged.some((line) =>
      String(line).includes('Error refreshing the browser after it was shown again')
    )
  );
});

test('the sidebar starts in a page without window listeners', () => {
  const env = loadSidebar();
  delete env.window.addEventListener;
  assert.doesNotThrow(() => new env.window.JellyfinSidebar());
});

test('the filter buttons show and hide their filter panels', () => {
  const env = loadSidebar();

  for (const library of ['movies', 'series', 'music']) {
    const panel = env.dom.get(`${library}FilterPanel`);
    env.dom.get(`${library}FilterBtn`).click();
    assert.equal(panel.style.display, 'flex', library);
    env.dom.get(`${library}FilterBtn`).click();
    assert.equal(panel.style.display, 'none', library);
  }
});

test('typing in the search box searches for the text', () => {
  const env = loadSidebar();
  const input = env.dom.get('searchInput');
  input.value = 'matrix';

  input.dispatch('input');

  assert.deepEqual(plain(env.mediaCalls.map(({ name, args }) => ({ name, args }))), [
    { name: 'debounceSearch', args: ['matrix'] },
  ]);
});

test('toggling a search type re-runs the search only when there is a search term', () => {
  const env = loadSidebar();
  const [movieChip] = env.dom.groups['.search-type-chip'];
  const input = env.dom.get('searchInput');

  input.value = '   ';
  movieChip.click();
  assert.equal(movieChip.classList.contains('active'), false);
  assert.deepEqual(env.mediaCalls, []);

  input.value = 'matrix';
  movieChip.click();
  assert.equal(movieChip.classList.contains('active'), true);
  assert.deepEqual(plain(env.mediaCalls.map(({ name, args }) => ({ name, args }))), [
    { name: 'debounceSearch', args: ['matrix'] },
  ]);
});

// --- Login form controls --------------------------------------------------

test('the connect and add-server buttons open the login form', () => {
  for (const id of ['connectBtn', 'addServerBtn']) {
    const env = loadSidebar();
    env.dom.get('loginSection').style.display = 'none';

    env.dom.get(id).click();

    assert.equal(env.dom.get('loginSection').style.display, 'block', id);
  }
});

test('the cancel buttons close and clear the login form', () => {
  for (const id of ['cancelLoginBtn', 'qcCancelBtn']) {
    const env = loadSidebar();
    env.dom.get('serverUrl').value = 'https://jf.example.com';
    env.dom.get('qcServerUrl').value = 'https://jf.example.com';

    env.dom.get(id).click();

    assert.equal(env.dom.get('loginSection').style.display, 'none', id);
    assert.equal(env.dom.get('serverUrl').value, '', id);
    assert.equal(env.dom.get('qcServerUrl').value, '', id);
  }
});

test('the login method tabs switch between password and Quick Connect', () => {
  const env = loadSidebar();
  const [passwordTab, quickConnectTab] = env.dom.groups['.login-method-tab'];

  quickConnectTab.click();
  assert.equal(env.dom.get('quickConnectForm').style.display, 'flex');
  assert.equal(quickConnectTab.classList.contains('active'), true);

  passwordTab.click();
  assert.equal(env.dom.get('passwordLoginForm').style.display, 'flex');
  assert.equal(quickConnectTab.classList.contains('active'), false);
});

test('pressing Enter in a login field submits the login', async () => {
  for (const field of ['serverUrl', 'username', 'password']) {
    const env = loadSidebar({ respond: jellyfin });
    env.dom.get('serverUrl').value = 'https://jf.example.com';
    env.dom.get('username').value = 'ann';
    env.dom.get('password').value = 'pw';

    env.dom.get(field).dispatch('keypress', { key: 'a' });
    assert.equal(env.fetched.length, 0, `${field}: other keys do not submit`);

    env.dom.get(field).dispatch('keypress', { key: 'Enter' });
    await flush();

    assert.ok(
      env.fetched.some((request) => request.url.endsWith('/Users/AuthenticateByName')),
      field
    );
    assert.equal(env.sidebar.currentUser?.Name, 'Ann', field);
  }
});

test('the login button signs in with the entered credentials', async () => {
  const env = loadSidebar({ respond: jellyfin });
  env.dom.get('serverUrl').value = 'https://jf.example.com';
  env.dom.get('username').value = 'ann';
  env.dom.get('password').value = 'pw';

  env.dom.get('loginBtn').click();
  await flush();

  assert.equal(env.sidebar.currentUser.Name, 'Ann');
  assert.equal(env.posted.at(-1).name, 'store-session');
  assert.equal(env.dom.get('logoutBtn').style.display, 'block');
});

test('Quick Connect starts from its button or Enter in its server field', async () => {
  const start = (env) => env.dom.get('qcStartBtn').click();
  const enter = (env) => env.dom.get('qcServerUrl').dispatch('keypress', { key: 'Enter' });

  for (const trigger of [start, enter]) {
    const env = loadSidebar({ respond: jellyfin });
    env.dom.get('qcServerUrl').value = 'https://jf.example.com';

    trigger(env);
    await flush();

    assert.deepEqual(
      env.fetched.map((request) => request.url),
      ['https://jf.example.com/QuickConnect/Enabled']
    );
    assert.match(env.dom.get('qcError').textContent, /not enabled on this server/);
  }
});
