import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';

import { loadCommonJs, runScript } from './helpers/load-commonjs.js';

// Load src/global.js with a fake `iina` bridge and return its message handlers.
function loadGlobalEntry({ createPlayerInstance } = {}) {
  const handlers = {};
  const posted = [];
  const created = [];
  const timers = [];
  const clock = { now: Date.now() };
  class TestDate extends Date {
    static now() {
      return clock.now;
    }
  }
  const context = vm.createContext({
    Date: TestDate,
    setTimeout: (callback, delay = 0) => timers.push({ callback, delay }),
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
  const runTimers = () => timers.splice(0).forEach(({ callback }) => callback());
  return { handlers, posted, created, runTimers, timers, clock };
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

test("only the launch's first player is told to open the browser", () => {
  const { handlers, posted, runTimers } = loadGlobalEntry();

  handlers['launch-browser-check']({}, '0');
  handlers['launch-browser-check']({}, '1');
  runTimers();

  assert.deepEqual(posted, [{ player: '0', name: 'open-browser-on-launch', data: {} }]);
});

test('a launch check without a player label is ignored and does not use up the answer', () => {
  const { handlers, posted, runTimers } = loadGlobalEntry();

  handlers['launch-browser-check']({}, null);
  handlers['launch-browser-check']({}, '0');
  runTimers();

  assert.deepEqual(
    posted.map((message) => message.player),
    ['0']
  );
});

test('the launch answer is posted after the asking call returns, not inside it', () => {
  // In IINA a reply posted inside the asker's own postMessage call reaches a
  // handler that cannot see its entry's top-level names.
  const { handlers, posted, runTimers } = loadGlobalEntry();

  handlers['launch-browser-check']({}, '0');
  assert.deepEqual(posted, []);

  runTimers();
  assert.deepEqual(posted, [{ player: '0', name: 'open-browser-on-launch', data: {} }]);
});

test('the launch answer waits for a file the launch may open', () => {
  const { handlers, timers } = loadGlobalEntry();

  handlers['launch-browser-check']({ hasMedia: false }, '0');

  assert.deepEqual(
    timers.map((timer) => timer.delay),
    [400]
  );
});

test('a plugin reload while another player plays does not open the browser', () => {
  // With "Open media in a new IINA window" every video plays in a player made
  // by create-player, so the first player never had a file; after a reload it
  // may ask first.
  const { handlers, posted, runTimers } = loadGlobalEntry();

  handlers['launch-browser-check']({ hasMedia: false }, '0');
  handlers['launch-browser-check']({ hasMedia: true }, '1');
  runTimers();

  assert.deepEqual(posted, []);
});

test('a file opening in another player during the wait does not open the browser', () => {
  const { handlers, posted, runTimers } = loadGlobalEntry();

  handlers['launch-browser-check']({ hasMedia: false }, '0');
  handlers['player-has-media']({}, '1');
  runTimers();

  assert.deepEqual(posted, []);
});

test('a file arriving after the wait closes the browser the launch opened', () => {
  const { handlers, posted, runTimers, clock } = loadGlobalEntry();

  handlers['launch-browser-check']({ hasMedia: false }, '0');
  runTimers();
  clock.now += 2000;
  handlers['player-has-media']({}, '1');
  assert.equal(posted.length, 1, 'posted after the reporting call returns');
  runTimers();

  assert.deepEqual(posted, [
    { player: '0', name: 'open-browser-on-launch', data: {} },
    { player: '0', name: 'close-browser-on-launch', data: {} },
  ]);
});

test('a file opened long after the launch leaves the browser open', () => {
  const { handlers, posted, runTimers, clock } = loadGlobalEntry();

  handlers['launch-browser-check']({ hasMedia: false }, '0');
  runTimers();
  clock.now += 60000;
  handlers['player-has-media']({}, '1');
  handlers['player-has-media']({}, '1');
  runTimers();

  assert.deepEqual(
    posted.map((message) => message.name),
    ['open-browser-on-launch']
  );
});
