import assert from 'node:assert/strict';
import test from 'node:test';
import { loadCommonJs } from './helpers/load-commonjs.js';

const { parseJellyfinWebLink, createWebLinkResolver } = loadCommonJs('src/lib/web-links.js');
const { titleFromMetadata } = loadCommonJs('src/lib/media-actions.js');
const { isSameJellyfinServer } = loadCommonJs('src/lib/jellyfin-api.js');

const SERVER = 'https://jf.example';
const ID = '0123456789abcdef0123456789abcdef';
const DASHED = '01234567-89ab-cdef-0123-456789abcdef';
const link = (id = ID, base = SERVER) => `${base}/web/#/details?id=${id}&serverId=abc`;

// Values built inside the vm context have that context's prototypes.
const plain = (value) => JSON.parse(JSON.stringify(value));

test('Jellyfin web page links are recognized in each form Jellyfin writes them', () => {
  for (const url of [
    `${SERVER}/web/#/details?id=${ID}`,
    `${SERVER}/web/#!/details?id=${ID}`,
    `${SERVER}/web/index.html#!/details?id=${ID}`,
    `${SERVER}/web/index.html#/details?id=${ID}&serverId=srv&context=tvshows`,
    `${SERVER}/web/#/details?serverId=srv&id=${ID}`,
    `  ${SERVER}/web/#/details?id=${ID}  `,
    // As IINA reports a loaded URL: percent-encoded.
    `${SERVER}/web/%23/details?id=${ID}&context=home&serverId=srv`,
    `${SERVER}/web/index.html%23%21/details%3Fid=${ID}`,
  ]) {
    assert.deepEqual(plain(parseJellyfinWebLink(url)), { serverBase: SERVER, itemId: ID }, url);
  }
  assert.deepEqual(
    plain(parseJellyfinWebLink(`http://host:8096/jellyfin/web/#/details?id=${DASHED}`)),
    {
      serverBase: 'http://host:8096/jellyfin',
      itemId: DASHED,
    }
  );
});

test('other URLs are not web links', () => {
  for (const url of [
    `${SERVER}/Videos/${ID}/stream?static=true&ApiKey=key`,
    `${SERVER}/web/#/home`,
    `${SERVER}/web/#/details?id=not-an-id`,
    `${SERVER}/web/#/details?serverId=srv`,
    `${SERVER}/web/#/details?id=%E0%A4%A`,
    `ftp://jf.example/web/#/details?id=${ID}`,
    `/Users/me/web/#/details?id=${ID}`,
    '',
    null,
    undefined,
  ]) {
    assert.equal(parseJellyfinWebLink(url), null, String(url));
  }
});

/**
 * A resolver over saved servers and a fake Jellyfin: `items` maps item ids
 * to their metadata, `routes` maps request paths to answers.
 */
function createResolver({ servers, items = {}, routes = {}, activeId = null } = {}) {
  const requests = [];
  const resolver = createWebLinkResolver({
    http: {
      async get(url, options) {
        const [path, query = ''] = url.split('?');
        const params = Object.fromEntries(
          query.split('&').map((pair) => pair.split('=').map(decodeURIComponent))
        );
        requests.push({ url, path: path.slice(SERVER.length), params, options });
        const answer = routes[path.slice(SERVER.length)];
        if (answer === undefined) return { statusCode: 404, data: null };
        const data = typeof answer === 'function' ? answer(params) : answer;
        return { statusCode: 200, data };
      },
    },
    buildJellyfinHeaders: (token, extra, serverUrl) => ({
      Authorization: `Token ${token}`,
      ...extra,
      server: serverUrl,
    }),
    async fetchItemMetadata(serverBase, itemId, token) {
      requests.push({ metadata: itemId, serverBase, token });
      if (!items[itemId]) throw new Error('Jellyfin API returned status 404');
      return { Id: itemId, ...items[itemId] };
    },
    loadStoredServers: () =>
      servers ?? [{ id: 'a', serverUrl: SERVER, accessToken: 'tok', userId: 'user-1' }],
    isSameJellyfinServer,
    getActiveServerId: () => activeId,
    titleFromMetadata,
  });
  return { resolver, requests };
}

const stream = (route, id, token = 'tok') =>
  `${SERVER}/${route}/${id}/stream?static=true&ApiKey=${token}`;

test('a link to a movie plays that movie with its title', async () => {
  const { resolver } = createResolver({
    items: { [ID]: { Type: 'Movie', Name: 'Quiet Harbor', ProductionYear: 1995 } },
  });

  assert.deepEqual(plain(await resolver.resolve(link())), [
    {
      itemId: ID,
      isLinkedItem: true,
      title: 'Quiet Harbor (1995)',
      streamUrl: stream('Videos', ID),
    },
  ]);
});

test('a link to a song plays it over the audio route', async () => {
  const { resolver } = createResolver({ items: { [ID]: { Type: 'Audio', Name: 'Song' } } });

  const [song] = await resolver.resolve(link());

  assert.equal(song.streamUrl, stream('Audio', ID));
  assert.equal(song.title, 'Song');
});

test('a URL that is no web link resolves to nothing without a request', async () => {
  const { resolver, requests } = createResolver();

  assert.equal(await resolver.resolve(`${SERVER}/Videos/${ID}/stream?api_key=k`), null);
  assert.equal(requests.length, 0);
});

test('a playlist plays every playable item across its pages', async () => {
  const page = (start, count) =>
    Array.from({ length: count }, (_, i) => ({
      Id: `item-${start + i}`,
      Type: (start + i) % 2 ? 'Audio' : 'Episode',
      Name: `Item ${start + i}`,
    }));
  const { resolver, requests } = createResolver({
    items: { [ID]: { Type: 'Playlist', Name: 'Mix' } },
    routes: {
      [`/Playlists/${ID}/Items`]: (params) =>
        params.StartIndex === '0'
          ? { Items: [...page(0, 100)], TotalRecordCount: 102 }
          : {
              Items: [...page(100, 1), { Id: 'folder', Type: 'Folder', IsFolder: true }],
              TotalRecordCount: 102,
            },
    },
  });

  const queue = await resolver.resolve(link());

  assert.equal(queue.length, 101, 'the folder is left out');
  assert.equal(queue[0].streamUrl, stream('Videos', 'item-0'));
  assert.equal(queue[1].streamUrl, stream('Audio', 'item-1'));
  const pages = requests.filter((request) => request.path === `/Playlists/${ID}/Items`);
  assert.deepEqual(
    pages.map((request) => [
      request.params.StartIndex,
      request.params.Limit,
      request.params.UserId,
    ]),
    [
      ['0', '100', 'user-1'],
      ['100', '100', 'user-1'],
    ]
  );
  assert.equal(pages[0].params.ApiKey, 'tok');
  assert.equal(pages[0].options.headers.Authorization, 'Token tok');
  // The server picks the DeviceId the request is sent with.
  assert.equal(pages[0].options.headers.server, SERVER);
});

test('a playlist without a total stops at a short page', async () => {
  const { resolver, requests } = createResolver({
    items: { [ID]: { Type: 'Playlist' } },
    routes: { [`/Playlists/${ID}/Items`]: { Items: [{ Id: 'a', Type: 'Movie', Name: 'A' }] } },
  });

  assert.equal((await resolver.resolve(link())).length, 1);
  assert.equal(requests.filter((request) => request.path?.startsWith('/Playlists')).length, 1);
});

test('an album plays its tracks in disc and track order', async () => {
  const { resolver, requests } = createResolver({
    items: { [ID]: { Type: 'MusicAlbum', Name: 'Album' } },
    routes: {
      '/Items': {
        Items: [
          { Id: 't1', Type: 'Audio', Name: 'One' },
          { Id: 't2', Type: 'Audio', Name: 'Two' },
        ],
      },
    },
  });

  const queue = await resolver.resolve(link());

  assert.deepEqual(
    queue.map((entry) => entry.itemId),
    ['t1', 't2']
  );
  const [request] = requests.filter((r) => r.path === '/Items');
  assert.equal(request.params.ParentId, ID);
  assert.equal(request.params.IncludeItemTypes, 'Audio');
  assert.equal(request.params.SortBy, 'ParentIndexNumber,IndexNumber,SortName');
  assert.equal(request.params.UserId, 'user-1');
});

test('a season plays its episodes in order, leaving out missing ones', async () => {
  const { resolver, requests } = createResolver({
    items: { [ID]: { Type: 'Season', SeriesId: 'show' } },
    routes: {
      '/Shows/show/Episodes': {
        Items: [
          {
            Id: 'e1',
            Type: 'Episode',
            Name: 'Pilot',
            SeriesName: 'Show',
            ParentIndexNumber: 1,
            IndexNumber: 1,
          },
          { Id: 'e2', Type: 'Episode', Name: 'Missing', LocationType: 'Virtual' },
          {
            Id: 'e3',
            Type: 'Episode',
            Name: 'Third',
            SeriesName: 'Show',
            ParentIndexNumber: 1,
            IndexNumber: 3,
          },
        ],
      },
    },
  });

  const queue = await resolver.resolve(link());

  assert.equal(
    queue.some((entry) => entry.isLinkedItem),
    false,
    'what a season plays is not the linked item'
  );
  assert.deepEqual(
    queue.map((entry) => [entry.itemId, entry.title]),
    [
      ['e1', 'Show S01E01 - Pilot'],
      ['e3', 'Show S01E03 - Third'],
    ]
  );
  assert.equal(requests.find((r) => r.path === '/Shows/show/Episodes').params.seasonId, ID);
});

test('a series plays its next episode', async () => {
  const { resolver, requests } = createResolver({
    items: { [ID]: { Type: 'Series', Name: 'Show' } },
    routes: { '/Shows/NextUp': { Items: [{ Id: 'next', Type: 'Episode', Name: 'Next' }] } },
  });

  const queue = await resolver.resolve(link());

  assert.deepEqual(
    queue.map((entry) => entry.itemId),
    ['next']
  );
  const nextUp = requests.find((r) => r.path === '/Shows/NextUp');
  assert.deepEqual(
    [nextUp.params.SeriesId, nextUp.params.UserId, nextUp.params.Limit],
    [ID, 'user-1', '1']
  );
});

test('a series with nothing next starts from its first regular episode', async () => {
  const { resolver } = createResolver({
    items: { [ID]: { Type: 'Series' } },
    routes: {
      '/Shows/NextUp': { Items: [] },
      [`/Shows/${ID}/Episodes`]: {
        Items: [
          { Id: 'special', Type: 'Episode', ParentIndexNumber: 0 },
          { Id: 'missing', Type: 'Episode', ParentIndexNumber: 1, LocationType: 'Virtual' },
          { Id: 'pilot', Type: 'Episode', ParentIndexNumber: 1 },
        ],
      },
    },
  });

  assert.deepEqual(plain((await resolver.resolve(link())).map((entry) => entry.itemId)), ['pilot']);
});

test('a link to a server not signed in to cannot be opened', async () => {
  for (const servers of [
    [],
    [{ id: 'b', serverUrl: 'https://other.example', accessToken: 'tok' }],
    [{ id: 'c', serverUrl: SERVER, accessToken: '' }],
  ]) {
    const { resolver, requests } = createResolver({ servers });
    await assert.rejects(resolver.resolve(link()), (error) => error.code === 'noServer');
    assert.equal(requests.length, 0);
  }
});

test('the signed-in account of a server is used, whatever the spelling of its URL', async () => {
  const { resolver, requests } = createResolver({
    servers: [
      { id: 'url-session', serverUrl: SERVER, accessToken: 'urltok' },
      { id: 'account', serverUrl: 'HTTP://JF.example/', accessToken: 'acct', userId: 'user-9' },
    ],
    items: { [ID]: { Type: 'Movie', Name: 'Film' } },
  });

  const [entry] = await resolver.resolve(link());

  assert.equal(requests[0].token, 'acct');
  assert.equal(requests[0].serverBase, 'HTTP://JF.example');
  assert.equal(entry.streamUrl, `HTTP://JF.example/Videos/${ID}/stream?static=true&ApiKey=acct`);
});

test('a link whose item cannot be read or holds nothing playable has nothing to play', async () => {
  const cases = [
    {},
    { items: { [ID]: { Type: 'Playlist' } } },
    {
      items: { [ID]: { Type: 'Playlist' } },
      routes: { [`/Playlists/${ID}/Items`]: { Items: [] } },
    },
    { items: { [ID]: { Type: 'BoxSet' } } },
    { items: { [ID]: { Type: 'Movie', LocationType: 'Virtual' } } },
  ];
  for (const setup of cases) {
    const { resolver } = createResolver(setup);
    await assert.rejects(resolver.resolve(link()), (error) => error.code === 'nothingToPlay');
  }
});

test('of several accounts on the server, the active one opens the link', async () => {
  const servers = [
    { id: 'alice', serverUrl: SERVER, accessToken: 'alice-tok', userId: 'alice' },
    { id: 'bob', serverUrl: SERVER, accessToken: 'bob-tok', userId: 'bob' },
  ];
  const items = { [ID]: { Type: 'Movie', Name: 'Film' } };

  const asBob = createResolver({ servers, items, activeId: 'bob' });
  assert.equal(
    (await asBob.resolver.resolve(link()))[0].streamUrl,
    stream('Videos', ID, 'bob-tok')
  );

  // The active server is another one: the first account here is used.
  const elsewhere = createResolver({ servers, items, activeId: 'other-server' });
  assert.equal(
    (await elsewhere.resolver.resolve(link()))[0].streamUrl,
    stream('Videos', ID, 'alice-tok')
  );
});

test('a series whose next episode is missing starts from its first present episode', async () => {
  const { resolver } = createResolver({
    items: { [ID]: { Type: 'Series' } },
    routes: {
      '/Shows/NextUp': { Items: [{ Id: 'gone', Type: 'Episode', LocationType: 'Virtual' }] },
      [`/Shows/${ID}/Episodes`]: {
        Items: [
          { Id: 'missing', Type: 'Episode', ParentIndexNumber: 1, LocationType: 'Virtual' },
          { Id: 'pilot', Type: 'Episode', ParentIndexNumber: 1 },
        ],
      },
    },
  });

  assert.deepEqual(plain((await resolver.resolve(link())).map((entry) => entry.itemId)), ['pilot']);
});

test('a series without season numbers plays its first episode that is no special', async () => {
  const { resolver } = createResolver({
    items: { [ID]: { Type: 'Series' } },
    routes: {
      '/Shows/NextUp': { Items: [] },
      [`/Shows/${ID}/Episodes`]: {
        Items: [
          { Id: 'special', Type: 'Episode', ParentIndexNumber: 0 },
          { Id: 'unnumbered', Type: 'Episode', ParentIndexNumber: null },
        ],
      },
    },
  });

  assert.deepEqual(plain((await resolver.resolve(link())).map((entry) => entry.itemId)), [
    'unnumbered',
  ]);
});

test('a series with only specials has nothing to play', async () => {
  const { resolver } = createResolver({
    items: { [ID]: { Type: 'Series' } },
    routes: {
      '/Shows/NextUp': { Items: [] },
      [`/Shows/${ID}/Episodes`]: {
        Items: [{ Id: 'special', Type: 'Episode', ParentIndexNumber: 0 }],
      },
    },
  });

  await assert.rejects(resolver.resolve(link()), (error) => error.code === 'nothingToPlay');
});

test('a season whose metadata leaves out its series asks its parent for the episodes', async () => {
  const { resolver, requests } = createResolver({
    items: { [ID]: { Type: 'Season', ParentId: 'show' } },
    routes: { '/Shows/show/Episodes': { Items: [{ Id: 'e1', Type: 'Episode', Name: 'One' }] } },
  });

  assert.equal((await resolver.resolve(link()))[0].itemId, 'e1');
  assert.ok(requests.some((request) => request.path === '/Shows/show/Episodes'));
  assert.ok(!requests.some((request) => request.path?.includes('undefined')));
});
