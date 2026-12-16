'use strict';

// A Jellyfin web page for one item, as the browser's "Open in Jellyfin" and
// Jellyfin's own share links make it: {base}/web/#/details?id=…, the older
// #!/details form, or either after /web/index.html. The base keeps a reverse
// proxy path (https://example.com/jellyfin). Regex only: the plugin runs in
// JavaScriptCore, which has no URL class.
const WEB_LINK =
  /^(https?:\/\/[^/?#]+(?:\/[^?#]*?)?)\/web\/(?:index\.html)?#!?\/details\?([^#]*)$/i;
const ITEM_ID = /^(?:[a-f\d]{32}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i;

// Item types that are one playable file.
const PLAYABLE_TYPES = ['Movie', 'Episode', 'Audio', 'Video', 'MusicVideo'];
const PLAYLIST_PAGE_SIZE = 100;

/**
 * The server and item a Jellyfin web link points at, or null for any other
 * URL (stream links included: those already play as they are).
 */
function parseJellyfinWebLink(url) {
  if (typeof url !== 'string') return null;
  // IINA reports a loaded URL percent-encoded, with the link's "#" as %23
  // (and possibly "!" and "?" too); read those back before matching.
  const decoded = url.trim().replace(/%23/gi, '#').replace(/%21/g, '!').replace(/%3F/gi, '?');
  const match = WEB_LINK.exec(decoded);
  if (!match) return null;
  const id = /(?:^|&)id=([^&]+)/i.exec(match[2]);
  if (!id) return null;
  let itemId;
  try {
    itemId = decodeURIComponent(id[1]);
  } catch {
    return null;
  }
  if (!ITEM_ID.test(itemId)) return null;
  return { serverBase: match[1].replace(/\/+$/, ''), itemId };
}

/** An error the caller can tell apart by its code. */
function webLinkError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function createWebLinkResolver({
  http,
  buildJellyfinHeaders,
  fetchItemMetadata,
  loadStoredServers,
  getActiveServerId = () => null,
  isSameJellyfinServer,
  // The playlist title for an item's metadata (media-actions.js).
  titleFromMetadata,
  log = () => {},
}) {
  /**
   * The saved server the link belongs to. A link carries no token, so only a
   * server signed in to in the browser can open it; one with an account
   * (userId) comes first, as playlists, albums and series need it, and of
   * several accounts on that server the active one.
   */
  function findServer(serverBase) {
    const matching = (loadStoredServers() || []).filter(
      (server) =>
        server &&
        server.accessToken &&
        server.serverUrl &&
        isSameJellyfinServer(server.serverUrl, serverBase)
    );
    const activeId = getActiveServerId();
    return (
      matching.find((server) => server.userId && activeId && server.id === activeId) ||
      matching.find((server) => server.userId) ||
      matching[0] ||
      null
    );
  }

  async function getJson(server, path, params) {
    const query = Object.entries(params)
      .filter(([, value]) => value !== undefined && value !== null && value !== '')
      .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
      .concat(`ApiKey=${encodeURIComponent(server.accessToken)}`)
      .join('&');
    const response = await http.get(`${server.base}${path}?${query}`, {
      headers: buildJellyfinHeaders(
        server.accessToken,
        { Accept: 'application/json' },
        server.base
      ),
    });
    if (!response || response.statusCode >= 400) {
      throw new Error(`Jellyfin answered ${response && response.statusCode} for ${path}`);
    }
    const data = typeof response.data === 'string' ? JSON.parse(response.data) : response.data;
    return data || {};
  }

  async function getItems(server, path, params) {
    const data = await getJson(server, path, params);
    return Array.isArray(data.Items) ? data.Items : [];
  }

  async function playlistItems(server, playlistId) {
    const items = [];
    for (;;) {
      const data = await getJson(server, `/Playlists/${playlistId}/Items`, {
        UserId: server.userId,
        StartIndex: items.length,
        Limit: PLAYLIST_PAGE_SIZE,
      });
      const page = Array.isArray(data.Items) ? data.Items : [];
      items.push(...page);
      const total = data.TotalRecordCount;
      const done =
        page.length === 0 ||
        (typeof total === 'number' ? items.length >= total : page.length < PLAYLIST_PAGE_SIZE);
      if (done) return items;
    }
  }

  async function seriesEpisode(server, seriesId) {
    const nextUp = await getItems(server, '/Shows/NextUp', {
      SeriesId: seriesId,
      UserId: server.userId,
      Limit: 1,
    });
    // A missing episode Next Up offers cannot play; start over instead.
    const playableNext = nextUp.filter((episode) => episode && episode.LocationType !== 'Virtual');
    if (playableNext.length) return playableNext;
    // Nothing next: the series is watched or Next Up has nothing for it, so
    // start again from the first regular episode (season 0 holds specials).
    const episodes = await getItems(server, `/Shows/${seriesId}/Episodes`, {
      UserId: server.userId,
    });
    const present = episodes.filter((episode) => episode && episode.LocationType !== 'Virtual');
    // A series without season numbers still plays its first episode.
    const first =
      present.find((episode) => episode.ParentIndexNumber >= 1) ||
      present.find((episode) => episode.ParentIndexNumber !== 0);
    return first ? [first] : [];
  }

  /** The items the linked one stands for, in playing order. */
  async function itemsFor(server, item) {
    switch (item.Type) {
      case 'Playlist':
        return playlistItems(server, item.Id);
      case 'MusicAlbum':
        return getItems(server, '/Items', {
          ParentId: item.Id,
          IncludeItemTypes: 'Audio',
          Recursive: true,
          SortBy: 'ParentIndexNumber,IndexNumber,SortName',
          SortOrder: 'Ascending',
          UserId: server.userId,
        });
      case 'Season':
        // A season's parent is its series, should SeriesId be left out.
        return getItems(server, `/Shows/${item.SeriesId || item.ParentId}/Episodes`, {
          seasonId: item.Id,
          UserId: server.userId,
        });
      case 'Series':
        return seriesEpisode(server, item.Id);
      default:
        return [item];
    }
  }

  function toEntry(server, item, linkedId) {
    const route = item.Type === 'Audio' ? 'Audio' : 'Videos';
    return {
      itemId: item.Id,
      // The link names this very item, not a series, season, album or
      // playlist whose item to play can differ from one opening to the next.
      isLinkedItem: item.Id === linkedId,
      title: titleFromMetadata(item) || item.Name || null,
      streamUrl: `${server.base}/${route}/${encodeURIComponent(item.Id)}/stream?static=true&ApiKey=${encodeURIComponent(server.accessToken)}`,
    };
  }

  /**
   * What a Jellyfin web link plays: null when the URL is no web link, else
   * its items as { itemId, isLinkedItem, title, streamUrl } in order. Throws an error with
   * code 'noServer' (not signed in to that server) or 'nothingToPlay'.
   */
  async function resolve(url) {
    const link = parseJellyfinWebLink(url);
    if (!link) return null;

    const saved = findServer(link.serverBase);
    if (!saved) {
      throw webLinkError('noServer', `Not signed in to ${link.serverBase}`);
    }
    const server = { ...saved, base: String(saved.serverUrl).replace(/\/+$/, '') };

    let item;
    let items;
    try {
      const metadata = await fetchItemMetadata(server.base, link.itemId, server.accessToken);
      // The link names the item, should the answer leave its id out.
      item = { ...metadata, Id: (metadata && metadata.Id) || link.itemId };
      items = await itemsFor(server, item);
    } catch (error) {
      log(`Could not read Jellyfin link item ${link.itemId}: ${error.message}`);
      throw webLinkError('nothingToPlay', error.message);
    }

    const playable = items.filter(
      (entry) =>
        entry &&
        entry.Id &&
        !entry.IsFolder &&
        PLAYABLE_TYPES.includes(entry.Type) &&
        entry.LocationType !== 'Virtual'
    );
    log(
      `Jellyfin link to ${item && item.Type} ${link.itemId}: ${playable.length} playable item(s)`
    );
    if (!playable.length) {
      throw webLinkError('nothingToPlay', `Nothing playable behind ${link.itemId}`);
    }
    return playable.map((entry) => toEntry(server, entry, item.Id));
  }

  return { resolve };
}

module.exports = {
  parseJellyfinWebLink,
  createWebLinkResolver,
};
