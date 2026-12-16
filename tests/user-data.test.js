import assert from 'node:assert/strict';
import test from 'node:test';
import { loadCommonJs } from './helpers/load-commonjs.js';

const { createUserDataApi } = loadCommonJs('src/lib/user-data.js');
const SERVER = 'https://jf.example';

function createApi(answer = () => ({ statusCode: 204 })) {
  const requests = [];
  const respond = (method) => async (url, options) => {
    requests.push({ method, url, headers: options.headers });
    return answer(method, url);
  };
  const api = createUserDataApi({
    http: { post: respond('POST'), delete: respond('DELETE') },
    buildJellyfinHeaders: (apiKey, extra, serverUrl) => ({
      Authorization: `Token="${apiKey}"`,
      ...extra,
      server: serverUrl,
    }),
    log() {},
  });
  return { api, requests };
}

test('setting a flag sends POST and clearing it sends DELETE, with the token of the request', async () => {
  const { api, requests } = createApi();

  await api.setPlayed(SERVER, 'item1', 'key', true);
  await api.setPlayed(SERVER, 'item1', 'key', false);
  await api.setFavorite(SERVER, 'item1', 'key', true);
  await api.setFavorite(SERVER, 'item1', 'key', false);

  assert.deepEqual(
    requests.map(({ method, url }) => `${method} ${url}`),
    [
      `POST ${SERVER}/UserPlayedItems/item1?ApiKey=key`,
      `DELETE ${SERVER}/UserPlayedItems/item1?ApiKey=key`,
      `POST ${SERVER}/UserFavoriteItems/item1?ApiKey=key`,
      `DELETE ${SERVER}/UserFavoriteItems/item1?ApiKey=key`,
    ]
  );
  assert.equal(requests[0].headers.Authorization, 'Token="key"');
  // The server picks the DeviceId the request is sent with.
  assert.equal(requests[0].headers.server, SERVER);
});

test("the server's user data decides the new state", async () => {
  const { api } = createApi(() => ({ statusCode: 200, data: { Played: false, IsFavorite: true } }));

  assert.equal(await api.setPlayed(SERVER, 'item1', 'key', true), false);
  assert.equal(await api.setFavorite(SERVER, 'item1', 'key', false), true);
});

test('user data sent as text is read too', async () => {
  const { api } = createApi(() => ({ statusCode: 200, data: '{"IsFavorite":true}' }));

  assert.equal(await api.setFavorite(SERVER, 'item1', 'key', true), true);
});

test('without user data in the answer the requested state stands', async () => {
  const { api } = createApi(() => ({ statusCode: 204 }));

  assert.equal(await api.setPlayed(SERVER, 'item1', 'key', true), true);
  assert.equal(await api.setFavorite(SERVER, 'item1', 'key', false), false);
});

test('a refused request throws', async () => {
  const { api } = createApi(() => ({ statusCode: 401 }));

  await assert.rejects(api.setPlayed(SERVER, 'item1', 'key', true), /status 401/);
});
