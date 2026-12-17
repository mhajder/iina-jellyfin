import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { runScript } from './helpers/load-commonjs.js';
import { sidebarT } from './helpers/i18n.js';

const SERVER = 'https://jf.example.com';
const TOKEN = 'tok-123';

const camel = (name) => name.replace(/-(\w)/g, (_, c) => c.toUpperCase());

// Just enough of a DOM element for the mixin: class handling, listeners,
// children and a querySelectorAll that finds tagged elements in innerHTML.
class FakeElement {
  constructor(tagName = 'div', id = null) {
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.children = [];
    this.dataset = {};
    this.style = {};
    this.listeners = {};
    this.textContent = '';
    this.value = '';
    this.title = '';
    this.disabled = false;
    this.selectedIndex = -1;
    this.classes = new Set();
    this.classList = {
      add: (...names) => names.forEach((name) => this.classes.add(name)),
      remove: (...names) => names.forEach((name) => this.classes.delete(name)),
      contains: (name) => this.classes.has(name),
      toggle: (name, force) => {
        const on = force ?? !this.classes.has(name);
        if (on) this.classes.add(name);
        else this.classes.delete(name);
        return on;
      },
    };
    this.html = '';
    this.queried = new Map();
    this.attributes = {};
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  getAttribute(name) {
    return name in this.attributes ? this.attributes[name] : null;
  }

  get className() {
    return [...this.classes].join(' ');
  }

  set className(value) {
    this.classes = new Set(value.split(/\s+/).filter(Boolean));
  }

  get innerHTML() {
    return this.html;
  }

  set innerHTML(html) {
    this.html = html;
    this.children = [];
    this.queried = new Map();
  }

  appendChild(child) {
    this.children.push(child);
    child.parentNode = this;
    return child;
  }

  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
    this.parentNode = null;
  }

  addEventListener(type, listener) {
    (this.listeners[type] ||= []).push(listener);
  }

  click() {
    const event = {
      stopped: false,
      stopPropagation() {
        this.stopped = true;
      },
    };
    for (const listener of this.listeners.click || []) listener(event);
    return event;
  }

  querySelectorAll(selector) {
    if (!this.queried.has(selector)) {
      const cls = selector.replace(/^\./, '');
      const found = [];
      for (const [, tag, attrs] of this.html.matchAll(/<(\w+)([^>]*)>/g)) {
        const classAttr = /class="([^"]*)"/.exec(attrs);
        if (!classAttr || !classAttr[1].split(/\s+/).includes(cls)) continue;
        const el = new FakeElement(tag);
        for (const [, key, value] of attrs.matchAll(/data-([\w-]+)="([^"]*)"/g)) {
          el.dataset[camel(key)] = value;
        }
        for (const [, key, value] of attrs.matchAll(/(aria-[\w-]+)="([^"]*)"/g)) {
          el.setAttribute(key, value);
        }
        const title = /title="([^"]*)"/.exec(attrs);
        if (title) el.title = title[1];
        found.push(el);
      }
      this.queried.set(selector, found);
    }
    return this.queried.get(selector);
  }
}

function matches(el, selector) {
  // An attribute, maybe after classes: `[data-x="y"]` or `.a[data-x="y"]`.
  const attr = /^((?:\.[\w-]+)*)\[data-([\w-]+)="([^"]*)"\]$/.exec(selector);
  if (attr) {
    return (
      el.dataset[camel(attr[2])] === attr[3] &&
      attr[1]
        .split('.')
        .filter(Boolean)
        .every((cls) => el.classList.contains(cls))
    );
  }
  return selector
    .split('.')
    .filter(Boolean)
    .every((cls) => el.classList.contains(cls));
}

function createDocument() {
  const byId = new Map();
  function* walk(elements) {
    for (const el of elements) {
      yield el;
      yield* walk(el.children);
    }
  }
  return {
    createElement: (tag) => new FakeElement(tag),
    getElementById(id) {
      if (!byId.has(id)) byId.set(id, new FakeElement('div', id));
      return byId.get(id);
    },
    querySelectorAll: (selector) => [...walk(byId.values())].filter((el) => matches(el, selector)),
    querySelector: (selector) =>
      [...walk(byId.values())].find((el) => matches(el, selector)) || null,
  };
}

// Requests stay pending until resolved, unless `http.reply(url)` answers them.
function createHttp() {
  const http = {
    requests: [],
    reply: null,
    get(url, options) {
      return new Promise((resolve, reject) => {
        const request = {
          url,
          options,
          path: new URL(url).pathname,
          params: new URL(url).searchParams,
          resolve: (data) => resolve({ status: 200, data }),
          reject,
        };
        http.requests.push(request);
        if (http.reply) {
          try {
            request.resolve(http.reply(request));
          } catch (error) {
            reject(error);
          }
        }
      });
    },
  };
  return http;
}

function createClient({ bridge = true } = {}) {
  const document = createDocument();
  const posted = [];
  const opened = [];
  const scrolls = [];
  const timers = [];
  const window = {
    scrollTo: (options) => scrolls.push(options),
    open: (url, target) => opened.push({ url, target }),
  };
  const globals = {
    window,
    document,
    URLSearchParams,
    setTimeout: (fn, ms) => {
      const timer = { fn, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimeout: (timer) => {
      if (timer) timer.cleared = true;
    },
  };
  if (bridge) {
    globals.iina = { postMessage: (name, data) => posted.push({ name, data: plain(data) }) };
  }
  const context = vm.createContext(globals);
  runScript('src/ui/sidebar/lib/auth-server-methods.js', context);
  runScript('src/ui/sidebar/lib/media-methods.js', context);
  const authMethods = context.window.createSidebarAuthServerMethods(() => {}, sidebarT);
  const mediaMethods = context.window.createSidebarMediaMethods(() => {}, sidebarT);

  const http = createHttp();
  const client = {
    ...mediaMethods,
    escapeHtml: authMethods.escapeHtml,
    currentServer: { url: SERVER, accessToken: TOKEN },
    currentUser: { Id: 'user-1', Name: 'Ann' },
    buildAuthorizationHeader: (token) => `MediaBrowser Token="${token}"`,
    getHttpClient: () => http,
  };

  for (const section of ['movies', 'series', 'music']) {
    document.getElementById(`${section}SortSelect`).value = 'SortName,Ascending';
    document.getElementById(`${section}GenreSelect`).value = 'all';
  }
  document.getElementById('moviesFilterSelect').value = 'all';
  document.getElementById('seriesFilterSelect').value = 'all';
  document.getElementById('musicViewSelect').value = 'albums';

  return { client, document, http, posted, opened, scrolls, timers };
}

// Values built inside the vm context have that context's prototypes.
const plain = (value) => JSON.parse(JSON.stringify(value));
const flush = () => new Promise((resolve) => setImmediate(resolve));
const byPath = (routes) => (request) => {
  const reply = routes[request.path];
  if (reply === undefined) throw new Error(`unexpected request ${request.url}`);
  if (reply instanceof Error) throw reply;
  return typeof reply === 'function' ? reply(request) : reply;
};
const button = (el, selector, action) =>
  el.querySelectorAll(selector).find((b) => b.dataset.action === action);
const streamUrl = (route, id) => `${SERVER}/${route}/${id}/stream?static=true&ApiKey=${TOKEN}`;

test('movies are requested with the chosen sort, filter and genre and rendered', async () => {
  const { client, document, http } = createClient();
  document.getElementById('moviesSortSelect').value = 'PremiereDate,Descending';
  document.getElementById('moviesFilterSelect').value = 'favorites';
  document.getElementById('moviesGenreSelect').value = 'Comedy';
  http.reply = () => ({
    Items: [
      {
        Id: 'm1',
        Name: 'Quiet Harbor',
        Type: 'Movie',
        ProductionYear: 1995,
        RunTimeTicks: 170 * 600000000,
        ImageTags: { Primary: 'p' },
      },
    ],
  });

  await client.loadMovies();

  const [request] = http.requests;
  assert.equal(request.path, '/Items');
  assert.equal(request.params.get('userId'), 'user-1');
  assert.equal(request.params.get('IncludeItemTypes'), 'Movie');
  assert.equal(request.params.get('SortBy'), 'PremiereDate');
  assert.equal(request.params.get('SortOrder'), 'Descending');
  assert.equal(request.params.get('Filters'), 'IsFavorite');
  assert.equal(request.params.get('Genres'), 'Comedy');
  assert.equal(request.params.has('IsPlayed'), false);
  assert.equal(request.options.headers.Authorization, `MediaBrowser Token="${TOKEN}"`);

  const list = document.getElementById('moviesList');
  assert.equal(list.children.length, 1);
  const [item] = list.children;
  assert.equal(item.dataset.itemId, 'm1');
  assert.match(item.innerHTML, /Quiet Harbor \(1995\)/);
  assert.match(item.innerHTML, /2h 50m/);
  assert.ok(
    item.innerHTML.includes(`src="${SERVER}/Items/m1/Images/Primary?maxWidth=160&amp;quality=90"`)
  );
});

test('series filtered to unwatched ask for unplayed items and report an empty result', async () => {
  const { client, document, http } = createClient();
  document.getElementById('seriesFilterSelect').value = 'unwatched';
  http.reply = () => ({ Items: [] });

  await client.loadSeries();

  const [request] = http.requests;
  assert.equal(request.params.get('IncludeItemTypes'), 'Series');
  assert.equal(request.params.get('IsPlayed'), 'false');
  assert.equal(request.params.has('Genres'), false);
  assert.equal(request.params.has('Filters'), false);
  assert.match(document.getElementById('seriesList').innerHTML, /No series found/);
});

test('failed movie and series requests show an error in their lists', async () => {
  const { client, document, http } = createClient();
  http.reply = () => {
    throw new Error('offline');
  };

  await client.loadMovies();
  await client.loadSeries();

  assert.match(document.getElementById('moviesList').innerHTML, /Failed to load movies/);
  assert.match(document.getElementById('seriesList').innerHTML, /Failed to load series/);
});

test('a newer movies request wins over a slower earlier one', async () => {
  const { client, document, http } = createClient();

  const first = client.loadMovies();
  const second = client.loadMovies();
  http.requests[1].resolve({ Items: [{ Id: 'new', Name: 'New', Type: 'Movie' }] });
  await second;
  http.requests[0].resolve({ Items: [{ Id: 'old', Name: 'Old', Type: 'Movie' }] });
  await first;

  const ids = document.getElementById('moviesList').children.map((el) => el.dataset.itemId);
  assert.deepEqual(ids, ['new']);

  // A late failure of an outdated request does not replace fresh results either.
  const stale = client.loadSeries();
  const fresh = client.loadSeries();
  http.requests[3].resolve({ Items: [{ Id: 's', Name: 'Show', Type: 'Series' }] });
  await fresh;
  http.requests[2].reject(new Error('timeout'));
  await stale;
  assert.equal(document.getElementById('seriesList').children.length, 1);
});

test('replies still in flight when the media content is cleared are not rendered', async () => {
  const { client, document, http, posted } = createClient();

  const movies = client.loadMovies();
  const genres = client.loadGenres();
  const musicGenres = client.loadMusicGenres();
  const searchItem = client.selectSearchItem({ ItemId: 'h1', Type: 'Movie', Name: 'Star Drift' });

  // Signing out or switching server clears the content while those are pending.
  client.clearAllMediaContent();
  document.getElementById('moviesGenreSelect').innerHTML = 'cleared';
  document.getElementById('musicGenreSelect').innerHTML = 'cleared';

  const [moviesRequest, genresRequest, musicGenresRequest, itemRequest] = http.requests;
  moviesRequest.resolve({ Items: [{ Id: 'old', Name: 'Old', Type: 'Movie' }] });
  genresRequest.resolve({ Items: [{ Name: 'Old genre' }] });
  musicGenresRequest.resolve({ Items: [{ Name: 'Old music genre' }] });
  itemRequest.resolve({ Id: 'h1', Type: 'Movie', Name: 'Star Drift' });
  await Promise.all([movies, genres, musicGenres, searchItem]);

  assert.equal(document.getElementById('moviesList').children.length, 0);
  assert.equal(document.getElementById('moviesGenreSelect').innerHTML, 'cleared');
  assert.equal(document.getElementById('musicGenreSelect').innerHTML, 'cleared');
  assert.deepEqual(posted, [], 'a result chosen before signing out does not start playing');
});

test('a failed search result request after the content is cleared reports nothing', async () => {
  const { client, document, http } = createClient();

  const searchItem = client.selectSearchItem({ ItemId: 'h1', Type: 'Movie', Name: 'Star Drift' });
  client.clearAllMediaContent();
  http.requests[0].reject(new Error('offline'));
  await searchItem;

  assert.equal(document.getElementById('searchResults').innerHTML, '');
});

test('a newer genre request wins over a slower earlier one', async () => {
  const { client, document, http } = createClient();

  const first = client.loadGenres();
  const second = client.loadGenres();
  http.requests[1].resolve({ Items: [{ Name: 'New' }] });
  await second;
  http.requests[0].resolve({ Items: [{ Name: 'Old' }] });
  await first;

  const options = document.getElementById('moviesGenreSelect').innerHTML;
  assert.ok(options.includes('New'));
  assert.ok(!options.includes('Old'));
});

test('a server switch drops replies still in flight but loads the new genres', async () => {
  const { client, document, http } = createClient();

  const movies = client.loadMovies();
  // A login or server switch succeeds while the movies are still loading.
  client.showMainContent();
  const [moviesRequest, genresRequest, musicGenresRequest] = http.requests;
  genresRequest.resolve({ Items: [{ Name: 'New server genre' }] });
  musicGenresRequest.resolve({ Items: [] });
  moviesRequest.resolve({ Items: [{ Id: 'old', Name: 'Old server movie', Type: 'Movie' }] });
  await movies;
  await flush();

  assert.equal(document.getElementById('moviesList').children.length, 0);
  assert.ok(document.getElementById('moviesGenreSelect').innerHTML.includes('New server genre'));
});

test('choosing a list item cancels a search result still being looked up', async () => {
  const { client, posted, http } = createClient();

  const searchItem = client.selectSearchItem({ ItemId: 'h1', Type: 'Movie', Name: 'Star Drift' });
  client.selectMediaItem({ Id: 'm2', Type: 'Movie', Name: 'Paper Kite' });
  http.requests[0].resolve({ Id: 'h1', Type: 'Movie', Name: 'Star Drift' });
  await searchItem;

  assert.deepEqual(posted, [
    { name: 'play-media', data: { streamUrl: streamUrl('Videos', 'm2'), title: 'Paper Kite' } },
  ]);
});

test('nothing is requested while signed out', async () => {
  const { client, document, http } = createClient();
  client.currentUser = null;

  await client.loadMovies();
  await client.loadSeries();
  await client.loadRecentItems();
  await client.loadHomeTab();
  await client.loadMusic();
  await client.loadGenres();
  await client.loadMusicGenres();
  await client.showArtistAlbums({ Id: 'ar1' });
  await client.search('alien');

  assert.equal(http.requests.length, 0);
  assert.match(document.getElementById('searchResults').innerHTML, /Enter a search term above/);
});

test('server-provided names are escaped when media items are rendered', () => {
  const { client, document } = createClient();
  const list = document.getElementById('recentList');

  client.renderMediaList(
    [
      {
        Id: 'e1',
        Type: 'Episode',
        Name: '<img src=x onerror=alert(1)>',
        SeriesName: '"><script>alert(2)</script>',
        ParentIndexNumber: 1,
        IndexNumber: 2,
      },
    ],
    list
  );

  const html = list.children[0].innerHTML;
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(html.includes('&quot;&gt;&lt;script&gt;alert(2)&lt;/script&gt; - S1E2'));
});

test('media items describe each type and label the primary action', () => {
  const { client, document } = createClient();
  const list = document.getElementById('nextUpList');

  client.renderMediaList(
    [
      { Id: 'sp', Type: 'Episode', SeriesName: 'Show', ParentIndexNumber: 0, IndexNumber: 0 },
      { Id: 'unk', Type: 'Episode', SeriesName: 'Show' },
      { Id: 's1', Type: 'Series', Name: 'Show' },
      { Id: 'al', Type: 'MusicAlbum', Name: 'Tidewater', AlbumArtist: 'Ida' },
      {
        Id: 'au',
        Type: 'Audio',
        Name: 'Creek Song',
        Artists: ['Ida', 'Guest'],
        Album: 'Tidewater',
      },
    ],
    list
  );

  const [special, unknown, series, album, audio] = list.children.map((el) => el.innerHTML);
  assert.match(special, /Show - S0E0/, 'season and episode zero are real numbers');
  assert.match(special, /Unknown Title/);
  assert.match(unknown, /Show - S\?E\?/);
  assert.match(series, /TV Series/);
  assert.match(series, /Browse Episodes/);
  assert.match(album, /media-subtitle">Ida</);
  assert.match(album, /View Tracks/);
  assert.match(audio, /Ida, Guest — Tidewater/);
  assert.match(audio, /Play/);

  client.renderMediaList([], list);
  assert.match(list.innerHTML, /No items found/);
});

test('clicking a media item plays its direct stream and marks it selected', () => {
  const { client, document, posted } = createClient();
  const list = document.getElementById('moviesList');
  client.renderMediaList(
    [
      { Id: 'm1', Type: 'Movie', Name: 'Quiet Harbor' },
      { Id: 'm2', Type: 'Movie', Name: 'Paper Kite' },
    ],
    list
  );
  const [first, second] = list.children;

  first.click();
  second.click();

  assert.equal(first.classList.contains('selected'), false);
  assert.equal(second.classList.contains('selected'), true);
  assert.equal(client.selectedItem.Id, 'm2');
  assert.deepEqual(posted, [
    { name: 'play-media', data: { streamUrl: streamUrl('Videos', 'm1'), title: 'Quiet Harbor' } },
    { name: 'play-media', data: { streamUrl: streamUrl('Videos', 'm2'), title: 'Paper Kite' } },
  ]);
});

test('media item buttons play or open the Jellyfin page without bubbling to the row', () => {
  const { client, posted } = createClient();
  const item = client.createMediaItemElement({ Id: 'm1', Type: 'Movie', Name: 'Quiet Harbor' });

  const playEvent = button(item, '.media-action-btn', 'select').click();
  const openEvent = button(item, '.media-action-btn', 'open-jellyfin').click();

  assert.equal(playEvent.stopped, true);
  assert.equal(openEvent.stopped, true);
  assert.deepEqual(posted, [
    { name: 'play-media', data: { streamUrl: streamUrl('Videos', 'm1'), title: 'Quiet Harbor' } },
    {
      name: 'open-external-url',
      data: { url: `${SERVER}/web/index.html#!/details?id=m1`, title: 'Quiet Harbor - Jellyfin' },
    },
  ]);
});

// Jellyfin serves images without authentication, so their URLs never carry
// the access token (it would end up in the webview's cache and logs).
test('thumbnails fall back from episode to series, thumb to primary to backdrop', () => {
  const { client } = createClient();
  const img = (id, kind, width = 160) =>
    `${SERVER}/Items/${id}/Images/${kind}?maxWidth=${width}&quality=90`;

  assert.equal(
    client.getThumbnailUrl({ Id: 'e', Type: 'Episode', ImageTags: { Primary: 'p' } }),
    img('e', 'Primary')
  );
  assert.equal(
    client.getThumbnailUrl({ Id: 'e', Type: 'Episode', SeriesId: 's' }),
    img('s', 'Thumb')
  );
  assert.equal(
    client.getThumbnailUrl({ Id: 'm', ImageTags: { Thumb: 't', Primary: 'p' } }),
    img('m', 'Thumb')
  );
  assert.equal(
    client.getThumbnailUrl({ Id: 'm', ImageTags: { Primary: 'p' } }, 80),
    img('m', 'Primary', 80)
  );
  assert.equal(
    client.getThumbnailUrl({ Id: 'm', BackdropImageTags: ['b'] }),
    img('m', 'Backdrop', 320)
  );
  assert.equal(client.getThumbnailUrl({ Id: 'm', BackdropImageTags: [] }), null);

  assert.equal(client.getMusicThumbnailUrl({ Id: 't', AlbumId: 'a' }), img('a', 'Primary', 96));
  assert.equal(
    client.getMusicThumbnailUrl({ Id: 'ar', BackdropImageTags: ['b'] }),
    img('ar', 'Backdrop', 192)
  );
  assert.equal(client.getMusicThumbnailUrl({ Id: 'x' }), null);

  client.currentServer = null;
  assert.equal(client.getThumbnailUrl({ Id: 'm', ImageTags: { Primary: 'p' } }), null);
  assert.equal(client.getMusicThumbnailUrl({ Id: 'm', ImageTags: { Primary: 'p' } }), null);
});

test('runtimes are shown in hours and minutes', () => {
  const { client } = createClient();
  const minutes = (n) => n * 600000000;

  assert.equal(client.formatRuntime(0), '');
  assert.equal(client.formatRuntime(undefined), '');
  assert.equal(client.formatRuntime(minutes(45)), '45m');
  assert.equal(client.formatRuntime(minutes(60)), '1h 0m');
  assert.equal(client.formatRuntime(minutes(61)), '1h 1m');
  // Under a minute: seconds, not "0m"
  assert.equal(client.formatRuntime(45 * 10000000), '45s');
  assert.equal(client.formatRuntime(59.9 * 10000000), '59s');
  assert.equal(client.formatRuntime(1000), '1s');
});

test('an episode is sent to the player with its series, season and episode in the title', () => {
  const { client, posted } = createClient();

  client.playMedia({
    Id: 'e1',
    Type: 'Episode',
    Name: 'Pilot',
    SeriesName: 'Show',
    ParentIndexNumber: 1,
    IndexNumber: 2,
  });
  client.playMedia({ Id: 'm1', Type: 'Movie', Name: 'Quiet Harbor', ProductionYear: 1995 });
  client.playMedia({ Id: 'e2', Type: 'Episode', Name: 'Extra', SeriesName: 'Show' });

  assert.deepEqual(
    posted.map((message) => message.data.title),
    ['Show S01E02 - Pilot', 'Quiet Harbor (1995)', 'Show - Extra']
  );
});

test('the access token is encoded in stream URLs', () => {
  const { client } = createClient();
  client.currentServer = { url: SERVER, accessToken: 'a&b+c' };

  const url = new URL(client.buildStreamUrl({ Id: 'm1', Type: 'Movie' }));

  assert.equal(url.searchParams.get('ApiKey'), 'a&b+c');
});

test('Open in Jellyfin uses the route of the server version, with the server id', () => {
  const { client, posted } = createClient();
  const item = { Id: 'm1', Name: 'Quiet Harbor' };

  client.currentServer = { url: SERVER, version: '10.10.7', jellyfinServerId: 'abc' };
  client.openInJellyfin(item);
  client.currentServer = { url: SERVER, version: '10.8.13', jellyfinServerId: 'abc' };
  client.openInJellyfin(item);

  assert.deepEqual(
    posted.map((message) => message.data.url),
    [
      `${SERVER}/web/index.html#/details?id=m1&serverId=abc`,
      `${SERVER}/web/index.html#!/details?id=m1&serverId=abc`,
    ]
  );
});

test('a long list is paged with a Load more button that appends the next page', async () => {
  const { client, document, http } = createClient();
  const movie = (n) => ({ Id: `m${n}`, Name: `Movie ${n}`, Type: 'Movie' });
  http.reply = (request) => {
    const start = Number(request.params.get('StartIndex'));
    const items = start === 0 ? [movie(1), movie(2)] : [movie(3)];
    return { Items: items, TotalRecordCount: 3 };
  };

  await client.loadMovies();

  const list = document.getElementById('moviesList');
  assert.equal(http.requests[0].params.get('Limit'), '50');
  assert.equal(list.children.length, 3);
  const more = list.children.at(-1);
  assert.equal(more.textContent, 'Load more (2 of 3)');

  more.click();
  await flush();

  assert.equal(http.requests[1].params.get('StartIndex'), '2');
  assert.deepEqual(
    list.children.map((el) => el.dataset.itemId),
    ['m1', 'm2', 'm3']
  );
});

test('a page still loading when the filter changes is dropped', async () => {
  const { client, document, http } = createClient();
  const movie = (n) => ({ Id: `m${n}`, Name: `Movie ${n}`, Type: 'Movie' });
  http.reply = () => ({ Items: [movie(1)], TotalRecordCount: 5 });
  await client.loadMovies();
  const list = document.getElementById('moviesList');

  http.reply = null;
  list.children.at(-1).click();
  // The filter changes before the second page arrives.
  const reload = client.loadMovies();
  http.requests[2].resolve({ Items: [movie(9)], TotalRecordCount: 1 });
  await reload;
  http.requests[1].resolve({ Items: [movie(2)], TotalRecordCount: 5 });
  await flush();

  assert.deepEqual(
    list.children.map((el) => el.dataset.itemId),
    ['m9']
  );
});

test('the home tab loads continue watching, next up and recent items', async () => {
  const { client, document, http, scrolls } = createClient();
  http.reply = byPath({
    '/UserItems/Resume': { Items: [{ Id: 'r1', Type: 'Movie', Name: 'Resume me' }] },
    '/Shows/NextUp': { Items: [] },
    '/Items/Latest': [{ Id: 'l1', Type: 'Series', Name: 'Latest' }],
  });

  await client.loadHomeTab();

  assert.equal(
    http.requests.find((r) => r.path === '/Shows/NextUp').params.get('UserId'),
    'user-1'
  );
  assert.equal(
    http.requests.find((r) => r.path === '/UserItems/Resume').params.get('MediaTypes'),
    'Video'
  );
  assert.equal(document.getElementById('continueWatchingList').children[0].dataset.itemId, 'r1');
  assert.match(document.getElementById('nextUpList').innerHTML, /No upcoming episodes/);
  assert.equal(document.getElementById('recentList').children[0].dataset.itemId, 'l1');
  assert.deepEqual(plain(scrolls), [{ top: 0, behavior: 'instant' }]);
});

test('recent items do not ask for series, so a new series is listed once', async () => {
  const { client, http } = createClient();
  http.reply = byPath({ '/Items/Latest': [] });

  await client.loadRecentItems();

  assert.equal(
    http.requests.find((r) => r.path === '/Items/Latest').params.get('includeItemTypes'),
    'Movie,Episode'
  );
});

test('home rows show an empty state or an error when there is nothing to list', async () => {
  const { client, document, http } = createClient();
  http.reply = byPath({
    '/UserItems/Resume': { Items: [] },
    '/Shows/NextUp': new Error('boom'),
    '/Items/Latest': { Items: [] },
  });

  await client.loadHomeTab();

  assert.match(document.getElementById('continueWatchingList').innerHTML, /Nothing to resume/);
  assert.match(document.getElementById('nextUpList').innerHTML, /Failed to load/);
  assert.match(document.getElementById('recentList').innerHTML, /No recent items found/);

  http.reply = byPath({ '/Items/Latest': new Error('boom'), '/UserItems/Resume': new Error('x') });
  await client.loadRecentItems();
  await client.loadContinueWatching();
  assert.match(document.getElementById('recentList').innerHTML, /Failed to load recent items/);
  assert.match(document.getElementById('continueWatchingList').innerHTML, /Failed to load/);
});

// The Home tab button, marked active, as index.html starts.
function showHomeTab(document, tab = 'home') {
  const tabButton = document.getElementById('homeTabButton');
  tabButton.classList.add('tab-button', 'active');
  tabButton.dataset.tab = tab;
}

test('a refresh on the Home tab quietly reloads continue watching and next up', async () => {
  const { client, document, http, scrolls } = createClient();
  showHomeTab(document);
  const resume = document.getElementById('continueWatchingList');
  const nextUp = document.getElementById('nextUpList');
  resume.innerHTML = '<div>old resume row</div>';
  nextUp.innerHTML = '<div>old next up row</div>';

  const refreshed = client.refreshVisibleContent();
  // No loading state while the requests are out.
  assert.equal(resume.innerHTML, '<div>old resume row</div>');
  assert.equal(nextUp.innerHTML, '<div>old next up row</div>');
  assert.deepEqual(http.requests.map((r) => r.path).sort(), ['/Shows/NextUp', '/UserItems/Resume']);

  http.requests
    .find((r) => r.path === '/UserItems/Resume')
    .resolve({
      Items: [{ Id: 'r2', Type: 'Movie', Name: 'New' }],
    });
  http.requests.find((r) => r.path === '/Shows/NextUp').reject(new Error('offline'));
  await refreshed;

  assert.equal(resume.children[0].dataset.itemId, 'r2');
  // A failed quiet refresh keeps the row it had.
  assert.equal(nextUp.innerHTML, '<div>old next up row</div>');
  assert.deepEqual(scrolls, []);
});

test('a quiet refresh renders only once a held mouse button is released', async () => {
  const { client, document, http } = createClient();
  showHomeTab(document);
  const waiting = [];
  const release = () => waiting.splice(0).forEach((resolve) => resolve());
  client.whenPointerReleased = () => new Promise((resolve) => waiting.push(resolve));
  const resume = document.getElementById('continueWatchingList');
  resume.innerHTML = '<div>old resume row</div>';
  http.reply = byPath({
    '/UserItems/Resume': { Items: [{ Id: 'r2', Type: 'Movie', Name: 'New' }] },
    '/Shows/NextUp': { Items: [] },
  });

  const refreshed = client.refreshVisibleContent();
  await flush();
  assert.equal(resume.innerHTML, '<div>old resume row</div>', 'the row under the pointer stays');

  release();
  await refreshed;
  assert.equal(resume.children[0].dataset.itemId, 'r2');
});

test('a refresh leaves a Home row that is still loading to its own request', async () => {
  const { client, document, http } = createClient();
  showHomeTab(document);
  const resume = document.getElementById('continueWatchingList');

  const loading = client.loadContinueWatching();
  assert.match(resume.innerHTML, /class="loading"/);
  const refreshed = client.refreshVisibleContent();
  // Only Next Up, which was not loading, is asked again.
  assert.deepEqual(http.requests.map((r) => r.path).sort(), ['/Shows/NextUp', '/UserItems/Resume']);

  // Had the quiet reload taken over and failed, the loading state would stay.
  http.requests.find((r) => r.path === '/UserItems/Resume').reject(new Error('offline'));
  http.requests.find((r) => r.path === '/Shows/NextUp').resolve({ Items: [] });
  await Promise.all([loading, refreshed]);
  assert.match(resume.innerHTML, /Failed to load/);
});

test('a refresh reloads nothing on other tabs or while signed out', async () => {
  const { client, document, http } = createClient();
  showHomeTab(document, 'movies');
  await client.refreshVisibleContent();
  assert.equal(http.requests.length, 0);

  showHomeTab(document);
  client.currentUser = null;
  await client.refreshVisibleContent();
  assert.equal(http.requests.length, 0);
});

test('a refresh with a series open reloads its season and keeps the selected episode', async () => {
  const { client, document, http } = createClient();
  showHomeTab(document);
  client.selectedItem = { Id: 's1', Type: 'Series' };
  document.getElementById('episodeSection').style.display = 'block';
  document.getElementById('seasonSelect').value = 'x1';
  const episodes = (played) => ({
    Items: [
      { Id: 'e1', IndexNumber: 1, MediaSources: [{}], UserData: { Played: played } },
      { Id: 'e2', IndexNumber: 2, MediaSources: [{}], UserData: { Played: false } },
    ],
  });
  http.reply = () => episodes(false);
  await client.loadEpisodes('x1');
  document.getElementById('episodeList').children[1].click();
  http.requests.length = 0;

  const list = document.getElementById('episodeList');
  http.reply = null;
  const refreshed = client.refreshVisibleContent();
  assert.equal(list.children.length, 2, 'the list stays while reloading');
  assert.deepEqual(
    http.requests.map((r) => [r.path, r.params.get('seasonId')]),
    [['/Shows/s1/Episodes', 'x1']]
  );
  http.requests[0].resolve(episodes(true));
  await refreshed;

  const [first, second] = list.children;
  assert.match(first.innerHTML, /data-toggle="played" aria-pressed="true"/);
  assert.equal(second.classList.contains('selected'), true);
  assert.equal(client.selectedEpisode.Id, 'e2');
  assert.equal(document.getElementById('playEpisodeBtn').disabled, false);

  // A failed quiet reload keeps the list; a selected episode that is gone
  // is no longer playable from the picker.
  http.reply = () => {
    throw new Error('offline');
  };
  await client.refreshVisibleContent();
  assert.equal(list.children.length, 2);

  http.reply = () => ({ Items: [{ Id: 'e1', IndexNumber: 1, MediaSources: [{}] }] });
  await client.refreshVisibleContent();
  assert.equal(client.selectedEpisode, null);
  assert.equal(document.getElementById('playEpisodeBtn').disabled, true);
});

test('a refresh with a series open but no season chosen reloads nothing', async () => {
  const { client, document, http } = createClient();
  showHomeTab(document);
  document.getElementById('episodeSection').style.display = 'block';
  document.getElementById('seasonSelect').value = '';

  await client.refreshVisibleContent();

  assert.equal(http.requests.length, 0);
});

test('a quiet episode reload keeps the episode picked while it was loading', async () => {
  const { client, document, http } = createClient();
  showHomeTab(document);
  client.selectedItem = { Id: 's1', Type: 'Series' };
  document.getElementById('episodeSection').style.display = 'block';
  document.getElementById('seasonSelect').value = 'x1';
  const episodes = {
    Items: [
      { Id: 'e1', IndexNumber: 1, MediaSources: [{}] },
      { Id: 'e2', IndexNumber: 2, MediaSources: [{}] },
    ],
  };
  http.reply = () => episodes;
  await client.loadEpisodes('x1');
  const list = document.getElementById('episodeList');
  list.children[0].click();
  http.reply = null;
  http.requests.length = 0;

  const refreshed = client.refreshVisibleContent();
  // The click that focused the window picks another episode.
  list.children[1].click();
  http.requests[0].resolve(episodes);
  await refreshed;

  assert.equal(client.selectedEpisode.Id, 'e2');
  assert.equal(list.children[1].classList.contains('selected'), true);
  assert.equal(list.children[0].classList.contains('selected'), false);
});

test('a quiet reload superseded while a mouse button is held renders nothing', async () => {
  const { client, document, http } = createClient();
  showHomeTab(document);
  const waiting = [];
  client.whenPointerReleased = () => new Promise((resolve) => waiting.push(resolve));
  const nextUp = document.getElementById('nextUpList');
  nextUp.innerHTML = '<div>old next up row</div>';
  http.reply = byPath({
    '/UserItems/Resume': { Items: [] },
    '/Shows/NextUp': { Items: [{ Id: 'stale', Type: 'Episode', Name: 'Stale' }] },
  });

  const refreshed = client.refreshVisibleContent();
  await flush();
  // A normal load (signing in again, a tab click) takes over meanwhile.
  http.reply = byPath({
    '/Shows/NextUp': { Items: [{ Id: 'fresh', Type: 'Episode', Name: 'Fresh' }] },
  });
  await client.loadNextUp();
  waiting.splice(0).forEach((resolve) => resolve());
  await refreshed;

  assert.deepEqual(
    nextUp.children.map((row) => row.dataset.itemId),
    ['fresh']
  );
});

test('genre options are escaped and shared by the movie and series filters', async () => {
  const { client, document, http } = createClient();
  http.reply = () => ({ Items: [{ Name: 'Action' }, { Name: 'Rock & "Roll" <x>' }] });

  await client.loadGenres();

  assert.equal(http.requests[0].path, '/Genres');
  assert.equal(http.requests[0].params.get('IncludeItemTypes'), 'Movie,Series');
  const movies = document.getElementById('moviesGenreSelect').innerHTML;
  assert.equal(document.getElementById('seriesGenreSelect').innerHTML, movies);
  assert.ok(movies.startsWith('<option value="all" selected>All Genres</option>'));
  assert.ok(movies.includes('<option value="Action">Action</option>'));
  assert.ok(
    movies.includes(
      '<option value="Rock &amp; &quot;Roll&quot; &lt;x&gt;">Rock &amp; &quot;Roll&quot; &lt;x&gt;</option>'
    )
  );
});

test('music genres fill the music filter, and a failure leaves it unchanged', async () => {
  const { client, document, http } = createClient();
  http.reply = () => ({ Items: [{ Name: 'Jazz' }] });

  await client.loadMusicGenres();

  assert.equal(http.requests[0].path, '/MusicGenres');
  const select = document.getElementById('musicGenreSelect');
  assert.ok(select.innerHTML.includes('<option value="Jazz">Jazz</option>'));

  const before = select.innerHTML;
  http.reply = () => {
    throw new Error('offline');
  };
  await client.loadMusicGenres();
  await client.loadGenres();
  assert.equal(select.innerHTML, before);
});

function addSearchChip(document, type, active) {
  const chip = document.createElement('button');
  chip.className = active ? 'search-type-chip active' : 'search-type-chip';
  chip.dataset.type = type;
  document.getElementById('searchTypeFilters').appendChild(chip);
}

test('search asks for the selected media types and renders the hints', async () => {
  const { client, document, http } = createClient();
  addSearchChip(document, 'Movie', true);
  addSearchChip(document, 'Series', false);
  addSearchChip(document, 'Audio', true);
  http.reply = () => ({
    SearchHints: [
      {
        ItemId: 'h1',
        Type: 'Movie',
        Name: 'Star Drift <3',
        ProductionYear: 1979,
        ThumbImageTag: 't',
        ThumbImageItemId: 'h1-thumb',
      },
      { ItemId: 'h2', Type: 'Series', Name: 'Star Drifters', PrimaryImageTag: 'p' },
      { ItemId: 'h3', Type: 'MusicAlbum', BackdropImageTag: 'b', BackdropImageItemId: 'h3-bd' },
    ],
  });

  await client.search('alien');

  const [request] = http.requests;
  assert.equal(request.path, '/Search/Hints');
  assert.equal(request.params.get('searchTerm'), 'alien');
  assert.equal(request.params.get('includeItemTypes'), 'Movie,Audio');

  const [movie, series, album] = document.getElementById('searchResults').children;
  assert.equal(movie.dataset.itemId, 'h1');
  assert.ok(movie.innerHTML.includes('Star Drift &lt;3 (1979)'));
  assert.ok(movie.innerHTML.includes(`${SERVER}/Items/h1-thumb/Images/Thumb?maxWidth=160`));
  assert.ok(series.innerHTML.includes(`${SERVER}/Items/h2/Images/Primary?maxWidth=160`));
  assert.match(series.innerHTML, /Browse Episodes/);
  assert.ok(album.innerHTML.includes(`${SERVER}/Items/h3-bd/Images/Backdrop?maxWidth=320`));
  assert.match(album.innerHTML, /Unknown Title/);
  assert.match(album.innerHTML, /View Tracks/);
});

test('search without a term or a media type does not hit the server', async () => {
  const { client, document, http } = createClient();
  addSearchChip(document, 'Movie', false);

  await client.search('   ');
  assert.match(document.getElementById('searchResults').innerHTML, /Enter a search term above/);

  await client.search('alien');
  assert.match(
    document.getElementById('searchResults').innerHTML,
    /Select at least one media type to search/
  );
  assert.equal(http.requests.length, 0);
});

test('a search with no hints or a failed request says so', async () => {
  const { client, document, http } = createClient();
  addSearchChip(document, 'Movie', true);
  const results = document.getElementById('searchResults');

  http.reply = () => ({});
  await client.search('x');
  assert.match(results.innerHTML, /No results found/);

  http.reply = () => ({ SearchHints: [] });
  await client.search('x');
  assert.match(results.innerHTML, /No results found/);

  http.reply = () => {
    throw new Error('offline');
  };
  await client.search('x');
  assert.match(results.innerHTML, /Search failed/);
});

test('typing quickly searches only for the last term', async () => {
  const { client, document, http, timers } = createClient();
  addSearchChip(document, 'Movie', true);
  http.reply = () => ({ SearchHints: [] });

  client.debounceSearch('a');
  client.debounceSearch('al');
  client.debounceSearch('ali');

  assert.deepEqual(
    timers.map((timer) => timer.cleared),
    [true, true, false]
  );
  assert.equal(timers[2].ms, 500);
  timers.filter((timer) => !timer.cleared).forEach((timer) => timer.fn());
  await flush();

  assert.deepEqual(
    http.requests.map((request) => request.params.get('searchTerm')),
    ['ali']
  );
});

test('clearing the search box drops the reply of a search still in flight', async () => {
  const { client, document, http } = createClient();
  addSearchChip(document, 'Movie', true);
  const results = document.getElementById('searchResults');

  const pending = client.search('alien');
  await client.search('');
  http.requests[0].resolve({ SearchHints: [{ ItemId: 'h1', Type: 'Movie', Name: 'Star Drift' }] });
  await pending;

  assert.match(results.innerHTML, /Enter a search term above/);
  assert.equal(results.children.length, 0);
});

test('deselecting every media type drops the reply of a search still in flight', async () => {
  const { client, document, http } = createClient();
  addSearchChip(document, 'Movie', true);
  const results = document.getElementById('searchResults');

  const pending = client.search('alien');
  document.querySelector('.search-type-chip').classList.remove('active');
  await client.search('alien');
  http.requests[0].resolve({ SearchHints: [{ ItemId: 'h1', Type: 'Movie', Name: 'Star Drift' }] });
  await pending;

  assert.match(results.innerHTML, /Select at least one media type to search/);
  assert.equal(results.children.length, 0);
});

test('choosing a search result loads the full item before playing it', async () => {
  const { client, http, posted } = createClient();
  http.reply = byPath({ '/Items/h1': { Id: 'h1', Type: 'Movie', Name: 'Star Drift' } });
  const hint = { ItemId: 'h1', Type: 'Movie', Name: 'Star Drift' };
  const item = client.createSearchItemElement(hint);

  const event = button(item, '.search-action-btn', 'select').click();
  await flush();

  assert.equal(event.stopped, true);
  assert.equal(http.requests[0].params.get('userId'), 'user-1');
  assert.deepEqual(posted, [
    { name: 'play-media', data: { streamUrl: streamUrl('Videos', 'h1'), title: 'Star Drift' } },
  ]);

  item.click();
  await flush();
  assert.equal(posted.length, 2, 'clicking the row selects the result too');
});

test('opening a search result in Jellyfin posts its details page', () => {
  const { client, http, posted } = createClient();
  const item = client.createSearchItemElement({ ItemId: 'h1', Type: 'Movie', Name: 'Star Drift' });

  button(item, '.search-action-btn', 'open-jellyfin').click();

  assert.equal(http.requests.length, 0);
  assert.deepEqual(posted, [
    {
      name: 'open-external-url',
      data: { url: `${SERVER}/web/index.html#!/details?id=h1`, title: 'Star Drift - Jellyfin' },
    },
  ]);
});

test('a search result that fails to load reports the failure in the results', async () => {
  const { client, document, http, posted } = createClient();
  http.reply = () => {
    throw new Error('404');
  };

  await client.selectSearchItem({ ItemId: 'gone' });

  assert.match(document.getElementById('searchResults').innerHTML, /Failed to open item/);
  assert.equal(posted.length, 0);
});

test('audio is streamed from the audio route and untitled media gets a placeholder title', async () => {
  const { client, posted } = createClient();

  await client.playMedia({ Id: 'a1', Type: 'Audio' });

  assert.deepEqual(posted, [
    { name: 'play-media', data: { streamUrl: streamUrl('Audio', 'a1'), title: 'Unknown Title' } },
  ]);
});

test('without the plugin bridge media opens in a new window', async () => {
  const { client, opened } = createClient({ bridge: false });

  await client.playMedia({ Id: 'm1', Type: 'Movie', Name: 'Quiet Harbor' });

  assert.deepEqual(opened, [{ url: streamUrl('Videos', 'm1'), target: '_blank' }]);
});

test('media without an id or a server is not played', async () => {
  const { client, posted, opened } = createClient();

  await client.playMedia({ Type: 'Movie', Name: 'No id' });
  client.currentServer = null;
  await client.playMedia({ Id: 'm1', Type: 'Movie' });

  assert.equal(posted.length, 0);
  assert.equal(opened.length, 0);
  assert.equal(client.buildStreamUrl(null), null);
});

test('an item id is URL-encoded in its Jellyfin link and escaped in the selection lookup', () => {
  const { client, document, posted } = createClient();
  const selectors = [];
  const querySelector = document.querySelector;
  document.querySelector = (selector) => {
    selectors.push(selector);
    return querySelector(selector);
  };
  const item = { Id: 'a"b\\c&d', Type: 'Movie', Name: 'Odd' };

  client.openInJellyfin(item);
  client.selectMediaItem(item);

  assert.equal(posted[0].data.url, `${SERVER}/web/index.html#!/details?id=a%22b%5Cc%26d`);
  assert.ok(selectors.includes('.media-item[data-item-id="a\\"b\\\\c&d"]'), selectors.join(' | '));
});

test('opening in Jellyfin needs a server and an item', () => {
  const { client, posted } = createClient();

  client.openInJellyfin(null);
  client.currentServer = null;
  client.openInJellyfin({ Id: 'm1', Name: 'Quiet Harbor' });

  assert.equal(posted.length, 0);
});

test('selecting a series opens the episode picker with its seasons', async () => {
  const { client, document, http } = createClient();
  http.reply = () => ({
    Items: [
      { Id: 'x1', IndexNumber: 1, Name: 'Season One' },
      { Id: 'x0', IndexNumber: 0, Name: 'Specials' },
      { Id: 'extras', IndexNumber: null, Name: 'Extras' },
      { Id: 'nameless', IndexNumber: null },
    ],
  });

  client.selectMediaItem({ Id: 's1', Type: 'Series', Name: 'Show' });
  await flush();

  assert.equal(http.requests[0].path, '/Shows/s1/Seasons');
  assert.equal(document.getElementById('episodeSection').style.display, 'block');
  assert.equal(document.getElementById('mainContent').style.display, 'none');
  assert.equal(document.getElementById('playEpisodeBtn').disabled, true);
  assert.match(document.getElementById('episodeList').innerHTML, /Select a season/);

  const select = document.getElementById('seasonSelect');
  assert.match(select.innerHTML, /Select a season\.\.\./);
  assert.deepEqual(
    select.children.map((option) => [option.value, option.textContent]),
    [
      ['x1', 'Season 1'],
      ['x0', 'Season 0'],
      ['extras', 'Extras'],
    ]
  );
});

test('seasons of a previously opened series are discarded', async () => {
  const { client, document, http } = createClient();

  const first = client.showEpisodeSelection({ Id: 'a' });
  const second = client.showEpisodeSelection({ Id: 'b' });
  const pending = (path, seriesId) =>
    http.requests.find(
      (request) =>
        request.path === path &&
        (path !== '/Shows/NextUp' || request.params.get('SeriesId') === seriesId)
    );
  pending('/Shows/NextUp', 'b').resolve({ Items: [] });
  pending('/Shows/b/Seasons').resolve({ Items: [{ Id: 'b1', IndexNumber: 1 }] });
  await second;
  pending('/Shows/NextUp', 'a').resolve({ Items: [{ Id: 'a1e1', SeasonId: 'a1' }] });
  pending('/Shows/a/Seasons').resolve({ Items: [{ Id: 'a1', IndexNumber: 1 }] });
  await first;

  assert.deepEqual(
    document.getElementById('seasonSelect').children.map((option) => option.value),
    ['b1']
  );
  // The stale series' next episode must not open its season either.
  assert.equal(document.getElementById('seasonSelect').value, '');
  assert.equal(
    http.requests.some((request) => request.path.endsWith('/Episodes')),
    false
  );
});

test('a series opens on the season of its next episode, with that episode selected', async () => {
  const { client, document, http } = createClient();
  http.reply = byPath({
    '/Shows/s1/Seasons': {
      Items: [
        { Id: 'x1', IndexNumber: 1 },
        { Id: 'x2', IndexNumber: 2 },
      ],
    },
    '/Shows/NextUp': (request) => {
      assert.equal(request.params.get('SeriesId'), 's1');
      assert.equal(request.params.get('UserId'), 'user-1');
      assert.equal(request.params.get('Limit'), '1');
      return { Items: [{ Id: 'e2', SeasonId: 'x2', Type: 'Episode' }] };
    },
    '/Shows/s1/Episodes': {
      Items: [
        { Id: 'e1', IndexNumber: 1, MediaSources: [{}] },
        { Id: 'e2', IndexNumber: 2, MediaSources: [{}] },
      ],
    },
  });

  client.selectMediaItem({ Id: 's1', Type: 'Series', Name: 'Show' });
  await flush();
  await flush();

  assert.equal(document.getElementById('seasonSelect').value, 'x2');
  const episodesRequest = http.requests.find((request) => request.path === '/Shows/s1/Episodes');
  assert.equal(episodesRequest.params.get('seasonId'), 'x2');
  const [first, second] = document.getElementById('episodeList').children;
  assert.equal(first.classList.contains('selected'), false);
  assert.equal(second.classList.contains('selected'), true);
  assert.equal(client.selectedEpisode.Id, 'e2');
  assert.equal(document.getElementById('playEpisodeBtn').disabled, false);
  assert.equal(document.getElementById('openEpisodeInJellyfinBtn').disabled, false);
});

test('a series with no next episode, or a failed Next Up request, waits for a season', async () => {
  for (const nextUp of [{ Items: [] }, new Error('offline'), { Items: [{ SeasonId: 'gone' }] }]) {
    const { client, document, http } = createClient();
    http.reply = byPath({
      '/Shows/s1/Seasons': { Items: [{ Id: 'x1', IndexNumber: 1 }] },
      '/Shows/NextUp': nextUp,
    });

    client.selectMediaItem({ Id: 's1', Type: 'Series', Name: 'Show' });
    await flush();

    assert.equal(document.getElementById('seasonSelect').value, '');
    assert.deepEqual(
      document.getElementById('seasonSelect').children.map((option) => option.value),
      ['x1']
    );
    assert.match(document.getElementById('episodeList').innerHTML, /Select a season/);
    assert.equal(client.selectedEpisode, null);
  }
});

test('seasons are listed before Next Up answers, and a season picked meanwhile is kept', async () => {
  const { client, document, http } = createClient();
  client.selectedItem = { Id: 's1', Type: 'Series' };
  const opened = client.showEpisodeSelection({ Id: 's1' });
  const pending = (path) => http.requests.find((request) => request.path === path);

  pending('/Shows/s1/Seasons').resolve({
    Items: [
      { Id: 'x1', IndexNumber: 1 },
      { Id: 'x2', IndexNumber: 2 },
    ],
  });
  await flush();
  const select = document.getElementById('seasonSelect');
  assert.deepEqual(
    select.children.map((option) => option.value),
    ['x1', 'x2'],
    'the seasons do not wait for Next Up'
  );

  select.value = 'x1';
  pending('/Shows/NextUp').resolve({ Items: [{ Id: 'e9', SeasonId: 'x2' }] });
  await opened;

  assert.equal(select.value, 'x1');
  assert.equal(
    http.requests.some((request) => request.path.endsWith('/Episodes')),
    false
  );
});

test('going back before the seasons and Next Up answer loads and selects nothing', async () => {
  const { client, document, http } = createClient();
  client.selectedItem = { Id: 's1', Type: 'Series' };
  const opened = client.showEpisodeSelection({ Id: 's1' });
  const pending = (path) => http.requests.find((request) => request.path === path);

  // Back, while both requests are still out.
  client.hideEpisodeSelection();
  pending('/Shows/s1/Seasons').resolve({ Items: [{ Id: 'x1', IndexNumber: 1 }] });
  pending('/Shows/NextUp').resolve({ Items: [{ Id: 'e1', SeasonId: 'x1' }] });
  await opened;

  assert.equal(
    document.getElementById('seasonSelect').children.length,
    0,
    'the hidden picker gets no seasons'
  );

  assert.equal(
    http.requests.some((request) => request.path.endsWith('/Episodes')),
    false
  );
  assert.equal(client.selectedEpisode, null);
  assert.equal(document.getElementById('episodeSection').style.display, 'none');
});

test('the next episode is scrolled into view when the series opens, not on a quiet reload', async () => {
  const { client, document, http } = createClient();
  const scrolled = [];
  const createElement = document.createElement;
  document.createElement = (tag) => {
    const el = createElement(tag);
    el.scrollIntoView = (options) => scrolled.push([el.dataset.episodeId, plain(options)]);
    return el;
  };
  showHomeTab(document);
  http.reply = byPath({
    '/Shows/s1/Seasons': { Items: [{ Id: 'x1', IndexNumber: 1 }] },
    '/Shows/NextUp': { Items: [{ Id: 'e2', SeasonId: 'x1' }] },
    '/Shows/s1/Episodes': {
      Items: [
        { Id: 'e1', IndexNumber: 1, MediaSources: [{}] },
        { Id: 'e2', IndexNumber: 2, MediaSources: [{}] },
      ],
    },
  });

  client.selectMediaItem({ Id: 's1', Type: 'Series', Name: 'Show' });
  await flush();
  await flush();
  assert.deepEqual(scrolled, [['e2', { block: 'nearest' }]]);

  await client.refreshVisibleContent();
  assert.equal(scrolled.length, 1, 'a quiet reload leaves the scroll position alone');
  assert.equal(client.selectedEpisode.Id, 'e2');
});

test('an unavailable next episode opens its season without selecting it', async () => {
  const { client, document, http } = createClient();
  http.reply = byPath({
    '/Shows/s1/Seasons': { Items: [{ Id: 'x1', IndexNumber: 1 }] },
    '/Shows/NextUp': { Items: [{ Id: 'e1', SeasonId: 'x1' }] },
    '/Shows/s1/Episodes': { Items: [{ Id: 'e1', IndexNumber: 1, LocationType: 'Virtual' }] },
  });

  client.selectMediaItem({ Id: 's1', Type: 'Series', Name: 'Show' });
  await flush();
  await flush();

  assert.equal(document.getElementById('seasonSelect').value, 'x1');
  assert.equal(document.getElementById('episodeList').children.length, 1);
  assert.equal(client.selectedEpisode, null);
  assert.equal(document.getElementById('playEpisodeBtn').disabled, true);
});

test('a failed season request is reported in the episode list', async () => {
  const { client, document, http } = createClient();
  http.reply = () => {
    throw new Error('offline');
  };

  await client.showEpisodeSelection({ Id: 's1' });

  assert.match(document.getElementById('seasonSelect').innerHTML, /No seasons loaded/);
  assert.match(document.getElementById('episodeList').innerHTML, /Failed to load seasons/);
});

test('episodes are listed with unavailable ones marked and not selectable', async () => {
  const { client, document, http, posted } = createClient();
  client.selectedItem = { Id: 's1', Type: 'Series' };
  http.reply = () => ({
    Items: [
      {
        Id: 'e1',
        IndexNumber: 1,
        Name: '<b>Pilot</b>',
        MediaSources: [{}],
        ImageTags: { Primary: 'p' },
        RunTimeTicks: 42 * 600000000,
      },
      { Id: 'e2', IndexNumber: 2, LocationType: 'Virtual' },
      { Id: 'e3', IndexNumber: 3, MediaSources: [] },
      { Id: 'e4', MediaSources: [{}], IsFolder: true },
    ],
  });

  await client.loadEpisodes('season-1');

  const [request] = http.requests;
  assert.equal(request.path, '/Shows/s1/Episodes');
  assert.equal(request.params.get('seasonId'), 'season-1');

  const [pilot, ...unavailable] = document.getElementById('episodeList').children;
  assert.equal(pilot.dataset.available, 'true');
  assert.ok(pilot.innerHTML.includes('1. &lt;b&gt;Pilot&lt;/b&gt;'));
  assert.ok(pilot.innerHTML.includes(`${SERVER}/Items/e1/Images/Primary?maxWidth=120`));
  assert.match(pilot.innerHTML, /42m/);
  assert.deepEqual(
    unavailable.map((el) => [el.dataset.available, el.classList.contains('unavailable')]),
    [
      ['false', true],
      ['false', true],
      ['false', true],
    ]
  );
  assert.ok(unavailable[0].innerHTML.includes('2. Episode 2'));
  assert.ok(unavailable[0].innerHTML.includes(`${SERVER}/Items/s1/Images/Thumb?maxWidth=120`));
  assert.ok(unavailable[2].innerHTML.includes('?. Episode ?'));

  unavailable[0].click();
  assert.equal(client.selectedEpisode, null);

  pilot.click();
  assert.equal(pilot.classList.contains('selected'), true);
  assert.equal(client.selectedEpisode.Id, 'e1');
  assert.equal(document.getElementById('playEpisodeBtn').disabled, false);
  assert.equal(document.getElementById('openEpisodeInJellyfinBtn').disabled, false);

  client.openSelectedEpisodeInJellyfin();
  client.playSelectedEpisode();
  assert.deepEqual(
    posted.map((message) => message.name),
    ['open-external-url', 'play-media']
  );
  assert.equal(posted[0].data.url, `${SERVER}/web/index.html#!/details?id=e1`);
  assert.equal(posted[1].data.streamUrl, streamUrl('Videos', 'e1'));
});

test('playing an episode closes the episode picker', async () => {
  const { client, document, posted } = createClient();
  document.getElementById('episodeSection').style.display = 'block';
  document.getElementById('mainContent').style.display = 'none';
  document.getElementById('episodeList').innerHTML = '<div>episodes</div>';
  client.selectedEpisode = { Id: 'e1', Type: 'Episode', Name: 'Pilot' };

  client.playSelectedEpisode();
  await flush();

  assert.equal(posted.length, 1);
  assert.equal(document.getElementById('episodeSection').style.display, 'none');
  assert.equal(document.getElementById('mainContent').style.display, 'block');
  assert.equal(document.getElementById('episodeList').innerHTML, '');
  assert.equal(document.getElementById('playEpisodeBtn').disabled, true);
  assert.equal(client.selectedEpisode, null);
});

test('without a selected episode the episode buttons do nothing', () => {
  const { client, posted } = createClient();

  client.playSelectedEpisode();
  client.openSelectedEpisodeInJellyfin();

  assert.equal(posted.length, 0);
});

test('choosing another season, or one without episodes, leaves no episode to play', async () => {
  const { client, document, http } = createClient();
  client.selectedItem = { Id: 's1', Type: 'Series' };
  http.reply = () => ({ Items: [{ Id: 'e1', IndexNumber: 1, MediaSources: [{}] }] });
  await client.loadEpisodes('x1');
  document.getElementById('episodeList').children[0].click();
  assert.equal(document.getElementById('playEpisodeBtn').disabled, false);

  await client.loadEpisodes('x2');
  assert.equal(client.selectedEpisode, null, 'the other season shows no selected row');
  assert.equal(document.getElementById('playEpisodeBtn').disabled, true);

  document.getElementById('episodeList').children[0].click();
  http.reply = () => ({ Items: [] });
  await client.loadEpisodes('x3');
  assert.match(document.getElementById('episodeList').innerHTML, /No episodes found/);
  assert.equal(client.selectedEpisode, null);
  assert.equal(document.getElementById('openEpisodeInJellyfinBtn').disabled, true);
});

test('a quiet reload that comes back empty clears the selected episode', async () => {
  const { client, document, http } = createClient();
  client.selectedItem = { Id: 's1', Type: 'Series' };
  document.getElementById('episodeSection').style.display = 'block';
  document.getElementById('seasonSelect').value = 'x1';
  http.reply = () => ({ Items: [{ Id: 'e1', IndexNumber: 1, MediaSources: [{}] }] });
  await client.loadEpisodes('x1');
  document.getElementById('episodeList').children[0].click();

  http.reply = () => ({ Items: [] });
  await client.refreshVisibleContent();

  assert.match(document.getElementById('episodeList').innerHTML, /No episodes found/);
  assert.equal(client.selectedEpisode, null);
  assert.equal(document.getElementById('playEpisodeBtn').disabled, true);
});

test('episodes are not requested until a season is chosen, and failures are shown', async () => {
  const { client, document, http } = createClient();
  client.selectedItem = { Id: 's1' };

  await client.loadEpisodes('');
  assert.match(document.getElementById('episodeList').innerHTML, /Select a season/);
  assert.equal(http.requests.length, 0);

  http.reply = () => ({});
  await client.loadEpisodes('season-1');
  assert.match(document.getElementById('episodeList').innerHTML, /No episodes found/);

  http.reply = () => {
    throw new Error('offline');
  };
  await client.loadEpisodes('season-1');
  assert.match(document.getElementById('episodeList').innerHTML, /Failed to load episodes/);
});

test('the music view picks the albums, artists or songs endpoint', async () => {
  const { client, document, http } = createClient();
  document.getElementById('musicGenreSelect').value = 'Jazz';
  const list = document.getElementById('musicList');
  const view = document.getElementById('musicViewSelect');

  http.reply = () => ({
    Items: [
      {
        Id: 'al1',
        Type: 'MusicAlbum',
        Name: 'Glass Avenue',
        AlbumArtists: [{ Name: 'Nora Vale' }],
        ProductionYear: 1959,
        ChildCount: 5,
        ImageTags: { Primary: 'p' },
      },
    ],
  });
  await client.loadMusic();
  assert.equal(http.requests[0].path, '/Items');
  assert.equal(http.requests[0].params.get('IncludeItemTypes'), 'MusicAlbum');
  assert.equal(http.requests[0].params.get('Genres'), 'Jazz');
  assert.match(list.children[0].innerHTML, /Nora Vale — 1959 · 5 tracks/);
  assert.match(list.children[0].innerHTML, /View Tracks/);

  view.value = 'artists';
  http.reply = () => ({ Items: [{ Id: 'ar1', Type: 'MusicArtist', Name: 'Nora Vale' }] });
  await client.loadMusic();
  assert.equal(http.requests[1].path, '/Artists');
  assert.equal(http.requests[1].params.get('Genres'), 'Jazz');
  assert.match(list.children[0].innerHTML, /media-subtitle">Artist</);
  assert.match(list.children[0].innerHTML, /View Albums/);

  view.value = 'songs';
  http.reply = () => ({
    Items: [{ Id: 't1', Type: 'Audio', Name: 'First Light', AlbumArtist: 'Nora', Album: 'GA' }],
  });
  await client.loadMusic();
  assert.equal(http.requests[2].params.get('IncludeItemTypes'), 'Audio');
  assert.match(list.children[0].innerHTML, /Nora — GA/);
  assert.match(list.children[0].innerHTML, />Play</);
});

test('empty and failed music requests are reported', async () => {
  const { client, document, http } = createClient();
  const list = document.getElementById('musicList');
  const view = document.getElementById('musicViewSelect');
  http.reply = () => ({ Items: [] });

  for (const [mode, message] of [
    ['albums', /No albums found/],
    ['artists', /No artists found/],
    ['songs', /No songs found/],
  ]) {
    view.value = mode;
    await client.loadMusic();
    assert.match(list.innerHTML, message);
  }

  http.reply = () => {
    throw new Error('offline');
  };
  await client.loadMusic();
  assert.match(list.innerHTML, /Failed to load music/);

  client.renderMusicList([], list, 'album');
  assert.match(list.innerHTML, /No items found/);
});

test('choosing an artist lists their albums', async () => {
  const { client, document, http } = createClient();
  const artist = { Id: 'ar1', Type: 'MusicArtist', Name: 'North/South & <Friends>' };
  const item = client.createMusicItemElement(artist, 'artist');
  http.reply = () => ({ Items: [] });

  button(item, '.media-action-btn', 'select').click();
  await flush();

  const [request] = http.requests;
  assert.equal(request.params.get('AlbumArtistIds'), 'ar1');
  assert.equal(request.params.get('IncludeItemTypes'), 'MusicAlbum');
  assert.ok(
    document
      .getElementById('musicList')
      .innerHTML.includes('No albums found for North/South &amp; &lt;Friends&gt;')
  );

  http.reply = () => ({ Items: [{ Id: 'al1', Type: 'MusicAlbum', Name: 'Low Tide' }] });
  await client.showArtistAlbums(artist);
  assert.equal(document.getElementById('musicList').children[0].dataset.itemId, 'al1');

  http.reply = () => {
    throw new Error('offline');
  };
  await client.showArtistAlbums(artist);
  assert.match(document.getElementById('musicList').innerHTML, /Failed to load albums/);
});

test('choosing an album shows its tracks and clicking a track plays it', async () => {
  const { client, document, http, posted } = createClient();
  const album = { Id: 'al1', Type: 'MusicAlbum', Name: 'Glass Avenue', AlbumArtist: 'Nora Vale' };
  http.reply = () => ({
    Items: [
      { Id: 't1', Type: 'Audio', Name: 'First <Light>', IndexNumber: 1, Artists: ['Nora', 'Teo'] },
      { Id: 't2', Type: 'Audio', AlbumArtist: 'Nora Vale', RunTimeTicks: 9 * 600000000 },
    ],
  });

  client.createMusicItemElement(album, 'album').click();
  await flush();

  assert.equal(http.requests[0].params.get('ParentId'), 'al1');
  assert.equal(document.getElementById('albumTracksSection').style.display, 'block');
  assert.equal(document.getElementById('mainContent').style.display, 'none');
  assert.equal(document.getElementById('albumTracksTitle').textContent, 'Glass Avenue — Nora Vale');
  assert.equal(document.getElementById('playAllTracksBtn').disabled, false);
  assert.equal(client.selectedAlbum, album);
  assert.equal(client.albumTracks.length, 2);

  const [first, second] = document.getElementById('albumTracksList').children;
  assert.ok(first.innerHTML.includes('First &lt;Light&gt;'));
  assert.match(first.innerHTML, /Nora, Teo/);
  assert.match(second.innerHTML, /track-number">2</);
  assert.match(second.innerHTML, /Track 2/);
  assert.match(second.innerHTML, /track-artist">Nora Vale</);
  assert.match(second.innerHTML, /9m/);

  second.click();
  assert.equal(second.classList.contains('selected'), true);
  assert.equal(client.selectedTrack.Id, 't2');
  assert.deepEqual(posted, [
    { name: 'play-media', data: { streamUrl: streamUrl('Audio', 't2'), title: 'Unknown Title' } },
  ]);

  client.openAlbumInJellyfin();
  assert.equal(posted[1].data.url, `${SERVER}/web/index.html#!/details?id=al1`);
});

test('playing a track keeps the album view open when the episode picker was never opened', async () => {
  const { client, document, http } = createClient();
  http.reply = () => ({
    Items: [{ Id: 't1', Type: 'Audio', Name: 'First Light', IndexNumber: 1 }],
  });

  client
    .createMusicItemElement({ Id: 'al1', Type: 'MusicAlbum', Name: 'Glass Avenue' }, 'album')
    .click();
  await flush();
  document.getElementById('albumTracksList').children[0].click();

  assert.equal(document.getElementById('albumTracksSection').style.display, 'block');
  assert.equal(document.getElementById('mainContent').style.display, 'none');
});

test('an album without tracks or with a failed request says so', async () => {
  const { client, document, http } = createClient();
  const list = document.getElementById('albumTracksList');

  http.reply = () => ({ Items: [] });
  await client.showAlbumTracks({ Id: 'al1', Name: 'Empty' });
  assert.match(list.innerHTML, /No tracks found/);
  assert.equal(document.getElementById('albumTracksTitle').textContent, 'Empty');
  assert.equal(client.albumTracks.length, 0);

  http.reply = () => {
    throw new Error('offline');
  };
  await client.showAlbumTracks({ Id: 'al1', Name: 'Empty' });
  assert.match(list.innerHTML, /Failed to load tracks/);
});

test('songs play directly from the music list', () => {
  const { client, posted } = createClient();
  const song = { Id: 't1', Type: 'Audio', Name: 'First Light' };

  client.createMusicItemElement(song, 'song').click();
  button(client.createMusicItemElement(song, 'song'), '.media-action-btn', 'open-jellyfin').click();

  assert.deepEqual(
    posted.map((message) => message.name),
    ['play-media', 'open-external-url']
  );
  assert.equal(posted[0].data.streamUrl, streamUrl('Audio', 't1'));
});

test('play all sends every album track to the plugin as one playlist', () => {
  const { client, posted } = createClient();

  client.playAllAlbumTracks();
  assert.equal(posted.length, 0, 'nothing to play before tracks are loaded');

  client.albumTracks = [
    { Id: 't1', Type: 'Audio', Name: 'First Light' },
    { Type: 'Audio', Name: 'No id' },
    { Id: 't3', Type: 'Audio' },
  ];
  client.playAllAlbumTracks();

  assert.deepEqual(posted, [
    {
      name: 'play-media-list',
      data: {
        items: [
          { streamUrl: streamUrl('Audio', 't1'), title: 'First Light' },
          { streamUrl: streamUrl('Audio', 't3'), title: 'Unknown Title' },
        ],
      },
    },
  ]);

  client.albumTracks = [{ Type: 'Audio', Name: 'No id' }];
  client.playAllAlbumTracks();
  assert.equal(posted.length, 1, 'tracks that cannot be streamed are not sent');
});

test('without the plugin bridge play all opens only the first track', () => {
  const { client, opened } = createClient({ bridge: false });
  client.albumTracks = [
    { Id: 't1', Type: 'Audio' },
    { Id: 't2', Type: 'Audio' },
  ];

  client.playAllAlbumTracks();

  assert.deepEqual(opened, [{ url: streamUrl('Audio', 't1'), target: '_blank' }]);
});

test('closing the album view resets album state', () => {
  const { client, document } = createClient();
  document.getElementById('albumTracksSection').style.display = 'block';
  document.getElementById('albumTracksList').innerHTML = '<div>tracks</div>';
  client.selectedAlbum = { Id: 'al1' };
  client.albumTracks = [{ Id: 't1' }];

  client.hideAlbumTracks();

  assert.equal(document.getElementById('albumTracksSection').style.display, 'none');
  assert.equal(document.getElementById('mainContent').style.display, 'block');
  assert.equal(document.getElementById('albumTracksList').innerHTML, '');
  assert.equal(document.getElementById('playAllTracksBtn').disabled, true);
  assert.equal(document.getElementById('openAlbumInJellyfinBtn').disabled, true);
  assert.equal(client.selectedAlbum, null);
  assert.equal(client.albumTracks.length, 0);

  client.openAlbumInJellyfin();
});

test('hiding the main content closes the episode and album views without reopening the list', () => {
  const { client, document } = createClient();
  for (const id of ['mainContent', 'episodeSection', 'albumTracksSection']) {
    document.getElementById(id).style.display = 'block';
  }

  client.hideMainContent();

  for (const id of ['mainContent', 'episodeSection', 'albumTracksSection']) {
    assert.equal(document.getElementById(id).style.display, 'none', id);
  }
});

test('showing the main content loads both genre lists and scrolls to top', async () => {
  const { client, document, http, scrolls } = createClient();
  http.reply = () => ({ Items: [] });

  client.showMainContent();
  await flush();

  assert.equal(document.getElementById('mainContent').style.display, 'block');
  assert.deepEqual(http.requests.map((request) => request.path).sort(), [
    '/Genres',
    '/MusicGenres',
  ]);
  assert.equal(scrolls.length, 1);
});

test('signing out clears media lists, filters, selection and the active tab', () => {
  const { client, document } = createClient();
  const lists = ['recentList', 'moviesList', 'musicList', 'searchResults'];
  for (const id of lists) document.getElementById(id).innerHTML = '<div>old</div>';
  document.getElementById('searchInput').value = 'alien';
  document.getElementById('moviesSortSelect').selectedIndex = 3;
  document.getElementById('musicViewSelect').selectedIndex = 2;
  document.getElementById('seriesFilterPanel').style.display = 'block';

  const tabs = document.getElementById('tabBar');
  for (const name of ['home', 'movies']) {
    const tab = document.createElement('button');
    tab.className = name === 'movies' ? 'tab-button active' : 'tab-button';
    tab.dataset.tab = name;
    tabs.appendChild(tab);
  }
  const moviesTab = document.getElementById('moviesTab');
  moviesTab.className = 'tab-content active';
  const homeTab = document.getElementById('homeTab');
  homeTab.className = 'tab-content';

  client.selectedItem = { Id: 'm1' };
  client.selectedEpisode = { Id: 'e1' };
  client.albumTracks = [{ Id: 't1' }];

  client.clearAllMediaContent();

  for (const id of lists) assert.equal(document.getElementById(id).innerHTML, '', id);
  assert.equal(document.getElementById('searchInput').value, '');
  assert.equal(document.getElementById('moviesSortSelect').selectedIndex, 0);
  assert.equal(document.getElementById('musicViewSelect').selectedIndex, 0);
  assert.equal(document.getElementById('seriesFilterPanel').style.display, 'none');
  assert.deepEqual(
    tabs.children.map((tab) => [tab.dataset.tab, tab.classList.contains('active')]),
    [
      ['home', true],
      ['movies', false],
    ]
  );
  assert.equal(moviesTab.classList.contains('active'), false);
  assert.equal(homeTab.classList.contains('active'), true);
  assert.equal(client.selectedItem, null);
  assert.equal(client.selectedEpisode, null);
  assert.equal(client.albumTracks.length, 0);
});

const series = (n, episodes) => ({
  Id: `s${n}`,
  Name: `Show ${n}`,
  Type: 'Series',
  ...(episodes === undefined ? {} : { RecursiveItemCount: episodes }),
});

test('series without episodes are hidden, and paging still counts them', async () => {
  const { client, document, http } = createClient();
  http.reply = (request) =>
    Number(request.params.get('StartIndex')) === 0
      ? { Items: [series(1, 3), series(2, 0), series(3)], TotalRecordCount: 4 }
      : { Items: [series(4, 1)], TotalRecordCount: 4 };

  await client.loadSeries();

  assert.match(http.requests[0].params.get('Fields'), /,RecursiveItemCount$/);
  const list = document.getElementById('seriesList');
  // No count from the server: the series stays.
  assert.deepEqual(
    list.children.filter((el) => el.dataset.itemId).map((el) => el.dataset.itemId),
    ['s1', 's3']
  );

  list.children.at(-1).click();
  await flush();

  assert.equal(http.requests[1].params.get('StartIndex'), '3');
  assert.deepEqual(
    list.children.map((el) => el.dataset.itemId),
    ['s1', 's3', 's4']
  );
});

test('a page of only empty series loads the next page by itself', async () => {
  const { client, document, http } = createClient();
  http.reply = (request) =>
    Number(request.params.get('StartIndex')) === 0
      ? { Items: [series(1, 0), series(2, 0)], TotalRecordCount: 3 }
      : { Items: [series(3, 2)], TotalRecordCount: 3 };

  await client.loadSeries();
  await flush();

  assert.equal(http.requests.length, 2);
  assert.deepEqual(
    document.getElementById('seriesList').children.map((el) => el.dataset.itemId),
    ['s3']
  );
});

test('a library of only empty series says none were found', async () => {
  const { client, document, http } = createClient();
  http.reply = () => ({ Items: [series(1, 0)], TotalRecordCount: 1 });

  await client.loadSeries();

  assert.match(document.getElementById('seriesList').innerHTML, /No series found/);
});

test('movies are not asked for an episode count', async () => {
  const { client, http } = createClient();
  http.reply = () => ({ Items: [], TotalRecordCount: 0 });

  await client.loadMovies();

  assert.doesNotMatch(http.requests[0].params.get('Fields'), /RecursiveItemCount/);
});

// --- Watched and Favorite ---------------------------------------------------

const toggles = (el) => el.querySelectorAll('.media-toggle-btn');
const toggleOf = (el, kind) => toggles(el).find((b) => b.dataset.toggle === kind);

// A client whose POST and DELETE answer with `answer(method, url)`.
function createWriteClient(answer = () => ({ status: 204 })) {
  const env = createClient();
  env.writes = [];
  const write = (method) => async (url, options) => {
    env.writes.push({ method, url, auth: options.headers.Authorization });
    return answer(method, url);
  };
  env.http.post = write('POST');
  env.http.delete = write('DELETE');
  return env;
}

test('movie and episode cards get Watched and Favorite toggles, pressed as on the server', () => {
  const { client } = createClient();

  const movie = client.createMediaItemElement({
    Id: 'm1',
    Type: 'Movie',
    Name: 'Quiet Harbor',
    UserData: { Played: true, IsFavorite: false },
  });

  assert.equal(toggleOf(movie, 'played').getAttribute('aria-pressed'), 'true');
  assert.equal(toggleOf(movie, 'played').title, 'Mark as unwatched');
  assert.equal(toggleOf(movie, 'favorite').getAttribute('aria-pressed'), 'false');
  assert.equal(toggleOf(movie, 'favorite').title, 'Add to favorites');
});

test('series and music get only Favorite, and items without user data get no toggles', () => {
  const { client } = createClient();
  const userData = { Played: false, IsFavorite: true };

  const seriesCard = client.createMediaItemElement({
    Id: 's1',
    Type: 'Series',
    UserData: userData,
  });
  const album = client.createMusicItemElement(
    { Id: 'a1', Type: 'MusicAlbum', UserData: userData },
    'album'
  );
  const bare = client.createMediaItemElement({ Id: 'm2', Type: 'Movie', Name: 'Paper Kite' });

  assert.deepEqual(
    toggles(seriesCard).map((b) => b.dataset.toggle),
    ['favorite']
  );
  assert.deepEqual(
    toggles(album).map((b) => b.dataset.toggle),
    ['favorite']
  );
  assert.equal(toggleOf(album, 'favorite').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(toggles(bare), []);
});

test('Watched clears on the server, shows the answer and tells the plugin', async () => {
  const { client, writes, posted } = createWriteClient(() => ({
    status: 200,
    data: { Played: false, IsFavorite: false },
  }));
  const item = {
    Id: 'm1',
    Type: 'Movie',
    Name: 'Quiet Harbor',
    UserData: { Played: true, IsFavorite: false },
  };
  const card = client.createMediaItemElement(item);
  const watched = toggleOf(card, 'played');

  const event = watched.click();
  await flush();

  assert.equal(event.stopped, true, 'the card itself must not play');
  assert.deepEqual(writes, [
    {
      method: 'DELETE',
      url: `${SERVER}/UserPlayedItems/m1?userId=user-1`,
      auth: `MediaBrowser Token="${TOKEN}"`,
    },
  ]);
  assert.equal(watched.getAttribute('aria-pressed'), 'false');
  assert.equal(watched.title, 'Mark as watched');
  assert.equal(item.UserData.Played, false);
  assert.deepEqual(posted, [
    {
      name: 'user-data-changed',
      data: { itemId: 'm1', serverUrl: SERVER, accessToken: TOKEN, played: false },
    },
  ]);
});

test('Favorite adds the item, and a second click removes it again', async () => {
  const { client, writes } = createWriteClient();
  const card = client.createMediaItemElement({
    Id: 'm1',
    Type: 'Movie',
    UserData: { Played: false, IsFavorite: false },
  });
  const favorite = toggleOf(card, 'favorite');

  favorite.click();
  await flush();
  favorite.click();
  await flush();

  assert.deepEqual(
    writes.map(({ method, url }) => `${method} ${url}`),
    [
      `POST ${SERVER}/UserFavoriteItems/m1?userId=user-1`,
      `DELETE ${SERVER}/UserFavoriteItems/m1?userId=user-1`,
    ]
  );
  assert.equal(favorite.getAttribute('aria-pressed'), 'false');
});

test('a failed toggle keeps its state and says why in its tooltip', async () => {
  const { client, posted } = createWriteClient(() => ({ status: 500 }));
  const item = { Id: 'm1', Type: 'Movie', UserData: { Played: false, IsFavorite: false } };
  const favorite = toggleOf(client.createMediaItemElement(item), 'favorite');

  favorite.click();
  await flush();

  assert.equal(favorite.getAttribute('aria-pressed'), 'false');
  assert.equal(favorite.title, 'Could not update Jellyfin - try again');
  assert.equal(favorite.disabled, false);
  assert.equal(item.UserData.IsFavorite, false);
  assert.deepEqual(posted, []);
});

test('a change on one card shows on every card of the same item', async () => {
  const { client, document, writes } = createWriteClient();
  const movie = () => ({ Id: 'm1', Type: 'Movie', UserData: { Played: false, IsFavorite: false } });
  const resume = document
    .getElementById('continueWatchingList')
    .appendChild(client.createMediaItemElement(movie()));
  const latest = document
    .getElementById('recentList')
    .appendChild(client.createMediaItemElement(movie()));

  toggleOf(resume, 'favorite').click();
  await flush();
  assert.equal(toggleOf(latest, 'favorite').getAttribute('aria-pressed'), 'true');
  assert.equal(toggleOf(latest, 'favorite').title, 'Remove from favorites');

  // The other card now removes the favorite instead of adding it again.
  toggleOf(latest, 'favorite').click();
  await flush();
  assert.deepEqual(
    writes.map(({ method }) => method),
    ['POST', 'DELETE']
  );
  assert.equal(toggleOf(resume, 'favorite').getAttribute('aria-pressed'), 'false');
});

test('a change in the plugin updates the cards when signed in to the same account', () => {
  const { client, document } = createClient();
  const card = document.getElementById('recentList').appendChild(
    client.createMediaItemElement({
      Id: '0123456789abcdef0123456789abcdef',
      Type: 'Episode',
      UserData: { Played: false, IsFavorite: false },
    })
  );
  const change = { serverUrl: `${SERVER}/`, played: true, favorite: true };

  client.handleUserDataChanged({ ...change, itemId: 'other', accessToken: TOKEN });
  client.handleUserDataChanged({
    ...change,
    itemId: card.dataset.itemId,
    accessToken: 'someone-else',
  });
  client.handleUserDataChanged({
    ...change,
    itemId: card.dataset.itemId,
    accessToken: TOKEN,
    serverUrl: 'https://other.example.com',
  });
  assert.equal(toggleOf(card, 'played').getAttribute('aria-pressed'), 'false');

  // An id from a URL, with dashes and in upper case, still finds the card.
  client.handleUserDataChanged({
    ...change,
    itemId: '01234567-89AB-CDEF-0123-456789ABCDEF',
    accessToken: TOKEN,
  });
  assert.equal(toggleOf(card, 'played').getAttribute('aria-pressed'), 'true');
  assert.equal(toggleOf(card, 'favorite').getAttribute('aria-pressed'), 'true');
});

test("a season's episodes get Watched and Favorite, pressed as on the server", async () => {
  const { client, document, http } = createClient();
  client.selectedItem = { Id: 's1', Type: 'Series' };
  http.reply = () => ({
    Items: [
      {
        Id: 'e1',
        IndexNumber: 1,
        MediaSources: [{}],
        UserData: { Played: true, IsFavorite: false },
      },
      { Id: 'e2', IndexNumber: 2, LocationType: 'Virtual', UserData: { Played: false } },
      { Id: 'e3', IndexNumber: 3, MediaSources: [{}] },
    ],
  });

  await client.loadEpisodes('season-1');

  const [pilot, virtual, bare] = document.getElementById('episodeList').children;
  assert.equal(pilot.dataset.itemId, 'e1');
  assert.equal(toggleOf(pilot, 'played').getAttribute('aria-pressed'), 'true');
  assert.equal(toggleOf(pilot, 'favorite').getAttribute('aria-pressed'), 'false');
  // A virtual episode can be marked too, as in Jellyfin itself.
  assert.deepEqual(
    toggles(virtual).map((b) => b.dataset.toggle),
    ['played', 'favorite']
  );
  assert.deepEqual(toggles(bare), []);
});

test('marking an episode in the season list updates its card on Home too', async () => {
  const { client, document, http, writes } = createWriteClient();
  const userData = { Played: false, IsFavorite: false };
  const card = document
    .getElementById('nextUpList')
    .appendChild(
      client.createMediaItemElement({ Id: 'e1', Type: 'Episode', UserData: { ...userData } })
    );
  client.selectedItem = { Id: 's1', Type: 'Series' };
  http.reply = () => ({
    Items: [{ Id: 'e1', IndexNumber: 1, MediaSources: [{}], UserData: userData }],
  });
  await client.loadEpisodes('season-1');
  const [row] = document.getElementById('episodeList').children;

  const event = toggleOf(row, 'played').click();
  await flush();

  assert.equal(event.stopped, true, 'the row must not be selected');
  assert.equal(client.selectedEpisode, null);
  assert.deepEqual(
    writes.map(({ method, url }) => `${method} ${url}`),
    [`POST ${SERVER}/UserPlayedItems/e1?userId=user-1`]
  );
  assert.equal(toggleOf(card, 'played').getAttribute('aria-pressed'), 'true');
});

test('a failed toggle flashes red, then shows its unchanged state again', async () => {
  const { client, timers } = createWriteClient(() => ({ status: 500 }));
  const card = client.createMediaItemElement({
    Id: 'm1',
    Type: 'Movie',
    UserData: { Played: false, IsFavorite: true },
  });
  const favorite = toggleOf(card, 'favorite');

  favorite.click();
  await flush();

  assert.equal(favorite.classList.contains('failed'), true);
  assert.equal(favorite.title, 'Could not update Jellyfin - try again');
  const [flash] = timers;
  assert.equal(flash.ms, 2000);

  flash.fn();
  assert.equal(favorite.classList.contains('failed'), false);
  assert.equal(favorite.getAttribute('aria-pressed'), 'true');
  assert.equal(favorite.title, 'Remove from favorites');
});
