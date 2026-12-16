'use strict';

/**
 * Mark an item watched or unwatched, and add it to or remove it from the
 * favorites, for the user of the token (Jellyfin 10.9+). POST sets a flag and
 * DELETE clears it. Both answer with the item's UserItemDataDto.
 */
function createUserDataApi({ http, buildJellyfinHeaders, log }) {
  const ENDPOINTS = {
    played: { path: 'UserPlayedItems', field: 'Played' },
    favorite: { path: 'UserFavoriteItems', field: 'IsFavorite' },
  };

  async function setFlag(kind, serverBase, itemId, apiKey, value) {
    const { path, field } = ENDPOINTS[kind];
    const url = `${serverBase}/${path}/${encodeURIComponent(itemId)}?ApiKey=${encodeURIComponent(apiKey)}`;
    const options = {
      headers: buildJellyfinHeaders(
        apiKey,
        {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        serverBase
      ),
    };
    log(`Setting ${kind}=${value} for item ${itemId}`);

    const response = value ? await http.post(url, options) : await http.delete(url, options);
    if (!response || response.statusCode >= 400) {
      const status = response ? response.statusCode : 'no response';
      throw new Error(`Setting ${kind} failed with status ${status}`);
    }

    // The answer is the item's user data; without one (204) the request stood.
    let data = response.data;
    if (typeof data === 'string' && data) {
      try {
        data = JSON.parse(data);
      } catch {
        data = null;
      }
    }
    const confirmed = data && typeof data === 'object' ? data[field] : undefined;
    return typeof confirmed === 'boolean' ? confirmed : value;
  }

  return {
    setPlayed: (serverBase, itemId, apiKey, played) =>
      setFlag('played', serverBase, itemId, apiKey, played),
    setFavorite: (serverBase, itemId, apiKey, favorite) =>
      setFlag('favorite', serverBase, itemId, apiKey, favorite),
  };
}

module.exports = { createUserDataApi };
