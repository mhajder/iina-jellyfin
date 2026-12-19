import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { loadCommonJs, runScript } from './helpers/load-commonjs.js';

const SERVER = 'https://jf.example';
const MOVIE = '0123456789abcdef0123456789abcdef';
const OTHER = 'fedcba9876543210fedcba9876543210';
const TRACK_2 = '22222222222222222222222222222222';
const TRACK_3 = '33333333333333333333333333333333';

const videoUrl = (itemId, query = '') =>
  `${SERVER}/Videos/${itemId}/stream?static=true&api_key=urlkey${query}`;
const audioUrl = (itemId) => `${SERVER}/Audio/${itemId}/stream?static=true&api_key=urlkey`;

const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve));
};

function defaultRespond(url) {
  const playbackInfo = url.match(/\/Items\/([^/?]+)\/PlaybackInfo/);
  if (playbackInfo) {
    return {
      statusCode: 200,
      data: { PlaySessionId: 'ps', MediaSources: [{ Id: playbackInfo[1] }] },
    };
  }
  if (/\/Items\/[^/?]+\?/.test(url)) {
    return {
      statusCode: 200,
      data: { Name: 'Movie', Type: 'Movie', ProductionYear: 2020, UserData: {} },
    };
  }
  return { statusCode: 404, data: null };
}

function createView() {
  return {
    handlers: {},
    posted: [],
    loaded: [],
    shown: 0,
    opened: 0,
    closed: 0,
    onMessage(name, callback) {
      this.handlers[name] = callback;
    },
    postMessage(name, data) {
      this.posted.push({ name, data });
    },
    loadFile(file) {
      this.loaded.push(file);
    },
    show() {
      this.shown++;
    },
    open() {
      this.opened++;
    },
    close() {
      this.closed++;
    },
    frames: [],
    setFrame(...args) {
      this.frames.push(args);
    },
    setProperty() {},
  };
}

// Load src/index.js with a fake `iina` that records what the plugin does.
function loadPlugin({
  prefs = {},
  respond = defaultRespond,
  window,
  openResult = true,
  localizations,
  // Answers POST and DELETE requests: (method, url) => response.
  respondWrite = () => ({ statusCode: 204 }),
} = {}) {
  const clock = { now: Date.now() };
  class TestDate extends Date {
    static now() {
      return clock.now;
    }
  }

  const pendingTimers = new Map();
  let nextTimerId = 1;
  const timers = {
    setTimeout(callback) {
      const id = nextTimerId++;
      pendingTimers.set(id, callback);
      return id;
    },
    clearTimeout(id) {
      pendingTimers.delete(id);
    },
    // Intervals run only when a test asks: runIntervals() is one tick of each.
    setInterval(callback) {
      const id = nextTimerId++;
      intervals.set(id, callback);
      return id;
    },
    clearInterval(id) {
      intervals.delete(id);
    },
  };
  const intervals = new Map();
  const runIntervals = () => {
    for (const callback of [...intervals.values()]) callback();
  };
  const runTimers = () => {
    for (const [id, callback] of [...pendingTimers]) {
      pendingTimers.delete(id);
      callback();
    }
  };

  const store = new Map(Object.entries(prefs));
  const preferences = {
    get: (key) => store.get(key),
    set: (key, value) => store.set(key, value),
    sync() {},
  };

  const gets = [];
  const posts = [];
  const deletes = [];
  const downloads = [];
  const http = {
    async download(url, path) {
      downloads.push({ url, path });
    },
    async get(url) {
      gets.push(url);
      return respond(url);
    },
    async post(url, options) {
      posts.push({ url, data: options.data });
      return respondWrite('POST', url);
    },
    async delete(url) {
      deletes.push(url);
      return respondWrite('DELETE', url);
    },
  };

  const opened = [];
  const osd = [];
  const seeks = [];
  const core = {
    status: { position: 0, duration: 3600, paused: false, url: '' },
    window: window ?? { loaded: true, visible: true },
    open: (url) => opened.push(url),
    osd: (text) => osd.push(text),
    seekTo: (position) => seeks.push(position),
  };

  const mpvProps = new Map();
  const commands = [];
  const hooks = {};
  const mpv = {
    getString: (name) => mpvProps.get(name) ?? '',
    getNumber: (name) => mpvProps.get(name) ?? 0,
    getFlag: () => false,
    getNative: (name) => mpvProps.get(name) ?? [],
    set: (name, value) => mpvProps.set(name, value),
    command: (name, args) => commands.push([name, ...args]),
    addHook: (name, priority, callback) => {
      hooks[name] = callback;
    },
  };

  const menuState = { items: [], forceUpdates: 0 };
  const menu = {
    item: (title, action, options = {}) => ({
      title,
      action,
      options,
      subItems: [],
      addSubMenuItem(item) {
        this.subItems.push(item);
      },
    }),
    addItem: (item) => menuState.items.push(item),
    removeAllItems: () => {
      menuState.items = [];
    },
    forceUpdate: () => menuState.forceUpdates++,
  };

  const events = {};
  const externalOpens = [];
  const sidebar = createView();
  const standaloneWindow = createView();
  const global = createView();
  const overlay = {
    ...createView(),
    visible: false,
    clickable: false,
    show() {
      this.visible = true;
    },
    hide() {
      this.visible = false;
    },
    setClickable(clickable) {
      this.clickable = clickable;
    },
  };

  const iina = {
    core,
    console: { log() {} },
    menu,
    event: {
      on: (name, callback) => {
        events[name] = callback;
      },
    },
    http,
    utils: {
      // IINA 1.5+ only; left out, the plugin must stay in English.
      ...(localizations ? { preferredLocalizations: () => localizations } : {}),
      resolvePath: (path) => path.replace('@tmp/', '/tmp/'),
      open(url) {
        externalOpens.push(url);
        if (openResult instanceof Error) throw openResult;
        return openResult;
      },
    },
    preferences,
    mpv,
    sidebar,
    overlay,
    global,
    standaloneWindow,
  };

  // The lib files are CommonJS; they get the same fake timers as the plugin.
  // `module` starts empty, as in IINA's require.
  const requireLib = (path) => {
    const module = {};
    const file = `src/${path.replace('./', '')}`;
    runScript(file, vm.createContext({ module, URL, ...timers }));
    return module.exports;
  };

  runScript(
    'src/index.js',
    vm.createContext({ iina, require: requireLib, URL, Date: TestDate, ...timers })
  );

  const emit = (name, ...args) => events[name](...args);
  const findMenuItem = (title) => menuState.items.find((item) => item.title === title);

  return {
    clock,
    runTimers,
    runIntervals,
    store,
    gets,
    posts,
    downloads,
    core,
    opened,
    osd,
    seeks,
    mpvProps,
    commands,
    hooks,
    menuState,
    findMenuItem,
    externalOpens,
    sidebar,
    overlay,
    standaloneWindow,
    global,
    emit,
    servers: () => JSON.parse(store.get('jellyfin_servers') || '[]'),
    postsTo: (path) => posts.filter((post) => post.url.includes(path)),
    deletes,
    loadSidebar: () => emit('iina.window-loaded'),
  };
}

const signedInServer = (overrides = {}) => ({
  id: 'srv-1',
  serverUrl: SERVER,
  serverName: 'Home',
  accessToken: 'accounttoken',
  userId: 'user-1',
  username: 'me',
  ...overrides,
});

const withServers = (servers, activeId = servers[0]?.id) => ({
  jellyfin_servers: JSON.stringify(servers),
  jellyfin_active_server_id: activeId,
});

// Interface language

const PL = loadCommonJs('src/i18n/locales/pl.js');
const DE = loadCommonJs('src/i18n/locales/de.js');

test('without preferredLocalizations (IINA before 1.5) the plugin is in English', () => {
  const plugin = loadPlugin();

  assert.equal(plugin.menuState.items[0].title, 'Download Jellyfin Subtitles');
});

test("the menu and messages follow IINA's language when the plugin has it", () => {
  const plugin = loadPlugin({ localizations: ['de'] });

  assert.equal(plugin.menuState.items[0].title, DE['menu.downloadSubtitles']);
  plugin.menuState.items[0].action();
  assert.deepEqual(plugin.osd, [DE['osd.noJellyfinMedia']]);
});

test("without a translation for IINA's language the plugin is in English", () => {
  const plugin = loadPlugin({ localizations: ['fr'] });

  assert.equal(plugin.menuState.items[0].title, 'Download Jellyfin Subtitles');
  assert.equal(plugin.store.get('auto_language'), 'en');
});

test('the automatic language is saved for the settings and help pages', () => {
  const plugin = loadPlugin({ prefs: { interface_language: 'pl' }, localizations: ['de'] });

  // Saved even while a language is chosen, so the pages know what Automatic means.
  assert.equal(plugin.store.get('auto_language'), 'de');
});

test('the interface_language preference overrides the macOS language', () => {
  const plugin = loadPlugin({ prefs: { interface_language: 'pl' }, localizations: ['de'] });

  assert.deepEqual(
    plugin.menuState.items.map((item) => item.title),
    [
      PL['menu.downloadSubtitles'],
      PL['menu.setTitle'],
      PL['menu.showBrowser'],
      PL['menu.skipSegment'],
    ]
  );
});

test('a language changed in the settings applies to the next message', () => {
  const plugin = loadPlugin({ prefs: { interface_language: 'en' } });

  plugin.store.set('interface_language', 'pl');
  plugin.findMenuItem('Download Jellyfin Subtitles').action();

  assert.deepEqual(plugin.osd, [PL['osd.noJellyfinMedia']]);
});

test('a language changed in the settings rebuilds the menu on the next file load', async () => {
  const plugin = loadPlugin({ prefs: { interface_language: 'en' } });

  plugin.store.set('interface_language', 'pl');
  assert.equal(plugin.menuState.items[0].title, 'Download Jellyfin Subtitles');
  plugin.emit('iina.file-loaded', '/Users/me/Movies/local.mkv');
  await flush();

  assert.equal(plugin.menuState.items[0].title, PL['menu.downloadSubtitles']);
  plugin.runTimers();
  assert.equal(plugin.menuState.forceUpdates, 1);
});

test('a file load in the same language leaves the menu as it is', async () => {
  const plugin = loadPlugin();

  plugin.emit('iina.file-loaded', '/Users/me/Movies/local.mkv');
  await flush();

  assert.equal(plugin.menuState.forceUpdates, 0);
});

test('the sidebar gets its strings in the interface language with the client identity', () => {
  const plugin = loadPlugin({ prefs: { interface_language: 'pl' } });

  plugin.loadSidebar();
  plugin.runTimers();

  const { i18n } = plugin.sidebar.posted[0].data;
  assert.equal(i18n.locale, 'pl');
  assert.equal(i18n.strings['sidebar.tab.movies'], PL['sidebar.tab.movies']);
  assert.ok(Object.keys(i18n.strings).every((key) => key.startsWith('sidebar.')));
});

// Watched and Favorite

// Metadata with the given user data, for the item's own request only.
const withUserData = (userData) => (url) => {
  if (/\/Items\/[^/?]+\?/.test(url)) {
    return { statusCode: 200, data: { Name: 'Movie', Type: 'Movie', UserData: userData } };
  }
  return defaultRespond(url);
};

async function playMovie(options) {
  const plugin = loadPlugin(options);
  plugin.emit('iina.file-loaded', videoUrl(MOVIE));
  await flush();
  return plugin;
}

const toggle = (plugin, title) => plugin.menuState.items.find((item) => item.title === title);

test('the menu shows Watched and Favorite of the playing item, checked as on the server', async () => {
  const plugin = await playMovie({ respond: withUserData({ Played: true, IsFavorite: false }) });

  assert.equal(toggle(plugin, 'Watched').options.selected, true);
  assert.equal(toggle(plugin, 'Favorite').options.selected, false);
});

test('a file that is not from Jellyfin gets no Watched or Favorite', async () => {
  const plugin = await playMovie({ respond: withUserData({ Played: true, IsFavorite: true }) });

  plugin.emit('iina.file-loaded', '/Users/me/Movies/local.mkv');
  await flush();

  assert.equal(toggle(plugin, 'Watched'), undefined);
  assert.equal(toggle(plugin, 'Favorite'), undefined);
});

test('without user data (a key with no user) the menu leaves the toggles out', async () => {
  const plugin = await playMovie({ respond: withUserData(undefined) });

  assert.equal(toggle(plugin, 'Watched'), undefined);
});

test('Watched marks the item unwatched and back, with the URL api key', async () => {
  const plugin = await playMovie({ respond: withUserData({ Played: true, IsFavorite: false }) });

  toggle(plugin, 'Watched').action();
  await flush();
  assert.deepEqual(plugin.deletes, [`${SERVER}/UserPlayedItems/${MOVIE}?ApiKey=urlkey`]);
  assert.equal(toggle(plugin, 'Watched').options.selected, false);
  assert.deepEqual(plugin.osd.slice(-1), ['Marked as unwatched in Jellyfin']);

  toggle(plugin, 'Watched').action();
  await flush();
  assert.equal(plugin.postsTo('/UserPlayedItems/').length, 1);
  assert.equal(toggle(plugin, 'Watched').options.selected, true);
  assert.deepEqual(plugin.osd.slice(-1), ['Marked as watched in Jellyfin']);
});

test('Favorite adds the item to the favorites and shows what the server answered', async () => {
  const plugin = await playMovie({
    respond: withUserData({ Played: false, IsFavorite: false }),
    respondWrite: () => ({ statusCode: 200, data: { Played: false, IsFavorite: true } }),
  });

  toggle(plugin, 'Favorite').action();
  await flush();

  assert.deepEqual(
    plugin.postsTo('/UserFavoriteItems/').map((post) => post.url),
    [`${SERVER}/UserFavoriteItems/${MOVIE}?ApiKey=urlkey`]
  );
  assert.equal(toggle(plugin, 'Favorite').options.selected, true);
  plugin.runTimers();
  assert.ok(plugin.menuState.forceUpdates > 0);
  assert.deepEqual(plugin.osd.slice(-1), ['Added to favorites in Jellyfin']);
});

test('a menu rebuilt in a network callback is shown from a timer, once per tick', async () => {
  // IINA settles requests on a background thread holding the JS lock, and
  // forceUpdate() waits for the main thread there, which froze IINA (#164).
  const plugin = await playMovie({ respond: withUserData({ Played: false, IsFavorite: false }) });
  plugin.runTimers();
  const before = plugin.menuState.forceUpdates;

  toggle(plugin, 'Watched').action();
  toggle(plugin, 'Favorite').action();
  await flush();

  assert.equal(toggle(plugin, 'Watched').options.selected, true);
  assert.equal(toggle(plugin, 'Favorite').options.selected, true);
  assert.equal(plugin.menuState.forceUpdates, before, 'not from inside the request callback');

  plugin.runTimers();
  assert.equal(plugin.menuState.forceUpdates, before + 1);
});

test('a failed toggle says so and leaves the checkmark', async () => {
  const plugin = await playMovie({
    respond: withUserData({ Played: false, IsFavorite: false }),
    respondWrite: () => ({ statusCode: 401 }),
  });

  toggle(plugin, 'Favorite').action();
  await flush();

  assert.equal(toggle(plugin, 'Favorite').options.selected, false);
  assert.deepEqual(plugin.osd.slice(-1), ['Could not update Jellyfin']);
});

test('connected-account mode toggles in the signed-in account', async () => {
  const plugin = await playMovie({
    prefs: { use_connected_account: true, ...withServers([signedInServer()]) },
    respond: withUserData({ Played: false, IsFavorite: false }),
  });

  assert.ok(plugin.gets.some((url) => url.includes(`/Items/${MOVIE}?ApiKey=accounttoken`)));
  toggle(plugin, 'Favorite').action();
  await flush();

  assert.deepEqual(
    plugin.postsTo('/UserFavoriteItems/').map((post) => post.url),
    [`${SERVER}/UserFavoriteItems/${MOVIE}?ApiKey=accounttoken`]
  );
});

test('a change from the menu is sent to both browser views with its account', async () => {
  const plugin = await playMovie({
    prefs: { auto_login_enabled: true },
    respond: withUserData({ Played: false, IsFavorite: false }),
  });

  toggle(plugin, 'Favorite').action();
  await flush();

  for (const view of [plugin.sidebar, plugin.standaloneWindow]) {
    const sent = view.posted.filter((message) => message.name === 'user-data-changed');
    // Built inside the plugin's vm context: compare a plain copy.
    assert.deepEqual(JSON.parse(JSON.stringify(sent.map((message) => message.data))), [
      {
        itemId: MOVIE,
        serverUrl: SERVER,
        accessToken: 'urlkey',
        // Only the flag that changed: Watched was read at load and may be stale.
        favorite: true,
      },
    ]);
  }
});

test('a browser change to an item not playing is passed on to both browser views', async () => {
  const plugin = await playMovie({
    prefs: withServers([signedInServer()]),
    respond: withUserData({ Played: false, IsFavorite: false }),
  });
  plugin.loadSidebar();

  plugin.sidebar.handlers['user-data-changed']({
    itemId: OTHER,
    serverUrl: SERVER,
    accessToken: 'accounttoken',
    played: true,
  });

  for (const view of [plugin.sidebar, plugin.standaloneWindow]) {
    const sent = view.posted.filter((message) => message.name === 'user-data-changed');
    assert.deepEqual(JSON.parse(JSON.stringify(sent.map((message) => message.data))), [
      { itemId: OTHER, serverUrl: SERVER, accessToken: 'accounttoken', played: true },
    ]);
  }
});

test('the URL api key is not sent to the browser views when auto-login is off', async () => {
  const plugin = await playMovie({
    prefs: { auto_login_enabled: false },
    respond: withUserData({ Played: false, IsFavorite: false }),
  });

  toggle(plugin, 'Favorite').action();
  await flush();

  assert.equal(toggle(plugin, 'Favorite').options.selected, true);
  for (const view of [plugin.sidebar, plugin.standaloneWindow]) {
    assert.deepEqual(
      view.posted.filter((message) => message.name === 'user-data-changed'),
      []
    );
  }
});

test('a change in the browser updates the menu for the playing item only', async () => {
  const plugin = await playMovie({ respond: withUserData({ Played: false, IsFavorite: false }) });
  plugin.loadSidebar();
  const changed = plugin.sidebar.handlers['user-data-changed'];

  changed({ itemId: OTHER, serverUrl: SERVER, accessToken: 'urlkey', favorite: true });
  assert.equal(toggle(plugin, 'Favorite').options.selected, false);

  // Ids compare without case or dashes, as everywhere else.
  changed({
    itemId: MOVIE.toUpperCase(),
    serverUrl: SERVER,
    accessToken: 'urlkey',
    favorite: true,
  });
  assert.equal(toggle(plugin, 'Favorite').options.selected, true);

  changed({
    itemId: MOVIE,
    serverUrl: 'https://other.example',
    accessToken: 'urlkey',
    played: true,
  });
  assert.equal(toggle(plugin, 'Watched').options.selected, false);

  // Another account on the same server: its Watched is not this one's.
  changed({ itemId: MOVIE, serverUrl: SERVER, accessToken: 'othertoken', played: true });
  assert.equal(toggle(plugin, 'Watched').options.selected, false);
});

test('a second click on a toggle while its request is on the way is ignored', async () => {
  const plugin = await playMovie({ respond: withUserData({ Played: false, IsFavorite: false }) });

  toggle(plugin, 'Favorite').action();
  toggle(plugin, 'Favorite').action();
  await flush();

  assert.equal(plugin.postsTo('/UserFavoriteItems/').length, 1);
  assert.equal(toggle(plugin, 'Favorite').options.selected, true);
});

// Menu

test('the plugin menu offers subtitles, title, the browser on Cmd+Shift+J and skip on Cmd+Shift+K', () => {
  const plugin = loadPlugin();

  assert.deepEqual(
    plugin.menuState.items.map((item) => item.title),
    [
      'Download Jellyfin Subtitles',
      'Set Jellyfin Title',
      'Show Jellyfin Browser',
      'Skip Intro/Credits',
    ]
  );
  assert.equal(plugin.findMenuItem('Show Jellyfin Browser').options.keyBinding, 'Meta+Shift+j');
  assert.equal(plugin.findMenuItem('Skip Intro/Credits').options.keyBinding, 'Meta+Shift+k');
});

test('downloading subtitles from the menu without Jellyfin media says so', () => {
  const plugin = loadPlugin();

  plugin.findMenuItem('Download Jellyfin Subtitles').action();

  assert.deepEqual(plugin.osd, ['No Jellyfin media detected. Please open a Jellyfin URL first.']);
  assert.equal(plugin.gets.length, 0);
});

test('setting the title from the menu asks the server again instead of reusing the loaded response', async () => {
  const plugin = loadPlugin({ prefs: { set_video_title: true } });
  const metadataRequests = () => plugin.gets.filter((url) => url.includes(`/Items/${MOVIE}?`));

  plugin.emit('iina.file-loaded', videoUrl(MOVIE));
  await flush();
  assert.equal(metadataRequests().length, 1);

  plugin.findMenuItem('Set Jellyfin Title').action();
  await flush();

  assert.equal(metadataRequests().length, 2);
  assert.ok(plugin.osd.includes('Fetching title...'));
  assert.equal(plugin.mpvProps.get('force-media-title'), 'Movie (2020)');
});

test('the browser opens in the sidebar while the player window is visible', () => {
  const plugin = loadPlugin();

  plugin.findMenuItem('Show Jellyfin Browser').action();

  assert.equal(plugin.sidebar.shown, 1);
  assert.equal(plugin.standaloneWindow.opened, 0);
});

test('without a visible player window the browser opens in a standalone window with the stored server', () => {
  const plugin = loadPlugin({
    window: { loaded: true, visible: false },
    prefs: withServers([signedInServer()]),
  });

  plugin.findMenuItem('Show Jellyfin Browser').action();

  assert.equal(plugin.sidebar.shown, 0);
  assert.deepEqual(plugin.standaloneWindow.loaded, ['src/ui/sidebar/index.html']);
  assert.equal(plugin.standaloneWindow.opened, 1);
  assert.deepEqual(plugin.osd, [
    'Jellyfin Browser opened in standalone window\nServer: jf.example',
  ]);

  plugin.runTimers();
  const posted = plugin.standaloneWindow.posted;
  assert.deepEqual(
    posted.map((message) => message.name),
    ['client-identity', 'servers-list', 'session-available']
  );
  assert.equal(posted[1].data.activeServerId, 'srv-1');
  assert.equal(posted[2].data.accessToken, 'accounttoken');
});

test('the standalone window keeps the size and place the user gave it when reopened', () => {
  const plugin = loadPlugin({ window: { loaded: true, visible: false } });
  const showBrowser = plugin.findMenuItem('Show Jellyfin Browser').action;

  showBrowser();
  plugin.standaloneWindow.close();
  showBrowser();

  assert.equal(plugin.standaloneWindow.opened, 2);
  assert.deepEqual(plugin.standaloneWindow.frames, [[1120, 720, 100, 100]]);
});

test('the standalone window asks to log in when no server is stored', () => {
  const plugin = loadPlugin({ window: { loaded: false, visible: false } });

  plugin.findMenuItem('Show Jellyfin Browser').action();
  plugin.runTimers();

  assert.deepEqual(plugin.osd, [
    'Jellyfin Browser opened in standalone window\nPlease login to access your media',
  ]);
  assert.ok(
    !plugin.standaloneWindow.posted.some((message) => message.name === 'session-available')
  );
});

// --- Open the browser when IINA starts ---------------------------------------

const launchChecks = (plugin) =>
  plugin.global.posted.filter((message) => message.name === 'launch-browser-check');

test('every player asks the global entry about the launch only after it has loaded', () => {
  const plugin = loadPlugin({ prefs: { open_browser_on_launch: false } });

  // IINA crashes delivering the answer to a player still loading its plugins.
  assert.equal(launchChecks(plugin).length, 0);
  plugin.runTimers();
  assert.equal(launchChecks(plugin).length, 1, 'asked even with the setting off');
});

test('IINA started on its own opens the browser in a standalone window', () => {
  const plugin = loadPlugin({
    window: { loaded: false, visible: false },
    prefs: { open_browser_on_launch: true, ...withServers([signedInServer()]) },
  });
  plugin.runTimers();

  // The global entry has already waited for a file (see global-entry.test.js).
  plugin.global.handlers['open-browser-on-launch']();

  assert.equal(plugin.standaloneWindow.opened, 1);
  assert.equal(plugin.sidebar.shown, 0);
  plugin.runTimers();
  assert.ok(plugin.standaloneWindow.posted.some((message) => message.name === 'servers-list'));
});

test('IINA started by opening a file does not open the browser', () => {
  const byUrl = loadPlugin({
    window: { loaded: false, visible: false },
    prefs: { open_browser_on_launch: true },
  });
  const byWindow = loadPlugin({
    window: { loaded: true, visible: true },
    prefs: { open_browser_on_launch: true },
  });

  for (const plugin of [byUrl, byWindow]) {
    plugin.runTimers();
    if (plugin === byUrl) plugin.core.status.url = 'file:///Movies/movie.mkv';
    plugin.global.handlers['open-browser-on-launch']();
    plugin.runTimers();

    assert.equal(plugin.standaloneWindow.opened, 0);
    assert.equal(plugin.sidebar.shown, 0);
  }
});

test('a plugin reload after playback in that player does not open the browser', () => {
  // Re-enabling plugins in IINA's settings reloads the global entry, so the
  // first player is asked again; its player window was loaded and closed.
  const plugin = loadPlugin({
    window: { loaded: true, visible: false },
    prefs: { open_browser_on_launch: true },
  });
  plugin.runTimers();

  plugin.global.handlers['open-browser-on-launch']();
  plugin.runTimers();

  assert.equal(plugin.standaloneWindow.opened, 0);
});

test('a browser opened by hand right after launch is not reloaded by the launch option', () => {
  const plugin = loadPlugin({
    window: { loaded: false, visible: false },
    prefs: { open_browser_on_launch: true },
  });
  plugin.runTimers();

  // Opened during the global entry's wait, before its answer arrives.
  plugin.findMenuItem('Show Jellyfin Browser').action();
  plugin.global.handlers['open-browser-on-launch']();
  plugin.runTimers();

  assert.equal(plugin.standaloneWindow.opened, 1);
  assert.equal(plugin.standaloneWindow.loaded.length, 1);
});

test('the launch check tells the global entry whether this player has a file', () => {
  const idle = loadPlugin({ window: { loaded: false, visible: false } });
  const playing = loadPlugin({ window: { loaded: true, visible: true } });
  idle.runTimers();
  playing.runTimers();

  assert.equal(launchChecks(idle)[0].data.hasMedia, false);
  assert.equal(launchChecks(playing)[0].data.hasMedia, true);
});

test('a file opening in a player is reported to the global entry', () => {
  const plugin = loadPlugin({ window: { loaded: false, visible: false } });
  plugin.runTimers();

  plugin.loadSidebar();
  const reports = () =>
    plugin.global.posted.filter((message) => message.name === 'player-has-media');
  assert.equal(reports().length, 0, 'posted from a timer, not inside the event');
  plugin.runTimers();

  assert.equal(reports().length, 1);
});

test('a file arriving late closes the browser the launch opened', () => {
  const plugin = loadPlugin({
    window: { loaded: false, visible: false },
    prefs: { open_browser_on_launch: true },
  });
  plugin.runTimers();
  plugin.global.handlers['open-browser-on-launch']();

  plugin.global.handlers['close-browser-on-launch']();
  plugin.global.handlers['close-browser-on-launch']();

  assert.equal(plugin.standaloneWindow.closed, 1);
});

test('a late file leaves the launch browser open once the user has used it', () => {
  const plugin = loadPlugin({
    window: { loaded: false, visible: false },
    prefs: { open_browser_on_launch: true },
  });
  plugin.runTimers();
  plugin.global.handlers['open-browser-on-launch']();
  // The page asks for its identity, servers and session on its own while it
  // loads; only its use report keeps the window open.
  plugin.standaloneWindow.handlers['browser-used']();

  plugin.global.handlers['close-browser-on-launch']();

  assert.equal(plugin.standaloneWindow.closed, 0);
});

test('a late file leaves a browser opened by hand open', () => {
  const plugin = loadPlugin({
    window: { loaded: false, visible: false },
    prefs: { open_browser_on_launch: true },
  });
  plugin.runTimers();
  plugin.global.handlers['open-browser-on-launch']();
  plugin.standaloneWindow.close();
  plugin.findMenuItem('Show Jellyfin Browser').action();

  plugin.global.handlers['close-browser-on-launch']();

  assert.equal(plugin.standaloneWindow.closed, 1, 'only the hand close');
  assert.equal(plugin.standaloneWindow.opened, 2);
});

test('with the setting off the launch opens no browser', () => {
  const plugin = loadPlugin({
    window: { loaded: false, visible: false },
    prefs: { open_browser_on_launch: false },
  });
  plugin.runTimers();

  plugin.global.handlers['open-browser-on-launch']();
  plugin.runTimers();

  assert.equal(plugin.standaloneWindow.opened, 0);
});

test('playing from the standalone window starts playback and closes the window', () => {
  const plugin = loadPlugin({ window: { loaded: true, visible: false } });
  plugin.findMenuItem('Show Jellyfin Browser').action();

  plugin.standaloneWindow.handlers['play-media']({ streamUrl: videoUrl(MOVIE), title: 'Movie' });
  assert.deepEqual(plugin.opened, [videoUrl(MOVIE)]);
  assert.equal(plugin.standaloneWindow.closed, 1);

  plugin.standaloneWindow.handlers['play-media-list']({
    items: [{ streamUrl: audioUrl(TRACK_2), title: 'Track 2' }],
  });
  assert.deepEqual(plugin.opened, [videoUrl(MOVIE), audioUrl(TRACK_2)]);
  assert.equal(plugin.standaloneWindow.closed, 2);
});

// File loading

test('a played Jellyfin URL is remembered as a server for auto-login', () => {
  const plugin = loadPlugin({ prefs: { auto_login_enabled: true } });

  plugin.emit('iina.file-loaded', videoUrl(MOVIE));

  const servers = plugin.servers();
  assert.equal(servers.length, 1);
  assert.equal(servers[0].serverUrl, SERVER);
  assert.equal(servers[0].accessToken, 'urlkey');
  const available = plugin.sidebar.posted.find((message) => message.name === 'session-available');
  assert.equal(available.data.accessToken, 'urlkey');
});

test('playing the same URL again does not rewrite the stored servers', () => {
  const plugin = loadPlugin({ prefs: { auto_login_enabled: true } });
  plugin.emit('iina.file-loaded', videoUrl(MOVIE));

  const writes = [];
  const set = plugin.store.set.bind(plugin.store);
  plugin.store.set = (key, value) => {
    writes.push(key);
    return set(key, value);
  };
  plugin.emit('iina.file-loaded', videoUrl(OTHER));

  assert.deepEqual(writes, []);
  assert.equal(plugin.servers().length, 1);
});

test('connected-account mode still remembers a played URL for auto-login', () => {
  const plugin = loadPlugin({
    prefs: { auto_login_enabled: true, use_connected_account: true },
  });

  plugin.emit('iina.file-loaded', videoUrl(MOVIE));

  const [server] = plugin.servers();
  assert.equal(server.serverUrl, SERVER);
  assert.equal(server.accessToken, 'urlkey');
});

test('connected-account mode keeps a signed-in server as it is', () => {
  const plugin = loadPlugin({
    prefs: {
      auto_login_enabled: true,
      use_connected_account: true,
      ...withServers([signedInServer()]),
    },
  });

  plugin.emit('iina.file-loaded', videoUrl(MOVIE));

  assert.deepEqual(plugin.servers(), [signedInServer()]);
});

test('with auto-login off a played URL leaves its credentials unstored', () => {
  const plugin = loadPlugin();

  plugin.emit('iina.file-loaded', videoUrl(MOVIE));

  assert.equal(plugin.store.get('jellyfin_servers'), undefined);
});

test('a local file is not treated as Jellyfin media', async () => {
  const plugin = loadPlugin({
    prefs: {
      auto_login_enabled: true,
      sync_playback_progress: true,
      set_video_title: true,
      auto_download_enabled: true,
    },
  });

  plugin.emit('iina.file-loaded', '/Users/me/Videos/movie.mp4');
  await flush();

  assert.equal(plugin.gets.length, 0);
  assert.equal(plugin.posts.length, 0);
  assert.equal(plugin.store.get('jellyfin_servers'), undefined);
});

test('playback is reported with the api key from the URL by default', async () => {
  const plugin = loadPlugin({ prefs: { sync_playback_progress: true } });

  plugin.emit('iina.file-loaded', videoUrl(MOVIE));
  await flush();

  const [start] = plugin.postsTo('/Sessions/Playing?');
  assert.equal(start.url, `${SERVER}/Sessions/Playing?ApiKey=urlkey`);
  assert.equal(start.data.ItemId, MOVIE);
  assert.equal(start.data.PlaySessionId, 'ps');
});

test('connected-account mode reports playback to the account signed in on the same server', async () => {
  const plugin = loadPlugin({
    prefs: {
      use_connected_account: true,
      auto_login_enabled: true,
      sync_playback_progress: true,
      ...withServers([signedInServer()]),
    },
  });

  plugin.emit('iina.file-loaded', videoUrl(MOVIE));
  await flush();

  const [start] = plugin.postsTo('/Sessions/Playing?');
  assert.equal(start.url, `${SERVER}/Sessions/Playing?ApiKey=accounttoken`);
  assert.equal(start.data.ItemId, MOVIE);
  // The URL's key is not stored next to the account
  assert.equal(plugin.servers().length, 1);
});

test('connected-account mode keeps the URL api key when the account is on another server', async () => {
  const plugin = loadPlugin({
    prefs: {
      use_connected_account: true,
      sync_playback_progress: true,
      ...withServers([signedInServer({ serverUrl: 'https://other.example' })]),
    },
  });

  plugin.emit('iina.file-loaded', videoUrl(MOVIE));
  await flush();

  const [start] = plugin.postsTo('/Sessions/Playing?');
  assert.equal(start.url, `${SERVER}/Sessions/Playing?ApiKey=urlkey`);
});

test('connected-account mode without a signed-in server uses the URL api key', async () => {
  const plugin = loadPlugin({
    prefs: { use_connected_account: true, sync_playback_progress: true },
  });

  plugin.emit('iina.file-loaded', videoUrl(MOVIE));
  await flush();

  const [start] = plugin.postsTo('/Sessions/Playing?');
  assert.equal(start.url, `${SERVER}/Sessions/Playing?ApiKey=urlkey`);
});

test('preferred tracks are selected on load only when that option is on', async () => {
  for (const enabled of [true, false]) {
    const plugin = loadPlugin({
      prefs: { select_preferred_tracks: enabled, preferred_languages: 'pl' },
    });
    plugin.mpvProps.set('track-list', [
      { type: 'audio', id: 1, lang: 'eng', selected: true, 'main-selection': 0 },
      { type: 'audio', id: 2, lang: 'pol', selected: false },
    ]);

    plugin.emit('iina.file-loaded', videoUrl(MOVIE));
    await flush();

    assert.equal(plugin.mpvProps.get('aid'), enabled ? '2' : undefined, `enabled=${enabled}`);
  }
});

test('subtitles in a preferred language are downloaded on load only when that option is on', async () => {
  const respond = (url) =>
    /\/PlaybackInfo/.test(url)
      ? {
          statusCode: 200,
          data: {
            PlaySessionId: 'ps',
            MediaSources: [
              {
                Id: MOVIE,
                MediaStreams: [
                  {
                    Type: 'Subtitle',
                    Index: 3,
                    Language: 'eng',
                    Codec: 'srt',
                    IsExternal: true,
                    IsTextSubtitleStream: true,
                  },
                  {
                    Type: 'Subtitle',
                    Index: 4,
                    Language: 'fre',
                    Codec: 'srt',
                    IsExternal: true,
                    IsTextSubtitleStream: true,
                  },
                ],
              },
            ],
          },
        }
      : defaultRespond(url);

  for (const enabled of [true, false]) {
    const plugin = loadPlugin({
      prefs: { auto_download_enabled: enabled, preferred_languages: 'en' },
      respond,
    });

    plugin.emit('iina.file-loaded', videoUrl(MOVIE));
    await flush();

    if (!enabled) {
      assert.deepEqual(plugin.downloads, []);
      assert.ok(!plugin.commands.some(([name]) => name === 'sub-add'));
      continue;
    }
    assert.deepEqual(
      plugin.downloads.map((download) => download.url),
      [`${SERVER}/Videos/${MOVIE}/${MOVIE}/Subtitles/3/stream.srt?ApiKey=urlkey`]
    );
    const added = plugin.commands.filter(([name]) => name === 'sub-add');
    assert.equal(added.length, 1);
    assert.equal(added[0][1], `/tmp/jellyfin_${MOVIE}_3_eng.srt`);
  }
});

test('the title set before loading is reused once the file has loaded', async () => {
  const plugin = loadPlugin({ prefs: { set_video_title: true } });
  plugin.mpvProps.set('stream-open-filename', videoUrl(MOVIE));
  let released = false;

  await plugin.hooks.on_load(() => {
    released = true;
  });

  assert.ok(released, 'the load continues');
  assert.equal(plugin.mpvProps.get('force-media-title'), 'Movie (2020)');

  plugin.emit('iina.file-loaded', videoUrl(MOVIE));
  await flush();

  assert.equal(plugin.gets.filter((url) => url.includes(`/Items/${MOVIE}?`)).length, 1);
  assert.equal(plugin.mpvProps.get('force-media-title'), 'Movie (2020)');
});

test('the on_load hook lets the file load when the title lookup fails', async () => {
  const plugin = loadPlugin({
    prefs: { set_video_title: true },
    respond: () => {
      throw new Error('offline');
    },
  });
  plugin.mpvProps.set('stream-open-filename', videoUrl(MOVIE));
  let released = false;

  await plugin.hooks.on_load(() => {
    released = true;
  });

  assert.ok(released);
  assert.equal(plugin.mpvProps.get('force-media-title'), undefined);
});

// Jellyfin web page links

const webLink = (itemId) => `${SERVER}/web/#/details?id=${itemId}&serverId=srv`;
const accountStream = (route, itemId) =>
  `${SERVER}/${route}/${itemId}/stream?static=true&ApiKey=accounttoken`;

async function loadWebLink(plugin, url) {
  plugin.mpvProps.set('stream-open-filename', url);
  let released = false;
  await plugin.hooks.on_load(() => {
    released = true;
  });
  assert.ok(released, 'the load continues');
}

test('a web link to a movie plays its stream with its title, and is tracked as it', async () => {
  const plugin = loadPlugin({
    prefs: {
      set_video_title: true,
      sync_playback_progress: true,
      ...withServers([signedInServer()]),
    },
  });

  await loadWebLink(plugin, webLink(MOVIE));

  assert.equal(plugin.mpvProps.get('stream-open-filename'), accountStream('Videos', MOVIE));
  assert.equal(plugin.mpvProps.get('force-media-title'), 'Movie (2020)');
  assert.ok(plugin.osd.includes('Opening: Movie (2020)'));
  assert.equal(
    plugin.gets.filter((url) => url.includes(`/Items/${MOVIE}?`)).length,
    1,
    'the title comes from the link lookup, not a second request'
  );

  // IINA still names the link once the stream has loaded.
  await playTracked(plugin, webLink(MOVIE));

  const [start] = plugin.postsTo('/Sessions/Playing');
  assert.equal(start.data.ItemId, MOVIE);
  assert.ok(start.url.includes('accounttoken'));
});

test('a web link reported percent-encoded once loaded is still tracked and resumed as its item', async () => {
  const plugin = loadPlugin({
    prefs: { sync_playback_progress: true, ...withServers([signedInServer()]) },
    respond: (url) =>
      url.includes(`/Items/${MOVIE}?`)
        ? {
            statusCode: 200,
            data: {
              Id: MOVIE,
              Type: 'Movie',
              Name: 'Movie',
              RunTimeTicks: 3600 * 10000000,
              UserData: { PlaybackPositionTicks: 1200 * 10000000 },
            },
          }
        : defaultRespond(url),
  });
  const link = `${SERVER}/web/#/details?id=${MOVIE}&context=home&serverId=srv`;

  await loadWebLink(plugin, link);
  assert.equal(plugin.mpvProps.get('stream-open-filename'), accountStream('Videos', MOVIE));

  // IINA hands file-loaded its percent-encoded copy of the link, "#" as %23.
  await playTracked(plugin, link.replaceAll('#', '%23'));
  plugin.runTimers();
  await flush();

  const [start] = plugin.postsTo('/Sessions/Playing');
  assert.equal(start.data.ItemId, MOVIE);
  assert.deepEqual(plugin.seeks, [1200], 'resumes at the Jellyfin position');
});

test('a web link to a playlist plays its first item and queues the rest once it loads', async () => {
  const plugin = loadPlugin({
    prefs: { set_video_title: true, ...withServers([signedInServer()]) },
    respond: (url) => {
      if (url.includes(`/Items/${MOVIE}?`)) {
        return { statusCode: 200, data: { Id: MOVIE, Type: 'Playlist', Name: 'Mix' } };
      }
      if (url.includes(`/Playlists/${MOVIE}/Items?`)) {
        return {
          statusCode: 200,
          data: {
            Items: [
              { Id: OTHER, Type: 'Movie', Name: 'First' },
              { Id: TRACK_2, Type: 'Audio', Name: 'Second' },
            ],
            TotalRecordCount: 2,
          },
        };
      }
      return defaultRespond(url);
    },
  });

  await loadWebLink(plugin, webLink(MOVIE));
  assert.equal(plugin.mpvProps.get('stream-open-filename'), accountStream('Videos', OTHER));
  assert.ok(plugin.osd.includes('Playing 2 items, starting with: First'));
  assert.equal(plugin.commands.filter(([name]) => name === 'loadfile').length, 0);

  // Other entries may follow the link: the rest goes right behind it.
  plugin.mpvProps.set('playlist-pos', 2);
  plugin.emit('iina.file-loaded', webLink(MOVIE));
  await flush();

  const appended = plugin.commands.filter(([name]) => name === 'loadfile');
  assert.equal(appended.length, 1);
  assert.deepEqual(appended[0].slice(1, 4), [accountStream('Audio', TRACK_2), 'insert-at', '3']);
});

test('replaying a playlist link does not queue its items a second time', async () => {
  const plugin = loadPlugin({
    prefs: withServers([signedInServer()]),
    respond: (url) => {
      if (url.includes(`/Items/${MOVIE}?`)) {
        return { statusCode: 200, data: { Id: MOVIE, Type: 'Playlist', Name: 'Mix' } };
      }
      if (url.includes(`/Playlists/${MOVIE}/Items?`)) {
        return {
          statusCode: 200,
          data: {
            Items: [
              { Id: OTHER, Type: 'Movie', Name: 'First' },
              { Id: TRACK_2, Type: 'Audio', Name: 'Second' },
            ],
            TotalRecordCount: 2,
          },
        };
      }
      return defaultRespond(url);
    },
  });
  // Previous, or a looping playlist, comes back to the link with the rest of
  // the playlist still queued right behind it.
  plugin.mpvProps.set('playlist-pos', 0);
  plugin.mpvProps.set('playlist/1/filename', accountStream('Audio', TRACK_2));

  await loadWebLink(plugin, webLink(MOVIE));
  plugin.emit('iina.file-loaded', webLink(MOVIE));
  await flush();

  assert.equal(plugin.mpvProps.get('stream-open-filename'), accountStream('Videos', OTHER));
  assert.equal(plugin.commands.filter(([name]) => name === 'loadfile').length, 0);
});

test('replaying a playlist link whose next item was switched to another version queues nothing', async () => {
  const plugin = loadPlugin({
    prefs: withServers([signedInServer()]),
    respond: (url) => {
      if (url.includes(`/Items/${MOVIE}?`)) {
        return { statusCode: 200, data: { Id: MOVIE, Type: 'Playlist', Name: 'Mix' } };
      }
      if (url.includes(`/Playlists/${MOVIE}/Items?`)) {
        return {
          statusCode: 200,
          data: {
            Items: [
              { Id: OTHER, Type: 'Movie', Name: 'First' },
              { Id: TRACK_2, Type: 'Audio', Name: 'Second' },
            ],
            TotalRecordCount: 2,
          },
        };
      }
      return defaultRespond(url);
    },
  });
  plugin.mpvProps.set('playlist-pos', 0);
  plugin.mpvProps.set(
    'playlist/1/filename',
    `${accountStream('Audio', TRACK_2)}&MediaSourceId=${TRACK_2}`
  );

  await loadWebLink(plugin, webLink(MOVIE));
  plugin.emit('iina.file-loaded', webLink(MOVIE));
  await flush();

  assert.equal(plugin.commands.filter(([name]) => name === 'loadfile').length, 0);
});

test("a loaded web link IINA reports in a form it cannot read is found by mpv's path", async () => {
  const plugin = loadPlugin({
    prefs: { sync_playback_progress: true, ...withServers([signedInServer()]) },
  });
  await loadWebLink(plugin, webLink(MOVIE));
  plugin.mpvProps.set('path', webLink(MOVIE));

  // Encoded past what the link parser reads back ("/" as %2F).
  await playTracked(plugin, `${SERVER}/web/%23%2Fdetails%3Fid=${MOVIE}`);

  const [start] = plugin.postsTo('/Sessions/Playing');
  assert.equal(start.data.ItemId, MOVIE);
});

test('a file that is no web link is not swapped for the last stream', async () => {
  const plugin = loadPlugin({ prefs: { sync_playback_progress: true } });
  // Left over from a web link loaded earlier.
  plugin.mpvProps.set('stream-open-filename', accountStream('Videos', OTHER));
  plugin.mpvProps.set('path', videoUrl(MOVIE));

  await playTracked(plugin, videoUrl(MOVIE));

  const [start] = plugin.postsTo('/Sessions/Playing');
  assert.equal(start.data.ItemId, MOVIE);
});

test('a web link to a server not signed in to loads as it is, with a message', async () => {
  const plugin = loadPlugin({ prefs: { set_video_title: true } });

  await loadWebLink(plugin, webLink(MOVIE));

  assert.equal(plugin.mpvProps.get('stream-open-filename'), webLink(MOVIE));
  assert.deepEqual(plugin.osd, [
    'Sign in to this server in the Jellyfin Browser to open its links',
  ]);
  assert.equal(plugin.gets.length, 0);
});

test('a web link whose item cannot be read loads as it is, with a message', async () => {
  const plugin = loadPlugin({
    prefs: withServers([signedInServer()]),
    respond: () => ({ statusCode: 404, data: null }),
  });

  await loadWebLink(plugin, webLink(MOVIE));

  assert.equal(plugin.mpvProps.get('stream-open-filename'), webLink(MOVIE));
  assert.deepEqual(plugin.osd, ['Could not open the Jellyfin link']);
});

test("a web link to an item keeps IINA's resume point; one to a series does not", async () => {
  const movie = loadPlugin({ prefs: withServers([signedInServer()]) });
  await loadWebLink(movie, webLink(MOVIE));
  assert.equal(movie.mpvProps.get('stream-open-filename'), accountStream('Videos', MOVIE));
  assert.equal(movie.mpvProps.get('file-local-options/start'), undefined);

  // The series' next episode changes between openings, so IINA's resume
  // point for the link is not that episode's.
  const series = loadPlugin({
    prefs: withServers([signedInServer()]),
    respond: (url) => {
      if (url.includes(`/Items/${MOVIE}?`)) {
        return { statusCode: 200, data: { Id: MOVIE, Type: 'Series', Name: 'Show' } };
      }
      if (url.includes('/Shows/NextUp?')) {
        return {
          statusCode: 200,
          data: { Items: [{ Id: OTHER, Type: 'Episode', Name: 'Next', SeriesName: 'Show' }] },
        };
      }
      return defaultRespond(url);
    },
  });
  await loadWebLink(series, webLink(MOVIE));
  assert.equal(series.mpvProps.get('stream-open-filename'), accountStream('Videos', OTHER));
  assert.equal(series.mpvProps.get('file-local-options/start'), '0');
});

test('a web link that does not resolve in time loads as it is, with a message', async () => {
  const plugin = loadPlugin({
    prefs: withServers([signedInServer()]),
    // The server takes the request and never answers.
    respond: (url) =>
      url.includes(`/Items/${MOVIE}?`) ? new Promise(() => {}) : defaultRespond(url),
  });
  plugin.mpvProps.set('stream-open-filename', webLink(MOVIE));
  let released = false;
  const hook = plugin.hooks.on_load(() => {
    released = true;
  });
  await flush();
  assert.equal(released, false, 'the load waits for the link at first');

  plugin.runTimers();
  await hook;

  assert.ok(released);
  assert.equal(plugin.mpvProps.get('stream-open-filename'), webLink(MOVIE));
  assert.deepEqual(plugin.osd, ['Could not open the Jellyfin link']);
});

test('a web link is left alone when another file was asked for while it resolved', async () => {
  let release;
  const plugin = loadPlugin({
    prefs: withServers([signedInServer()]),
    respond: (url) =>
      url.includes(`/Items/${MOVIE}?`)
        ? new Promise((resolve) => {
            release = () => resolve(defaultRespond(url));
          })
        : defaultRespond(url),
  });
  plugin.mpvProps.set('stream-open-filename', webLink(MOVIE));
  const hook = plugin.hooks.on_load(() => {});
  await flush();

  plugin.mpvProps.set('stream-open-filename', videoUrl(OTHER));
  release();
  await hook;

  assert.equal(plugin.mpvProps.get('stream-open-filename'), videoUrl(OTHER));
});

// Sidebar

test('the sidebar gets the client identity, servers and session once the window loads', () => {
  const plugin = loadPlugin({
    prefs: { debug_logging: true, ...withServers([signedInServer()]) },
  });

  plugin.loadSidebar();
  assert.deepEqual(plugin.sidebar.loaded, ['src/ui/sidebar/index.html']);
  assert.equal(plugin.sidebar.posted.length, 0, 'nothing is sent before the webview is ready');

  plugin.runTimers();
  const posted = plugin.sidebar.posted;
  assert.deepEqual(
    posted.map((message) => message.name),
    ['client-identity', 'servers-list', 'session-available']
  );
  assert.equal(posted[0].data.debugLogging, true);
  assert.equal(typeof posted[0].data.deviceId, 'string');
  assert.equal(posted[1].data.servers[0].id, 'srv-1');
  assert.equal(posted[2].data.serverUrl, SERVER);
});

test('the sidebar of a fresh install only gets the client identity', () => {
  const plugin = loadPlugin();

  plugin.loadSidebar();
  plugin.runTimers();

  assert.deepEqual(
    plugin.sidebar.posted.map((message) => message.name),
    ['client-identity']
  );
  assert.equal(plugin.sidebar.posted[0].data.debugLogging, false);
});

test('the sidebar can ask for the client identity and the session again', () => {
  const plugin = loadPlugin({ prefs: withServers([signedInServer()]) });
  plugin.loadSidebar();

  plugin.sidebar.handlers['get-client-identity']();
  plugin.sidebar.handlers['get-session']();

  const [identity, session] = plugin.sidebar.posted;
  assert.equal(identity.name, 'client-identity');
  assert.equal(identity.data.clientName, 'IINA Jellyfin Plugin');
  assert.equal(session.name, 'session-data');
  assert.equal(session.data.accessToken, 'accounttoken');
  assert.equal(session.data.username, 'me');
});

test('a sign-in from the sidebar becomes the active server', () => {
  const plugin = loadPlugin();
  plugin.loadSidebar();

  plugin.sidebar.handlers['store-session']({
    serverUrl: `${SERVER}/`,
    accessToken: 'token',
    serverName: 'Home',
    userId: 'user-1',
    username: 'me',
  });

  const [server] = plugin.servers();
  assert.equal(server.serverUrl, SERVER);
  assert.equal(server.username, 'me');
  assert.equal(plugin.store.get('jellyfin_active_server_id'), server.id);
  const updated = plugin.sidebar.posted.at(-1);
  assert.equal(updated.name, 'servers-updated');
  assert.equal(updated.data.activeServerId, server.id);
  assert.equal(updated.data.servers.length, 1);
});

test('a sign-in from one browser view updates the server list in the other', () => {
  const plugin = loadPlugin();
  plugin.loadSidebar();

  plugin.sidebar.handlers['store-session']({
    serverUrl: SERVER,
    accessToken: 'token',
    userId: 'user-1',
    username: 'me',
  });

  const updated = plugin.standaloneWindow.posted.at(-1);
  assert.equal(updated.name, 'servers-updated');
  assert.equal(updated.data.servers.length, 1);
});

test('a server can be removed by its URL and user before the view knows its id', () => {
  const other = signedInServer({ id: 'srv-2', serverUrl: 'https://two.example' });
  const plugin = loadPlugin({ prefs: withServers([other]) });
  plugin.loadSidebar();

  plugin.sidebar.handlers['store-session']({
    serverUrl: SERVER,
    accessToken: 'token',
    userId: 'user-1',
    username: 'me',
  });
  plugin.sidebar.handlers['remove-server']({ serverUrl: `${SERVER}/`, userId: 'user-1' });

  assert.deepEqual(
    plugin.servers().map((server) => server.id),
    ['srv-2']
  );

  // No matching entry: nothing else is touched.
  plugin.sidebar.handlers['remove-server']({ serverUrl: SERVER, userId: 'someone-else' });
  assert.equal(plugin.servers().length, 1);
});

test('an incomplete sign-in from the sidebar is ignored', () => {
  const plugin = loadPlugin();
  plugin.loadSidebar();

  plugin.sidebar.handlers['store-session']({ serverUrl: SERVER });
  plugin.sidebar.handlers['store-session']();

  assert.equal(plugin.store.get('jellyfin_servers'), undefined);
  assert.equal(plugin.sidebar.posted.length, 0);
});

test('the sidebar can list, switch and remove servers', () => {
  const second = signedInServer({ id: 'srv-2', serverUrl: 'https://two.example' });
  const plugin = loadPlugin({ prefs: withServers([signedInServer(), second]) });
  plugin.loadSidebar();

  plugin.sidebar.handlers['get-servers']();
  let message = plugin.sidebar.posted.at(-1);
  assert.equal(message.name, 'servers-list');
  assert.deepEqual(
    Array.from(message.data.servers, (server) => server.id),
    ['srv-1', 'srv-2']
  );
  assert.equal(message.data.activeServerId, 'srv-1');

  plugin.sidebar.handlers['switch-server']({ serverId: 'srv-2' });
  assert.equal(plugin.store.get('jellyfin_active_server_id'), 'srv-2');
  message = plugin.sidebar.posted.at(-1);
  assert.equal(message.name, 'server-switched');
  assert.equal(message.data.server.id, 'srv-2');

  plugin.sidebar.handlers['remove-server']({ serverId: 'srv-2' });
  assert.deepEqual(
    plugin.servers().map((server) => server.id),
    ['srv-1']
  );
  assert.equal(plugin.store.get('jellyfin_active_server_id'), 'srv-1');
  message = plugin.sidebar.posted.at(-1);
  assert.equal(message.name, 'servers-updated');
  assert.equal(message.data.activeServerId, 'srv-1');

  // Messages without a server id change nothing
  const before = plugin.sidebar.posted.length;
  plugin.sidebar.handlers['switch-server']({});
  plugin.sidebar.handlers['remove-server']();
  assert.equal(plugin.sidebar.posted.length, before);
  assert.equal(plugin.servers().length, 1);
});

test('clearing the session from the sidebar forgets every server', () => {
  const plugin = loadPlugin({ prefs: withServers([signedInServer()]) });
  plugin.loadSidebar();

  plugin.sidebar.handlers['clear-session']();

  assert.deepEqual(plugin.servers(), []);
  assert.equal(plugin.store.get('jellyfin_active_server_id'), '');
  assert.equal(plugin.sidebar.posted.at(-1).name, 'session-cleared');
});

test('an external link opened from the sidebar reports the outcome on the OSD', () => {
  const opens = loadPlugin();
  opens.loadSidebar();
  opens.sidebar.handlers['open-external-url']({ url: 'https://jf.example/web', title: 'Movie' });
  opens.sidebar.handlers['open-external-url']({ url: 'https://jf.example/web' });
  assert.deepEqual(opens.osd, ['Opened Movie in browser', 'Opened Jellyfin page in browser']);

  const refuses = loadPlugin({ openResult: false });
  refuses.loadSidebar();
  refuses.sidebar.handlers['open-external-url']({ url: 'https://jf.example/web' });
  assert.deepEqual(refuses.osd, ['Failed to open Jellyfin page in browser']);

  const throws = loadPlugin({ openResult: new Error('no browser') });
  throws.loadSidebar();
  throws.sidebar.handlers['open-external-url']({ url: 'https://jf.example/web' });
  assert.deepEqual(throws.osd, ['Failed to open Jellyfin page in browser']);
});

test('an external link request without a URL is ignored', () => {
  const plugin = loadPlugin();
  plugin.loadSidebar();

  plugin.sidebar.handlers['open-external-url']({ title: 'Movie' });

  assert.deepEqual(plugin.externalOpens, []);
  assert.deepEqual(plugin.osd, []);
});

test('the standalone window opens external links without an OSD message', () => {
  const plugin = loadPlugin({ window: { loaded: true, visible: false } });
  plugin.findMenuItem('Show Jellyfin Browser').action();
  plugin.osd.length = 0;

  plugin.standaloneWindow.handlers['open-external-url']({ url: 'https://jf.example/web' });

  assert.deepEqual(plugin.externalOpens, ['https://jf.example/web']);
  assert.deepEqual(plugin.osd, []);
});

// Playback requests

test('playing from the sidebar replaces the current file and titles it', () => {
  const plugin = loadPlugin({ prefs: { set_video_title: true } });
  plugin.loadSidebar();

  plugin.sidebar.handlers['play-media']({ streamUrl: videoUrl(MOVIE), title: 'Movie (2020)' });

  assert.deepEqual(plugin.commands, [['playlist-clear']]);
  assert.deepEqual(plugin.opened, [videoUrl(MOVIE)]);
  assert.deepEqual(plugin.osd, ['Opening: Movie (2020)']);
  assert.equal(plugin.mpvProps.get('force-media-title'), 'Movie (2020)');
});

test('a play request without a stream URL shows Nothing to play and opens nothing', () => {
  const plugin = loadPlugin();
  plugin.loadSidebar();

  for (const message of [undefined, null, {}, { title: 'Movie' }]) {
    assert.doesNotThrow(() => plugin.sidebar.handlers['play-media'](message));
  }

  assert.deepEqual(plugin.opened, []);
  assert.deepEqual(plugin.commands, []);
  assert.deepEqual(plugin.osd, Array(4).fill('Nothing to play'));
});

test('with open in new window the sidebar asks the global entry for a new player', () => {
  const plugin = loadPlugin({ prefs: { open_in_new_window: true } });
  plugin.loadSidebar();

  plugin.sidebar.handlers['play-media']({ streamUrl: videoUrl(MOVIE), title: 'Movie' });

  assert.equal(plugin.global.posted.length, 1);
  const [request] = plugin.global.posted;
  assert.equal(request.name, 'create-player');
  assert.deepEqual({ ...request.data }, { url: videoUrl(MOVIE), title: 'Movie' });
  assert.deepEqual(plugin.opened, []);
  assert.deepEqual(plugin.osd, ['Opening in new window: Movie']);
});

test('with open in new window but no global entry, the current window is used properly', () => {
  const plugin = loadPlugin({ prefs: { open_in_new_window: true, set_video_title: true } });
  plugin.loadSidebar();
  plugin.global.postMessage = undefined;

  plugin.sidebar.handlers['play-media']({ streamUrl: videoUrl(MOVIE), title: 'Movie (2020)' });

  assert.deepEqual(plugin.commands, [['playlist-clear']]);
  assert.deepEqual(plugin.opened, [videoUrl(MOVIE)]);
  assert.equal(plugin.mpvProps.get('force-media-title'), 'Movie (2020)');
});

test('an album plays its first track and appends the rest once that track has loaded', () => {
  const plugin = loadPlugin({ prefs: { set_video_title: true } });
  plugin.loadSidebar();

  plugin.sidebar.handlers['play-media-list']({
    items: [
      { streamUrl: audioUrl(MOVIE), title: 'Track 1' },
      { streamUrl: audioUrl(TRACK_2), title: 'Track 2' },
      { title: 'Not playable' },
      { streamUrl: audioUrl(TRACK_3), title: 'Rise, Then Set' },
    ],
  });

  assert.deepEqual(plugin.opened, [audioUrl(MOVIE)]);
  assert.deepEqual(plugin.osd, ['Playing 3 tracks, starting with: Track 1']);
  assert.ok(!plugin.commands.some(([name]) => name === 'loadfile'), 'nothing appended yet');

  plugin.emit('iina.file-loaded', audioUrl(MOVIE));

  assert.deepEqual(
    plugin.commands.filter(([name]) => name === 'loadfile'),
    [
      ['loadfile', audioUrl(TRACK_2), 'append', '-1', 'force-media-title=%7%Track 2'],
      ['loadfile', audioUrl(TRACK_3), 'append', '-1', 'force-media-title=%14%Rise, Then Set'],
    ]
  );

  // The queue is used once
  plugin.emit('iina.file-loaded', audioUrl(MOVIE));
  assert.equal(plugin.commands.filter(([name]) => name === 'loadfile').length, 2);
});

test('a single track from a list is opened without queueing anything', () => {
  const plugin = loadPlugin();
  plugin.loadSidebar();

  plugin.sidebar.handlers['play-media-list']({
    items: [{ streamUrl: audioUrl(MOVIE), title: 'Track 1' }],
  });
  plugin.emit('iina.file-loaded', audioUrl(MOVIE));

  assert.deepEqual(plugin.osd, ['Opening: Track 1']);
  assert.ok(!plugin.commands.some(([name]) => name === 'loadfile'));
});

test('queued tracks are dropped when a different file loads first', () => {
  const plugin = loadPlugin();
  plugin.loadSidebar();

  plugin.sidebar.handlers['play-media-list']({
    items: [
      { streamUrl: audioUrl(MOVIE), title: 'Track 1' },
      { streamUrl: audioUrl(TRACK_2), title: 'Track 2' },
    ],
  });
  plugin.emit('iina.file-loaded', videoUrl(OTHER));

  assert.ok(!plugin.commands.some(([name]) => name === 'loadfile'));
});

test('queued tracks older than a minute are not appended', () => {
  const plugin = loadPlugin();
  plugin.loadSidebar();

  plugin.sidebar.handlers['play-media-list']({
    items: [
      { streamUrl: audioUrl(MOVIE), title: 'Track 1' },
      { streamUrl: audioUrl(TRACK_2), title: 'Track 2' },
    ],
  });
  plugin.clock.now += 61000;
  plugin.emit('iina.file-loaded', audioUrl(MOVIE));

  assert.ok(!plugin.commands.some(([name]) => name === 'loadfile'));
});

test('a list without playable items shows Nothing to play', () => {
  const plugin = loadPlugin();
  plugin.loadSidebar();

  plugin.sidebar.handlers['play-media-list']({ items: [{ title: 'No stream' }, null] });
  plugin.sidebar.handlers['play-media-list']({});

  assert.deepEqual(plugin.osd, ['Nothing to play', 'Nothing to play']);
  assert.deepEqual(plugin.opened, []);
});

// Stop reports

async function playTracked(plugin, url = videoUrl(MOVIE)) {
  plugin.emit('iina.file-loaded', url);
  await flush();
}

test('a tracked file that ends on its own sends its stop report', async () => {
  const plugin = loadPlugin({ prefs: { sync_playback_progress: true } });
  await playTracked(plugin);

  plugin.emit('mpv.end-file');

  const stops = plugin.postsTo('/Sessions/Playing/Stopped');
  assert.equal(stops.length, 1);
  assert.equal(stops[0].data.ItemId, MOVIE);
});

test('closing the window stops tracking the file', async () => {
  const plugin = loadPlugin({ prefs: { sync_playback_progress: true } });
  await playTracked(plugin);

  plugin.emit('iina.window-will-close');

  assert.equal(plugin.postsTo('/Sessions/Playing/Stopped').length, 1);
});

test('pausing reports progress at the current position', async () => {
  const plugin = loadPlugin({ prefs: { sync_playback_progress: true } });
  await playTracked(plugin);

  plugin.core.status.position = 42;
  plugin.core.status.paused = true;
  plugin.emit('mpv.pause.changed');

  const [progress] = plugin.postsTo('/Sessions/Playing/Progress');
  assert.equal(progress.data.PositionTicks, 42 * 10000000);
  assert.equal(progress.data.IsPaused, true);
});

test('a finished seek reports the new position without waiting for the next tick', async () => {
  const plugin = loadPlugin({ prefs: { sync_playback_progress: true } });
  await playTracked(plugin);
  const before = plugin.postsTo('/Sessions/Playing/Progress').length;

  plugin.core.status.position = 900;
  plugin.emit('mpv.playback-restart');
  assert.equal(plugin.postsTo('/Sessions/Playing/Progress').length, before, 'debounced');
  plugin.runTimers();

  const progress = plugin.postsTo('/Sessions/Playing/Progress').slice(before);
  assert.equal(progress.length, 1);
  assert.equal(progress[0].data.PositionTicks, 900 * 10000000);
});

test('opening another item from the sidebar sends the stop report once the new file loads', async () => {
  const plugin = loadPlugin({ prefs: { sync_playback_progress: true } });
  plugin.loadSidebar();
  await playTracked(plugin);
  plugin.core.status.position = 120;
  plugin.emit('mpv.pause.changed');

  plugin.sidebar.handlers['play-media']({ streamUrl: videoUrl(OTHER), title: 'Other' });
  plugin.emit('mpv.end-file');
  assert.equal(plugin.postsTo('/Sessions/Playing/Stopped').length, 0);

  // The next file now plays from 0; the stop still carries the old position
  plugin.core.status.position = 0;
  await playTracked(plugin, videoUrl(OTHER));

  const stops = plugin.postsTo('/Sessions/Playing/Stopped');
  assert.equal(stops.length, 1);
  assert.equal(stops[0].data.ItemId, MOVIE);
  assert.equal(stops[0].data.PositionTicks, 120 * 10000000);
});

test('a replacement guard older than ten seconds no longer holds back the stop report', async () => {
  const plugin = loadPlugin({ prefs: { sync_playback_progress: true } });
  plugin.loadSidebar();
  await playTracked(plugin);

  plugin.sidebar.handlers['play-media']({ streamUrl: videoUrl(OTHER), title: 'Other' });
  plugin.clock.now += 11000;
  plugin.emit('mpv.end-file');

  const stops = plugin.postsTo('/Sessions/Playing/Stopped');
  assert.equal(stops.length, 1);
  assert.equal(stops[0].data.ItemId, MOVIE);
});

test('an episode with the next one queued keeps its stop report until the next episode loads', async () => {
  const episode = (id, number, name) => ({
    Id: id,
    Name: name,
    IndexNumber: number,
    MediaSources: [{ Id: id }],
  });
  const plugin = loadPlugin({
    prefs: { sync_playback_progress: true, autoplay_next_episode: true },
    respond(url) {
      if (url.includes('/Shows/series-1/Episodes')) {
        return {
          statusCode: 200,
          data: { Items: [episode(MOVIE, 1, 'Pilot'), episode(OTHER, 2, 'Second')] },
        };
      }
      if (url.includes(`/Items/${MOVIE}?`)) {
        return {
          statusCode: 200,
          data: {
            Name: 'Pilot',
            Type: 'Episode',
            SeriesId: 'series-1',
            SeasonId: 'season-1',
            SeriesName: 'Show',
            ParentIndexNumber: 1,
            IndexNumber: 1,
            UserData: {},
          },
        };
      }
      return defaultRespond(url);
    },
  });

  await playTracked(plugin);
  const queued = plugin.commands.find(([name]) => name === 'loadfile');
  assert.equal(queued[1], `${SERVER}/Videos/${OTHER}/stream?static=true&ApiKey=urlkey`);
  assert.equal(queued[2], 'insert-next');

  plugin.emit('mpv.end-file');
  assert.equal(plugin.postsTo('/Sessions/Playing/Stopped').length, 0);

  await playTracked(plugin, queued[1]);
  const stops = plugin.postsTo('/Sessions/Playing/Stopped');
  assert.equal(stops.length, 1);
  assert.equal(stops[0].data.ItemId, MOVIE);
});

// Versions

test('an item with several versions can be switched from the menu at the current position', async () => {
  const plugin = loadPlugin({
    prefs: { sync_playback_progress: true, show_notifications: false },
    respond(url) {
      if (url.includes('/PlaybackInfo')) {
        return {
          statusCode: 200,
          data: {
            PlaySessionId: 'ps',
            MediaSources: [
              { Id: 'v1', Name: '4K' },
              { Id: 'v2', Name: '1080p' },
            ],
          },
        };
      }
      return {
        statusCode: 200,
        data: { Name: 'Movie', Type: 'Movie', UserData: { PlaybackPositionTicks: 1000 * 1e7 } },
      };
    },
  });

  await playTracked(plugin);
  plugin.runTimers();
  assert.deepEqual(plugin.seeks, [1000], 'a normal load resumes at the stored position');

  const versionMenu = () => plugin.findMenuItem('Jellyfin Version');
  assert.deepEqual(
    versionMenu().subItems.map((item) => [item.title, item.options.selected]),
    [
      ['4K', true],
      ['1080p', false],
    ]
  );
  assert.ok(plugin.menuState.forceUpdates > 0);

  // Picking the version already playing does nothing
  versionMenu().subItems[0].action();
  assert.deepEqual(plugin.opened, []);

  plugin.core.status.position = 600;
  plugin.mpvProps.set('media-title', 'Movie');
  versionMenu().subItems[1].action();

  const switchedUrl = videoUrl(MOVIE, '&MediaSourceId=v2');
  assert.deepEqual(plugin.opened, [switchedUrl]);
  assert.equal(plugin.osd.at(-1), 'Switching to 1080p');

  plugin.emit('mpv.end-file');
  plugin.mpvProps.set('stream-open-filename', switchedUrl);
  await plugin.hooks.on_load(() => {});
  assert.equal(plugin.mpvProps.get('file-local-options/start'), '600');

  plugin.seeks.length = 0;
  await playTracked(plugin, switchedUrl);
  plugin.runTimers();

  const starts = plugin.postsTo('/Sessions/Playing?');
  assert.equal(starts.at(-1).data.MediaSourceId, 'v2');
  assert.deepEqual(plugin.seeks, [], 'the switched version does not seek to the resume point');
  assert.deepEqual(
    versionMenu().subItems.map((item) => item.options.selected),
    [false, true]
  );
});

const twoVersionsInfo = {
  statusCode: 200,
  data: {
    PlaySessionId: 'ps',
    MediaSources: [
      { Id: 'v1', Name: '4K' },
      { Id: 'v2', Name: '1080p' },
    ],
  },
};

test('switching versions keeps the playlist around the item, with its titles', async () => {
  const plugin = loadPlugin({
    prefs: { sync_playback_progress: true, set_video_title: true, show_notifications: false },
    respond(url) {
      if (url.includes('/PlaybackInfo')) return twoVersionsInfo;
      return defaultRespond(url);
    },
  });
  plugin.loadSidebar();
  plugin.sidebar.handlers['play-media-list']({
    items: [
      { streamUrl: videoUrl(MOVIE), title: 'Movie' },
      { streamUrl: audioUrl(TRACK_2), title: 'Track 2' },
    ],
  });
  await playTracked(plugin);

  // The viewer's playlist: an entry before the movie, the queued track and a
  // local file after it.
  plugin.mpvProps.set('playlist-count', 4);
  plugin.mpvProps.set('playlist-pos', 1);
  plugin.mpvProps.set('playlist/0/filename', audioUrl(TRACK_3));
  plugin.mpvProps.set('playlist/0/title', 'Earlier');
  plugin.mpvProps.set('playlist/2/filename', audioUrl(TRACK_2));
  plugin.mpvProps.set('playlist/3/filename', '/Users/viewer/clip.mp4');
  plugin.commands.length = 0;

  plugin.core.status.position = 600;
  plugin.mpvProps.set('media-title', 'Movie');
  plugin.findMenuItem('Jellyfin Version').subItems[1].action();

  const switchedUrl = videoUrl(MOVIE, '&MediaSourceId=v2');
  assert.equal(plugin.opened.at(-1), switchedUrl);
  assert.deepEqual(plugin.commands, [['playlist-clear']], 'nothing is queued before the load');

  plugin.emit('mpv.end-file');
  await playTracked(plugin, switchedUrl);

  assert.deepEqual(
    plugin.commands.filter(([name]) => name === 'loadfile'),
    [
      ['loadfile', audioUrl(TRACK_3), 'insert-at', '0', 'force-media-title=%7%Earlier'],
      ['loadfile', audioUrl(TRACK_2), 'append', '-1', 'force-media-title=%7%Track 2'],
      ['loadfile', '/Users/viewer/clip.mp4', 'append'],
    ]
  );
});

// MOVIE as the pilot of a series whose second episode is OTHER, for autoplay.
function pilotWithNextEpisode(url) {
  const episode = (id, number, name) => ({
    Id: id,
    Name: name,
    IndexNumber: number,
    MediaSources: [{ Id: id }],
  });
  if (url.includes('/Shows/series-1/Episodes')) {
    return {
      statusCode: 200,
      data: { Items: [episode(MOVIE, 1, 'Pilot'), episode(OTHER, 2, 'Second')] },
    };
  }
  if (url.includes(`/Items/${MOVIE}?`)) {
    return {
      statusCode: 200,
      data: {
        Name: 'Pilot',
        Type: 'Episode',
        SeriesId: 'series-1',
        SeasonId: 'season-1',
        SeriesName: 'Show',
        ParentIndexNumber: 1,
        IndexNumber: 1,
        UserData: {},
      },
    };
  }
  return null;
}

async function switchWithPlaylist() {
  const plugin = loadPlugin({
    prefs: { sync_playback_progress: true, set_video_title: true, show_notifications: false },
    respond(url) {
      if (url.includes('/PlaybackInfo')) return twoVersionsInfo;
      return defaultRespond(url);
    },
  });
  await playTracked(plugin);
  plugin.mpvProps.set('playlist-count', 3);
  plugin.mpvProps.set('playlist-pos', 1);
  plugin.mpvProps.set('playlist/0/filename', audioUrl(TRACK_2));
  plugin.mpvProps.set('playlist/2/filename', audioUrl(TRACK_3));
  plugin.commands.length = 0;

  plugin.findMenuItem('Jellyfin Version').subItems[1].action();
  plugin.emit('mpv.end-file');
  return plugin;
}

const loadfiles = (plugin) => plugin.commands.filter(([name]) => name === 'loadfile');

test('a switched version that fails to load puts the playlist back around it', async () => {
  const plugin = await switchWithPlaylist();
  const switchedUrl = videoUrl(MOVIE, '&MediaSourceId=v2');

  plugin.mpvProps.set('stream-open-filename', switchedUrl);
  await plugin.hooks.on_load(() => {});
  assert.deepEqual(loadfiles(plugin), [], 'nothing is put back while it loads');

  // The file is missing: it ends without ever loading, and stays in the
  // playlist.
  plugin.mpvProps.set('playlist-count', 1);
  plugin.mpvProps.set('playlist-pos', 0);
  plugin.mpvProps.set('playlist/0/filename', switchedUrl);
  plugin.emit('mpv.end-file');
  assert.deepEqual(loadfiles(plugin), [
    ['loadfile', audioUrl(TRACK_2), 'insert-at', '0'],
    ['loadfile', audioUrl(TRACK_3), 'append'],
  ]);

  // Played again later, the item does not bring the old playlist back.
  await playTracked(plugin, switchedUrl);
  assert.equal(loadfiles(plugin).length, 2);
});

test('a switched version slower than a minute to load still gets its playlist back', async () => {
  const plugin = await switchWithPlaylist();
  const switchedUrl = videoUrl(MOVIE, '&MediaSourceId=v2');
  plugin.mpvProps.set('stream-open-filename', switchedUrl);
  await plugin.hooks.on_load(() => {});

  plugin.clock.now += 90000;
  await playTracked(plugin, switchedUrl);

  assert.deepEqual(loadfiles(plugin), [
    ['loadfile', audioUrl(TRACK_2), 'insert-at', '0'],
    ['loadfile', audioUrl(TRACK_3), 'append'],
  ]);
});

test('a switched version slower than a minute to fail still gets its playlist back', async () => {
  const plugin = await switchWithPlaylist();
  const switchedUrl = videoUrl(MOVIE, '&MediaSourceId=v2');
  plugin.mpvProps.set('stream-open-filename', switchedUrl);
  await plugin.hooks.on_load(() => {});

  // mpv gives up on an unreachable server after its 60s network timeout.
  plugin.clock.now += 61000;
  plugin.mpvProps.set('playlist-count', 1);
  plugin.mpvProps.set('playlist-pos', 0);
  plugin.mpvProps.set('playlist/0/filename', switchedUrl);
  plugin.emit('mpv.end-file');

  assert.equal(loadfiles(plugin).length, 2);
});

test('a version switch that never starts loading lets its held playlist expire', async () => {
  const plugin = await switchWithPlaylist();

  plugin.clock.now += 61000;
  await playTracked(plugin, videoUrl(MOVIE, '&MediaSourceId=v2'));

  assert.deepEqual(loadfiles(plugin), []);
});

test('a failed version switch with the next episode queued still sends its stop report', async () => {
  const plugin = loadPlugin({
    prefs: { sync_playback_progress: true, autoplay_next_episode: true },
    respond(url) {
      if (url.includes('/PlaybackInfo')) return twoVersionsInfo;
      return pilotWithNextEpisode(url) || defaultRespond(url);
    },
  });
  await playTracked(plugin);
  const nextEpisode = loadfiles(plugin)[0][1];
  plugin.mpvProps.set('playlist-count', 2);
  plugin.mpvProps.set('playlist-pos', 0);
  plugin.mpvProps.set('playlist/1/filename', nextEpisode);
  plugin.commands.length = 0;
  const stops = () =>
    plugin.postsTo('/Sessions/Playing/Stopped').map(({ data }) => data.MediaSourceId);

  plugin.findMenuItem('Jellyfin Version').subItems[1].action();
  plugin.emit('mpv.end-file');
  assert.deepEqual(stops(), [], 'replaced, the old version waits for the new one');

  const switchedUrl = videoUrl(MOVIE, '&MediaSourceId=v2');
  plugin.mpvProps.set('stream-open-filename', switchedUrl);
  await plugin.hooks.on_load(() => {});
  plugin.mpvProps.set('playlist-count', 1);
  plugin.mpvProps.set('playlist-pos', 0);
  plugin.mpvProps.set('playlist/0/filename', switchedUrl);
  plugin.emit('mpv.end-file');
  await flush();

  assert.deepEqual(stops(), ['v1'], 'nothing advances from a failed load');
  assert.deepEqual(
    loadfiles(plugin).map((args) => args[1]),
    [nextEpisode],
    'the next episode is back in the playlist'
  );
});

test('a failed version switch whose queued next episode was removed still sends its stop report', async () => {
  const plugin = loadPlugin({
    prefs: { sync_playback_progress: true, autoplay_next_episode: true },
    respond(url) {
      if (url.includes('/PlaybackInfo')) return twoVersionsInfo;
      return pilotWithNextEpisode(url) || defaultRespond(url);
    },
  });
  await playTracked(plugin);
  // The viewer took the queued episode out of the playlist.
  plugin.mpvProps.set('playlist-count', 1);
  plugin.mpvProps.set('playlist-pos', 0);
  const stops = () =>
    plugin.postsTo('/Sessions/Playing/Stopped').map(({ data }) => data.MediaSourceId);

  plugin.findMenuItem('Jellyfin Version').subItems[1].action();
  plugin.emit('mpv.end-file');

  const switchedUrl = videoUrl(MOVIE, '&MediaSourceId=v2');
  plugin.mpvProps.set('stream-open-filename', switchedUrl);
  await plugin.hooks.on_load(() => {});
  plugin.mpvProps.set('playlist/0/filename', switchedUrl);
  plugin.emit('mpv.end-file');
  await flush();

  assert.deepEqual(stops(), ['v1']);
});

test('another file opened while a version switch loads drops the held playlist', async () => {
  const plugin = await switchWithPlaylist();
  plugin.mpvProps.set('stream-open-filename', videoUrl(MOVIE, '&MediaSourceId=v2'));
  await plugin.hooks.on_load(() => {});

  // The viewer opens a file of their own before the switched version loads:
  // its playlist replaces the switch's, which then ends.
  plugin.mpvProps.set('playlist-count', 1);
  plugin.mpvProps.set('playlist-pos', 0);
  plugin.mpvProps.set('playlist/0/filename', '/Users/viewer/clip.mp4');
  plugin.emit('mpv.end-file');
  plugin.mpvProps.set('stream-open-filename', '/Users/viewer/clip.mp4');
  await plugin.hooks.on_load(() => {});
  plugin.emit('iina.file-loaded', '/Users/viewer/clip.mp4');

  assert.deepEqual(loadfiles(plugin), []);
});

test('switching versions keeps the next episode autoplay queued, without queuing it twice', async () => {
  const episode = (id, number, name) => ({
    Id: id,
    Name: name,
    IndexNumber: number,
    MediaSources: [{ Id: id }],
  });
  const plugin = loadPlugin({
    prefs: { sync_playback_progress: true, autoplay_next_episode: true },
    respond(url) {
      if (url.includes('/PlaybackInfo')) return twoVersionsInfo;
      if (url.includes('/Shows/series-1/Episodes')) {
        return {
          statusCode: 200,
          data: { Items: [episode(MOVIE, 1, 'Pilot'), episode(OTHER, 2, 'Second')] },
        };
      }
      if (url.includes(`/Items/${MOVIE}?`)) {
        return {
          statusCode: 200,
          data: {
            Name: 'Pilot',
            Type: 'Episode',
            SeriesId: 'series-1',
            SeasonId: 'season-1',
            SeriesName: 'Show',
            ParentIndexNumber: 1,
            IndexNumber: 1,
            UserData: {},
          },
        };
      }
      return defaultRespond(url);
    },
  });

  await playTracked(plugin);
  const nextEpisode = plugin.commands.find(([name]) => name === 'loadfile')[1];
  plugin.mpvProps.set('playlist-count', 2);
  plugin.mpvProps.set('playlist-pos', 0);
  plugin.mpvProps.set('playlist/1/filename', nextEpisode);
  plugin.commands.length = 0;

  plugin.findMenuItem('Jellyfin Version').subItems[1].action();
  plugin.emit('mpv.end-file');
  await playTracked(plugin, videoUrl(MOVIE, '&MediaSourceId=v2'));

  const queued = plugin.commands.filter(([name]) => name === 'loadfile');
  assert.equal(queued.length, 1, 'the next episode comes back once');
  assert.deepEqual(queued[0].slice(1, 3), [nextEpisode, 'append']);

  // Still queued for autoplay: the new version's stop report waits for the
  // next episode (the old version's was sent when it was replaced).
  const stops = () => plugin.postsTo('/Sessions/Playing/Stopped').map(({ data }) => data);
  assert.deepEqual(
    stops().map((stop) => stop.MediaSourceId),
    ['v1']
  );
  plugin.emit('mpv.end-file');
  assert.equal(stops().length, 1);
  await playTracked(plugin, nextEpisode);
  assert.deepEqual(
    stops().map((stop) => stop.MediaSourceId),
    ['v1', 'v2']
  );
});

test('a file that is not a Jellyfin item removes the version submenu', async () => {
  const plugin = loadPlugin({
    respond(url) {
      if (url.includes('/PlaybackInfo')) {
        return { statusCode: 200, data: { MediaSources: [{ Id: 'v1' }, { Id: 'v2' }] } };
      }
      return defaultRespond(url);
    },
  });

  await playTracked(plugin);
  assert.ok(plugin.findMenuItem('Jellyfin Version'));

  plugin.emit('iina.file-loaded', '/Users/me/Videos/movie.mp4');

  assert.equal(plugin.findMenuItem('Jellyfin Version'), undefined);
  assert.equal(plugin.menuState.items.length, 4);
});

// Skip intro and credits

const introSegments = (url) =>
  url.includes('/MediaSegments/')
    ? {
        statusCode: 200,
        data: { Items: [{ Id: 'i1', Type: 'Intro', StartTicks: 10e7, EndTicks: 60e7 }] },
      }
    : defaultRespond(url);

test('the player window loads the skip button overlay', () => {
  const plugin = loadPlugin();
  plugin.loadSidebar();

  assert.deepEqual(plugin.overlay.loaded, ['src/ui/overlay/skip-button.html']);
});

test('the skip button handlers are registered once IINA reports the overlay loaded', () => {
  const plugin = loadPlugin();
  plugin.loadSidebar();
  // Registering right after loadFile() would be ignored by IINA.
  assert.equal(plugin.overlay.handlers.skip, undefined);

  plugin.emit('iina.plugin-overlay-loaded');

  for (const name of ['skip', 'cancel', 'shown', 'ready']) {
    assert.equal(typeof plugin.overlay.handlers[name], 'function', name);
  }
});

test('a Jellyfin file asks the server for all five skippable segment types', async () => {
  const plugin = loadPlugin({
    prefs: { skip_intro_credits_enabled: true, skip_segments_enabled: true },
  });

  plugin.emit('iina.file-loaded', videoUrl(MOVIE));
  await flush();

  const request = plugin.gets.find((url) => url.includes('/MediaSegments/'));
  assert.ok(request.startsWith(`${SERVER}/MediaSegments/${MOVIE}?`));
  for (const type of ['Intro', 'Outro', 'Recap', 'Preview', 'Commercial']) {
    assert.ok(request.includes(`includeSegmentTypes=${type}`));
  }
});

test('with skip intro and credits turned off, no segments are requested', async () => {
  const plugin = loadPlugin({
    prefs: {
      skip_intro_credits_enabled: false,
      skip_segments_enabled: true,
      auto_skip_intro: true,
    },
  });

  plugin.emit('iina.file-loaded', videoUrl(MOVIE));
  await flush();

  assert.equal(
    plugin.gets.some((url) => url.includes('/MediaSegments/')),
    false
  );
});

test('the skip menu item jumps to the end of the intro playing now', async () => {
  const plugin = loadPlugin({
    prefs: { skip_intro_credits_enabled: true, skip_segments_enabled: true },
    respond: introSegments,
  });
  plugin.emit('iina.file-loaded', videoUrl(MOVIE));
  await flush();

  plugin.core.status.position = 30;
  plugin.findMenuItem('Skip Intro/Credits').action();

  assert.deepEqual(plugin.seeks, [60]);
});

test('the skip menu item does nothing outside a segment', async () => {
  const plugin = loadPlugin({
    prefs: { skip_intro_credits_enabled: true, skip_segments_enabled: true },
    respond: introSegments,
  });
  plugin.emit('iina.file-loaded', videoUrl(MOVIE));
  await flush();

  plugin.core.status.position = 120;
  plugin.findMenuItem('Skip Intro/Credits').action();

  assert.deepEqual(plugin.seeks, []);
});

test('the segments of a file are forgotten when it ends', async () => {
  const plugin = loadPlugin({
    prefs: { skip_intro_credits_enabled: true, skip_segments_enabled: true },
    respond: introSegments,
  });
  plugin.emit('iina.file-loaded', videoUrl(MOVIE));
  await flush();

  plugin.emit('mpv.end-file');
  plugin.core.status.position = 30;
  plugin.findMenuItem('Skip Intro/Credits').action();

  assert.deepEqual(plugin.seeks, []);
});

test('with the button and auto-skip off, segments are still loaded for Cmd+Shift+K', async () => {
  const plugin = loadPlugin({
    prefs: { skip_intro_credits_enabled: true, skip_segments_enabled: false },
    respond: introSegments,
  });

  plugin.emit('iina.file-loaded', videoUrl(MOVIE));
  await flush();

  plugin.core.status.position = 30;
  plugin.findMenuItem('Skip Intro/Credits').action();

  assert.deepEqual(plugin.seeks, [60]);
});

// Two versions of MOVIE: MOVIE itself and OTHER, with these runtimes in seconds.
const twoVersions =
  (movieSeconds, otherSeconds, { itemSegments = false } = {}) =>
  (url) => {
    if (url.includes('/PlaybackInfo')) {
      return {
        statusCode: 200,
        data: {
          PlaySessionId: 'ps',
          MediaSources: [
            { Id: MOVIE, RunTimeTicks: movieSeconds * 1e7 },
            { Id: OTHER, RunTimeTicks: otherSeconds * 1e7 },
          ],
        },
      };
    }
    if (itemSegments && url.includes(`/MediaSegments/${MOVIE}?`)) return introSegments(url);
    return defaultRespond(url);
  };

const SEGMENT_PREFS = { skip_intro_credits_enabled: true, skip_segments_enabled: true };

test('a version in the URL gets the segments of that version', async () => {
  const plugin = loadPlugin({ prefs: SEGMENT_PREFS, respond: twoVersions(3600, 3601) });

  plugin.emit('iina.file-loaded', videoUrl(MOVIE, `&MediaSourceId=${OTHER}`));
  await flush();

  const requests = plugin.gets.filter((url) => url.includes('/MediaSegments/'));
  assert.ok(requests[0].startsWith(`${SERVER}/MediaSegments/${OTHER}?`));
  // Without segments of its own (404 here), the same cut falls back to the item's.
  assert.ok(requests[1].startsWith(`${SERVER}/MediaSegments/${MOVIE}?`));
});

test("a version of the same cut uses the item's segments when it has none", async () => {
  const plugin = loadPlugin({
    prefs: SEGMENT_PREFS,
    respond: twoVersions(3600, 3602, { itemSegments: true }),
  });
  plugin.emit('iina.file-loaded', videoUrl(MOVIE, `&MediaSourceId=${OTHER}`));
  await flush();

  plugin.core.status.position = 30;
  plugin.findMenuItem('Skip Intro/Credits').action();
  assert.deepEqual(plugin.seeks, [60]);
});

test("a different cut never uses the item's segment times", async () => {
  // The extended cut runs 10 minutes longer than the scanned theatrical one.
  const plugin = loadPlugin({
    prefs: SEGMENT_PREFS,
    respond: twoVersions(3600, 4200, { itemSegments: true }),
  });
  plugin.emit('iina.file-loaded', videoUrl(MOVIE, `&MediaSourceId=${OTHER}`));
  await flush();

  const requests = plugin.gets.filter((url) => url.includes('/MediaSegments/'));
  assert.equal(requests.length, 1, "only the version's own segments are asked for");
  plugin.core.status.position = 30;
  plugin.findMenuItem('Skip Intro/Credits').action();
  assert.deepEqual(plugin.seeks, []);
});

test('versions with unknown runtimes are not taken to be the same cut', async () => {
  const plugin = loadPlugin({
    prefs: SEGMENT_PREFS,
    respond: twoVersions(0, 3600, { itemSegments: true }),
  });
  plugin.emit('iina.file-loaded', videoUrl(MOVIE, `&MediaSourceId=${OTHER}`));
  await flush();

  assert.equal(plugin.gets.filter((url) => url.includes('/MediaSegments/')).length, 1);
});

test('turning skip intro and credits off during playback stops the shortcut at once', async () => {
  const plugin = loadPlugin({
    prefs: { skip_intro_credits_enabled: true, skip_segments_enabled: true },
    respond: introSegments,
  });
  plugin.emit('iina.file-loaded', videoUrl(MOVIE));
  await flush();

  plugin.store.set('skip_intro_credits_enabled', false);
  plugin.core.status.position = 30;
  plugin.findMenuItem('Skip Intro/Credits').action();

  assert.deepEqual(plugin.seeks, []);
});

// Segment chapters

const CHAPTER_PREFS = { skip_intro_credits_enabled: true, segment_chapters_enabled: true };

function preloadFile(plugin, url) {
  plugin.mpvProps.set('path', url);
  plugin.mpvProps.set('duration', 1400);
  plugin.mpvProps.set('chapter-list', [{ title: 'Opening', time: 0 }]);
}

test("segments replace the file's chapters before IINA reads the chapter list", async () => {
  const plugin = loadPlugin({ prefs: CHAPTER_PREFS, respond: introSegments });
  preloadFile(plugin, videoUrl(MOVIE));
  let released = false;

  await plugin.hooks.on_preloaded(() => {
    released = true;
  });

  assert.ok(released, 'the load continues');
  // Built inside the plugin's vm context, so compared as plain data.
  // The file's own "Opening" chapter is replaced.
  assert.deepEqual(JSON.parse(JSON.stringify(plugin.mpvProps.get('chapter-list'))), [
    { title: 'Start', time: 0 },
    { title: 'Intro', time: 10 },
    { title: 'Intro end', time: 60 },
  ]);
});

test('the segments of a web link are those of the stream it was swapped for', async () => {
  const plugin = loadPlugin({ prefs: CHAPTER_PREFS, respond: introSegments });
  preloadFile(plugin, webLink(MOVIE));
  plugin.mpvProps.set('stream-open-filename', accountStream('Videos', MOVIE));

  await plugin.hooks.on_preloaded(() => {});

  const [segments] = plugin.gets.filter((url) => url.includes('/MediaSegments/'));
  assert.ok(segments.includes(`/MediaSegments/${MOVIE}?`));
  assert.ok(segments.includes('ApiKey=accounttoken'));
  assert.equal(JSON.parse(JSON.stringify(plugin.mpvProps.get('chapter-list'))).length, 3);
});

test('the skip button reuses the segments fetched for the chapters', async () => {
  const plugin = loadPlugin({ prefs: CHAPTER_PREFS, respond: introSegments });
  preloadFile(plugin, videoUrl(MOVIE));

  await plugin.hooks.on_preloaded(() => {});
  plugin.emit('iina.file-loaded', videoUrl(MOVIE));
  await flush();

  assert.equal(plugin.gets.filter((url) => url.includes('/MediaSegments/')).length, 1);
  plugin.core.status.position = 30;
  plugin.findMenuItem('Skip Intro/Credits').action();
  assert.deepEqual(plugin.seeks, [60]);
});

test('without the chapters setting the chapter list is left alone', async () => {
  for (const prefs of [
    { skip_intro_credits_enabled: true, segment_chapters_enabled: false },
    { skip_intro_credits_enabled: false, segment_chapters_enabled: true },
  ]) {
    const plugin = loadPlugin({ prefs, respond: introSegments });
    preloadFile(plugin, videoUrl(MOVIE));
    let released = false;

    await plugin.hooks.on_preloaded(() => {
      released = true;
    });

    assert.ok(released);
    assert.deepEqual(plugin.mpvProps.get('chapter-list'), [{ title: 'Opening', time: 0 }]);
    assert.equal(plugin.gets.filter((url) => url.includes('/MediaSegments/')).length, 0);
  }
});

// The credits button starts what plays next when there is something: its
// label says what.

const creditsSegment = (url) =>
  url.includes('/MediaSegments/')
    ? {
        statusCode: 200,
        data: { Items: [{ Id: 'c1', Type: 'Outro', StartTicks: 3500e7, EndTicks: 3600e7 }] },
      }
    : null;

async function creditsButtonLabel({ props = {}, prefs = {}, respond = defaultRespond } = {}) {
  const plugin = loadPlugin({
    prefs: { skip_intro_credits_enabled: true, skip_segments_enabled: true, ...prefs },
    respond: (url) => creditsSegment(url) || respond(url),
  });
  await playTracked(plugin);
  for (const [name, value] of Object.entries(props)) plugin.mpvProps.set(name, value);
  plugin.core.status.position = 3550;
  plugin.runIntervals();
  const shown = plugin.overlay.posted.filter(({ name }) => name === 'show');
  return { label: shown.at(-1)?.data.label, plugin };
}

test('the credits button skips the credits when nothing plays after the file', async () => {
  assert.equal((await creditsButtonLabel()).label, 'Skip Credits');
});

test('the credits button plays the next playlist entry when there is one', async () => {
  const { label } = await creditsButtonLabel({
    props: { 'playlist-count': 3, 'playlist-pos': 1 },
  });
  assert.equal(label, 'Play Next');
});

test('a looping playlist plays its first entry after the last', async () => {
  const last = { 'playlist-count': 2, 'playlist-pos': 1 };
  assert.equal(
    (await creditsButtonLabel({ props: { ...last, 'loop-playlist': 'inf' } })).label,
    'Play Next'
  );
  assert.equal(
    (await creditsButtonLabel({ props: { ...last, 'loop-playlist': 'no' } })).label,
    'Skip Credits'
  );
  assert.equal(
    (
      await creditsButtonLabel({
        props: { 'playlist-count': 1, 'playlist-pos': 0, 'loop-playlist': 'inf' },
      })
    ).label,
    'Skip Credits',
    'a single looping file has nothing next'
  );
});

test('a looping file, or keep-open always, has nothing next to play', async () => {
  const more = { 'playlist-count': 3, 'playlist-pos': 0 };
  assert.equal(
    (await creditsButtonLabel({ props: { ...more, 'loop-file': 'inf' } })).label,
    'Skip Credits'
  );
  assert.equal(
    (await creditsButtonLabel({ props: { ...more, 'loop-file': 'no' } })).label,
    'Play Next'
  );
  assert.equal(
    (await creditsButtonLabel({ props: { ...more, 'keep-open': 'always' } })).label,
    'Skip Credits'
  );
});

test('the credits button names the next episode autoplay queued', async () => {
  const { label, plugin } = await creditsButtonLabel({
    prefs: { autoplay_next_episode: true },
    respond: (url) => pilotWithNextEpisode(url) || defaultRespond(url),
  });
  assert.ok(
    plugin.commands.some(([name, , flag]) => name === 'loadfile' && flag === 'insert-next')
  );
  assert.equal(label, 'Next Episode');
});

test('a file that is not a Jellyfin item is loaded without asking for segments', async () => {
  const plugin = loadPlugin({ prefs: CHAPTER_PREFS, respond: introSegments });
  preloadFile(plugin, '/Users/me/Videos/movie.mp4');
  let released = false;

  await plugin.hooks.on_preloaded(() => {
    released = true;
  });

  assert.ok(released);
  assert.equal(plugin.gets.length, 0);
});

test('a slow segment request does not hold the file back', async () => {
  const plugin = loadPlugin({
    prefs: CHAPTER_PREFS,
    respond: (url) =>
      url.includes('/MediaSegments/') ? new Promise(() => {}) : defaultRespond(url),
  });
  preloadFile(plugin, videoUrl(MOVIE));
  let released = false;

  const hook = plugin.hooks.on_preloaded(() => {
    released = true;
  });
  await flush();
  assert.equal(released, false);

  plugin.runTimers();
  await hook;

  assert.ok(released, 'the load continues after the time limit');
  assert.deepEqual(plugin.mpvProps.get('chapter-list'), [{ title: 'Opening', time: 0 }]);
});
