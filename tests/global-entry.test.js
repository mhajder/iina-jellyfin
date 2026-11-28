import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';

import { loadCommonJs, runScript } from './helpers/load-commonjs.js';

// Load src/global.js with a fake `iina` bridge and return its message handlers.
function loadGlobalEntry({ createPlayerInstance } = {}) {
  const handlers = {};
  const posted = [];
  const created = [];
  const context = vm.createContext({
    Date,
    require: (path) => loadCommonJs(path.replace('./', 'src/')),
    iina: {
      console: { log() {} },
      preferences: { get: () => false },
      global: {
        onMessage: (name, callback) => {
          handlers[name] = callback;
        },
        createPlayerInstance:
          createPlayerInstance ??
          ((options) => {
            created.push(options);
            return 7;
          }),
        postMessage: (player, name, data) => posted.push({ player, name, data: { ...data } }),
      },
    },
  });
  runScript('src/global.js', context);
  return { handlers, posted, created };
}

test('a create-player message opens the URL in a new player with plugins enabled', () => {
  const { handlers, created } = loadGlobalEntry();
  handlers['create-player']({ url: 'https://jf/Videos/1/stream', title: 'Movie' }, 'player-1');

  assert.equal(created.length, 1);
  assert.equal(created[0].url, 'https://jf/Videos/1/stream');
  assert.equal(created[0].enablePlugins, true);
  assert.match(created[0].label, /^jellyfin-\d+$/);
});

test('nothing is posted back to the requesting player', () => {
  // IINA delivers global messages synchronously, so a reply would re-enter the
  // requesting player's JavaScriptCore VM and crash IINA later in GC.
  const { handlers, posted, created } = loadGlobalEntry();
  handlers['create-player']({ url: 'https://jf/Videos/1/stream', title: 'Movie' }, 'player-1');

  assert.equal(created.length, 1);
  assert.deepEqual(posted, []);
});

test('a failure to create the player is logged, not thrown or posted back', () => {
  const { handlers, posted } = loadGlobalEntry({
    createPlayerInstance() {
      throw new Error('no window');
    },
  });
  assert.doesNotThrow(() =>
    handlers['create-player']({ url: 'https://jf/Videos/1/stream', title: 'Movie' }, 'player-1')
  );
  assert.deepEqual(posted, []);
});

test('a create-player message without data does not throw', () => {
  const { handlers, posted, created } = loadGlobalEntry();
  assert.doesNotThrow(() => handlers['create-player'](undefined, 'player-1'));
  assert.deepEqual(created, []);
  assert.deepEqual(posted, []);
});
