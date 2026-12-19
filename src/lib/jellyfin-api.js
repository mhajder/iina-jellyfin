'use strict';

const CLIENT_NAME = 'IINA Jellyfin Plugin';
const DEVICE_NAME = 'IINA';
const CLIENT_VERSION = '0.11.0'; // x-release-please-version

const API_KEY_PARAM = /[?&](?:api_key|apikey|api-key|x-emby-token)=/i;
const ITEM_ROUTE_ANY_CASE =
  /\/(?:items|videos|audio)\/(?:[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:[/?]|$)/i;
const ITEM_ID_ROUTE_ANY_CASE =
  /\/(?:items|videos|audio)\/([0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?=[/?]|$)/i;

function createJellyfinApi({ http, preferences, log }) {
  function getDeviceId() {
    let deviceId = preferences.get('jellyfin_device_id');
    if (!deviceId) {
      deviceId = `iina-jellyfin-${Date.now()}-${Math.floor(Math.random() * 1000000)}`;
      preferences.set('jellyfin_device_id', deviceId);
      preferences.sync();
    }
    return deviceId;
  }

  function buildAuthorizationHeader(apiKey, serverUrl) {
    const parts = [
      `Client="${CLIENT_NAME}"`,
      `Device="${DEVICE_NAME}"`,
      `DeviceId="${deviceIdForServer(getDeviceId(), serverUrl)}"`,
      `Version="${CLIENT_VERSION}"`,
    ];

    if (apiKey) {
      parts.push(`Token="${apiKey}"`);
    }

    return `MediaBrowser ${parts.join(', ')}`;
  }

  /**
   * The client identity used in the Authorization header. Exposed so the
   * sidebar/standalone webviews authenticate as the same Jellyfin device as the
   * plugin itself — Jellyfin keys sessions and tokens by DeviceId, so a
   * hardcoded one would collide between installs.
   */
  function getClientIdentity() {
    return {
      clientName: CLIENT_NAME,
      deviceName: DEVICE_NAME,
      deviceId: getDeviceId(),
      version: CLIENT_VERSION,
    };
  }

  /**
   * @param {string} [serverUrl] The server the request goes to; it picks the
   *   DeviceId (see deviceIdForServer).
   */
  function buildJellyfinHeaders(apiKey, extraHeaders, serverUrl) {
    return {
      Authorization: buildAuthorizationHeader(apiKey, serverUrl),
      ...(extraHeaders || {}),
    };
  }

  function parseJellyfinUrl(url) {
    try {
      log(`Attempting to parse URL: "${url}"`);

      if (!url) {
        log('URL is null or undefined');
        return null;
      }

      const protocolMatch = url.match(/^(https?):\/\/([^/]+)/);
      if (!protocolMatch) {
        log('Invalid URL format - no protocol/host found');
        return null;
      }

      const protocol = protocolMatch[1];
      const host = protocolMatch[2];

      const urlParts = url.split('?');
      const queryString = urlParts[1] || '';

      // Everything before the media route is the server, not just the host: a
      // Jellyfin behind a reverse proxy subpath (https://example.com/jellyfin)
      // would otherwise have every later API call sent to the bare domain.
      // The last media route is the item's: the subpath itself may contain
      // one (https://example.com/videos/jellyfin/Videos/{id}/stream).
      const baseMatch = urlParts[0].match(/^(https?:\/\/[^/]+.*)\/(?:Items|Videos|Audio)\/[^/]+/i);
      const serverBase = baseMatch ? baseMatch[1] : `${protocol}://${host}`;
      const pathname = urlParts[0].slice(serverBase.length);

      log(`Extracted serverBase: ${serverBase}`);
      log(`Extracted pathname: ${pathname}`);

      // Playback uses the streaming routes (/Videos/{id}/stream,
      // /Audio/{id}/stream); /Items/{id}/... is still accepted so links made by
      // earlier versions, and Jellyfin download links, keep working. Jellyfin
      // routes are case-insensitive, but a lowercase route only counts with a
      // GUID item id, as in isJellyfinUrl.
      const pathMatch =
        pathname.match(/\/(?:Items|Videos|Audio)\/([^/]+)/) ||
        pathname.match(ITEM_ID_ROUTE_ANY_CASE);
      log(`Path match result: ${pathMatch ? pathMatch[0] : 'no match'}`);

      if (!pathMatch) {
        log(`No item id found in pathname: ${pathname}`);
        return null;
      }

      const itemId = pathMatch[1];

      let apiKey = null;
      let mediaSourceId = null;
      if (queryString) {
        // Jellyfin binds query parameters case-insensitively, so links made by
        // other tools may spell the token differently.
        const apiKeyMatch = queryString.match(
          /(?:^|&)(?:api_key|apikey|api-key|x-emby-token)=([^&]+)/i
        );
        if (apiKeyMatch) {
          apiKey = decodeURIComponent(apiKeyMatch[1]);
        }
        // Which version of the item plays; absent means the first one.
        const mediaSourceMatch = queryString.match(/(?:^|&)mediasourceid=([^&]+)/i);
        if (mediaSourceMatch) {
          mediaSourceId = decodeURIComponent(mediaSourceMatch[1]);
        }
      }

      log(
        `Extracted - itemId: ${itemId}, apiKey: ${apiKey ? 'present' : 'missing'}, serverBase: ${serverBase}`
      );

      if (!apiKey) {
        log('No API key found in URL parameters');
        return null;
      }

      return {
        serverBase,
        itemId,
        apiKey,
        mediaSourceId,
      };
    } catch (error) {
      log(`Error parsing Jellyfin URL: ${error.message}`);
      log(`Failed URL was: "${url}"`);
      return null;
    }
  }

  function isJellyfinUrl(url) {
    // Only remote URLs can be Jellyfin. Without this a local file such as
    // /Users/me/Videos/movie.mp4 matches on "/Videos/" and every playback
    // triggers metadata lookups that cannot succeed.
    if (!url || !/^https?:\/\//i.test(url)) {
      return false;
    }

    // Lowercase routes count only with a Jellyfin item id (a GUID) and an api
    // key: plain web links such as https://example.com/videos/clip.mp4, even
    // signed CDN links carrying an api_key, are not Jellyfin media.
    const hasApiKey = API_KEY_PARAM.test(url);
    return (
      (url.includes('/Items/') && hasApiKey) ||
      (ITEM_ROUTE_ANY_CASE.test(url) && hasApiKey) ||
      url.includes('jellyfin') ||
      url.includes('/Audio/') ||
      url.includes('/Videos/')
    );
  }

  /**
   * IINA's http resolves for every status, so an error page would otherwise
   * pass for data, and the per-file request cache would keep it for the file.
   */
  function throwOnErrorStatus(response) {
    if (response.statusCode >= 400) {
      throw new Error(`Jellyfin API returned status ${response.statusCode}`);
    }
  }

  async function fetchPlaybackInfo(serverBase, itemId, apiKey) {
    try {
      const playbackUrl = `${serverBase}/Items/${itemId}/PlaybackInfo?ApiKey=${encodeURIComponent(apiKey)}`;
      log(`Fetching playback info from: ${playbackUrl}`);

      const response = await http.get(playbackUrl, {
        headers: buildJellyfinHeaders(apiKey, { Accept: 'application/json' }, serverBase),
      });

      log('Response received');

      throwOnErrorStatus(response);
      if (!response.data) {
        throw new Error('No data received from Jellyfin API');
      }

      if (typeof response.data === 'object') {
        log('Response data is already parsed object');
        log(
          `MediaSources found: ${response.data.MediaSources ? response.data.MediaSources.length : 'none'}`
        );
        return response.data;
      }

      log('Response data is string, parsing manually');
      log(`Response.data preview: ${response.data.substring(0, 200)}`);
      return JSON.parse(response.data);
    } catch (error) {
      log(`Error fetching playback info: ${error.message}`);
      throw error;
    }
  }

  async function fetchItemMetadata(serverBase, itemId, apiKey) {
    try {
      const metadataUrl = `${serverBase}/Items/${itemId}?ApiKey=${encodeURIComponent(apiKey)}`;
      log(`Fetching item metadata from: ${metadataUrl}`);

      const response = await http.get(metadataUrl, {
        headers: buildJellyfinHeaders(apiKey, { Accept: 'application/json' }, serverBase),
      });

      log('Metadata response received');

      throwOnErrorStatus(response);
      if (!response.data) {
        throw new Error('No metadata received from Jellyfin API');
      }

      if (typeof response.data === 'object') {
        log('Metadata is already parsed object');
        log(`Item name: ${response.data.Name}`);
        log(`Item type: ${response.data.Type}`);
        return response.data;
      }

      log('Metadata is string, parsing manually');
      log(`Metadata preview: ${response.data.substring(0, 200)}`);
      return JSON.parse(response.data);
    } catch (error) {
      log(`Error fetching item metadata: ${error.message}`);
      throw error;
    }
  }

  /**
   * The item's intro, credits, recap, preview and commercial segments
   * (Jellyfin 10.10+). The server only has them when a segment provider
   * plugin such as Intro Skipper is installed; older servers answer 404,
   * which throws like any failed request.
   */
  async function fetchMediaSegments(serverBase, itemId, apiKey) {
    const types = ['Intro', 'Outro', 'Recap', 'Preview', 'Commercial']
      .map((type) => `includeSegmentTypes=${type}`)
      .join('&');
    const segmentsUrl = `${serverBase}/MediaSegments/${itemId}?${types}&ApiKey=${encodeURIComponent(apiKey)}`;
    log(`Fetching media segments from: ${segmentsUrl}`);

    const response = await http.get(segmentsUrl, {
      headers: buildJellyfinHeaders(
        apiKey,
        {
          Accept: 'application/json',
        },
        serverBase
      ),
    });

    throwOnErrorStatus(response);
    if (!response.data) return [];
    const data = typeof response.data === 'object' ? response.data : JSON.parse(response.data);
    return data && Array.isArray(data.Items) ? data.Items : [];
  }

  function secondsToTicks(seconds) {
    return Math.round(seconds * 10000000);
  }

  function ticksToSeconds(ticks) {
    return ticks / 10000000;
  }

  return {
    getClientIdentity,
    buildJellyfinHeaders,
    parseJellyfinUrl,
    isJellyfinUrl,
    fetchPlaybackInfo,
    fetchItemMetadata,
    fetchMediaSegments,
    secondsToTicks,
    ticksToSeconds,
  };
}

/**
 * Compare two Jellyfin base URLs by host, port and path, ignoring the scheme,
 * case and any trailing slash, so http/https of the same server still count
 * as one server while two servers behind subpaths of one host (host/jf-a,
 * host/jf-b) do not. Jellyfin matches its base URL without case, so
 * /Jellyfin and /jellyfin are the same server.
 */
function isSameJellyfinServer(left, right) {
  const leftBase = serverKeyOf(left);
  return leftBase.length > 0 && leftBase === serverKeyOf(right);
}

function serverKeyOf(url) {
  return String(url || '')
    .replace(/[?#].*$/, '')
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '')
    .toLowerCase();
}

/**
 * The DeviceId sent to one server address. Jellyfin revokes a user's earlier
 * token when they sign in again from the same DeviceId, so one id shared by
 * every address of a server (LAN, VPN, public domain) would sign each address
 * out whenever another one signs in. Each address gets its own id, derived
 * from the install's id so it stays stable. The sidebar derives it the same
 * way (deviceIdForServer in src/ui/sidebar/lib/auth-server-methods.js), and a
 * test keeps the two in step.
 */
function deviceIdForServer(baseId, serverUrl) {
  const key = serverKeyOf(serverUrl);
  if (!key) return baseId;
  // FNV-1a: a short, stable suffix; it only has to tell addresses apart.
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    hash = Math.imul(hash ^ key.charCodeAt(i), 0x01000193) >>> 0;
  }
  return `${baseId}-${hash.toString(16).padStart(8, '0')}`;
}

module.exports = {
  createJellyfinApi,
  isSameJellyfinServer,
  deviceIdForServer,
};
