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
// An element with an id in new innerHTML replaces the registered one of that
// id, as the page's own buttons are rebuilt when a page renders its actions.
class FakeElement {
  constructor(tagName = 'div', id = null, registry = null) {
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.registry = registry;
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
    // As in a browser, the replaced children leave the element.
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this.queried = new Map();
    if (!this.registry) return;
    const element = /(<(\w+)[^>]*\sid="([^"]+)"[^>]*>)([\s\S]*?)<\/\2>/g;
    for (const [, open, tag, id, inner] of html.matchAll(element)) {
      const el = new FakeElement(tag, id, this.registry);
      el.html = inner;
      el.disabled = /\sdisabled(?=[\s>=])/.test(open);
      const display = /style="display: (\w+)/.exec(open);
      if (display) el.style.display = display[1];
      this.registry.set(id, el);
    }
  }

  appendChild(child) {
    this.children.push(child);
    child.parentNode = this;
    return child;
  }

  after(element) {
    const siblings = this.parentNode ? this.parentNode.children : [];
    siblings.splice(siblings.indexOf(this) + 1, 0, element);
    element.parentNode = this.parentNode;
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

  contains() {
    return false;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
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
  // An attribute, maybe after classes: `[data-x]`, `[data-x="y"]` or `.a[data-x="y"]`.
  const attr = /^((?:\.[\w-]+)*)\[data-([\w-]+)(?:="([^"]*)")?\]$/.exec(selector);
  if (attr) {
    const value = el.dataset[camel(attr[2])];
    return (
      (attr[3] === undefined ? value !== undefined : value === attr[3]) &&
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
    activeElement: null,
    documentElement: { lang: 'en' },
    addEventListener: () => {},
    createElement: (tag) => new FakeElement(tag),
    getElementById(id) {
      if (!byId.has(id)) byId.set(id, new FakeElement('div', id, byId));
      return byId.get(id);
    },
    querySelectorAll: (selector) => [...walk(byId.values())].filter((el) => matches(el, selector)),
    querySelector(selector) {
      // `#id .a`: within one element only.
      const scoped = /^#([\w-]+) (.+)$/.exec(selector);
      const elements = scoped ? walk(this.getElementById(scoped[1]).children) : walk(byId.values());
      return [...elements].find((el) => matches(el, scoped ? scoped[2] : selector)) || null;
    },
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
  const resizeObservers = [];
  const window = {
    scrollY: 0,
    scrollTo: (options) => scrolls.push(options),
    addEventListener: () => {},
    open: (url, target) => opened.push({ url, target }),
    ResizeObserver: class {
      constructor(callback) {
        this.callback = callback;
        this.targets = [];
        resizeObservers.push(this);
      }
      observe(target) {
        this.targets.push(target);
      }
    },
  };
  const globals = {
    window,
    document,
    URLSearchParams,
    requestAnimationFrame: () => {},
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
  runScript('src/ui/sidebar/lib/view-methods.js', context);
  const authMethods = context.window.createSidebarAuthServerMethods(() => {}, sidebarT);
  const mediaMethods = context.window.createSidebarMediaMethods(() => {}, sidebarT);
  const viewMethods = context.window.createSidebarViewMethods(() => {}, sidebarT);

  const http = createHttp();
  const client = {
    ...mediaMethods,
    ...viewMethods,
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

  return { client, document, http, posted, opened, scrolls, timers, window, resizeObservers };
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
  assert.equal(item.classList.contains('card-poster'), true);
  // The title and the year are lines of their own under the poster.
  assert.match(item.innerHTML, /class="media-title" title="Quiet Harbor">Quiet Harbor</);
  assert.match(item.innerHTML, /class="media-subtitle">1995</);
  assert.ok(
    item.innerHTML.includes(`src="${SERVER}/Items/m1/Images/Primary?maxWidth=400&amp;quality=90"`)
  );
  assert.ok(button(item, '.media-action-btn', 'play'), 'a movie poster has a Play button');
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
  const searchItem = client.selectSearchItem({ ItemId: 'h1', Type: 'Episode', Name: 'Star Drift' });

  // Signing out or switching server clears the content while those are pending.
  client.clearAllMediaContent();
  document.getElementById('moviesGenreSelect').innerHTML = 'cleared';
  document.getElementById('musicGenreSelect').innerHTML = 'cleared';

  const [moviesRequest, genresRequest, musicGenresRequest, itemRequest] = http.requests;
  moviesRequest.resolve({ Items: [{ Id: 'old', Name: 'Old', Type: 'Movie' }] });
  genresRequest.resolve({ Items: [{ Name: 'Old genre' }] });
  musicGenresRequest.resolve({ Items: [{ Name: 'Old music genre' }] });
  itemRequest.resolve({ Id: 'h1', Type: 'Episode', Name: 'Star Drift' });
  await Promise.all([movies, genres, musicGenres, searchItem]);

  assert.equal(document.getElementById('moviesList').children.length, 0);
  assert.equal(document.getElementById('moviesGenreSelect').innerHTML, 'cleared');
  assert.equal(document.getElementById('musicGenreSelect').innerHTML, 'cleared');
  assert.deepEqual(posted, [], 'a result chosen before signing out does not start playing');
  assert.ok(!client.detailItem, 'nor does it open a page');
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

  const searchItem = client.selectSearchItem({ ItemId: 'h1', Type: 'Episode', Name: 'Star Drift' });
  client.selectMediaItem({ Id: 'm2', Type: 'Movie', Name: 'Paper Kite' });
  http.requests[0].resolve({ Id: 'h1', Type: 'Episode', Name: 'Star Drift' });
  await searchItem;

  assert.equal(client.detailItem.Id, 'm2', 'the page of the chosen item stays');
  assert.deepEqual(posted, [], 'the late result does not play over it');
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
  const episode = {
    Id: 'e1',
    Type: 'Episode',
    Name: '<img src=x onerror=alert(1)>',
    SeriesName: '"><script>alert(2)</script>',
    ParentIndexNumber: 1,
    IndexNumber: 2,
  };
  const escapedName = '&lt;img src=x onerror=alert(1)&gt;';
  const escapedSeries = '&quot;&gt;&lt;script&gt;alert(2)&lt;/script&gt;';

  // A poster names the episode, then its series; a wide card the other way round.
  for (const shape of ['poster', 'landscape']) {
    const list = document.getElementById(`${shape}List`);
    list.dataset.shape = shape;
    client.renderMediaList([episode], list);

    const html = list.children[0].innerHTML;
    assert.ok(!html.includes('<img src=x'), shape);
    assert.ok(!html.includes('<script>'), shape);
    assert.ok(!html.includes('"><script'), shape);
    assert.ok(html.includes(escapedName), shape);
    assert.ok(html.includes(escapedSeries), shape);
  }
  assert.ok(
    document.getElementById('posterList').children[0].innerHTML.includes(`${escapedSeries} · S1:E2`)
  );
  assert.ok(
    document
      .getElementById('landscapeList')
      .children[0].innerHTML.includes(`S1:E2 · ${escapedName}`)
  );
});

test('cards give each type its title and subtitle and label the main action', () => {
  const { client, document } = createClient();
  const list = document.getElementById('nextUpList');
  const label = (el) => button(el, '.card-main', 'select').getAttribute('aria-label');

  client.renderMediaList(
    [
      { Id: 'sp', Type: 'Episode', SeriesName: 'Show', ParentIndexNumber: 0, IndexNumber: 0 },
      { Id: 'unk', Type: 'Episode', SeriesName: 'Show' },
      { Id: 's1', Type: 'Series', Name: 'Show', ProductionYear: 2008 },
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

  const [special, unknown, series, album, audio] = list.children;
  assert.match(special.innerHTML, /class="media-title" title="Unknown Title">Unknown Title</);
  assert.match(special.innerHTML, /class="media-subtitle">Show · S0:E0</, 'zero is a real number');
  assert.equal(label(special), 'Unknown Title, Show · S0:E0');
  assert.match(unknown.innerHTML, /class="media-subtitle">Show</);
  assert.doesNotMatch(unknown.innerHTML, /S\?/, 'an unnumbered episode has no code');
  assert.match(series.innerHTML, /class="media-subtitle">2008</);
  assert.equal(label(series), 'Show, 2008');
  assert.match(album.innerHTML, /class="media-subtitle">Ida</, 'an album names its artist');
  assert.equal(label(album), 'Tidewater, Ida');
  assert.equal(label(audio), 'Play: Creek Song');
  assert.doesNotMatch(audio.innerHTML, /media-subtitle/);
  assert.ok(button(audio, '.media-action-btn', 'play'));
  assert.equal(button(series, '.media-action-btn', 'play'), undefined, 'a series does not play');

  // A wide card says what will play, and how far along it is.
  const wide = document.getElementById('continueWatchingList');
  wide.dataset.shape = 'landscape';
  client.renderMediaList(
    [
      {
        Id: 'e1',
        Type: 'Episode',
        Name: 'Pilot',
        SeriesName: 'Show',
        ParentIndexNumber: 1,
        IndexNumber: 2,
        RunTimeTicks: 45 * 600000000,
        UserData: { PlaybackPositionTicks: 10 * 600000000, PlayedPercentage: 22 },
      },
      { Id: 'm1', Type: 'Movie', Name: 'Quiet Harbor', ProductionYear: 1995 },
    ],
    wide
  );
  const [episode, movie] = wide.children;
  assert.equal(episode.classList.contains('card-landscape'), true);
  assert.match(
    episode.innerHTML,
    /class="media-title card-link[^"]*" data-action="page" title="Show"/
  );
  assert.match(episode.innerHTML, /class="media-subtitle">S1:E2 · Pilot</);
  assert.match(episode.innerHTML, /class="media-meta">35m left</);
  assert.equal(label(episode), 'Resume: Show, S1:E2 · Pilot');
  assert.equal(label(movie), 'Play: Quiet Harbor, 1995');
  assert.equal(button(movie, '.media-action-btn', 'play'), undefined, 'the card itself plays');
  assert.ok(button(movie, '.media-action-btn', 'page'), 'a movie has its page one click away');
  assert.doesNotMatch(movie.innerHTML, /data-action="details"/, 'the name replaces the old tool');

  client.renderMediaList([], list);
  assert.match(list.innerHTML, /No items found/);
});

test('clicking the art of a landscape card plays its direct stream', () => {
  const { client, document, posted } = createClient();
  const list = document.getElementById('continueWatchingList');
  list.dataset.shape = 'landscape';
  client.renderMediaList(
    [
      { Id: 'm1', Type: 'Movie', Name: 'Quiet Harbor' },
      { Id: 'm2', Type: 'Movie', Name: 'Paper Kite' },
    ],
    list
  );
  const [first, second] = list.children;

  button(first, '.media-action-btn', 'select').click();
  button(second, '.media-action-btn', 'select').click();

  assert.ok(!client.detailItem, 'the art of a wide card does not open a page');
  assert.deepEqual(posted, [
    { name: 'play-media', data: { streamUrl: streamUrl('Videos', 'm1'), title: 'Quiet Harbor' } },
    { name: 'play-media', data: { streamUrl: streamUrl('Videos', 'm2'), title: 'Paper Kite' } },
  ]);
});

test("a landscape card's name opens the page: an episode's series, a movie's own", () => {
  const { client, document, posted } = createClient();
  const list = document.getElementById('continueWatchingList');
  list.dataset.shape = 'landscape';
  client.renderMediaList(
    [
      { Id: 'e1', Type: 'Episode', Name: 'Pilot', SeriesId: 's1', SeriesName: 'Show' },
      { Id: 'm1', Type: 'Movie', Name: 'Quiet Harbor' },
    ],
    list
  );
  const [episode, movie] = list.children;

  const nameEvent = button(episode, '.media-action-btn', 'page').click();
  assert.equal(nameEvent.stopped, true);
  assert.equal(client.detailItem.Id, 's1', 'the episode opens its series');
  assert.equal(client.detailItem.Type, 'Series');

  movie.click();
  assert.equal(client.detailItem.Id, 'm1', 'the text around the name opens the page too');
  assert.deepEqual(posted, [], 'opening a page plays nothing');
});

test('clicking a poster opens the item page, and an episode poster plays', () => {
  const { client, document, posted } = createClient();
  const list = document.getElementById('moviesList');
  client.renderMediaList(
    [
      { Id: 'm1', Type: 'Movie', Name: 'Quiet Harbor' },
      { Id: 'e1', Type: 'Episode', Name: 'Pilot' },
    ],
    list
  );
  const [movie, episode] = list.children;

  movie.click();

  assert.equal(client.detailItem.Id, 'm1');
  assert.equal(document.getElementById('detailView').style.display, 'block');
  assert.equal(document.getElementById('mainContent').style.display, 'none');
  assert.match(document.getElementById('detailInfo').innerHTML, /detail-title">Quiet Harbor</);
  assert.deepEqual(posted, [], 'opening the page plays nothing');

  episode.click();
  assert.deepEqual(
    posted.map((message) => message.data.streamUrl),
    [streamUrl('Videos', 'e1')]
  );
});

test('card buttons open, play or open the Jellyfin page without bubbling to the card', () => {
  const { client, posted } = createClient();
  const item = client.createMediaItemElement({ Id: 'm1', Type: 'Movie', Name: 'Quiet Harbor' });

  const selectEvent = button(item, '.media-action-btn', 'select').click();
  assert.equal(client.detailItem.Id, 'm1', 'the art opens the page of a poster');
  assert.deepEqual(posted, []);

  const playEvent = button(item, '.media-action-btn', 'play').click();
  const openEvent = button(item, '.media-action-btn', 'open-jellyfin').click();

  // On a wide card the art plays.
  const wide = client.createMediaItemElement(
    { Id: 'm2', Type: 'Movie', Name: 'Paper Kite' },
    'landscape'
  );
  const wideEvent = button(wide, '.media-action-btn', 'select').click();

  for (const event of [selectEvent, playEvent, openEvent, wideEvent]) {
    assert.equal(event.stopped, true);
  }
  assert.deepEqual(posted, [
    { name: 'play-media', data: { streamUrl: streamUrl('Videos', 'm1'), title: 'Quiet Harbor' } },
    {
      name: 'open-external-url',
      data: { url: `${SERVER}/web/index.html#!/details?id=m1`, title: 'Quiet Harbor - Jellyfin' },
    },
    { name: 'play-media', data: { streamUrl: streamUrl('Videos', 'm2'), title: 'Paper Kite' } },
  ]);
});

test('card art comes in the shape of the card', () => {
  const { client } = createClient();
  const img = (id, kind, width) =>
    `${SERVER}/Items/${id}/Images/${kind}?maxWidth=${width}&quality=90`;
  const art = (item, shape) => client.getCardImageUrl(item, shape);

  assert.equal(art({ Id: 'm', ImageTags: { Primary: 'p' } }, 'poster'), img('m', 'Primary', 400));
  assert.equal(
    art(
      {
        Id: 'e',
        Type: 'Episode',
        SeriesId: 's',
        SeriesPrimaryImageTag: 't',
        ImageTags: { Primary: 'p' },
      },
      'poster'
    ),
    img('s', 'Primary', 400),
    'an episode poster shows its series'
  );
  assert.equal(
    art({ Id: 't', AlbumId: 'a', AlbumPrimaryImageTag: 'x' }, 'square'),
    img('a', 'Primary', 400)
  );
  assert.equal(art({ Id: 'm' }, 'poster'), null);

  const episode = { Id: 'e', Type: 'Episode' };
  assert.equal(
    art({ ...episode, ImageTags: { Primary: 'p' } }, 'landscape'),
    img('e', 'Primary', 640)
  );
  assert.equal(art({ ...episode, ParentThumbItemId: 'p' }, 'landscape'), img('p', 'Thumb', 640));
  assert.equal(
    art({ ...episode, ParentBackdropItemId: 'b' }, 'landscape'),
    img('b', 'Backdrop', 640)
  );
  assert.equal(art({ ...episode, SeriesId: 's' }, 'landscape'), img('s', 'Thumb', 640));
  assert.equal(art(episode, 'landscape'), null);

  const movie = { Id: 'm' };
  assert.equal(
    art({ ...movie, ImageTags: { Thumb: 't', Primary: 'p' } }, 'landscape'),
    img('m', 'Thumb', 640)
  );
  assert.equal(art({ ...movie, BackdropImageTags: ['b'] }, 'landscape'), img('m', 'Backdrop', 640));
  assert.equal(
    art({ ...movie, ImageTags: { Primary: 'p' } }, 'landscape'),
    img('m', 'Primary', 640)
  );
  assert.equal(art(movie, 'landscape'), null);

  client.currentServer = null;
  assert.equal(art({ Id: 'm', ImageTags: { Primary: 'p' } }, 'poster'), null);
});

// Jellyfin serves images without authentication, so their URLs never carry
// the access token (it would end up in the webview's cache and logs).
test('music thumbnails fall back from the album to the item, primary to backdrop', () => {
  const { client } = createClient();
  const img = (id, kind, width = 160) =>
    `${SERVER}/Items/${id}/Images/${kind}?maxWidth=${width}&quality=90`;

  assert.equal(client.getMusicThumbnailUrl({ Id: 't', AlbumId: 'a' }), img('a', 'Primary', 96));
  assert.equal(
    client.getMusicThumbnailUrl({ Id: 'ar', BackdropImageTags: ['b'] }),
    img('ar', 'Backdrop', 192)
  );
  assert.equal(client.getMusicThumbnailUrl({ Id: 'x' }), null);

  client.currentServer = null;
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

test('Open in Jellyfin shows a library or folder as a list, a collection on its page', () => {
  const { client } = createClient();
  const url = (version, Type) => {
    client.currentServer = { url: SERVER, version, jellyfinServerId: 'abc' };
    return client.buildJellyfinWebUrl({ Id: 'f1', Type, IsFolder: true }).split('index.html')[1];
  };

  assert.equal(url('10.11.0', 'CollectionFolder'), '#/list?parentId=f1&serverId=abc');
  assert.equal(url('12.0.0', 'Folder'), '#/list?parentId=f1&serverId=abc');
  assert.equal(url('10.10.7', 'Folder'), '#/list.html?parentId=f1&serverId=abc');
  assert.equal(url('10.8.13', 'Folder'), '#!/list.html?parentId=f1&serverId=abc');
  for (const type of ['BoxSet', 'Season', 'Playlist', 'Series', 'MusicAlbum']) {
    assert.equal(url('10.11.0', type), '#/details?id=f1&serverId=abc', type);
  }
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

test('a quiet reload keeps the list on screen and reloads every page loaded so far', async () => {
  const { client, document, http } = createClient();
  const movie = (n) => ({ Id: `m${n}`, Name: `Movie ${n}`, Type: 'Movie' });
  const movies = (from, to) => Array.from({ length: to - from }, (_, i) => movie(from + i));
  document.getElementById('moviesFilterSelect').value = 'unwatched';
  http.reply = (request) =>
    Number(request.params.get('StartIndex')) === 0
      ? { Items: movies(0, 50), TotalRecordCount: 60 }
      : { Items: movies(50, 55), TotalRecordCount: 60 };
  await client.loadMovies();
  const list = document.getElementById('moviesList');
  list.children.at(-1).click();
  await flush();
  assert.equal(list.children.length, 56, '55 movies and Load more');

  http.reply = null;
  const reload = client.loadMovies(0, null, { silent: true });
  assert.equal(list.children.length, 56, 'no loading state while it is out');
  const request = http.requests.at(-1);
  assert.equal(request.params.get('StartIndex'), '0');
  assert.equal(request.params.get('Limit'), '55');
  assert.equal(request.params.get('IsPlayed'), 'false');

  // Movie 3 was watched meanwhile, so the Unwatched filter leaves it out.
  request.resolve({
    Items: movies(0, 56).filter((item) => item.Id !== 'm3'),
    TotalRecordCount: 59,
  });
  await reload;

  const ids = list.children.map((el) => el.dataset.itemId);
  assert.equal(ids.length, 56);
  assert.ok(!ids.includes('m3'));
  assert.equal(list.children.at(-1).textContent, 'Load more (55 of 59)');
});

test('a failed quiet reload keeps the list it had', async () => {
  const { client, document, http } = createClient();
  http.reply = () => ({ Items: [{ Id: 'm1', Name: 'Movie 1', Type: 'Movie' }] });
  await client.loadMovies();

  http.reply = () => {
    throw new Error('offline');
  };
  await client.loadMovies(0, null, { silent: true });

  assert.deepEqual(
    document.getElementById('moviesList').children.map((el) => el.dataset.itemId),
    ['m1']
  );
});

test('a quiet reload leaves a list or page still loading to its own request', async () => {
  const { client, document, http } = createClient();
  const movie = (n) => ({ Id: `m${n}`, Name: `Movie ${n}`, Type: 'Movie' });

  const loading = client.loadMovies();
  await client.loadMovies(0, null, { silent: true });
  assert.equal(http.requests.length, 1);
  http.requests[0].resolve({ Items: [movie(1)], TotalRecordCount: 2 });
  await loading;

  // Had it taken the ticket and failed, Load more would stay at "Loading".
  const list = document.getElementById('moviesList');
  list.children.at(-1).click();
  await client.loadMovies(0, null, { silent: true });
  assert.equal(http.requests.length, 2);
  http.requests[1].resolve({ Items: [movie(2)], TotalRecordCount: 2 });
  await flush();
  assert.deepEqual(
    list.children.map((el) => el.dataset.itemId),
    ['m1', 'm2']
  );
});

test('a Load more reply after a quiet reload replaced the list is dropped', async () => {
  const { client, document, http } = createClient();
  const movie = (n) => ({ Id: `m${n}`, Name: `Movie ${n}`, Type: 'Movie' });
  http.reply = () => ({ Items: [movie(1)], TotalRecordCount: 3 });
  await client.loadMovies();
  const list = document.getElementById('moviesList');

  http.reply = null;
  const reload = client.loadMovies(0, null, { silent: true });
  list.children.at(-1).click();
  const [, quiet, page] = http.requests;
  quiet.resolve({ Items: [movie(1), movie(2)], TotalRecordCount: 3 });
  await reload;
  page.resolve({ Items: [movie(2)], TotalRecordCount: 3 });
  await flush();

  assert.deepEqual(
    list.children.map((el) => el.dataset.itemId),
    ['m1', 'm2', undefined]
  );
  assert.equal(list.children.at(-1).textContent, 'Load more (2 of 3)');
});

test('a page loaded with Load more while a quiet reload is out stays on the list', async () => {
  const { client, document, http } = createClient();
  const movie = (n) => ({ Id: `m${n}`, Name: `Movie ${n}`, Type: 'Movie' });
  http.reply = () => ({ Items: [movie(1)], TotalRecordCount: 3 });
  await client.loadMovies();
  const list = document.getElementById('moviesList');

  http.reply = null;
  const reload = client.loadMovies(0, null, { silent: true });
  list.children.at(-1).click();
  const [, quiet, page] = http.requests;
  // The page answers first; the reload, asked before it, must not replace it.
  page.resolve({ Items: [movie(2)], TotalRecordCount: 3 });
  await flush();
  quiet.resolve({ Items: [movie(1)], TotalRecordCount: 3 });
  await reload;

  assert.deepEqual(
    list.children.map((el) => el.dataset.itemId),
    ['m1', 'm2', undefined]
  );
  assert.equal(list.children.at(-1).textContent, 'Load more (2 of 3)');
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

test('a refresh reloads nothing on a tab without a list or while signed out', async () => {
  const { client, document, http } = createClient();
  showHomeTab(document, 'movies');
  await client.refreshVisibleContent();
  showHomeTab(document, 'search');
  await client.refreshVisibleContent();
  assert.equal(http.requests.length, 0);

  showHomeTab(document);
  client.currentUser = null;
  await client.refreshVisibleContent();
  assert.equal(http.requests.length, 0);
});

test('a refresh on a library tab quietly reloads the list it shows', async () => {
  const { client, document, http } = createClient();
  http.reply = () => ({ Items: [{ Id: 'a1', Name: 'Album 1', Type: 'MusicAlbum' }] });
  await client.loadMusic();
  showHomeTab(document, 'music');
  const list = document.getElementById('musicList');

  http.reply = null;
  const refreshed = client.refreshVisibleContent();
  assert.equal(list.children[0].dataset.itemId, 'a1', 'no loading state while it is out');
  const request = http.requests.at(-1);
  assert.equal(request.params.get('StartIndex'), '0');
  assert.equal(request.params.get('Limit'), '50');
  request.resolve({ Items: [{ Id: 'a2', Name: 'Album 2', Type: 'MusicAlbum' }] });
  await refreshed;

  assert.deepEqual(
    list.children.map((el) => el.dataset.itemId),
    ['a2']
  );
});

test('a refresh on the Songs view quietly reloads the songs it shows', async () => {
  const { client, document, http } = createClient();
  document.getElementById('musicViewSelect').value = 'songs';
  http.reply = () => ({ Items: [{ Id: 't1', Name: 'Song 1', Type: 'Audio' }] });
  await client.loadMusic();
  showHomeTab(document, 'music');
  const list = document.getElementById('musicList');

  http.reply = null;
  const refreshed = client.refreshVisibleContent();
  assert.equal(http.requests.length, 2, 'the songs are asked again');
  assert.equal(list.children[0].dataset.itemId, 't1', 'no loading state while it is out');
  http.requests.at(-1).resolve({ Items: [{ Id: 't2', Name: 'Song 2', Type: 'Audio' }] });
  await refreshed;

  assert.deepEqual(
    list.children.map((el) => el.dataset.itemId),
    ['t2']
  );
});

test('a refresh with a series open asks Next Up again and reloads its season in place', async () => {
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
  client.selectedEpisode = { Id: 'e2', Type: 'Episode', IndexNumber: 2 };
  client.renderEpisodeTarget();
  http.requests.length = 0;

  const list = document.getElementById('episodeList');
  http.reply = null;
  const refreshed = client.refreshVisibleContent();
  assert.deepEqual(
    http.requests.map((r) => [r.path, r.params.get('SeriesId')]),
    [['/Shows/NextUp', 's1']]
  );
  http.requests[0].resolve({
    Items: [{ Id: 'e2', Type: 'Episode', IndexNumber: 2, SeasonId: 'x1' }],
  });
  await flush();
  assert.equal(list.children.length, 2, 'the list stays while reloading');
  assert.deepEqual(
    http.requests.slice(1).map((r) => [r.path, r.params.get('seasonId')]),
    [['/Shows/s1/Episodes', 'x1']]
  );
  http.requests[1].resolve(episodes(true));
  await refreshed;

  const [first, second] = list.children;
  assert.match(first.innerHTML, /data-toggle="played" aria-pressed="true"/);
  assert.equal(second.classList.contains('selected'), true);
  assert.equal(client.selectedEpisode.Id, 'e2');
  assert.notEqual(document.getElementById('playEpisodeBtn').style.display, 'none');

  // A failed quiet reload keeps the list and the target.
  http.reply = () => {
    throw new Error('offline');
  };
  await client.refreshVisibleContent();
  assert.equal(list.children.length, 2);
  assert.equal(client.selectedEpisode.Id, 'e2');
  assert.equal(list.children[1].classList.contains('selected'), true);

  // A next episode that is gone leaves nothing for the main button to play.
  http.reply = byPath({
    '/Shows/NextUp': { Items: [] },
    '/Shows/s1/Episodes': { Items: [{ Id: 'e1', IndexNumber: 1, MediaSources: [{}] }] },
  });
  await client.refreshVisibleContent();
  assert.equal(client.selectedEpisode, null);
  assert.equal(document.getElementById('playEpisodeBtn').style.display, 'none');
  assert.equal(list.children[0].classList.contains('selected'), false);
});

test('a refresh with a series open but no season chosen reloads nothing', async () => {
  const { client, document, http } = createClient();
  showHomeTab(document);
  document.getElementById('episodeSection').style.display = 'block';
  document.getElementById('seasonSelect').value = '';

  await client.refreshVisibleContent();

  assert.equal(http.requests.length, 0);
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

test('search asks for the selected media types and renders the hints as rows', async () => {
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
  assert.equal(movie.classList.contains('list-row'), true);
  assert.match(movie.innerHTML, /class="media-title">Star Drift &lt;3</);
  assert.match(movie.innerHTML, /class="media-subtitle">Movie · 1979</);
  assert.ok(movie.innerHTML.includes(`${SERVER}/Items/h1-thumb/Images/Thumb?maxWidth=240`));
  assert.ok(series.innerHTML.includes(`${SERVER}/Items/h2/Images/Primary?maxWidth=160`));
  assert.match(series.innerHTML, /class="media-subtitle">Series</);
  assert.ok(album.innerHTML.includes(`${SERVER}/Items/h3-bd/Images/Backdrop?maxWidth=240`));
  assert.match(album.innerHTML, /class="media-title">Unknown Title</);
  assert.match(album.innerHTML, /class="media-subtitle">Album</);
  assert.match(album.innerHTML, /row-thumb-square/);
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

test('choosing a search result loads the full item before playing or opening it', async () => {
  const { client, document, http, posted } = createClient();
  http.reply = byPath({
    '/Items/h1': { Id: 'h1', Type: 'Episode', Name: 'Star Drift' },
    '/Items/h2': { Id: 'h2', Type: 'Movie', Name: 'Paper Kite' },
  });
  const hint = { ItemId: 'h1', Type: 'Episode', Name: 'Star Drift' };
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

  // A movie opens its page instead of playing.
  client.createSearchItemElement({ ItemId: 'h2', Type: 'Movie', Name: 'Paper Kite' }).click();
  await flush();
  assert.equal(client.detailItem.Id, 'h2');
  assert.equal(document.getElementById('detailView').style.display, 'block');
  assert.equal(posted.length, 2);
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

test('an item id is URL-encoded in its link and requests and escaped in the card lookup', () => {
  const { client, document, http, posted } = createClient();
  const selectors = [];
  const querySelectorAll = document.querySelectorAll;
  document.querySelectorAll = (selector) => {
    selectors.push(selector);
    return querySelectorAll(selector);
  };
  const item = { Id: 'a"b\\c&d', Type: 'Movie', Name: 'Odd' };

  client.openInJellyfin(item);
  client.selectMediaItem(item);
  client.showUserData(item.Id, { favorite: true });

  assert.equal(posted[0].data.url, `${SERVER}/web/index.html#!/details?id=a%22b%5Cc%26d`);
  assert.equal(http.requests[0].path, '/Items/a%22b%5Cc%26d');
  assert.ok(selectors.includes('[data-item-id="a\\"b\\\\c&d"]'), selectors.join(' | '));
});

test('opening in Jellyfin needs a server and an item', () => {
  const { client, posted } = createClient();

  client.openInJellyfin(null);
  client.currentServer = null;
  client.openInJellyfin({ Id: 'm1', Name: 'Quiet Harbor' });

  assert.equal(posted.length, 0);
});

test('selecting a series opens its page with its seasons', async () => {
  const { client, document, http } = createClient();
  http.reply = byPath({
    '/Shows/s1/Seasons': {
      Items: [
        { Id: 'x1', IndexNumber: 1, Name: 'Season One' },
        { Id: 'x0', IndexNumber: 0, Name: 'Specials' },
        { Id: 'extras', IndexNumber: null, Name: 'Extras' },
        { Id: 'nameless', IndexNumber: null },
      ],
    },
    '/Shows/NextUp': { Items: [] },
    '/Shows/s1/Episodes': { Items: [] },
  });

  client.selectMediaItem({ Id: 's1', Type: 'Series', Name: 'Show' });
  await flush();
  await flush();

  assert.equal(http.requests[0].path, '/Shows/s1/Seasons');
  assert.equal(document.getElementById('detailView').style.display, 'block');
  assert.equal(document.getElementById('episodeSection').style.display, 'block');
  assert.equal(document.getElementById('mainContent').style.display, 'none');
  assert.match(document.getElementById('detailInfo').innerHTML, /detail-title">Show</);
  assert.match(document.getElementById('detailActions').innerHTML, /id="playEpisodeBtn"/);
  assert.equal(
    document.getElementById('playEpisodeBtn').style.display,
    'none',
    'with no next episode the main button stays hidden'
  );

  const select = document.getElementById('seasonSelect');
  assert.deepEqual(
    select.children.map((option) => [option.value, option.textContent]),
    [
      ['x1', 'Season 1'],
      ['x0', 'Season 0'],
      ['extras', 'Extras'],
    ]
  );
  // Without a next episode the page opens on the first numbered season.
  assert.equal(select.value, 'x1');
  const episodes = http.requests.find((request) => request.path === '/Shows/s1/Episodes');
  assert.equal(episodes.params.get('seasonId'), 'x1');
  assert.match(document.getElementById('episodeList').innerHTML, /No episodes found/);
});

test('seasons of a previously opened series are discarded', async () => {
  const { client, document, http } = createClient();
  client.selectedItem = { Id: 'b', Type: 'Series' };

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
  await flush();
  pending('/Shows/b/Episodes').resolve({ Items: [] });
  await second;
  pending('/Shows/NextUp', 'a').resolve({ Items: [{ Id: 'a1e1', SeasonId: 'a1' }] });
  pending('/Shows/a/Seasons').resolve({ Items: [{ Id: 'a1', IndexNumber: 1 }] });
  await first;

  assert.deepEqual(
    document.getElementById('seasonSelect').children.map((option) => option.value),
    ['b1']
  );
  // The stale series' next episode must not open its season either.
  assert.equal(document.getElementById('seasonSelect').value, 'b1');
  assert.equal(
    http.requests.some((request) => request.path === '/Shows/a/Episodes'),
    false
  );
  assert.equal(client.selectedEpisode, null);
});

test('a series opens on the season of its next episode, which its main button plays', async () => {
  const { client, document, http, posted } = createClient();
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
      return {
        Items: [
          { Id: 'e2', SeasonId: 'x2', Type: 'Episode', ParentIndexNumber: 2, IndexNumber: 2 },
        ],
      };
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
  assert.equal(second.classList.contains('selected'), true, 'the next episode is marked');
  assert.equal(client.selectedEpisode.Id, 'e2');

  const play = document.getElementById('playEpisodeBtn');
  assert.notEqual(play.style.display, 'none');
  assert.equal(play.querySelector('.label').textContent, 'Play S2:E2');

  play.click();
  assert.deepEqual(
    posted.map((message) => message.data.streamUrl),
    [streamUrl('Videos', 'e2')]
  );
});

test('a series with no next episode, or a failed Next Up request, opens its first season', async () => {
  for (const nextUp of [{ Items: [] }, new Error('offline')]) {
    const { client, document, http } = createClient();
    http.reply = byPath({
      '/Shows/s1/Seasons': { Items: [{ Id: 'x1', IndexNumber: 1 }] },
      '/Shows/NextUp': nextUp,
      '/Shows/s1/Episodes': { Items: [] },
    });

    client.selectMediaItem({ Id: 's1', Type: 'Series', Name: 'Show' });
    await flush();
    await flush();

    assert.equal(document.getElementById('seasonSelect').value, 'x1');
    assert.ok(http.requests.some((request) => request.path === '/Shows/s1/Episodes'));
    assert.equal(client.selectedEpisode, null);
    assert.equal(document.getElementById('playEpisodeBtn').style.display, 'none');
  }
});

test('the seasons wait for Next Up, so the page opens on the season of the next episode', async () => {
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
  assert.equal(select.children.length, 0, 'no season is offered before Next Up answers');
  assert.equal(select.disabled, true);
  assert.match(select.innerHTML, /Loading seasons/);

  pending('/Shows/NextUp').resolve({ Items: [{ Id: 'e9', SeasonId: 'x2' }] });
  await flush();
  assert.deepEqual(
    select.children.map((option) => option.value),
    ['x1', 'x2']
  );
  assert.equal(select.disabled, false);
  assert.equal(select.value, 'x2');
  pending('/Shows/s1/Episodes').resolve({ Items: [] });
  await opened;
});

test('going back before the seasons and Next Up answer loads and selects nothing', async () => {
  const { client, document, http } = createClient();
  client.openDetail({ Id: 's1', Type: 'Series', Name: 'Show' });
  const pending = (path) => http.requests.find((request) => request.path === path);

  // Back, while both requests are still out.
  assert.equal(client.goBack(), true);
  pending('/Shows/s1/Seasons').resolve({ Items: [{ Id: 'x1', IndexNumber: 1 }] });
  pending('/Shows/NextUp').resolve({ Items: [{ Id: 'e1', SeasonId: 'x1' }] });
  await flush();

  assert.equal(
    document.getElementById('seasonSelect').children.length,
    0,
    'the hidden page gets no seasons'
  );

  assert.equal(
    http.requests.some((request) => request.path.endsWith('/Episodes')),
    false
  );
  assert.equal(client.selectedEpisode, null);
  assert.equal(document.getElementById('episodeSection').style.display, 'none');
  assert.equal(document.getElementById('detailView').style.display, 'none');
  assert.equal(document.getElementById('mainContent').style.display, 'block');
});

test('the next episode is marked when the series opens and stays so through a quiet reload', async () => {
  const { client, document, http, scrolls } = createClient();
  const scrolled = [];
  const createElement = document.createElement;
  document.createElement = (tag) => {
    const el = createElement(tag);
    el.scrollIntoView = (options) => scrolled.push([el.dataset.episodeId, plain(options)]);
    return el;
  };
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
  const marked = () =>
    document
      .getElementById('episodeList')
      .children.filter((row) => row.classList.contains('selected'))
      .map((row) => row.dataset.episodeId);
  assert.deepEqual(marked(), ['e2']);
  const scrollsOnOpen = scrolls.length;

  await client.refreshVisibleContent();
  assert.deepEqual(scrolled, [], 'no row is scrolled to');
  assert.equal(scrolls.length, scrollsOnOpen, 'a quiet reload leaves the scroll position alone');
  assert.equal(client.selectedEpisode.Id, 'e2');
  assert.deepEqual(marked(), ['e2']);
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
  const [row, ...others] = document.getElementById('episodeList').children;
  assert.deepEqual(others, []);
  assert.equal(row.classList.contains('selected'), false);
  assert.equal(client.selectedEpisode, null);
  assert.equal(document.getElementById('playEpisodeBtn').style.display, 'none');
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

test('episodes are listed with unavailable ones marked and not playable', async () => {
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
  assert.ok(pilot.innerHTML.includes('<span class="ep-number">1</span>&lt;b&gt;Pilot&lt;/b&gt;'));
  assert.ok(!pilot.innerHTML.includes('<b>'));
  assert.ok(pilot.innerHTML.includes(`${SERVER}/Items/e1/Images/Primary?maxWidth=400`));
  assert.match(pilot.innerHTML, /42m/);
  assert.match(pilot.innerHTML, /class="ep-main"/);
  assert.deepEqual(
    unavailable.map((el) => [el.dataset.available, el.classList.contains('unavailable')]),
    [
      ['false', true],
      ['false', true],
      ['false', true],
    ]
  );
  assert.ok(unavailable[0].innerHTML.includes('<span class="ep-number">2</span>Episode 2'));
  assert.ok(unavailable[0].innerHTML.includes(`${SERVER}/Items/s1/Images/Thumb?maxWidth=400`));
  assert.ok(unavailable[0].innerHTML.includes('Episode not available on server'));
  assert.doesNotMatch(unavailable[0].innerHTML, /ep-main/);
  assert.equal(unavailable[0].title, 'This episode is not available on the server');
  assert.ok(unavailable[2].innerHTML.includes('Episode ?'));
  assert.doesNotMatch(unavailable[2].innerHTML, /ep-number/);

  unavailable[0].click();
  assert.deepEqual(posted, []);

  // A click on an available episode plays it; the row is not "selected".
  pilot.click();
  assert.ok(!client.selectedEpisode);
  const open = pilot.querySelector('.ep-open').click();
  assert.equal(open.stopped, true);
  assert.deepEqual(
    posted.map((message) => message.name),
    ['play-media', 'open-external-url']
  );
  assert.equal(posted[0].data.streamUrl, streamUrl('Videos', 'e1'));
  assert.equal(posted[1].data.url, `${SERVER}/web/index.html#!/details?id=e1`);
});

test('playing an episode leaves the series page open', async () => {
  const { client, document, posted } = createClient();
  document.getElementById('detailView').style.display = 'block';
  document.getElementById('episodeSection').style.display = 'block';
  document.getElementById('mainContent').style.display = 'none';
  document.getElementById('episodeList').innerHTML = '<div>episodes</div>';
  client.selectedEpisode = { Id: 'e1', Type: 'Episode', Name: 'Pilot' };

  client.playSelectedEpisode();
  await flush();

  assert.equal(posted.length, 1);
  assert.equal(posted[0].data.streamUrl, streamUrl('Videos', 'e1'));
  assert.equal(document.getElementById('detailView').style.display, 'block');
  assert.equal(document.getElementById('episodeSection').style.display, 'block');
  assert.equal(document.getElementById('mainContent').style.display, 'none');
  assert.equal(document.getElementById('episodeList').innerHTML, '<div>episodes</div>');
  assert.equal(client.selectedEpisode.Id, 'e1');

  client.openSelectedEpisodeInJellyfin();
  assert.equal(posted[1].data.url, `${SERVER}/web/index.html#!/details?id=e1`);
});

test('without a selected episode the episode buttons do nothing', () => {
  const { client, posted } = createClient();

  client.playSelectedEpisode();
  client.openSelectedEpisodeInJellyfin();

  assert.equal(posted.length, 0);
});

test('choosing another season keeps the next episode as the main button target', async () => {
  const { client, document, http } = createClient();
  client.selectedItem = { Id: 's1', Type: 'Series' };
  const list = document.getElementById('episodeList');
  const play = () => document.getElementById('playEpisodeBtn');
  const label = () => (play().querySelector('.label') || play()).textContent;
  http.reply = () => ({ Items: [{ Id: 'e1', IndexNumber: 1, MediaSources: [{}] }] });
  await client.loadEpisodes('x1');
  client.selectedEpisode = { Id: 'e1', Type: 'Episode', ParentIndexNumber: 1, IndexNumber: 1 };
  client.renderEpisodeTarget();
  assert.equal(list.children[0].classList.contains('selected'), true);
  assert.notEqual(play().style.display, 'none');
  assert.equal(label(), 'Play S1:E1');

  // Another season lists other episodes; the next episode is still the next one.
  http.reply = () => ({ Items: [{ Id: 'e5', IndexNumber: 5, MediaSources: [{}] }] });
  await client.loadEpisodes('x2');
  assert.equal(list.children[0].classList.contains('selected'), false, 'no row of x2 is marked');
  assert.equal(client.selectedEpisode.Id, 'e1');
  assert.notEqual(play().style.display, 'none');

  http.reply = () => ({ Items: [] });
  await client.loadEpisodes('x3');
  assert.match(list.innerHTML, /No episodes found/);
  assert.equal(client.selectedEpisode.Id, 'e1');
});

test('a quiet reload that finds no next episode and no episodes clears the target', async () => {
  const { client, document, http } = createClient();
  client.selectedItem = { Id: 's1', Type: 'Series' };
  document.getElementById('episodeSection').style.display = 'block';
  document.getElementById('seasonSelect').value = 'x1';
  http.reply = () => ({ Items: [{ Id: 'e1', IndexNumber: 1, MediaSources: [{}] }] });
  await client.loadEpisodes('x1');
  client.selectedEpisode = { Id: 'e1', Type: 'Episode', IndexNumber: 1 };
  client.renderEpisodeTarget();

  http.reply = byPath({ '/Shows/NextUp': { Items: [] }, '/Shows/s1/Episodes': { Items: [] } });
  await client.refreshVisibleContent();

  assert.match(document.getElementById('episodeList').innerHTML, /No episodes found/);
  assert.equal(client.selectedEpisode, null);
  assert.equal(document.getElementById('playEpisodeBtn').style.display, 'none');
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
  assert.equal(list.children[0].classList.contains('card-square'), true);
  assert.match(
    list.children[0].innerHTML,
    /class="media-title" title="Glass Avenue">Glass Avenue</
  );
  assert.match(list.children[0].innerHTML, /class="media-subtitle">Nora Vale · 1959</);

  view.value = 'artists';
  http.reply = () => ({ Items: [{ Id: 'ar1', Type: 'MusicArtist', Name: 'Nora Vale' }] });
  await client.loadMusic();
  assert.equal(http.requests[1].path, '/Artists');
  assert.equal(http.requests[1].params.get('Genres'), 'Jazz');
  assert.equal(list.children[0].classList.contains('card-round'), true);
  assert.match(list.children[0].innerHTML, /class="media-title" title="Nora Vale">Nora Vale</);
  assert.doesNotMatch(list.children[0].innerHTML, /media-subtitle/);

  view.value = 'songs';
  http.reply = () => ({
    Items: [
      {
        Id: 't1',
        Type: 'Audio',
        Name: 'First Light',
        AlbumArtist: 'Nora',
        Album: 'GA',
        RunTimeTicks: 225 * 10000000,
      },
    ],
  });
  await client.loadMusic();
  assert.equal(http.requests[2].params.get('IncludeItemTypes'), 'Audio');
  assert.equal(list.children[0].classList.contains('song-row'), true, 'songs are rows');
  assert.match(list.children[0].innerHTML, /class="media-subtitle">Nora · GA</);
  assert.match(list.children[0].innerHTML, /class="row-duration">3:45</);
  assert.match(list.children[0].innerHTML, /aria-label="Play: First Light"/);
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

test('choosing an artist opens their page with their albums', async () => {
  const { client, document, http } = createClient();
  const artist = { Id: 'ar1', Type: 'MusicArtist', Name: 'North/South & <Friends>' };
  const item = client.createMusicItemElement(artist, 'artist');
  http.reply = () => ({ Items: [] });

  button(item, '.media-action-btn', 'select').click();
  await flush();

  const [request] = http.requests;
  assert.equal(request.params.get('AlbumArtistIds'), 'ar1');
  assert.equal(request.params.get('IncludeItemTypes'), 'MusicAlbum');
  assert.equal(document.getElementById('detailView').style.display, 'block');
  assert.equal(document.getElementById('artistAlbumsSection').style.display, 'block');
  assert.equal(document.getElementById('mainContent').style.display, 'none');
  const info = document.getElementById('detailInfo').innerHTML;
  assert.ok(info.includes('North/South &amp; &lt;Friends&gt;'));
  assert.ok(!info.includes('<Friends>'));
  assert.ok(
    document
      .getElementById('artistAlbumsList')
      .innerHTML.includes('No albums found for North/South &amp; &lt;Friends&gt;')
  );

  http.reply = () => ({ Items: [{ Id: 'al1', Type: 'MusicAlbum', Name: 'Low Tide' }] });
  await client.showArtistAlbums(artist);
  assert.equal(document.getElementById('artistAlbumsList').children[0].dataset.itemId, 'al1');

  http.reply = () => {
    throw new Error('offline');
  };
  await client.showArtistAlbums(artist);
  assert.match(document.getElementById('artistAlbumsList').innerHTML, /Failed to load albums/);
});

test('choosing an album opens its page with its tracks, and clicking a track plays it', async () => {
  const { client, document, http, posted } = createClient();
  const album = { Id: 'al1', Type: 'MusicAlbum', Name: 'Glass Avenue', AlbumArtist: 'Nora Vale' };
  http.reply = () => ({
    Items: [
      { Id: 't1', Type: 'Audio', Name: 'First <Light>', IndexNumber: 1, Artists: ['Nora', 'Teo'] },
      { Id: 't2', Type: 'Audio', AlbumArtist: 'Nora Vale', RunTimeTicks: 9 * 600000000 },
    ],
  });

  client.createMusicItemElement(album, 'album').click();
  assert.equal(
    document.getElementById('playAllTracksBtn').disabled,
    true,
    'Play All waits for the tracks'
  );
  await flush();

  assert.equal(http.requests[0].params.get('ParentId'), 'al1');
  assert.equal(document.getElementById('albumTracksSection').style.display, 'block');
  assert.equal(document.getElementById('detailView').style.display, 'block');
  assert.equal(document.getElementById('mainContent').style.display, 'none');
  const info = document.getElementById('detailInfo').innerHTML;
  assert.match(info, /detail-title">Glass Avenue</);
  assert.match(info, /Nora Vale/);
  assert.match(document.getElementById('detailActions').innerHTML, /id="openAlbumInJellyfinBtn"/);
  assert.equal(document.getElementById('playAllTracksBtn').disabled, false);
  assert.equal(client.selectedAlbum, album);
  assert.equal(client.albumTracks.length, 2);

  const [first, second] = document.getElementById('albumTracksList').children;
  assert.ok(first.innerHTML.includes('First &lt;Light&gt;'));
  assert.match(first.innerHTML, /track-artist">Nora, Teo</);
  assert.match(second.innerHTML, /track-number">2</);
  assert.match(second.innerHTML, /Track 2/);
  assert.doesNotMatch(second.innerHTML, /track-artist/, 'the album artist is not repeated');
  assert.match(second.innerHTML, /track-duration">9:00</);

  second.click();
  assert.equal(second.classList.contains('selected'), true);
  assert.equal(client.selectedTrack.Id, 't2');
  assert.deepEqual(posted, [
    { name: 'play-media', data: { streamUrl: streamUrl('Audio', 't2'), title: 'Unknown Title' } },
  ]);

  document.getElementById('openAlbumInJellyfinBtn').click();
  assert.equal(posted[1].data.url, `${SERVER}/web/index.html#!/details?id=al1`);
  document.getElementById('playAllTracksBtn').click();
  assert.equal(posted[2].name, 'play-media-list');
  assert.deepEqual(
    posted[2].data.items.map((entry) => entry.title),
    ['First <Light>', 'Unknown Title']
  );
});

test('playing a track keeps the album page open', async () => {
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
  assert.equal(document.getElementById('detailView').style.display, 'block');
  assert.equal(document.getElementById('mainContent').style.display, 'none');
});

test('an album without tracks or with a failed request says so', async () => {
  const { client, document, http } = createClient();
  const list = document.getElementById('albumTracksList');

  http.reply = () => ({ Items: [] });
  await client.showAlbumTracks({ Id: 'al1', Name: 'Empty' });
  assert.match(list.innerHTML, /No tracks found/);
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

test('going back from an album page resets album state and shows the lists again', async () => {
  const { client, document, http, posted } = createClient();
  http.reply = () => ({ Items: [{ Id: 't1', Type: 'Audio', Name: 'First Light' }] });
  client.openDetail({ Id: 'al1', Type: 'MusicAlbum', Name: 'Empty' });
  await flush();
  assert.equal(client.albumTracks.length, 1);

  assert.equal(client.goBack(), true);

  assert.equal(document.getElementById('albumTracksSection').style.display, 'none');
  assert.equal(document.getElementById('detailView').style.display, 'none');
  assert.equal(document.getElementById('mainContent').style.display, 'block');
  assert.equal(document.getElementById('albumTracksList').innerHTML, '');
  assert.equal(client.selectedAlbum, null);
  assert.equal(client.albumTracks.length, 0);

  client.openAlbumInJellyfin();
  client.playAllAlbumTracks();
  assert.equal(posted.length, 0);
});

test('Back returns to the page before, and then to the list', async () => {
  const { client, document, http } = createClient();
  http.reply = () => ({ Items: [] });
  const artist = { Id: 'ar1', Type: 'MusicArtist', Name: 'Nora Vale' };
  const album = { Id: 'al1', Type: 'MusicAlbum', Name: 'Glass Avenue' };

  client.openDetail(artist);
  client.openDetail(album);
  assert.equal(client.detailItem, album);
  assert.equal(document.getElementById('albumTracksSection').style.display, 'block');
  assert.equal(document.getElementById('artistAlbumsSection').style.display, 'none');

  assert.equal(client.goBack(), true);
  assert.equal(client.detailItem.Id, 'ar1');
  assert.equal(document.getElementById('artistAlbumsSection').style.display, 'block');
  assert.equal(document.getElementById('albumTracksSection').style.display, 'none');

  assert.equal(client.goBack(), true);
  assert.equal(client.detailItem, null);
  assert.equal(document.getElementById('detailView').style.display, 'none');
  assert.equal(document.getElementById('mainContent').style.display, 'block');
  assert.equal(client.goBack(), false, 'nothing to go back from on the lists');
  await flush();
});

test('an item page fills in the full item when it arrives, with every name escaped', async () => {
  const { client, document, http } = createClient();
  client.openDetail({ Id: 'm1', Type: 'Movie', Name: 'Quiet Harbor', ProductionYear: 1995 });
  const info = document.getElementById('detailInfo');
  assert.match(info.innerHTML, /detail-title">Quiet Harbor</);
  assert.doesNotMatch(info.innerHTML, /detail-overview/);

  const [request] = http.requests;
  assert.equal(request.path, '/Items/m1');
  assert.equal(request.params.get('userId'), 'user-1');
  request.resolve({
    Id: 'm1',
    Type: 'Movie',
    Name: '<b>Quiet Harbor</b>',
    Overview: '<script>alert(1)</script>',
    Genres: ['Drama', 'A & B'],
    OfficialRating: 'PG',
    CommunityRating: 7.84,
    RunTimeTicks: 170 * 600000000,
  });
  await flush();

  assert.ok(info.innerHTML.includes('&lt;b&gt;Quiet Harbor&lt;/b&gt;'));
  assert.ok(info.innerHTML.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!info.innerHTML.includes('<script>'));
  assert.ok(!info.innerHTML.includes('<b>'));
  assert.match(info.innerHTML, /rating-badge">PG</);
  assert.match(info.innerHTML, /★ 7\.8/);
  assert.match(info.innerHTML, /2h 50m/);
  assert.match(info.innerHTML, /Ends at/);
  assert.match(info.innerHTML, /detail-genres">Drama · A &amp; B</);
  assert.equal(client.detailItem.Name, '<b>Quiet Harbor</b>');
});

test('hiding the main content closes the item page without reopening the list', () => {
  const { client, document } = createClient();
  const ids = ['mainContent', 'detailView', 'episodeSection', 'albumTracksSection'];
  for (const id of ids) document.getElementById(id).style.display = 'block';

  client.hideMainContent();

  for (const id of ids) {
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
  const { client, document, http, writes, posted } = createWriteClient();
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

  assert.equal(event.stopped, true, 'the row must not play');
  assert.ok(!client.selectedEpisode);
  assert.equal(posted.length, 1, 'only the change reaches the plugin');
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

test('opening a page cancels a search result still being looked up', async () => {
  const { client, http, posted } = createClient();

  const searchItem = client.selectSearchItem({ ItemId: 'h1', Type: 'Movie', Name: 'Star Drift' });
  client.openDetail({ Id: 'm2', Type: 'Movie', Name: 'Paper Kite' });
  http.requests[0].resolve({ Id: 'h1', Type: 'Movie', Name: 'Star Drift' });
  await searchItem;

  assert.equal(client.detailItem.Id, 'm2', 'the page that was opened stays');
  assert.deepEqual(posted, []);
});

test('leaving a page cancels a search result still being looked up', async () => {
  const { client, document, http } = createClient();

  const searchItem = client.selectSearchItem({ ItemId: 'h1', Type: 'Movie', Name: 'Star Drift' });
  // What a tab click does.
  client.closeDetail();
  http.requests[0].resolve({ Id: 'h1', Type: 'Movie', Name: 'Star Drift' });
  await searchItem;

  assert.equal(client.detailItem, null, 'the late result does not open its page');
  assert.notEqual(document.getElementById('detailView').style.display, 'block');
});

test('playing something cancels a search result still being looked up', async () => {
  const { client, http, posted } = createClient();

  const searchItem = client.selectSearchItem({ ItemId: 'h1', Type: 'Episode', Name: 'Star Drift' });
  client.playMedia({ Id: 'e2', Type: 'Episode', Name: 'Paper Kite' });
  http.requests[0].resolve({ Id: 'h1', Type: 'Episode', Name: 'Star Drift' });
  await searchItem;

  assert.deepEqual(
    posted.map((message) => message.data.streamUrl),
    [streamUrl('Videos', 'e2')],
    'only the episode that was played plays'
  );
});

test('a refresh does not reload a season the series page has moved away from', async () => {
  const { client, document, http } = createClient();
  showHomeTab(document);
  client.selectedItem = { Id: 's1', Type: 'Series' };
  document.getElementById('episodeSection').style.display = 'block';
  document.getElementById('seasonSelect').value = 'x1';
  const seasons = {
    x1: { Items: [{ Id: 'e11', IndexNumber: 1, MediaSources: [{}] }] },
    x2: { Items: [{ Id: 'e21', IndexNumber: 1, MediaSources: [{}] }] },
  };
  http.reply = (request) => seasons[request.params.get('seasonId')];
  await client.loadEpisodes('x1');
  http.requests.length = 0;

  http.reply = null;
  const refreshed = client.refreshVisibleContent();
  assert.equal(http.requests[0].path, '/Shows/NextUp');
  // The season is changed while Next Up is still being asked.
  document.getElementById('seasonSelect').value = 'x2';
  const loaded = client.loadEpisodes('x2');
  http.requests[1].resolve(seasons.x2);
  await loaded;
  http.reply = (request) => seasons[request.params.get('seasonId')];
  http.requests[0].resolve({ Items: [{ Id: 'e11', Type: 'Episode', SeasonId: 'x1' }] });
  await refreshed;

  const list = document.getElementById('episodeList');
  assert.equal(list.children[0].dataset.itemId, 'e21', 'the list stays on the season chosen');
  assert.deepEqual(
    http.requests.slice(2).map((r) => [r.path, r.params.get('seasonId')]),
    [],
    'nothing is asked for the season left'
  );
});

test('Play All is enabled when the album tracks arrive before the full album', async () => {
  const { client, document, http } = createClient();
  client.openDetail({ Id: 'al1', Type: 'MusicAlbum', Name: 'Glass Avenue' });
  const tracks = http.requests.find((r) => r.path === '/Items');
  const album = http.requests.find((r) => r.path === '/Items/al1');

  tracks.resolve({ Items: [{ Id: 't1', Type: 'Audio', Name: 'First Light' }] });
  await flush();
  assert.equal(document.getElementById('playAllTracksBtn').disabled, false);
  album.resolve({ Id: 'al1', Type: 'MusicAlbum', Name: 'Glass Avenue', Overview: 'Slow.' });
  await flush();

  assert.match(document.getElementById('detailInfo').innerHTML, /Slow\./, 'the album filled in');
  assert.equal(document.getElementById('playAllTracksBtn').disabled, false);
});

test('Play All is enabled when the full album arrives before the album tracks', async () => {
  const { client, document, http } = createClient();
  client.openDetail({ Id: 'al1', Type: 'MusicAlbum', Name: 'Glass Avenue' });
  const tracks = http.requests.find((r) => r.path === '/Items');
  const album = http.requests.find((r) => r.path === '/Items/al1');

  album.resolve({ Id: 'al1', Type: 'MusicAlbum', Name: 'Glass Avenue', Overview: 'Slow.' });
  await flush();
  assert.equal(document.getElementById('playAllTracksBtn').disabled, true, 'nothing to play yet');
  tracks.resolve({ Items: [{ Id: 't1', Type: 'Audio', Name: 'First Light' }] });
  await flush();

  assert.equal(document.getElementById('playAllTracksBtn').disabled, false);
});

function createKeyboardClient() {
  const env = createClient();
  const { document } = env;
  const searchTab = document.getElementById('searchTabButton');
  searchTab.classList.add('tab-button');
  searchTab.dataset.tab = 'search';
  env.searchClicks = 0;
  searchTab.addEventListener('click', () => (env.searchClicks += 1));
  env.press = (key) => {
    const event = {
      key,
      metaKey: true,
      altKey: false,
      ctrlKey: false,
      target: { tagName: 'BODY' },
      prevented: false,
      preventDefault() {
        this.prevented = true;
      },
    };
    env.client.handleKeydown(event);
    return event;
  };
  return env;
}

test('Cmd+F opens Search, and does nothing while the sign-in dialog is open', () => {
  const env = createKeyboardClient();
  const { document } = env;

  assert.equal(env.press('f').prevented, true);
  assert.equal(env.searchClicks, 1, 'Search is shown when signed in');

  document.getElementById('loginSection').style.display = 'block';
  const event = env.press('f');
  assert.equal(env.searchClicks, 1, 'the dialog keeps the page behind it as it is');
  assert.equal(event.prevented, false);
});

test('Cmd+[ goes back, and does nothing while the sign-in dialog is open', () => {
  const env = createKeyboardClient();
  const { client, document } = env;
  client.openDetail({ Id: 'm1', Type: 'Movie', Name: 'Quiet Harbor' });

  document.getElementById('loginSection').style.display = 'block';
  assert.equal(env.press('[').prevented, false);
  assert.equal(client.detailItem.Id, 'm1', 'the page stays open behind the dialog');
  assert.equal(document.getElementById('detailView').style.display, 'block');

  document.getElementById('loginSection').style.display = 'none';
  assert.equal(env.press('[').prevented, true);
  assert.equal(client.detailItem, null);
  assert.equal(document.getElementById('detailView').style.display, 'none');
});

test('Back to an artist page scrolls again once its albums are listed', async () => {
  const { client, http, scrolls, window } = createClient();
  const artist = { Id: 'ar1', Type: 'MusicArtist', Name: 'Nora Vale' };
  http.reply = () => ({ Items: [{ Id: 'al1', Type: 'MusicAlbum', Name: 'Glass Avenue' }] });
  client.openDetail(artist);
  await flush();
  window.scrollY = 640;
  client.openDetail({ Id: 'al1', Type: 'MusicAlbum', Name: 'Glass Avenue' });
  await flush();

  http.reply = null;
  http.requests.length = 0;
  scrolls.length = 0;
  client.goBack();
  assert.equal(client.detailItem.Id, 'ar1');
  assert.deepEqual(
    plain(scrolls.at(-1)),
    { top: 640, behavior: 'instant' },
    'the page scrolls at once'
  );
  const afterOpening = scrolls.length;

  const albums = http.requests.find((r) => r.params.get('AlbumArtistIds') === 'ar1');
  albums.resolve({ Items: [{ Id: 'al1', Type: 'MusicAlbum', Name: 'Glass Avenue' }] });
  await flush();

  assert.equal(scrolls.length, afterOpening + 1, 'and again when the albums are in');
  assert.deepEqual(plain(scrolls.at(-1)), { top: 640, behavior: 'instant' });

  // Only once: later loads do not pull the page back.
  http.reply = () => ({ Items: [] });
  await client.showArtistAlbums(artist);
  assert.equal(scrolls.length, afterOpening + 1);
});

test('Back to an album page scrolls again once its tracks are listed', async () => {
  const { client, http, scrolls, window } = createClient();
  const album = { Id: 'al1', Type: 'MusicAlbum', Name: 'Glass Avenue' };
  http.reply = () => ({ Items: [{ Id: 't1', Type: 'Audio', Name: 'First Light' }] });
  client.openDetail(album);
  await flush();
  window.scrollY = 480;
  client.openDetail({ Id: 'ar1', Type: 'MusicArtist', Name: 'Nora Vale' });
  await flush();

  http.reply = null;
  http.requests.length = 0;
  scrolls.length = 0;
  client.goBack();
  assert.equal(client.detailItem.Id, 'al1');
  const afterOpening = scrolls.length;

  const tracks = http.requests.find((r) => r.params.get('ParentId') === 'al1');
  tracks.resolve({ Items: [{ Id: 't1', Type: 'Audio', Name: 'First Light' }] });
  await flush();

  assert.equal(scrolls.length, afterOpening + 1, 'the page scrolls when the tracks are in');
  assert.deepEqual(plain(scrolls.at(-1)), { top: 480, behavior: 'instant' });
});

test('the Home row scroll buttons are named by a key the translations can fill in later', () => {
  const { client, document } = createClient();
  const holder = document.getElementById('continueRowScroll');
  holder.classList.add('row-scroll');
  holder.dataset.row = 'continueRow';
  const head = document.createElement('div');
  head.appendChild(holder);
  document.getElementById('continueRow');

  client.setupViewControls();

  const arrows = holder.querySelectorAll('.row-arrow');
  assert.deepEqual(
    arrows.map((arrow) => [arrow.dataset.way, arrow.dataset.i18nTitle]),
    [
      ['back', 'sidebar.row.back'],
      ['forward', 'sidebar.row.forward'],
    ]
  );
  assert.equal(head.children.at(-1).className, 'row-more', 'every row gets one');
});

test('a row in a slim sidebar shows the rest on request, and folds back', () => {
  const { client, document } = createClient();
  const list = document.getElementById('nextUpList');
  const placed = [];
  const holder = { after: (element) => placed.push(element) };

  client.addRowMore(holder, list);
  const [more] = placed;
  assert.equal(more.className, 'row-more');
  assert.equal(more.getAttribute('aria-controls'), 'nextUpList');
  assert.equal(more.textContent, 'Show all');
  assert.equal(more.dataset.i18n, 'sidebar.row.showAll', 'translated once the strings arrive');
  assert.equal(more.getAttribute('aria-expanded'), 'false');
  assert.equal(list.classList.contains('expanded'), false);

  more.click();
  assert.equal(list.classList.contains('expanded'), true);
  assert.equal(more.textContent, 'Show less');
  assert.equal(more.getAttribute('aria-expanded'), 'true');

  more.click();
  assert.equal(list.classList.contains('expanded'), false);
  assert.equal(more.textContent, 'Show all');
});

test('an item watched before and started again shows where it was left, not a tick', () => {
  const { client } = createClient();
  const rewatch = {
    Id: 'e1',
    Type: 'Episode',
    Name: 'Earthfall',
    SeriesName: 'Pioneer One',
    RunTimeTicks: 30 * 600000000,
    UserData: { Played: true, PlaybackPositionTicks: 14 * 600000000, PlayedPercentage: 48 },
  };
  const watched = { Id: 'm1', Type: 'Movie', Name: 'Quiet Harbor', UserData: { Played: true } };

  const card = client.createMediaItemElement(rewatch, 'landscape');
  assert.match(card.innerHTML, /class="card-progress"><span style="width: 48%"/);
  assert.doesNotMatch(card.innerHTML, /card-badge-played/);
  assert.match(
    card.innerHTML,
    /data-toggle="played"[^>]*aria-pressed="true"/,
    'still marked watched'
  );

  const done = client.createMediaItemElement(watched, 'poster');
  assert.match(done.innerHTML, /card-badge-played/);
  assert.doesNotMatch(done.innerHTML, /card-progress/);

  const row = client.createEpisodeElement(rewatch, { Id: 's1' });
  assert.match(row.innerHTML, /class="card-progress"><span style="width: 48%"/);
});

test('a Home row is marked when it holds more than a slim sidebar shows, or nothing', () => {
  const { client, document } = createClient();
  const list = document.getElementById('continueWatchingList');
  list.dataset.shape = 'landscape';
  const row = document.createElement('section');
  list.closest = (selector) => (selector === '.home-row' ? row : null);
  const episodes = (count) =>
    Array.from({ length: count }, (_, i) => ({ Id: `e${i}`, Type: 'Episode', Name: `E${i}` }));

  client.renderMediaList(episodes(5), list);
  assert.equal(row.classList.contains('has-more'), true, 'Show all for the fifth');
  assert.equal(row.classList.contains('is-empty'), false);

  client.renderMediaList(episodes(4), list);
  assert.equal(row.classList.contains('has-more'), false, 'four fit');

  client.renderMediaList([], list);
  assert.equal(row.classList.contains('is-empty'), true);
  assert.equal(row.classList.contains('has-more'), false);

  const posters = document.getElementById('recentList');
  posters.dataset.shape = 'poster';
  const recentRow = document.createElement('section');
  posters.closest = () => recentRow;
  client.renderMediaList(episodes(6), posters);
  assert.equal(recentRow.classList.contains('has-more'), false, 'six posters fit');
  client.renderMediaList(episodes(7), posters);
  assert.equal(recentRow.classList.contains('has-more'), true);
});

test('Continue Watching with nothing to resume marks its row empty', async () => {
  const { client, document, http } = createClient();
  const list = document.getElementById('continueWatchingList');
  const row = document.createElement('section');
  list.closest = () => row;
  http.reply = () => ({ Items: [] });

  await client.loadContinueWatching();

  assert.equal(row.classList.contains('is-empty'), true);
});

test('a watched card carries the class its tick is shown by, and follows the toggle', () => {
  const { client } = createClient();
  const card = client.createMediaItemElement({
    Id: 'm1',
    Type: 'Movie',
    Name: 'Quiet Harbor',
    UserData: { Played: true },
  });
  assert.equal(card.classList.contains('is-played'), true);

  const played = { closest: () => card, setAttribute() {} };
  client.renderUserDataToggle(played, 'played', false);
  assert.equal(card.classList.contains('is-played'), false);
  client.renderUserDataToggle(played, 'played', true);
  assert.equal(card.classList.contains('is-played'), true);

  // Favorite leaves the tick alone.
  client.renderUserDataToggle({ closest: () => card, setAttribute() {} }, 'favorite', false);
  assert.equal(card.classList.contains('is-played'), true);
});

test('the account button shows a connect in progress or a failed switch', () => {
  const { client, document } = createClient();
  client.currentServer = { ...client.currentServer, name: 'A' };
  const status = document.getElementById('serverStatus');
  const account = document.getElementById('accountBtn');
  const detail = document.getElementById('accountDetail');

  status.className = 'server-status connected';
  status.textContent = 'Connected to A as Ann';
  client.renderAccount();
  assert.equal(detail.textContent, 'Ann');
  assert.equal(account.classList.contains('error'), false);

  status.className = 'server-status connecting';
  status.textContent = 'Connecting...';
  client.renderAccount();
  assert.equal(detail.textContent, 'Connecting...');
  assert.equal(account.classList.contains('connecting'), true);

  status.className = 'server-status error';
  status.textContent = 'Connection failed (still connected to A)';
  client.renderAccount();
  assert.equal(detail.textContent, 'Connection failed (still connected to A)');
  assert.equal(account.classList.contains('error'), true);
  assert.equal(account.classList.contains('connecting'), false);
});

test('a Home row filled while hidden gets its scroll buttons once it is shown', () => {
  const { client, document, resizeObservers } = createClient();
  const holder = document.getElementById('recentRowScroll');
  holder.classList.add('row-scroll');
  holder.dataset.row = 'recentList';
  document.createElement('div').appendChild(holder);
  const list = document.getElementById('recentList');

  client.setupViewControls();
  const back = { disabled: false };
  const forward = { disabled: false };
  holder.querySelector = (selector) => (selector.includes('back') ? back : forward);

  // Rendered while Home was not on screen: nothing to measure.
  Object.assign(list, { scrollWidth: 0, clientWidth: 0, scrollLeft: 0 });
  client.updateRowArrows(list);
  assert.equal(holder.classList.contains('scrollable'), false);

  // Home is shown again: the row gets its size.
  const observer = resizeObservers.find((o) => o.targets.includes(list));
  assert.ok(observer, 'the row is watched for size changes');
  Object.assign(list, { scrollWidth: 2400, clientWidth: 800 });
  observer.callback();
  assert.equal(holder.classList.contains('scrollable'), true);
  assert.equal(forward.disabled, false);
});

// The page's own controls: the account panel, Esc, bylines and the overview.

function createViewClient() {
  const env = createClient();
  const { document, client } = env;
  document.body = new FakeElement('body');
  env.documentListeners = {};
  document.addEventListener = (type, listener) => {
    (env.documentListeners[type] ||= []).push(listener);
  };
  env.loginClosed = 0;
  env.quickConnectCancelled = 0;
  client.cancelQuickConnect = () => (env.quickConnectCancelled += 1);
  client.hideLoginForm = () => {
    env.loginClosed += 1;
    document.getElementById('loginSection').style.display = 'none';
  };
  env.key = (key, { tagName = 'BODY', metaKey = false } = {}) => {
    const event = {
      key,
      metaKey,
      altKey: false,
      ctrlKey: false,
      target: { tagName },
      prevented: false,
      preventDefault() {
        this.prevented = true;
      },
    };
    client.handleKeydown(event);
    return event;
  };
  return env;
}

test('the account accountButton opens and closes the account panel while signed in', () => {
  const env = createViewClient();
  const { client, document } = env;
  document.body.classList.add('signed-in');
  client.setupViewControls();
  const section = document.getElementById('serverSection');
  const accountButton = document.getElementById('accountBtn');

  const click = accountButton.click();
  assert.equal(click.stopped, true, 'the click does not reach the page, which would close it');
  assert.equal(section.classList.contains('open'), true);
  assert.equal(accountButton.getAttribute('aria-expanded'), 'true');

  accountButton.click();
  assert.equal(section.classList.contains('open'), false);
  assert.equal(accountButton.getAttribute('aria-expanded'), 'false');
});

test('a click elsewhere on the page closes the account panel', () => {
  const env = createViewClient();
  const { client, document } = env;
  document.body.classList.add('signed-in');
  client.setupViewControls();
  const section = document.getElementById('serverSection');
  const pageClick = (target) => env.documentListeners.click.forEach((fn) => fn({ target }));

  pageClick({});
  assert.equal(section.classList.contains('open'), false, 'a closed panel stays closed');

  client.toggleAccountPanel();
  section.contains = (target) => target === section;
  pageClick(section);
  assert.equal(section.classList.contains('open'), true, 'a click inside keeps it open');

  pageClick({});
  assert.equal(section.classList.contains('open'), false);
  assert.equal(document.getElementById('accountBtn').getAttribute('aria-expanded'), 'false');
});

test('signed out, the account button scrolls to the server list instead of a panel', () => {
  const { client, document } = createViewClient();
  const section = document.getElementById('serverSection');
  const scrolled = [];
  section.scrollIntoView = (options) => scrolled.push(plain(options));

  client.toggleAccountPanel();

  assert.deepEqual(scrolled, [{ block: 'start' }]);
  assert.equal(section.classList.contains('open'), false);
});

test('Esc closes the account panel first, then the sign-in, then the page', () => {
  const env = createViewClient();
  const { client, document } = env;
  document.body.classList.add('signed-in');
  client.openDetail({ Id: 'm1', Type: 'Movie', Name: 'Quiet Harbor' });
  document.getElementById('loginSection').style.display = 'block';
  client.toggleAccountPanel();

  assert.equal(env.key('Escape').prevented, true);
  assert.equal(document.getElementById('serverSection').classList.contains('open'), false);
  assert.equal(env.loginClosed, 0, 'one thing at a time');

  assert.equal(env.key('Escape').prevented, true);
  assert.equal(env.quickConnectCancelled, 1, 'a Quick Connect code stops being polled');
  assert.equal(env.loginClosed, 1);
  assert.equal(client.detailItem.Id, 'm1', 'the page behind stays open');

  assert.equal(env.key('Escape').prevented, true);
  assert.equal(client.detailItem, null);

  assert.equal(env.key('Escape').prevented, false, 'nothing left to close');
});

test('Esc in a text field leaves the page open', () => {
  const env = createViewClient();
  const { client } = env;
  client.openDetail({ Id: 'm1', Type: 'Movie', Name: 'Quiet Harbor' });

  assert.equal(env.key('Escape', { tagName: 'INPUT' }).prevented, false);
  assert.equal(client.detailItem.Id, 'm1');
});

test('shortcuts with other modifiers, or without Cmd, do nothing', () => {
  const env = createViewClient();
  const { client } = env;
  client.openDetail({ Id: 'm1', Type: 'Movie', Name: 'Quiet Harbor' });

  assert.equal(env.key('[').prevented, false, 'without Cmd');
  assert.equal(env.key('[', { metaKey: true, tagName: 'INPUT' }).prevented, false, 'typing');
  assert.equal(client.detailItem.Id, 'm1');

  client.currentUser = null;
  assert.equal(env.key('f', { metaKey: true }).prevented, false, 'no search when signed out');
});

test('Back from a page returns the keyboard to the card it was opened from', () => {
  const { client, document } = createViewClient();
  const focused = [];
  document.activeElement = { isConnected: true, focus: (options) => focused.push(plain(options)) };
  client.openDetail({ Id: 'm1', Type: 'Movie', Name: 'Quiet Harbor' });

  client.goBack();

  assert.deepEqual(focused, [{ preventScroll: true }]);
  assert.equal(document.getElementById('mainContent').style.display, 'block');
});

test('a card no longer on the page does not take the focus back', () => {
  const { client, document } = createViewClient();
  let focused = 0;
  document.activeElement = { isConnected: false, focus: () => (focused += 1) };
  client.openDetail({ Id: 'm1', Type: 'Movie', Name: 'Quiet Harbor' });

  client.goBack();

  assert.equal(focused, 0);
});

test("an album page names its artists, and the name opens the artist's page", () => {
  const { client, document } = createViewClient();
  client.renderDetailInfo({
    Id: 'al1',
    Type: 'MusicAlbum',
    Name: 'Glass Avenue',
    AlbumArtists: [
      { Id: 'ar1', Name: 'Nora Vale' },
      { Id: 'ar2', Name: 'Ivo <Lind>' },
    ],
  });
  const info = document.getElementById('detailInfo');
  assert.match(
    info.innerHTML,
    /<button class="detail-link" data-artist-id="ar1">Nora Vale, Ivo &lt;Lind&gt;<\/button>/
  );

  const opened = [];
  client.openDetail = (item) => opened.push(item);
  info.querySelector('.detail-link').click();

  assert.deepEqual(
    opened.map(({ Id, Type }) => [Id, Type]),
    [['ar1', 'MusicArtist']]
  );
});

test('an album artist without an id is shown as plain text', () => {
  const { client, document } = createViewClient();
  client.renderDetailInfo({
    Id: 'al1',
    Type: 'MusicAlbum',
    Name: 'Glass Avenue',
    AlbumArtist: 'Nora & Friends',
  });
  const info = document.getElementById('detailInfo');

  assert.match(info.innerHTML, /<div class="detail-byline">Nora &amp; Friends<\/div>/);
  assert.equal(info.querySelector('.detail-link'), null);
});

test('an episode page names its series and episode', () => {
  const { client, document } = createViewClient();
  const episode = {
    Id: 'e1',
    Type: 'Episode',
    Name: 'Pilot',
    SeriesName: 'Harbor Lights',
    ParentIndexNumber: 1,
    IndexNumber: 2,
  };
  client.renderDetailInfo(episode);
  const byline = `Harbor Lights · ${client.episodeCode(episode)}`;
  assert.ok(document.getElementById('detailInfo').innerHTML.includes(byline));

  client.renderDetailInfo({ ...episode, ParentIndexNumber: null });
  assert.match(
    document.getElementById('detailInfo').innerHTML,
    /<div class="detail-byline">Harbor Lights<\/div>/,
    'an unnumbered episode shows the series alone'
  );
});

test('a long overview folds behind More, and Less folds it again', () => {
  const env = createViewClient();
  const { client, document } = env;
  client.renderDetailInfo({ Id: 'm1', Type: 'Movie', Name: 'Quiet Harbor', Overview: 'Long.' });
  const info = document.getElementById('detailInfo');
  const overview = info.querySelector('.detail-overview');
  const toggle = info.querySelector('.overview-toggle');
  const observer = env.resizeObservers.at(-1);
  assert.deepEqual(observer.targets, [overview], 'measured again when its width changes');

  Object.assign(overview, { scrollHeight: 60, clientHeight: 60 });
  observer.callback();
  assert.equal(toggle.hidden, true, 'a short overview gets no More');

  overview.scrollHeight = 200;
  observer.callback();
  assert.equal(toggle.hidden, false);

  toggle.click();
  assert.equal(overview.classList.contains('expanded'), true);
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(toggle.textContent, sidebarT('sidebar.detail.less'));
  overview.scrollHeight = 60;
  observer.callback();
  assert.equal(toggle.hidden, false, 'an open overview keeps its Less');

  overview.scrollHeight = 200;
  toggle.click();
  assert.equal(overview.classList.contains('expanded'), false);
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(toggle.textContent, sidebarT('sidebar.detail.more'));
  assert.equal(toggle.hidden, false);
});

test('a Home row scroll button moves the row most of its width that way', () => {
  const { client, document } = createViewClient();
  const holder = document.getElementById('continueRowScroll');
  holder.classList.add('row-scroll');
  holder.dataset.row = 'continueRow';
  holder.parentNode = new FakeElement('div');
  holder.parentNode.appendChild(holder);
  const list = document.getElementById('continueRow');
  const scrolled = [];
  list.scrollBy = (options) => scrolled.push(plain(options));
  list.clientWidth = 1000;

  client.setupViewControls();
  const [back, forward] = holder.querySelectorAll('.row-arrow');
  forward.click();
  back.click();
  list.clientWidth = 100;
  forward.click();

  assert.deepEqual(scrolled, [
    { left: 850, behavior: 'smooth' },
    { left: -850, behavior: 'smooth' },
    { left: 200, behavior: 'smooth' },
  ]);
});

// --- Libraries --------------------------------------------------------------

const library = (id, name, collectionType) => ({
  Id: id,
  Name: name,
  Type: 'CollectionFolder',
  ...(collectionType ? { CollectionType: collectionType } : {}),
  UserData: { IsFavorite: false, Played: false },
});
const folder = (id, name) => ({ Id: id, Name: name, Type: 'Folder', IsFolder: true });
const clip = (id, extra = {}) => ({ Id: id, Name: `Clip ${id}`, Type: 'Video', ...extra });
const ids = (list) => list.children.map((el) => el.dataset.itemId).filter(Boolean);

// A client signed in with the Libraries tab on screen.
function createLibrariesClient() {
  const env = createClient();
  const tab = env.document.getElementById('librariesTabButton');
  tab.className = 'tab-button active';
  tab.dataset.tab = 'libraries';
  return { ...env, tab, list: env.document.getElementById('librariesList') };
}

test('the Libraries tab lists the libraries by name, without those nothing plays from', async () => {
  const { client, document, http, list } = createLibrariesClient();
  http.reply = byPath({
    '/UserViews': {
      Items: [
        library('home', 'Family clips', 'homevideos'),
        library('mixed', 'Archive'),
        library('books', 'Manga', 'books'),
        library('lists', 'Playlists', 'playlists'),
        library('tv', 'Live TV', 'livetv'),
      ],
      TotalRecordCount: 5,
    },
  });

  await client.loadLibraries();

  assert.equal(http.requests[0].params.get('userId'), 'user-1');
  assert.deepEqual(ids(list), ['home', 'mixed']);
  assert.match(list.children[0].innerHTML, /Family clips/);
  assert.equal(list.dataset.shape, 'landscape');
  assert.doesNotMatch(list.children[0].innerHTML, /card-play-hint|media-toggle-btn/);
  assert.equal(document.getElementById('libraryBackBtn').style.display ?? 'none', 'none');
});

test('a library opens as a folder: folders first, no photos or books, page by page', async () => {
  const { client, document, http, list } = createLibrariesClient();
  const clips = Array.from({ length: 49 }, (_, i) => clip(`v${i + 1}`));
  const firstPage = ['f1', ...clips.map((item) => item.Id)];
  http.reply = (request) => {
    if (request.path === '/UserViews') return { Items: [library('home', 'Family', 'homevideos')] };
    return Number(request.params.get('StartIndex')) === 0
      ? { Items: [folder('f1', 'Summer'), ...clips], TotalRecordCount: 51 }
      : { Items: [clip('v50')], TotalRecordCount: 51 };
  };
  await client.loadLibraries();

  button(list.children[0], '.media-action-btn', 'select').click();
  await flush();

  const { path, params } = http.requests[1];
  assert.equal(path, '/Items');
  assert.equal(params.get('ParentId'), 'home');
  assert.equal(params.get('SortBy'), 'IsFolder,SortName');
  assert.equal(params.get('ExcludeItemTypes'), 'Photo,Book,AudioBook');
  assert.equal(params.get('Recursive'), null, 'one level at a time');
  assert.equal(document.getElementById('librariesTitle').textContent, 'Family');
  assert.equal(document.getElementById('libraryBackBtn').style.display, '');
  assert.deepEqual(ids(list), firstPage);

  list.children.at(-1).click();
  await flush();

  assert.equal(http.requests[2].params.get('ParentId'), 'home');
  assert.equal(http.requests[2].params.get('StartIndex'), '50');
  assert.deepEqual(ids(list), [...firstPage, 'v50']);
});

test('photos dropped from a page after it was cut do not end or shift the paging', async () => {
  const { client, http, list } = createLibrariesClient();
  // As Jellyfin 10.11.0 answers: the page first, then without its photos.
  const all = Array.from({ length: 120 }, (_, i) => (i === 60 || i === 110 ? clip(`v${i}`) : null));
  http.reply = ({ params }) => {
    const start = Number(params.get('StartIndex'));
    const page = all.slice(start, start + Number(params.get('Limit')));
    return { Items: page.filter(Boolean), TotalRecordCount: all.length };
  };

  await client.openFolder(folder('f1', 'Holiday'));
  await flush();
  assert.deepEqual(ids(list), ['v60'], 'a first page of photos only loads the next');

  list.children.at(-1).click();
  await flush();
  assert.deepEqual(
    http.requests.map((request) => request.params.get('StartIndex')),
    ['0', '50', '100']
  );
  assert.deepEqual(ids(list), ['v60', 'v110']);

  all.fill(null);
  await client.loadLibraries();
  await flush();
  assert.match(list.innerHTML, /Nothing to play in this folder/);
});

test('a collection keeps the order the server gives it', async () => {
  const { client, http } = createLibrariesClient();
  http.reply = () => ({ Items: [], TotalRecordCount: 0 });

  await client.openFolder({ Id: 'b1', Name: 'Trilogy', Type: 'BoxSet', IsFolder: true });

  assert.equal(http.requests[0].params.get('ParentId'), 'b1');
  assert.equal(http.requests[0].params.get('SortBy'), null);
  assert.equal(http.requests[0].params.get('SortOrder'), null);
});

test('a home video plays from its wide card, and its name opens its page', async () => {
  const { client, document, http, posted, list } = createLibrariesClient();
  client.libraryPath = [{ item: folder('f1', 'Summer'), scroll: 0, loaded: 1 }];
  http.reply = (request) =>
    request.path === '/Items'
      ? { Items: [clip('v1', { PrimaryImageAspectRatio: 16 / 9 })], TotalRecordCount: 1 }
      : clip('v1');
  await client.loadLibraries();

  button(list.children[0], '.media-action-btn', 'select').click();
  const played = posted.filter((message) => message.name === 'play-media');
  assert.deepEqual(played[0].data, { streamUrl: streamUrl('Videos', 'v1'), title: 'Clip v1' });

  button(list.children[0], '.media-action-btn', 'page').click();
  assert.equal(document.getElementById('detailView').style.display, 'block');
  assert.equal(client.detailItem.Id, 'v1');
});

test('on a wide card only what plays by itself plays: a series opens, a folder is entered', async () => {
  const { client, http, posted } = createLibrariesClient();
  http.reply = () => ({ Items: [] });
  const opened = [];
  client.openDetail = (item) => opened.push(item.Id);
  const click = (item) =>
    button(client.createMediaItemElement(item, 'landscape'), '.media-action-btn', 'select').click();

  click({ Id: 's1', Name: 'Talks', Type: 'Series' });
  for (const Type of ['Folder', 'BoxSet', 'PhotoAlbum', 'Season']) {
    click({ Id: Type, Name: Type, Type });
  }
  await flush();

  assert.deepEqual(opened, ['s1']);
  assert.deepEqual(
    plain(client.libraryPath).map((entry) => entry.item.Id),
    ['Folder', 'BoxSet', 'PhotoAlbum', 'Season']
  );
  assert.deepEqual(
    posted.filter((message) => message.name === 'play-media'),
    []
  );
});

test('a folder card is marked, as its tools stay on the card in the slim sidebar', () => {
  const { client } = createLibrariesClient();
  const marked = (item, shape) =>
    client.createMediaItemElement(item, shape).classList.contains('card-folder');

  assert.equal(marked({ Id: 'b1', Name: 'Trilogy', Type: 'BoxSet' }, 'poster'), true);
  assert.equal(marked(folder('f1', 'Summer'), 'landscape'), true);
  assert.equal(marked({ Id: 'm1', Name: 'Movie', Type: 'Movie' }, 'poster'), false);
  assert.equal(marked({ Id: 's1', Name: 'Talks', Type: 'Series', IsFolder: true }), false);
});

test('a channel and any other folder type open as folders, never as a video', async () => {
  const { client, http, posted } = createLibrariesClient();
  http.reply = () => ({ Items: [] });
  const channel = { Id: 'c1', Name: 'Trailers', Type: 'Channel', IsFolder: true, UserData: {} };
  const card = client.createMediaItemElement(channel, 'landscape');
  assert.doesNotMatch(card.innerHTML, /media-toggle-btn/);

  button(card, '.media-action-btn', 'select').click();
  client.selectMediaItem({ Id: 'p1', Name: 'Mix', Type: 'Playlist', IsFolder: true });
  await flush();

  assert.deepEqual(
    plain(client.libraryPath).map((entry) => entry.item.Id),
    ['c1', 'p1']
  );
  assert.deepEqual(
    posted.filter((message) => message.name === 'play-media'),
    []
  );
});

test('a song on a wide card plays from its name too, as it has no page', () => {
  const { client, posted } = createLibrariesClient();
  const opened = [];
  client.openDetail = (item) => opened.push(item.Id);
  const card = client.createMediaItemElement(
    { Id: 'a1', Name: 'Song', Type: 'Audio' },
    'landscape'
  );

  assert.doesNotMatch(card.innerHTML, /data-action="page"/);
  card.click();

  assert.deepEqual(opened, []);
  assert.equal(posted.filter((message) => message.name === 'play-media').length, 1);
});

test('a folder hides episodes without a file but keeps a season without a folder', async () => {
  const { client, http, list } = createLibrariesClient();
  http.reply = () => ({
    Items: [
      { Id: 's1', Name: 'Season 1', Type: 'Season', IsFolder: true, LocationType: 'Virtual' },
      { Id: 'e1', Name: 'Missing', Type: 'Episode', LocationType: 'Virtual' },
      { Id: 'e2', Name: 'Pilot', Type: 'Episode', LocationType: 'FileSystem' },
    ],
    TotalRecordCount: 3,
  });

  await client.openFolder({ Id: 'b1', Name: 'Collection', Type: 'BoxSet' });

  assert.deepEqual(ids(list), ['s1', 'e2']);
});

test('a folder takes the card shape of its artwork', () => {
  const { client } = createClient();
  const art = (Type, PrimaryImageAspectRatio) => ({ Type, PrimaryImageAspectRatio });

  assert.equal(client.folderShape([]), 'landscape');
  assert.equal(client.folderShape([art('Folder'), art('Video')]), 'landscape');
  assert.equal(
    client.folderShape([art('Movie', 0.67), art('Movie', 0.67), art('Folder')]),
    'poster'
  );
  assert.equal(client.folderShape([art('Movie', 1.78), art('Movie', 0.67)]), 'landscape');
  assert.equal(client.folderShape([art('MusicArtist'), art('MusicAlbum', 1)]), 'square');
});

test('Back goes up one folder at a time, to the place and the items it had', async () => {
  const { client, document, http, scrolls, window, tab, list } = createLibrariesClient();
  http.reply = (request) =>
    request.path === '/UserViews'
      ? { Items: [library('lib', 'Archive')] }
      : { Items: [folder('f1', 'Shows')], TotalRecordCount: 1 };
  await client.loadLibraries();
  await client.openFolder(library('lib', 'Archive'));
  client.loadedCounts.librariesList = 150;
  window.scrollY = 900;
  await client.openFolder(folder('f1', 'Shows'));
  assert.equal(document.getElementById('librariesTitle').textContent, 'Shows');

  assert.equal(client.goBack(), true);
  await flush();
  const request = http.requests.at(-1);
  assert.equal(request.params.get('ParentId'), 'lib');
  assert.equal(request.params.get('Limit'), '150');
  assert.equal(scrolls.at(-1).top, 900);
  assert.equal(document.getElementById('librariesTitle').textContent, 'Archive');

  // Another tab on screen: Back there must not move the folder.
  tab.dataset.tab = 'movies';
  assert.equal(client.goBack(), false);
  tab.dataset.tab = 'libraries';

  assert.equal(client.goBack(), true);
  await flush();
  assert.equal(http.requests.at(-1).path, '/UserViews');
  assert.equal(document.getElementById('librariesTitle').textContent, 'Libraries');
  assert.equal(document.getElementById('libraryBackBtn').style.display, 'none');
  assert.deepEqual(ids(list), ['lib']);
  assert.equal(client.goBack(), false, 'nothing above the library list');
});

test('a collection chosen among the movies opens in the Libraries tab, and Back returns', async () => {
  const { client, document, http, scrolls, window, tab, list } = createLibrariesClient();
  http.reply = (request) =>
    request.path === '/UserViews'
      ? { Items: [library('lib', 'Archive')] }
      : { Items: [clip('v1')], TotalRecordCount: 1 };
  await client.openFolder(folder('f1', 'Left open'));
  tab.classList.remove('active');
  const movies = document.getElementById('moviesTabButton');
  movies.className = 'tab-button active';
  movies.dataset.tab = 'movies';
  // As the shell does: the tab is shown and loads its list.
  let silent;
  tab.addEventListener('click', () => {
    movies.classList.remove('active');
    tab.classList.add('active');
    silent = Boolean(document.querySelector('#librariesList .media-item'));
    client.loadLibraries(0, null, { silent });
  });
  movies.addEventListener('click', () => {
    tab.classList.remove('active');
    movies.classList.add('active');
    client.scrollToTop();
  });

  window.scrollY = 700;
  client.selectMediaItem({ Id: 'b1', Name: 'Trilogy', Type: 'BoxSet', IsFolder: true });
  await flush();

  assert.equal(tab.classList.contains('active'), true);
  assert.equal(silent, false);
  assert.equal(http.requests.at(-1).params.get('ParentId'), 'b1');
  assert.equal(document.getElementById('librariesTitle').textContent, 'Trilogy');
  assert.deepEqual(ids(list), ['v1']);

  // A folder inside it still goes back to the collection first.
  window.scrollY = 0;
  await client.openFolder(folder('f2', 'Extras'));
  assert.equal(client.goBack(), true);
  await flush();
  assert.equal(document.getElementById('librariesTitle').textContent, 'Trilogy');

  // Back while the folder reloads: its reply must not fill the library list.
  http.reply = null;
  const reload = client.loadLibraries(0, null, { silent: true });
  assert.equal(client.goBack(), true);
  http.requests.at(-1).resolve({ Items: [clip('v1')], TotalRecordCount: 1 });
  await reload;

  assert.equal(movies.classList.contains('active'), true);
  assert.equal(scrolls.at(-1).top, 700, 'where the movies were left');
  assert.deepEqual(ids(list), []);
  assert.equal(client.openLibraryFolder(), null);
  assert.equal(client.goBack(), false);
});

test('Back leaves the focus alone when it moved on while the list loaded', async () => {
  const { client, document, http, list } = createLibrariesClient();
  http.reply = () => ({ Items: [library('lib', 'Archive')] });
  await client.loadLibraries();
  let focused = 0;
  const restore = () => {
    list.children[0].querySelector('.card-main').focus = () => focused++;
    client.restoreLibraryPlace(list, { item: library('lib', 'Archive'), scroll: 0 });
  };

  document.activeElement = document.getElementById('username');
  restore();
  assert.equal(focused, 0);

  document.activeElement = document.getElementById('libraryBackBtn');
  restore();
  assert.equal(focused, 1);
});

test('a slow reply for a folder already left is dropped', async () => {
  const { client, http, list } = createLibrariesClient();
  const slow = client.openFolder(folder('f1', 'Slow'));
  client.goBack();
  const [folderRequest, viewsRequest] = http.requests;

  viewsRequest.resolve({ Items: [library('lib', 'Archive')] });
  await flush();
  folderRequest.resolve({ Items: [clip('v1')], TotalRecordCount: 1 });
  await slow;

  assert.deepEqual(ids(list), ['lib']);
});

test('the library list and a folder say when they are empty or failed', async () => {
  const { client, http, list } = createLibrariesClient();
  http.reply = () => ({ Items: [library('b', 'Books', 'books')], TotalRecordCount: 1 });
  await client.loadLibraries();
  assert.match(list.innerHTML, /No libraries found/);

  http.reply = () => ({ Items: [], TotalRecordCount: 0 });
  await client.openFolder(folder('f1', 'Photos only'));
  assert.match(list.innerHTML, /Nothing to play in this folder/);

  http.reply = () => {
    throw new Error('offline');
  };
  await client.loadLibraries();
  assert.match(list.innerHTML, /Failed to open this folder/);

  // An error answer is not an empty list.
  client.libraryPath = [];
  client.getHttpClient = () => ({ get: async () => ({ status: 404, data: '' }) });
  await client.loadLibraries();
  assert.match(list.innerHTML, /Failed to load libraries/);
});

test('looking at the browser again quietly reloads the open folder', async () => {
  const { client, http, list } = createLibrariesClient();
  http.reply = () => ({ Items: [clip('v1')], TotalRecordCount: 1 });
  await client.openFolder(folder('f1', 'Summer'));
  http.reply = null;

  const refreshed = client.refreshVisibleContent();
  assert.deepEqual(ids(list), ['v1'], 'the list stays while it reloads');
  assert.equal(http.requests.at(-1).params.get('ParentId'), 'f1');
  http.requests.at(-1).resolve({ Items: [clip('v1'), clip('v2')], TotalRecordCount: 2 });
  await refreshed;

  assert.deepEqual(ids(list), ['v1', 'v2']);
});

test('the library list replaces the open folder, and signing out forgets it', async () => {
  const { client, document, http, list } = createLibrariesClient();
  http.reply = (request) =>
    request.path === '/UserViews'
      ? { Items: [library('lib', 'Archive')] }
      : { Items: [clip('v1')] };
  await client.openFolder(folder('f1', 'Summer'));

  await client.showLibraryList();
  assert.deepEqual(ids(list), ['lib']);

  await client.openFolder(folder('f1', 'Summer'));
  client.clearAllMediaContent();
  assert.equal(client.openLibraryFolder(), null);
  assert.equal(list.innerHTML, '');
  assert.equal(document.getElementById('librariesTitle').textContent, 'Libraries');
});

test('the Libraries tab clicked on its list reloads it in place', async () => {
  const { client, http, list } = createLibrariesClient();
  http.reply = () => ({ Items: [library('lib', 'Archive')] });
  await client.showLibraryList();
  http.reply = null;

  const reloaded = client.showLibraryList();
  assert.deepEqual(ids(list), ['lib'], 'the list stays while it reloads');
  http.requests.at(-1).resolve({ Items: [library('lib', 'Archive'), library('new', 'Trips')] });
  await reloaded;

  assert.deepEqual(ids(list), ['lib', 'new']);
});

test('libraries are not requested when signed out', async () => {
  const { client, http } = createLibrariesClient();
  client.currentUser = null;
  await client.loadLibraries();
  client.currentUser = { Id: 'user-1', Name: 'Ann' };
  client.currentServer = null;
  await client.loadLibraries();

  assert.equal(http.requests.length, 0);
});

test('a quiet reload leaves a folder that is still loading to load', async () => {
  const { client, http, list } = createLibrariesClient();
  const opening = client.openFolder(folder('f1', 'Summer'));

  // Not awaited: a request made by mistake would never be answered.
  client.loadLibraries(0, null, { silent: true });
  assert.equal(http.requests.length, 1);

  http.requests[0].resolve({ Items: [clip('v1')], TotalRecordCount: 1 });
  await opening;
  assert.deepEqual(ids(list), ['v1']);
});

test('a quiet reload waiting for the mouse is dropped once a folder is opened', async () => {
  const { client, http, list } = createLibrariesClient();
  http.reply = (request) =>
    request.path === '/UserViews'
      ? { Items: [library('lib', 'Archive')] }
      : { Items: [clip('v1')], TotalRecordCount: 1 };
  await client.loadLibraries();
  let release;
  client.whenPointerReleased = () => new Promise((resolve) => (release = resolve));

  const reload = client.loadLibraries(0, null, { silent: true });
  await flush();
  // The click that held the button opens a folder before the reload renders.
  await client.openFolder(library('lib', 'Archive'));
  release();
  await reload;

  assert.deepEqual(ids(list), ['v1']);
});

test('a failed quiet reload keeps the folder as it was', async () => {
  const { client, http, list } = createLibrariesClient();
  http.reply = () => ({ Items: [clip('v1')], TotalRecordCount: 1 });
  await client.openFolder(folder('f1', 'Summer'));
  http.reply = () => {
    throw new Error('offline');
  };

  await client.loadLibraries(0, null, { silent: true });

  assert.deepEqual(ids(list), ['v1']);
  assert.equal(client.isLoadPending('libraries'), false, 'the next reload is not held up');
});

test('a late failure of a folder already left does not replace the list', async () => {
  const { client, http, list } = createLibrariesClient();
  const slow = client.openFolder(folder('f1', 'Slow'));
  client.goBack();
  const [folderRequest, viewsRequest] = http.requests;
  viewsRequest.resolve({ Items: [library('lib', 'Archive')] });
  await flush();

  folderRequest.reject(new Error('timeout'));
  await slow;

  assert.deepEqual(ids(list), ['lib']);
});

test('a failed Load more in a folder keeps its items and can be tried again', async () => {
  const { client, http, list } = createLibrariesClient();
  const clips = Array.from({ length: 50 }, (_, i) => clip(`v${i}`));
  http.reply = (request) => {
    if (request.params.get('StartIndex') !== '0') throw new Error('offline');
    return { Items: clips, TotalRecordCount: 51 };
  };
  await client.openFolder(folder('f1', 'Summer'));

  const more = list.children.at(-1);
  more.click();
  await flush();
  assert.equal(ids(list).length, 50);
  assert.match(more.textContent, /Failed to load more/);

  http.reply = () => ({ Items: [clip('last')], TotalRecordCount: 51 });
  more.click();
  await flush();
  assert.equal(http.requests.at(-1).params.get('StartIndex'), '50');
  assert.equal(ids(list).length, 51);
  assert.equal(ids(list).at(-1), 'last');
});

test('an answer without items shows an empty folder', async () => {
  const { client, http, list } = createLibrariesClient();
  http.reply = () => null;
  await client.openFolder(folder('f1', 'Summer'));
  assert.match(list.innerHTML, /Nothing to play in this folder/);
});

test('a folder needs an id to open, and one without a name still gets a title', async () => {
  const { client, document, http } = createLibrariesClient();
  http.reply = () => ({ Items: [], TotalRecordCount: 0 });
  client.openFolder(null);
  client.openFolder({ Name: 'No id', Type: 'Folder' });
  assert.equal(client.openLibraryFolder(), null);
  assert.equal(http.requests.length, 0);

  await client.openFolder({ Id: 'f1', Type: 'Folder' });
  assert.equal(document.getElementById('librariesTitle').textContent, 'Unknown Title');
});

test('the keyboard goes to Back in a folder, and to its card after the Back button', async () => {
  const { client, document, http, list } = createLibrariesClient();
  http.reply = (request) =>
    request.path === '/UserViews'
      ? { Items: [library('a', 'Archive'), library('b', 'Trips')] }
      : { Items: [clip('v1')], TotalRecordCount: 1 };
  client.setupViewControls();
  const back = document.getElementById('libraryBackBtn');
  back.focus = () => (document.activeElement = back);
  // Cards take focus once drawn, as they do on the page.
  const focused = [];
  const render = client.renderMediaList;
  client.renderMediaList = function (...args) {
    render.apply(this, args);
    for (const card of list.children) {
      const main = card.querySelector('.card-main');
      if (main) main.focus = () => focused.push(card.dataset.itemId);
    }
  };
  await client.loadLibraries();

  await client.openFolder(library('b', 'Trips'));
  assert.equal(document.activeElement, back);

  back.click();
  await flush();
  assert.equal(client.openLibraryFolder(), null);
  assert.deepEqual(focused, ['b']);
});

test('a list that arrives after another tab or a page was opened does not scroll it', async () => {
  for (const moveOn of [
    ({ tab }) => (tab.dataset.tab = 'movies'),
    ({ client }) => (client.isDetailOpen = () => true),
    ({ tab }) => tab.classList.remove('active'),
  ]) {
    const env = createLibrariesClient();
    const { client, http, scrolls, window, list } = env;
    window.scrollY = 400;
    client.openFolder(folder('f1', 'Summer'));
    client.goBack();
    scrolls.length = 0;
    moveOn(env);

    http.requests.at(-1).resolve({ Items: [library('lib', 'Archive')] });
    await flush();

    assert.deepEqual(ids(list), ['lib']);
    assert.deepEqual(scrolls, []);
  }
});
