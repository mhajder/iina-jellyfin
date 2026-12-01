import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { loadCommonJs, runScript } from './helpers/load-commonjs.js';
import { englishT } from './helpers/i18n.js';

const { normalizeSegments, findActiveSegment, segmentChapters } = loadCommonJs(
  'src/lib/media-segments.js'
);

const TICKS = 10000000;
const ticksToSeconds = (ticks) => ticks / TICKS;
const segment = (Id, Type, start, end) => ({
  Id,
  Type,
  StartTicks: start * TICKS,
  EndTicks: end * TICKS,
});

// Objects built inside the vm context have that realm's prototypes.
const plain = (value) => JSON.parse(JSON.stringify(value));

// The label of the overlay's last message, if that was a show.
const lastLabel = (overlay) => {
  const message = overlay.posted.at(-1);
  return message && message.name === 'show' ? message.data.label : null;
};
// The labels of every show sent to the overlay.
const shownLabels = (overlay) =>
  overlay.posted.filter((message) => message.name === 'show').map((message) => message.data.label);

const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
};

function loadManager({
  items = [],
  prefs = {},
  fetchError,
  resume,
  duration = 1400,
  hasNext = () => false,
  clock,
} = {}) {
  const intervals = new Map();
  let nextId = 1;
  const context = vm.createContext({
    module: { exports: {} },
    // A test can drive the wall clock the resume wait is measured with.
    ...(clock ? { Date: { now: () => clock.now } } : {}),
    setInterval(callback) {
      const id = nextId++;
      intervals.set(id, callback);
      return id;
    },
    clearInterval(id) {
      intervals.delete(id);
    },
  });
  runScript('src/lib/media-segments.js', context);

  const seeks = [];
  const osd = [];
  const core = {
    status: { position: 0, duration },
    seekTo(position) {
      seeks.push(position);
    },
    osd(text) {
      osd.push(text);
    },
  };
  // Like IINA, messages and handler registrations are dropped until the page
  // has loaded; the page confirms each label it gets.
  const overlay = {
    loaded: true,
    // The real page confirms every show; a test can turn that off.
    autoConfirm: true,
    visible: false,
    clickable: false,
    posted: [],
    handlers: {},
    show() {
      this.visible = true;
    },
    hide() {
      this.visible = false;
    },
    setClickable(clickable) {
      this.clickable = clickable;
    },
    postMessage(name, data) {
      if (!this.loaded) return;
      this.posted.push({ name, data });
      if (name === 'show' && this.autoConfirm && this.handlers.shown) this.handlers.shown(data.seq);
    },
    onMessage(name, callback) {
      if (!this.loaded) return;
      this.handlers[name] = callback;
    },
  };
  const pending = [];
  const finished = [];
  const manager = context.module.exports.createMediaSegmentsManager({
    t: englishT,
    core,
    overlay,
    preferences: {
      get: (key) =>
        ({ skip_intro_credits_enabled: true, skip_segments_enabled: true, ...prefs })[key],
    },
    fetchMediaSegments: () => {
      if (fetchError) return Promise.reject(fetchError);
      return new Promise((resolve) => pending.push(() => resolve(items)));
    },
    ticksToSeconds,
    whenResumeSettled: () => resume ?? Promise.resolve(null),
    onSkipToEnd: () => finished.push(core.status.position),
    hasNextItem: () => hasNext(),
    log() {},
  });
  // IINA's "iina.plugin-overlay-loaded": the page has loaded.
  manager.onOverlayLoaded();

  const tickAt = (position) => {
    core.status.position = position;
    for (const callback of [...intervals.values()]) callback();
  };
  const startAndLoad = async () => {
    const started = manager.start('https://jf.example', 'item', 'key');
    while (pending.length) pending.shift()();
    await started;
    await flush();
  };

  return {
    manager,
    core,
    overlay,
    seeks,
    osd,
    finished,
    intervals,
    pending,
    tickAt,
    startAndLoad,
  };
}

const EPISODE = [
  segment('r1', 'Recap', 0, 40),
  segment('i1', 'Intro', 40, 130),
  segment('o1', 'Outro', 1300, 1400),
];

// Pure helpers

test('segments keep the five skippable types, in seconds and sorted by start', () => {
  const segments = normalizeSegments(
    [
      segment('o1', 'Outro', 1300, 1400),
      segment('c1', 'Commercial', 500, 560),
      segment('i1', 'Intro', 40, 130),
      segment('p1', 'Preview', 1400, 1420),
      segment('r1', 'Recap', 0, 40),
      segment('u1', 'Unknown', 600, 650),
    ],
    ticksToSeconds
  );

  assert.deepEqual(plain(segments.map((s) => [s.id, s.type, s.start, s.end])), [
    ['r1', 'Recap', 0, 40],
    ['i1', 'Intro', 40, 130],
    ['c1', 'Commercial', 500, 560],
    ['o1', 'Outro', 1300, 1400],
    ['p1', 'Preview', 1400, 1420],
  ]);
});

test('empty, reversed and malformed segments are dropped', () => {
  const segments = normalizeSegments(
    [
      segment('a', 'Intro', 50, 50),
      segment('b', 'Intro', 80, 60),
      { Id: 'c', Type: 'Intro', StartTicks: 'x', EndTicks: 10 },
      null,
    ],
    ticksToSeconds
  );

  assert.deepEqual(plain(segments), []);
  assert.deepEqual(plain(normalizeSegments(undefined, ticksToSeconds)), []);
});

test('a segment is active from its start until a second before its end', () => {
  const segments = normalizeSegments([segment('i1', 'Intro', 40, 130)], ticksToSeconds);

  assert.equal(findActiveSegment(segments, 39.9), null);
  assert.equal(findActiveSegment(segments, 40).id, 'i1');
  assert.equal(findActiveSegment(segments, 128.9).id, 'i1');
  assert.equal(findActiveSegment(segments, 129), null);
  assert.equal(findActiveSegment(segments, undefined), null);
  assert.equal(findActiveSegment(segments, null), null);
});

test('credits that end past the file end are over at the file end', () => {
  const segments = normalizeSegments([segment('o1', 'Outro', 1300, 1310)], ticksToSeconds);

  assert.equal(findActiveSegment(segments, 1304.5, 1306).id, 'o1');
  assert.equal(findActiveSegment(segments, 1305, 1306), null);
  assert.equal(findActiveSegment(segments, 1306, 1306), null);
});

// Skip button

test('the button shows the label of the segment playing and hides after it', async () => {
  const { overlay, tickAt, startAndLoad } = loadManager({ items: EPISODE });
  await startAndLoad();

  tickAt(10);
  assert.equal(overlay.visible, true);
  assert.equal(overlay.clickable, true);
  assert.equal(lastLabel(overlay), 'Skip Recap');

  tickAt(50);
  assert.equal(lastLabel(overlay), 'Skip Intro');

  tickAt(600);
  assert.equal(overlay.visible, false);
  assert.equal(overlay.clickable, false);

  tickAt(1350);
  assert.equal(lastLabel(overlay), 'Skip Credits');
});

test('the label is not sent again on every tick inside one segment', async () => {
  const { overlay, tickAt, startAndLoad } = loadManager({ items: EPISODE });
  await startAndLoad();

  tickAt(50);
  tickAt(51);
  tickAt(52);

  assert.equal(overlay.posted.length, 1);
});

test('clicking the button jumps to the end of the segment', async () => {
  const { manager, overlay, seeks, tickAt, startAndLoad } = loadManager({ items: EPISODE });
  manager.onOverlayLoaded();
  await startAndLoad();

  tickAt(50);
  overlay.handlers.skip();

  assert.deepEqual(seeks, [130]);
  assert.equal(overlay.visible, false);
});

test('the button stays hidden while the skip seek has not landed yet', async () => {
  const { manager, overlay, tickAt, startAndLoad } = loadManager({ items: EPISODE });
  await startAndLoad();

  tickAt(50);
  manager.skip();
  tickAt(50.5);
  assert.equal(overlay.visible, false);

  // Seek landed, then the viewer seeks back into the intro.
  tickAt(130);
  tickAt(60);
  assert.equal(overlay.visible, true);
});

test('a page that loads late gets the label of the segment already showing', async () => {
  const { manager, overlay, tickAt, startAndLoad } = loadManager({ items: EPISODE });
  manager.onOverlayLoaded();
  await startAndLoad();

  tickAt(50);
  overlay.posted = [];
  overlay.handlers.ready();

  assert.deepEqual(plain(shownLabels(overlay)), ['Skip Intro']);
  assert.equal(overlay.posted.length, 1);
});

test('a label sent before IINA has the overlay loaded is sent again once it has', async () => {
  const { manager, overlay, tickAt, startAndLoad } = loadManager({ items: EPISODE });
  overlay.loaded = false;
  overlay.handlers = {};
  await startAndLoad();

  tickAt(50);
  assert.deepEqual(overlay.posted, []);

  overlay.loaded = true;
  manager.onOverlayLoaded();
  tickAt(51);
  assert.deepEqual(plain(shownLabels(overlay)), ['Skip Intro']);
  assert.equal(overlay.posted.length, 1);
  assert.equal(typeof overlay.handlers.skip, 'function');

  tickAt(52);
  assert.equal(overlay.posted.length, 1);
});

// Auto-skip

test('auto-skip jumps past an intro once, and not again after a seek back into it', async () => {
  const { overlay, seeks, osd, tickAt, startAndLoad } = loadManager({
    items: EPISODE,
    prefs: { auto_skip_intro: true },
  });
  await startAndLoad();

  tickAt(45);
  assert.deepEqual(seeks, [130]);
  assert.deepEqual(osd, ['Skipped intro']);

  tickAt(130);
  tickAt(60);
  assert.deepEqual(seeks, [130]);
  assert.equal(overlay.visible, true);
});

test('auto-skip of intros also covers recaps but not credits', async () => {
  const { seeks, overlay, tickAt, startAndLoad } = loadManager({
    items: EPISODE,
    prefs: { auto_skip_intro: true },
  });
  await startAndLoad();

  tickAt(5);
  assert.deepEqual(seeks, [40]);

  tickAt(1350);
  assert.deepEqual(seeks, [40]);
  assert.equal(lastLabel(overlay), 'Skip Credits');
});

test('auto-skip of credits leaves intros to the button', async () => {
  const { seeks, osd, overlay, tickAt, startAndLoad } = loadManager({
    items: EPISODE,
    prefs: { auto_skip_outro: true },
  });
  await startAndLoad();

  tickAt(50);
  assert.deepEqual(seeks, []);
  assert.equal(overlay.visible, true);

  tickAt(1350);
  assert.deepEqual(seeks, [1400]);
  assert.deepEqual(osd, ['Skipped credits']);
});

// Lifecycle

test('skip outside a segment does nothing', async () => {
  const { manager, seeks, core, startAndLoad } = loadManager({ items: EPISODE });
  await startAndLoad();

  core.status.position = 600;
  assert.equal(manager.skip(), false);
  assert.deepEqual(seeks, []);
});

test('a server without segments starts no timer', async () => {
  const { intervals, startAndLoad } = loadManager({ items: [] });
  await startAndLoad();

  assert.equal(intervals.size, 0);
});

test('a failed segment request starts no timer and shows nothing', async () => {
  const { intervals, overlay, manager } = loadManager({
    fetchError: new Error('Jellyfin API returned status 404'),
  });
  await manager.start('https://jf.example', 'item', 'key');

  assert.equal(intervals.size, 0);
  assert.equal(overlay.visible, false);
});

test('segments arriving after the file ended are ignored', async () => {
  const { manager, intervals, pending, core, seeks } = loadManager({ items: EPISODE });

  const started = manager.start('https://jf.example', 'item', 'key');
  manager.stop();
  pending.shift()();
  await started;

  assert.equal(intervals.size, 0);
  core.status.position = 50;
  assert.equal(manager.skip(), false);
  assert.deepEqual(seeks, []);
});

test('stopping hides the button and clears the timer', async () => {
  const { manager, overlay, intervals, tickAt, startAndLoad } = loadManager({ items: EPISODE });
  await startAndLoad();

  tickAt(50);
  manager.stop();

  assert.equal(overlay.visible, false);
  assert.equal(intervals.size, 0);
});

test('auto-skip works with the button turned off, and the button stays hidden', async () => {
  const { seeks, overlay, tickAt, startAndLoad } = loadManager({
    items: EPISODE,
    prefs: { skip_segments_enabled: false, auto_skip_intro: true },
  });
  await startAndLoad();

  tickAt(45);
  assert.deepEqual(seeks, [130]);

  tickAt(1350);
  assert.equal(overlay.visible, false);
  assert.deepEqual(overlay.posted, []);
});

// Resume seek

const INTRO_AT_START = [segment('i1', 'Intro', 0, 90), segment('o1', 'Outro', 1300, 1400)];

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test('segments wait for the resume seek before acting on the position', async () => {
  const resume = deferred();
  const { manager, pending, intervals, seeks, osd, tickAt } = loadManager({
    items: INTRO_AT_START,
    prefs: { auto_skip_intro: true },
    resume: resume.promise,
  });

  const started = manager.start('https://jf.example', 'item', 'key');
  pending.shift()();
  await flush();
  // The file plays from 0 inside the intro, but the resume seek is pending.
  assert.equal(intervals.size, 0);

  resume.resolve(1200);
  await started;

  // The seek has been issued but mpv still reports the old position.
  tickAt(1.5);
  tickAt(2);
  assert.deepEqual(seeks, []);
  assert.deepEqual(osd, []);

  tickAt(1200);
  assert.deepEqual(seeks, []);

  // A seek back into the intro after the resume is the viewer's own.
  tickAt(10);
  assert.deepEqual(seeks, [90]);
});

test('a slow resume seek keeps the button hidden and Cmd+Shift+K blocked until it lands', async () => {
  const { manager, pending, seeks, overlay, osd, tickAt } = loadManager({
    items: INTRO_AT_START,
    prefs: { auto_skip_intro: true },
    resume: Promise.resolve(1200),
  });

  const started = manager.start('https://jf.example', 'item', 'key');
  pending.shift()();
  await started;

  // A remote server takes 7s to land the seek to 20:00: the file plays on in
  // the intro meanwhile, and a skip to 90s would replace the resume seek.
  for (let i = 0; i < 14; i++) tickAt(i * 0.5);
  assert.equal(overlay.visible, false);
  assert.equal(manager.skip(), false);
  assert.deepEqual(osd, ['Still resuming, try again in a moment']);
  assert.deepEqual(seeks, []);

  // Landed: everything works as usual from there.
  tickAt(1200);
  tickAt(1350);
  assert.deepEqual(seeks, []);
  assert.equal(lastLabel(overlay), 'Skip Credits');
  assert.equal(manager.skip(), true);
  assert.deepEqual(seeks, [1400]);
});

test('a resume seek that never lands gives the button back but never auto-skips before it', async () => {
  const { manager, pending, seeks, overlay, tickAt } = loadManager({
    items: INTRO_AT_START,
    prefs: { auto_skip_intro: true, auto_skip_outro: true },
    resume: Promise.resolve(1200),
  });

  const started = manager.start('https://jf.example', 'item', 'key');
  pending.shift()();
  await started;

  for (let i = 0; i < 60; i++) tickAt(1 + i * 0.5);
  assert.equal(overlay.visible, false);
  assert.deepEqual(seeks, []);

  // Gave up waiting after 30s: an auto-skip seek now could still land after
  // the resume, so the intro only gets its button.
  tickAt(31);
  assert.deepEqual(seeks, []);
  assert.equal(overlay.visible, true);
  assert.equal(lastLabel(overlay), 'Skip Intro');

  // The button works, and segments after the resume point still auto-skip.
  manager.skip();
  assert.deepEqual(seeks, [90]);
  tickAt(1350);
  assert.deepEqual(seeks, [90, 1400]);
});

test('segments that load well after the resume seek take playback past the target as landed', async () => {
  const clock = { now: 0 };
  const { manager, pending, seeks, tickAt } = loadManager({
    items: [segment('i1', 'Intro', 40, 130), segment('o1', 'Outro', 1300, 1400)],
    prefs: { auto_skip_intro: true, auto_skip_countdown: false },
    resume: Promise.resolve(20),
    clock,
  });

  const started = manager.start('https://jf.example', 'item', 'key');
  await flush();
  // The resume seek to 20s was issued; the segments arrive 25s later.
  clock.now = 25000;
  pending.shift()();
  await started;

  // Not a seek that has not landed: playback went on from 20s meanwhile, into
  // the intro, which is skipped as usual.
  tickAt(45);
  assert.deepEqual(seeks, [130]);
});

test('a file that started past the resume point does not auto-skip there before the seek lands', async () => {
  const { manager, pending, seeks, finished, tickAt } = loadManager({
    items: INTRO_AT_START,
    prefs: { auto_skip_intro: true, auto_skip_outro: true },
    resume: Promise.resolve(600),
  });

  const started = manager.start('https://jf.example', 'item', 'key');
  pending.shift()();
  await started;

  // IINA's own resume point put the file in the credits; the seek back to
  // the Jellyfin resume point has been issued but not landed yet.
  tickAt(1350);
  assert.deepEqual(seeks, []);
  assert.deepEqual(finished, []);

  tickAt(600);
  tickAt(10);
  assert.deepEqual(seeks, [90]);
});

test('a resume seek that never lands from past the target does not auto-skip there', async () => {
  const { manager, pending, seeks, tickAt } = loadManager({
    items: INTRO_AT_START,
    prefs: { auto_skip_outro: true },
    resume: Promise.resolve(600),
  });

  const started = manager.start('https://jf.example', 'item', 'key');
  pending.shift()();
  await started;

  for (let i = 0; i < 61; i++) tickAt(1350 + i * 0.5);
  assert.deepEqual(seeks, []);
});

test('a version switch inside a segment does not auto-skip the segment being watched', async () => {
  const { manager, pending, seeks, tickAt } = loadManager({
    items: INTRO_AT_START,
    prefs: { auto_skip_intro: true },
  });

  const started = manager.start('https://jf.example', 'item', 'key', { startPosition: 40 });
  pending.shift()();
  await started;

  tickAt(40.5);
  assert.deepEqual(seeks, []);
});

test('without a resume seek the intro at 0 is skipped straight away', async () => {
  const { seeks, tickAt, startAndLoad } = loadManager({
    items: INTRO_AT_START,
    prefs: { auto_skip_intro: true },
  });
  await startAndLoad();

  tickAt(0.5);
  assert.deepEqual(seeks, [90]);
});

test('segments for a file that ended while its resume was pending are dropped', async () => {
  const resume = deferred();
  const { manager, pending, intervals } = loadManager({
    items: INTRO_AT_START,
    resume: resume.promise,
  });

  const started = manager.start('https://jf.example', 'item', 'key');
  pending.shift()();
  await flush();
  manager.stop();
  resume.resolve(null);
  await started;

  assert.equal(intervals.size, 0);
});

// Skip to the end

test('skipping credits that run to the end finishes the item before the seek', async () => {
  const { manager, finished, seeks, tickAt, startAndLoad } = loadManager({ items: EPISODE });
  await startAndLoad();

  tickAt(1350);
  manager.skip();

  assert.deepEqual(finished, [1350]);
  assert.deepEqual(seeks, [1400]);
});

test('auto-skipped credits that run to the end also finish the item', async () => {
  const { finished, tickAt, startAndLoad } = loadManager({
    items: EPISODE,
    prefs: { auto_skip_outro: true },
  });
  await startAndLoad();

  tickAt(1350);

  assert.equal(finished.length, 1);
});

test('skipping an intro, or credits followed by more video, does not finish the item', async () => {
  const { manager, finished, seeks, tickAt, startAndLoad } = loadManager({
    items: EPISODE,
    duration: 1500,
  });
  await startAndLoad();

  tickAt(50);
  manager.skip();
  tickAt(1350);
  manager.skip();

  assert.deepEqual(seeks, [130, 1400]);
  assert.deepEqual(finished, []);
});

test('a manual skip while the resume seek is landing does not override it', async () => {
  const { manager, pending, seeks, tickAt } = loadManager({
    items: INTRO_AT_START,
    resume: Promise.resolve(1200),
  });

  const started = manager.start('https://jf.example', 'item', 'key');
  pending.shift()();
  await started;

  // mpv still reports the position before the resume seek, inside the intro.
  tickAt(2);
  assert.equal(manager.skip(), false);
  assert.deepEqual(seeks, []);

  tickAt(1200);
  tickAt(10);
  assert.equal(manager.skip(), true);
  assert.deepEqual(seeks, [90]);
});

// Versions

test("a version without segments of its own uses the item's", async () => {
  const context = vm.createContext({
    module: { exports: {} },
    setInterval: () => 1,
    clearInterval() {},
  });
  runScript('src/lib/media-segments.js', context);
  const requested = [];
  const core = {
    status: { position: 50, duration: 1400 },
    seekTo: (p) => requested.push(['seek', p]),
  };
  const manager = context.module.exports.createMediaSegmentsManager({
    t: englishT,
    core,
    overlay: { postMessage() {}, show() {}, hide() {}, setClickable() {}, onMessage() {} },
    preferences: { get: () => true },
    fetchMediaSegments: async (serverBase, itemId) => {
      requested.push(itemId);
      return itemId === 'main' ? [segment('i1', 'Intro', 40, 130)] : [];
    },
    ticksToSeconds,
    log() {},
  });

  await manager.start('https://jf.example', 'version', 'key', { fallbackItemId: 'main' });
  manager.skip();

  assert.deepEqual(plain(requested), ['version', 'main', ['seek', 130]]);
});

test("a version with its own segments does not ask for the item's", async () => {
  const context = vm.createContext({
    module: { exports: {} },
    setInterval: () => 1,
    clearInterval() {},
  });
  runScript('src/lib/media-segments.js', context);
  const requested = [];
  const manager = context.module.exports.createMediaSegmentsManager({
    t: englishT,
    core: { status: { position: 0, duration: 1400 }, seekTo() {} },
    overlay: { postMessage() {}, show() {}, hide() {}, setClickable() {}, onMessage() {} },
    preferences: { get: () => true },
    fetchMediaSegments: async (serverBase, itemId) => {
      requested.push(itemId);
      return [segment('i1', 'Intro', 40, 130)];
    },
    ticksToSeconds,
    log() {},
  });

  await manager.start('https://jf.example', 'version', 'key', { fallbackItemId: 'main' });

  assert.deepEqual(plain(requested), ['version']);
});

// IINA overlay loading

test('the click handler works although IINA ignored it right after loadFile', async () => {
  const intervals = [];
  const context = vm.createContext({
    module: { exports: {} },
    setInterval: (callback) => intervals.push(callback),
    clearInterval() {},
  });
  runScript('src/lib/media-segments.js', context);

  const seeks = [];
  const core = { status: { position: 0, duration: 1400 }, seekTo: (p) => seeks.push(p), osd() {} };
  // Like IINA: overlay.loadFile() marks the overlay loaded only after the
  // calling script returns, and onMessage() does nothing until then.
  const overlay = {
    loaded: false,
    handlers: {},
    onMessage(name, callback) {
      if (this.loaded) this.handlers[name] = callback;
    },
    postMessage() {},
    show() {},
    hide() {},
    setClickable() {},
  };
  const manager = context.module.exports.createMediaSegmentsManager({
    t: englishT,
    core,
    overlay,
    preferences: {
      get: (key) => key === 'skip_intro_credits_enabled' || key === 'skip_segments_enabled',
    },
    fetchMediaSegments: async () => [segment('i1', 'Intro', 40, 130)],
    ticksToSeconds,
    log() {},
  });

  // Right after loadFile() IINA ignores the registration.
  manager.onOverlayLoaded();
  assert.equal(overlay.handlers.skip, undefined);
  // IINA's "iina.plugin-overlay-loaded" once the page has loaded.
  overlay.loaded = true;
  manager.onOverlayLoaded();

  await manager.start('https://jf.example', 'item', 'key');
  core.status.position = 50;
  intervals.at(-1)();
  overlay.handlers.skip();

  assert.deepEqual(seeks, [130]);
});

// The feature's own switch

test('turning skip intro and credits off hides the button and stops auto-skip', async () => {
  const prefs = { auto_skip_intro: true };
  const { manager, overlay, seeks, tickAt, startAndLoad } = loadManager({ items: EPISODE, prefs });
  await startAndLoad();

  tickAt(1350);
  assert.equal(overlay.visible, true);

  prefs.skip_intro_credits_enabled = false;
  tickAt(1351);
  assert.equal(overlay.visible, false);
  assert.equal(manager.skip(), false);
  // Off: the intro is not auto-skipped either.
  tickAt(50);
  assert.deepEqual(seeks, []);

  // Back on: auto-skip and the button work again.
  prefs.skip_intro_credits_enabled = true;
  tickAt(51);
  assert.deepEqual(seeks, [130]);
  tickAt(1352);
  assert.equal(overlay.visible, true);
});

// Next Episode

test('credits that run to the end read Next Episode when another item is queued', async () => {
  const { manager, overlay, seeks, finished, tickAt, startAndLoad } = loadManager({
    items: EPISODE,
    hasNext: () => true,
  });
  manager.onOverlayLoaded();
  await startAndLoad();

  tickAt(1350);
  assert.equal(lastLabel(overlay), 'Next Episode');

  overlay.handlers.skip();
  assert.deepEqual(seeks, [1400]);
  assert.equal(finished.length, 1);
});

test('credits read Skip Credits without a next item, or with more video after them', async () => {
  const last = loadManager({ items: EPISODE });
  await last.startAndLoad();
  last.tickAt(1350);
  assert.equal(lastLabel(last.overlay), 'Skip Credits');

  const postCredits = loadManager({ items: EPISODE, duration: 1500, hasNext: () => true });
  await postCredits.startAndLoad();
  postCredits.tickAt(1350);
  assert.equal(lastLabel(postCredits.overlay), 'Skip Credits');
});

test('the credits label turns into Next Episode once autoplay has queued it', async () => {
  let queued = false;
  const { overlay, tickAt, startAndLoad } = loadManager({ items: EPISODE, hasNext: () => queued });
  await startAndLoad();

  tickAt(1350);
  assert.equal(lastLabel(overlay), 'Skip Credits');

  queued = true;
  tickAt(1351);
  assert.equal(lastLabel(overlay), 'Next Episode');
});

// Previews and commercials

const WITH_BREAKS = [
  segment('i1', 'Intro', 40, 130),
  segment('c1', 'Commercial', 600, 660),
  segment('o1', 'Outro', 1300, 1380),
  segment('p1', 'Preview', 1380, 1400),
];

test('previews and commercials get their own button', async () => {
  const { overlay, tickAt, startAndLoad } = loadManager({ items: WITH_BREAKS });
  await startAndLoad();

  tickAt(620);
  assert.equal(lastLabel(overlay), 'Skip Commercial');
  tickAt(1385);
  assert.equal(lastLabel(overlay), 'Skip Preview');
});

test('previews and commercials are auto-skipped only with their own setting', async () => {
  const commercials = loadManager({
    items: WITH_BREAKS,
    prefs: { auto_skip_commercial: true, auto_skip_intro: true },
  });
  await commercials.startAndLoad();
  commercials.tickAt(620);
  commercials.tickAt(1385);
  assert.deepEqual(commercials.seeks, [660]);

  const previews = loadManager({ items: WITH_BREAKS, prefs: { auto_skip_preview: true } });
  await previews.startAndLoad();
  previews.tickAt(620);
  previews.tickAt(1385);
  assert.deepEqual(previews.seeks, [1400]);
});

// Countdown before an automatic skip

const COUNTDOWN = { auto_skip_intro: true, auto_skip_countdown: true };

test('an automatic skip counts down 5 seconds of playback before it jumps', async () => {
  const { overlay, seeks, osd, tickAt, startAndLoad } = loadManager({
    items: EPISODE,
    prefs: COUNTDOWN,
  });
  await startAndLoad();

  tickAt(45);
  assert.deepEqual(seeks, []);
  assert.equal(lastLabel(overlay), 'Skipping intro in 5s');
  assert.equal(overlay.posted.at(-1).data.cancel, true);

  tickAt(47.2);
  assert.equal(lastLabel(overlay), 'Skipping intro in 3s');

  tickAt(50);
  assert.deepEqual(seeks, [130]);
  // The countdown was on screen, so no OSD message after it.
  assert.deepEqual(osd, []);
});

test('pausing during the countdown pauses it', async () => {
  const { seeks, tickAt, startAndLoad } = loadManager({ items: EPISODE, prefs: COUNTDOWN });
  await startAndLoad();

  tickAt(45);
  for (let i = 0; i < 20; i++) tickAt(46);
  assert.deepEqual(seeks, []);
});

test('Cancel lets the segment play, and it is not counted down again after a seek back', async () => {
  const { manager, overlay, seeks, tickAt, startAndLoad } = loadManager({
    items: EPISODE,
    prefs: COUNTDOWN,
  });
  manager.onOverlayLoaded();
  await startAndLoad();

  tickAt(45);
  overlay.handlers.cancel();
  assert.equal(lastLabel(overlay), 'Skip Intro');
  assert.equal(overlay.posted.at(-1).data.cancel, false);

  tickAt(60);
  tickAt(140);
  tickAt(50);
  assert.deepEqual(seeks, []);
  assert.equal(lastLabel(overlay), 'Skip Intro');
});

test('a seek back during the countdown starts it over', async () => {
  const { overlay, seeks, tickAt, startAndLoad } = loadManager({
    items: EPISODE,
    prefs: COUNTDOWN,
  });
  await startAndLoad();

  tickAt(80);
  assert.equal(lastLabel(overlay), 'Skipping intro in 5s');
  tickAt(41);
  assert.equal(lastLabel(overlay), 'Skipping intro in 5s');
  tickAt(45);
  assert.deepEqual(seeks, []);
  tickAt(46);
  assert.deepEqual(seeks, [130]);
});

test('a reloaded overlay page gets the button shown again', async () => {
  const { manager, overlay, tickAt, startAndLoad } = loadManager({ items: EPISODE });
  await startAndLoad();

  tickAt(45);
  const shows = overlay.posted.filter((m) => m.name === 'show').length;
  tickAt(46);
  assert.equal(overlay.posted.filter((m) => m.name === 'show').length, shows);

  manager.onOverlayLoaded();
  tickAt(47);
  assert.equal(overlay.posted.filter((m) => m.name === 'show').length, shows + 1);
});

test('Cmd+Shift+K during the countdown skips straight away', async () => {
  const { manager, seeks, tickAt, startAndLoad } = loadManager({
    items: EPISODE,
    prefs: COUNTDOWN,
  });
  await startAndLoad();

  tickAt(45);
  assert.equal(manager.skip(), true);
  assert.deepEqual(seeks, [130]);
});

test('a countdown started near the end of a segment is shortened to skip inside it', async () => {
  const { overlay, seeks, tickAt, startAndLoad } = loadManager({
    items: EPISODE,
    prefs: COUNTDOWN,
  });
  await startAndLoad();

  tickAt(126);
  assert.deepEqual(seeks, []);
  assert.equal(lastLabel(overlay), 'Skipping intro in 3s');
  tickAt(128.5);
  assert.deepEqual(seeks, [130]);
});

test('a segment entered too close to its end for a countdown is left to the button', async () => {
  const { overlay, seeks, tickAt, startAndLoad } = loadManager({
    items: EPISODE,
    prefs: COUNTDOWN,
  });
  await startAndLoad();

  // Intro ends at 130 and the button hides at 129: 1.5s left is too short.
  tickAt(127.5);
  tickAt(128.5);
  assert.deepEqual(seeks, []);
  assert.equal(lastLabel(overlay), 'Skip Intro');

  // Not counted down after a seek back into it either.
  tickAt(140);
  tickAt(50);
  assert.deepEqual(seeks, []);
});

test('without the countdown, a segment entered near its end is still skipped at once', async () => {
  const { seeks, tickAt, startAndLoad } = loadManager({
    items: EPISODE,
    prefs: { auto_skip_intro: true },
  });
  await startAndLoad();

  tickAt(128);
  assert.deepEqual(seeks, [130]);
});

test('the countdown shows with the button turned off, and Cancel then hides it', async () => {
  const { manager, overlay, seeks, tickAt, startAndLoad } = loadManager({
    items: EPISODE,
    prefs: { ...COUNTDOWN, skip_segments_enabled: false },
  });
  await startAndLoad();

  tickAt(45);
  assert.equal(lastLabel(overlay), 'Skipping intro in 5s');

  assert.equal(manager.cancel(), true);
  assert.equal(overlay.visible, false);
  tickAt(60);
  assert.deepEqual(seeks, []);
});

test('auto-skipped credits that run to the end count down to the next episode', async () => {
  const { overlay, seeks, tickAt, startAndLoad } = loadManager({
    items: EPISODE,
    prefs: { auto_skip_outro: true, auto_skip_countdown: true },
    hasNext: () => true,
  });
  await startAndLoad();

  tickAt(1350);
  assert.equal(lastLabel(overlay), 'Next episode in 5s');
  tickAt(1355);
  assert.deepEqual(seeks, [1400]);
});

test('without the countdown setting an automatic skip is immediate, with an OSD message', async () => {
  const { seeks, osd, tickAt, startAndLoad } = loadManager({
    items: EPISODE,
    prefs: { auto_skip_intro: true, auto_skip_countdown: false },
  });
  await startAndLoad();

  tickAt(45);
  assert.deepEqual(seeks, [130]);
  assert.deepEqual(osd, ['Skipped intro']);
});

// Show confirmation

test('a late confirmation of an older label does not stop the new one being resent', async () => {
  const { overlay, tickAt, startAndLoad } = loadManager({ items: EPISODE });
  await startAndLoad();

  tickAt(50);
  const firstSeq = overlay.posted.at(-1).data.seq;

  overlay.autoConfirm = false;
  tickAt(1350);
  overlay.handlers.shown(firstSeq);
  const before = overlay.posted.length;
  tickAt(1351);
  assert.equal(overlay.posted.length, before + 1);

  // Each resend carries a new number; confirming the latest one stops them.
  overlay.handlers.shown(overlay.posted.at(-1).data.seq);
  tickAt(1352);
  assert.equal(overlay.posted.length, before + 1);
});

// Next item labels

test('credits before a later playlist entry read Play Next, not Next Episode', async () => {
  const { overlay, tickAt, startAndLoad } = loadManager({ items: EPISODE, hasNext: () => 'item' });
  await startAndLoad();

  tickAt(1350);
  assert.equal(lastLabel(overlay), 'Play Next');
});

test('the countdown before a later playlist entry reads Playing next', async () => {
  const { overlay, tickAt, startAndLoad } = loadManager({
    items: EPISODE,
    prefs: { auto_skip_outro: true, auto_skip_countdown: true },
    hasNext: () => 'item',
  });
  await startAndLoad();

  tickAt(1350);
  assert.equal(lastLabel(overlay), 'Playing next in 5s');
});

test('credits before the queued next episode read Next Episode', async () => {
  const { overlay, tickAt, startAndLoad } = loadManager({
    items: EPISODE,
    hasNext: () => 'episode',
  });
  await startAndLoad();

  tickAt(1350);
  assert.equal(lastLabel(overlay), 'Next Episode');
});

// Cmd+Shift+K while the resume seek lands

test('Cmd+Shift+K while the resume seek is landing says so instead of doing nothing', async () => {
  const { manager, pending, seeks, osd } = loadManager({
    items: INTRO_AT_START,
    resume: Promise.resolve(1200),
  });
  const started = manager.start('https://jf.example', 'item', 'key');
  pending.shift()();
  await started;

  assert.equal(manager.skip(), false);
  assert.deepEqual(seeks, []);
  assert.deepEqual(osd, ['Still resuming, try again in a moment']);
});

test('Cmd+Shift+K after a resume in a file without segments stays silent', async () => {
  const { manager, pending, osd } = loadManager({
    items: [],
    resume: Promise.resolve(1200),
  });
  const started = manager.start('https://jf.example', 'item', 'key');
  pending.shift()();
  await started;

  assert.equal(manager.skip(), false);
  assert.deepEqual(osd, []);
});

test('a position just short of a small resume target is not taken as landed', async () => {
  const { manager, pending, overlay, seeks, tickAt } = loadManager({
    items: INTRO_AT_START,
    prefs: { auto_skip_intro: true, auto_skip_countdown: false },
    resume: Promise.resolve(15),
  });
  const started = manager.start('https://jf.example', 'item', 'key');
  pending.shift()();
  await started;

  // The file played from 0 while the resume point was fetched: nothing yet.
  tickAt(12);
  assert.deepEqual(seeks, []);
  assert.equal(overlay.posted.length, 0);

  // Landed, inside the intro the viewer stopped in: its button, no auto-skip.
  tickAt(15);
  assert.deepEqual(seeks, []);
  assert.equal(lastLabel(overlay), 'Skip Intro');
});

test('Cmd+Shift+K outside a segment stays silent', async () => {
  const { manager, core, osd, startAndLoad } = loadManager({ items: EPISODE });
  await startAndLoad();

  core.status.position = 600;
  assert.equal(manager.skip(), false);
  assert.deepEqual(osd, []);
});

// Segment chapters

const seg = (type, start, end) => ({ id: `${type}-${start}`, type, start, end });

test("the chapters are the segments alone, the file's own being replaced", () => {
  // MobLand S2E01: the file's chapters (Chapter 01, Intro at 0:13, Chapter 03,
  // Credits) are replaced by Intro Skipper's recap, intro and credits.
  const chapters = segmentChapters(
    [seg('Intro', 569.167, 597.387), seg('Outro', 2886.63, 2934.597), seg('Recap', 0, 96.013)],
    2934.6,
    englishT
  );

  assert.deepEqual(plain(chapters), [
    { title: 'Recap', time: 0 },
    { title: 'Recap end', time: 96.013 },
    { title: 'Intro', time: 569.167 },
    { title: 'Intro end', time: 597.387 },
    { title: 'Credits', time: 2886.63 },
  ]);
});

test('chapters begin with a Start chapter, or IINA skips the first mark', () => {
  const chapters = segmentChapters([seg('Intro', 40, 130)], 1400, englishT);

  assert.deepEqual(plain(chapters), [
    { title: 'Start', time: 0 },
    { title: 'Intro', time: 40 },
    { title: 'Intro end', time: 130 },
  ]);
});

test('credits that run to the end get no end chapter, which mpv would drop anyway', () => {
  const chapters = segmentChapters([seg('Outro', 1300, 1400)], 1400, englishT);

  assert.deepEqual(plain(chapters), [
    { title: 'Start', time: 0 },
    { title: 'Credits', time: 1300 },
  ]);
});

test('where one segment ends as the next begins, the chapter is named after the next', () => {
  const chapters = segmentChapters([seg('Recap', 0, 40), seg('Intro', 40.5, 130)], 1400, englishT);

  assert.deepEqual(plain(chapters), [
    { title: 'Recap', time: 0 },
    { title: 'Intro', time: 40.5 },
    { title: 'Intro end', time: 130 },
  ]);
});

test('without segments there are no chapters to set, so the file keeps its own', () => {
  assert.equal(segmentChapters([], 1400), null);
  assert.equal(segmentChapters([seg('Outro', 1400, 1420)], 1400), null);
});

// Resuming inside a segment

test('resuming inside an intro keeps its button but does not skip it automatically', async () => {
  const { manager, pending, overlay, seeks, tickAt } = loadManager({
    items: EPISODE,
    prefs: { auto_skip_intro: true, auto_skip_outro: true, auto_skip_countdown: true },
    resume: Promise.resolve(70),
  });
  const started = manager.start('https://jf.example', 'item', 'key');
  pending.shift()();
  await started;

  // The viewer stopped at 1:10, inside the intro (40-130), and resumes there.
  tickAt(70);
  tickAt(75);
  assert.deepEqual(seeks, []);
  assert.equal(lastLabel(overlay), 'Skip Intro');

  // Segments elsewhere in the file are still skipped automatically.
  tickAt(1350);
  tickAt(1355);
  assert.deepEqual(seeks, [1400]);
});

test('resuming outside a segment leaves its automatic skip as it was', async () => {
  const { manager, pending, seeks, tickAt } = loadManager({
    items: EPISODE,
    prefs: { auto_skip_outro: true },
    resume: Promise.resolve(600),
  });
  const started = manager.start('https://jf.example', 'item', 'key');
  pending.shift()();
  await started;

  tickAt(600);
  tickAt(1350);
  assert.deepEqual(seeks, [1400]);
});

// IINA's own resume

async function startWith(options, loadOptions) {
  const loaded = loadManager(loadOptions);
  const started = loaded.manager.start('https://jf.example', 'item', 'key', options);
  loaded.pending.shift()();
  await started;
  return loaded;
}

test('a file IINA resumed into the credits keeps the button but is not skipped there', async () => {
  // Jellyfin reset the played item to 0 (no resume target); IINA kept its own.
  const { overlay, seeks, finished, tickAt } = await startWith(
    { playerStart: 1350 },
    {
      items: EPISODE,
      prefs: { auto_skip_outro: true, auto_skip_countdown: true },
      hasNext: () => 'episode',
    }
  );

  for (let t = 1350; t <= 1360; t += 0.5) tickAt(t);

  assert.deepEqual(seeks, []);
  assert.deepEqual(finished, []);
  assert.equal(lastLabel(overlay), 'Next Episode');
});

test('a file IINA started near 0:00 still has its intro skipped automatically', async () => {
  const { seeks, tickAt } = await startWith(
    { playerStart: 3 },
    { items: INTRO_AT_START, prefs: { auto_skip_intro: true } }
  );

  tickAt(3.5);
  assert.deepEqual(seeks, [90]);
});

test('a Jellyfin resume point wins over where IINA started the file', async () => {
  // IINA started in the credits, then the Jellyfin resume seek went to 10:00.
  const { seeks, tickAt } = await startWith(
    { playerStart: 1350 },
    { items: EPISODE, prefs: { auto_skip_outro: true }, resume: Promise.resolve(600) }
  );

  tickAt(600);
  tickAt(1350);
  assert.deepEqual(seeks, [1400]);
});

// Fallback to the item's segments

function loadWithFallback(sameCut) {
  const context = vm.createContext({
    module: { exports: {} },
    setInterval: () => 1,
    clearInterval() {},
  });
  runScript('src/lib/media-segments.js', context);
  const requested = [];
  const manager = context.module.exports.createMediaSegmentsManager({
    t: englishT,
    core: { status: { position: 0, duration: 1400 }, seekTo() {} },
    overlay: { postMessage() {}, show() {}, hide() {}, setClickable() {}, onMessage() {} },
    preferences: { get: () => true },
    fetchMediaSegments: async (serverBase, itemId) => {
      requested.push(itemId);
      return itemId === 'main' ? [segment('i1', 'Intro', 40, 130)] : [];
    },
    ticksToSeconds,
    sameCut,
    log() {},
  });
  return { manager, requested };
}

test("a version of another cut gets no segments, and the item's are not asked for", async () => {
  const { manager, requested } = loadWithFallback(async () => false);

  const loaded = await manager.loadSegments('https://jf.example', 'version', 'key', {
    fallbackItemId: 'main',
  });

  assert.equal(loaded.length, 0);
  assert.deepEqual(plain(requested), ['version']);
});

test('a failed cut comparison is treated as another cut', async () => {
  const { manager, requested } = loadWithFallback(async () => {
    throw new Error('offline');
  });

  const loaded = await manager.loadSegments('https://jf.example', 'version', 'key', {
    fallbackItemId: 'main',
  });

  assert.equal(loaded.length, 0);
  assert.deepEqual(plain(requested), ['version']);
});
