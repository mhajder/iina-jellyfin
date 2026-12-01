import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { runScript } from './helpers/load-commonjs.js';
import { englishT } from './helpers/i18n.js';

function createTracker(overrides = {}, globals = {}) {
  const status = { position: 0, duration: 3600, paused: false };
  const requests = [];
  const ticks = [];
  const context = vm.createContext({
    module: { exports: {} },
    setInterval(callback) {
      ticks.push(callback);
      return ticks.length;
    },
    clearInterval() {},
    setTimeout() {},
    clearTimeout() {},
    ...globals,
  });
  runScript('src/lib/playback-tracking.js', context);

  const tracker = context.module.exports.createPlaybackTrackingManager({
    t: englishT,
    core: { status, seekTo() {}, osd() {} },
    http: {
      async post(url, options) {
        requests.push({ url, data: options.data });
        return { statusCode: 204 };
      },
    },
    preferences: { get: (key) => key === 'sync_playback_progress' },
    buildJellyfinHeaders: () => ({}),
    fetchPlaybackInfo: async () => ({ PlaySessionId: 'session' }),
    fetchItemMetadata: async () => null,
    secondsToTicks: (seconds) => Math.round(seconds * 10000000),
    ticksToSeconds: (value) => value / 10000000,
    log() {},
    ...overrides,
  });

  return { tracker, status, requests, tick: () => ticks.at(-1)() };
}

test('a replaced item is stopped at its own position, not the next file', async () => {
  const { tracker, status, requests, tick } = createTracker();

  await tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key');
  status.position = 2400;
  tick();

  // mpv ends item A; the stop waits until item B has loaded at position 0
  tracker.markTrackedFileEnded();
  status.position = 0;
  tracker.stopPlaybackTracking();

  const stop = requests.find((request) => request.url.includes('/Sessions/Playing/Stopped'));
  assert.equal(stop.data.ItemId, 'itemA');
  assert.equal(stop.data.PositionTicks, 2400 * 10000000);
});

// Timeouts that run only when the test says so.
function manualTimeouts() {
  const pending = new Map();
  let nextId = 1;
  return {
    pending,
    globals: {
      setTimeout(callback, ms) {
        const id = nextId++;
        pending.set(id, { callback, ms });
        return id;
      },
      clearTimeout(id) {
        pending.delete(id);
      },
    },
    run() {
      for (const [id, { callback }] of [...pending]) {
        pending.delete(id);
        callback();
      }
    },
  };
}

const progressReports = (requests) =>
  requests.filter((request) => request.url.includes('/Sessions/Playing/Progress'));

test('seeks report the position they landed on once, a second after the last one', async () => {
  const timeouts = manualTimeouts();
  const { tracker, status, requests, tick } = createTracker({}, timeouts.globals);

  await tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key');
  await tracker.whenResumeSettled();
  status.position = 100;
  tick();
  timeouts.run();
  const before = progressReports(requests).length;

  // A drag along the seek bar lands several seeks.
  for (const position of [400, 800, 1200]) {
    status.position = position;
    tracker.handleSeek();
  }
  assert.equal(timeouts.pending.size, 1);
  assert.equal([...timeouts.pending.values()][0].ms, 1000);
  assert.equal(progressReports(requests).length, before);

  timeouts.run();
  const reports = progressReports(requests).slice(before);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].data.PositionTicks, 1200 * 10000000);
  assert.equal(reports[0].data.IsPaused, false);
});

test('a seek before playback starts, or of an ended file, reports nothing', async () => {
  const timeouts = manualTimeouts();
  const { tracker, status, requests, tick } = createTracker({}, timeouts.globals);

  // playback-restart also fires as the file starts, still at 0.
  await tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key');
  await tracker.whenResumeSettled();
  timeouts.run();
  tracker.handleSeek();
  timeouts.run();
  assert.equal(progressReports(requests).length, 0);

  status.position = 300;
  tick();
  tracker.handleSeek();
  tracker.markTrackedFileEnded();
  assert.equal(timeouts.pending.size, 0, 'the pending report is dropped with the file');
  tracker.handleSeek();
  assert.equal(timeouts.pending.size, 0);
  assert.equal(progressReports(requests).length, 0);
});

test('a seek report pending when tracking stops or the item is skipped to its end is dropped', async () => {
  const timeouts = manualTimeouts();
  const { tracker, status, requests, tick } = createTracker({}, timeouts.globals);

  await tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key');
  await tracker.whenResumeSettled();
  timeouts.run();
  status.position = 300;
  tick();

  tracker.handleSeek();
  tracker.finishCurrentItem();
  timeouts.run();
  assert.equal(progressReports(requests).length, 0);

  tracker.handleSeek();
  tracker.stopPlaybackTracking();
  assert.equal(timeouts.pending.size, 0);
  assert.equal(progressReports(requests).length, 0);
});

test('the file starting, before the resume seek is issued, reports no seek', async () => {
  const timeouts = manualTimeouts();
  const { tracker, status, requests } = createTracker(
    {
      fetchItemMetadata: async () => ({ UserData: { PlaybackPositionTicks: 1200 * 10000000 } }),
    },
    timeouts.globals
  );

  await tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(timeouts.pending.size, 1, 'the resume seek waits');

  // playback-restart as the file starts: it plays from 0 until the resume
  // seek, and that position must not replace the resume point.
  status.position = 1;
  tracker.handleSeek();
  assert.equal(timeouts.pending.size, 1, 'no seek report is scheduled');
  timeouts.run();
  assert.equal(await tracker.whenResumeSettled(), 1200);
  assert.equal(progressReports(requests).length, 0);

  // The resume seek landing is reported.
  status.position = 1200;
  tracker.handleSeek();
  timeouts.run();
  const reports = progressReports(requests);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].data.PositionTicks, 1200 * 10000000);
});

test('a seek report from the previous item is not sent for the next one', async () => {
  const timeouts = manualTimeouts();
  const { tracker, status, requests, tick } = createTracker({}, timeouts.globals);

  await tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key');
  await tracker.whenResumeSettled();
  timeouts.run();
  status.position = 300;
  tick();
  tracker.handleSeek();
  const [seekReport] = [...timeouts.pending.values()];

  await tracker.startPlaybackTracking('https://jf.example', 'itemB', 'key');
  // Even a timer that already fired as it was cleared does nothing.
  seekReport.callback();

  assert.equal(
    progressReports(requests).filter((request) => request.data.ItemId === 'itemA').length,
    0
  );
});

test('a pause change after the file ended does not overwrite its position', async () => {
  const { tracker, status, requests, tick } = createTracker();

  await tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key');
  status.position = 2400;
  tick();

  tracker.markTrackedFileEnded();
  status.position = 0;
  status.paused = true;
  tracker.handlePauseChange();
  tracker.stopPlaybackTracking();

  const progress = requests.filter((request) => request.url.includes('/Sessions/Playing/Progress'));
  assert.equal(progress.length, 0);
  const stop = requests.find((request) => request.url.includes('/Sessions/Playing/Stopped'));
  assert.equal(stop.data.PositionTicks, 2400 * 10000000);
});

test('progress before playback starts does not overwrite the resume point with 0', async () => {
  const { tracker, status, requests, tick } = createTracker();

  await tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key');
  // Still buffering at 0 for longer than one report interval, then paused
  for (let i = 0; i < 10; i++) tick();
  status.paused = true;
  tracker.handlePauseChange();

  const progress = requests.filter((request) => request.url.includes('/Sessions/Playing/Progress'));
  assert.equal(progress.length, 0);
});

test('progress after playback starts reports the real position, including a rewind to 0', async () => {
  const { tracker, status, requests, tick } = createTracker();

  await tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key');
  status.position = 30;
  tick();
  status.position = 0;
  for (let i = 0; i < 9; i++) tick();

  const progress = requests.filter((request) => request.url.includes('/Sessions/Playing/Progress'));
  assert.equal(progress.length, 1);
  assert.equal(progress[0].data.PositionTicks, 0);
});

const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
};

test('a failed resume lookup is not reported as position 0', async () => {
  const { tracker, requests, tick } = createTracker({
    fetchItemMetadata: async () => {
      throw new Error('offline');
    },
  });

  await tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key');
  await flush();
  for (let i = 0; i < 10; i++) tick();
  tracker.stopPlaybackTracking();

  const progress = requests.filter((request) => request.url.includes('/Sessions/Playing/Progress'));
  assert.equal(progress.length, 0);
  const stop = requests.find((request) => request.url.includes('/Sessions/Playing/Stopped'));
  // Failed makes Jellyfin end the session without saving any position
  assert.equal(stop.data.Failed, true);
});

test('stopping without playback reports the stored position back', async () => {
  const { tracker, requests } = createTracker({
    fetchItemMetadata: async () => ({ UserData: { PlaybackPositionTicks: 1200 * 10000000 } }),
  });

  await tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key');
  await flush();
  tracker.stopPlaybackTracking();

  const stop = requests.find((request) => request.url.includes('/Sessions/Playing/Stopped'));
  assert.equal(stop.data.Failed, false);
  assert.equal(stop.data.PositionTicks, 1200 * 10000000);
});

test('reopening an item reads its resume point after the stop report landed', async () => {
  const events = [];
  let landStop;
  const { tracker, status, tick } = createTracker({
    http: {
      post(url) {
        if (!url.includes('/Stopped')) return Promise.resolve({ statusCode: 204 });
        events.push('stop sent');
        return new Promise((resolve) => {
          landStop = () => {
            events.push('stop landed');
            resolve({ statusCode: 204 });
          };
        });
      },
    },
    fetchItemMetadata: async () => {
      events.push('resume read');
      return null;
    },
  });

  await tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key');
  await flush();
  status.position = 2400;
  tick();
  events.length = 0;

  // Reopened: the old session stops, the new one starts right away
  await tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key');
  await flush();
  assert.deepEqual(events, ['stop sent']);

  landStop();
  await flush();
  assert.deepEqual(events, ['stop sent', 'stop landed', 'resume read']);
});

function trackerWithSlowStop(globals) {
  const events = [];
  const tracker = createTracker(
    {
      http: {
        post(url) {
          if (!url.includes('/Stopped')) return Promise.resolve({ statusCode: 204 });
          // A stop report that never lands
          return new Promise(() => {});
        },
      },
      fetchItemMetadata: async (serverBase, itemId) => {
        events.push(`resume read ${itemId}`);
        return null;
      },
    },
    globals
  );
  return { ...tracker, events };
}

async function reopenAfterPlaying(nextItemId, globals) {
  const { tracker, status, tick, events } = trackerWithSlowStop(globals);
  await tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key');
  await flush();
  status.position = 2400;
  tick();
  events.length = 0;

  await tracker.startPlaybackTracking('https://jf.example', nextItemId, 'key');
  await flush();
  return events;
}

test('opening a different item does not wait for the previous stop report', async () => {
  assert.deepEqual(await reopenAfterPlaying('itemB'), ['resume read itemB']);
});

test('a stop report that never lands holds the resume read back only until the cap', async () => {
  // Timers fire at once here, standing in for the cap running out
  const instantTimers = { setTimeout: (callback) => setImmediate(callback) };
  assert.deepEqual(await reopenAfterPlaying('itemA', instantTimers), ['resume read itemA']);
});

test('a version switch reports its version and skips the resume seek', async () => {
  let metadataRequests = 0;
  const { tracker, requests } = createTracker({
    fetchPlaybackInfo: async () => ({ PlaySessionId: 'session', MediaSources: [{ Id: 'first' }] }),
    fetchItemMetadata: async () => {
      metadataRequests++;
      return { UserData: { PlaybackPositionTicks: 600 * 10000000 } };
    },
  });

  await tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key', {
    mediaSourceId: 'second',
    startPosition: 1234,
  });
  await new Promise((resolve) => setImmediate(resolve));
  tracker.stopPlaybackTracking();

  const start = requests.find((request) => request.url.includes('/Sessions/Playing?'));
  assert.equal(start.data.MediaSourceId, 'second');
  assert.equal(metadataRequests, 0);
  // Stopped before playback was seen: the switch position stands in for the resume point.
  const stop = requests.find((request) => request.url.includes('/Sessions/Playing/Stopped'));
  assert.equal(stop.data.PositionTicks, 1234 * 10000000);
});

test('without a version in the URL the first media source is reported', async () => {
  const { tracker, requests } = createTracker({
    fetchPlaybackInfo: async () => ({ PlaySessionId: 'session', MediaSources: [{ Id: 'first' }] }),
  });

  await tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key');

  const start = requests.find((request) => request.url.includes('/Sessions/Playing?'));
  assert.equal(start.data.MediaSourceId, 'first');
});

// Resume gate (other features wait for the resume seek)

const runAtOnce = { setTimeout: (callback) => callback() };
const resumeAt = (seconds) => async () => ({
  UserData: { PlaybackPositionTicks: seconds * 10000000 },
});

test('the resume gate settles with the resume seek target once the seek is issued', async () => {
  const seeks = [];
  const core = {
    status: { position: 0, duration: 3600, paused: false },
    seekTo: (position) => seeks.push(position),
    osd() {},
  };
  const { tracker } = createTracker({ fetchItemMetadata: resumeAt(1200), core }, runAtOnce);

  tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key');
  const target = await tracker.whenResumeSettled();

  assert.equal(target, 1200);
  assert.deepEqual(seeks, [1200]);
});

test('the resume gate settles with null when there is no resume point', async () => {
  const { tracker } = createTracker({ fetchItemMetadata: resumeAt(0) }, runAtOnce);

  tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key');

  assert.equal(await tracker.whenResumeSettled(), null);
});

test('the resume gate settles with null when the lookup fails', async () => {
  const { tracker } = createTracker(
    {
      fetchItemMetadata: async () => {
        throw new Error('offline');
      },
    },
    runAtOnce
  );

  tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key');

  assert.equal(await tracker.whenResumeSettled(), null);
});

test('the resume gate settles with null for a version switch, which does not seek', async () => {
  const { tracker } = createTracker({ fetchItemMetadata: resumeAt(1200) }, runAtOnce);

  tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key', { startPosition: 300 });

  assert.equal(await tracker.whenResumeSettled(), null);
});

test('stopping while the resume is pending settles the gate with null', async () => {
  // setTimeout never fires, so the resume seek stays scheduled.
  const { tracker } = createTracker({ fetchItemMetadata: resumeAt(1200) });

  tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key');
  const settled = tracker.whenResumeSettled();
  await flush();
  tracker.stopPlaybackTracking();

  assert.equal(await settled, null);
});

test('with progress sync off the resume gate is already settled', async () => {
  const { tracker } = createTracker({ preferences: { get: () => false } });

  tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key');

  assert.equal(await tracker.whenResumeSettled(), null);
});

// Skipping to the end

test('a skip to the end marks the item watched and stops at the end', async () => {
  const { tracker, status, requests, tick } = createTracker();

  await tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key');
  status.position = 3300;
  tick();

  tracker.finishCurrentItem();
  // mpv still reports the position from before the seek.
  tick();
  tracker.stopPlaybackTracking();
  await flush();

  const watched = requests.filter((request) => request.url.includes('/UserPlayedItems/itemA'));
  assert.equal(watched.length, 1);
  const stop = requests.find((request) => request.url.includes('/Sessions/Playing/Stopped'));
  assert.equal(stop.data.PositionTicks, 3600 * 10000000);
});

test('a skip to the end of an item already marked watched does not mark it again', async () => {
  const { tracker, status, requests, tick } = createTracker();

  await tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key');
  status.position = 3500;
  for (let i = 0; i < 10; i++) tick();
  tracker.finishCurrentItem();
  await flush();

  const watched = requests.filter((request) => request.url.includes('/UserPlayedItems/itemA'));
  assert.equal(watched.length, 1);
});

test('a skip to the end without a tracked item does nothing', () => {
  const { tracker, requests } = createTracker();

  tracker.finishCurrentItem();

  assert.equal(requests.length, 0);
});

test('with progress sync turned off, the next file does not get the previous resume target', async () => {
  const prefs = { sync_playback_progress: true };
  const { tracker } = createTracker(
    { fetchItemMetadata: resumeAt(1200), preferences: { get: (key) => prefs[key] } },
    runAtOnce
  );

  tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key');
  assert.equal(await tracker.whenResumeSettled(), 1200);

  prefs.sync_playback_progress = false;
  tracker.startPlaybackTracking('https://jf.example', 'itemB', 'key');

  assert.equal(await tracker.whenResumeSettled(), null);
});

const startReports = (requests) =>
  requests.filter((request) => /\/Sessions\/Playing(\?|$)/.test(request.url));

test('after a skip to the end, the old position before the seek lands is not a seek back', async () => {
  const { tracker, status, requests, tick } = createTracker();

  await tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key');
  status.position = 3300;
  tick();
  tracker.finishCurrentItem();
  // The tick sees the end and hands over to the seek-back watch.
  tick();

  // mpv still reports the credits position: the seek has not landed.
  tick();
  tick();
  await flush();
  assert.equal(startReports(requests).length, 1);

  // The seek lands at the end, then the viewer really seeks back.
  status.position = 3599;
  tick();
  status.position = 1000;
  tick();
  await flush();
  assert.equal(startReports(requests).length, 2);
});

test('a pause right after a skip to the end keeps reporting the end', async () => {
  const { tracker, status, requests, tick } = createTracker();

  await tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key');
  status.position = 3300;
  tick();
  tracker.finishCurrentItem();

  // Paused before the seek landed, so mpv still reports the credits position.
  status.paused = true;
  tracker.handlePauseChange();
  tracker.stopPlaybackTracking();
  await flush();

  const progress = requests.filter((request) => request.url.includes('/Sessions/Playing/Progress'));
  assert.equal(progress.at(-1).data.PositionTicks, 3600 * 10000000);
  const stop = requests.find((request) => request.url.includes('/Sessions/Playing/Stopped'));
  assert.equal(stop.data.PositionTicks, 3600 * 10000000);
});

test('a seek back right after a skip to the end, before the end was seen, restarts tracking', async () => {
  const { tracker, status, requests, tick } = createTracker();

  await tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key');
  status.position = 3300;
  tick();
  tracker.finishCurrentItem();
  tick();

  // The viewer seeks back to 1000s before any tick saw the end.
  status.position = 1000;
  tick();
  await flush();

  assert.equal(startReports(requests).length, 2);
});

test('a skip to the end whose seek never lands is taken as the position after a few ticks', async () => {
  const { tracker, status, requests, tick } = createTracker();

  await tracker.startPlaybackTracking('https://jf.example', 'itemA', 'key');
  status.position = 3300;
  tick();
  tracker.finishCurrentItem();
  tick();

  for (let i = 0; i < 10; i++) tick();
  await flush();
  assert.equal(startReports(requests).length, 1);

  tick();
  await flush();
  assert.equal(startReports(requests).length, 2);
});

test('a successful mark as watched passes the item on, so the menu can follow', async () => {
  const marked = [];
  const { tracker } = createTracker({
    onMarkedWatched: (itemId, target) => marked.push([itemId, target]),
  });

  assert.equal(await tracker.markAsWatched('https://jf.example', 'itemA', 'key'), true);

  // Built inside the module's vm context: compare a plain copy.
  assert.deepEqual(JSON.parse(JSON.stringify(marked)), [
    ['itemA', { serverBase: 'https://jf.example', apiKey: 'key' }],
  ]);
});

test('a failed mark as watched passes nothing on', async () => {
  const marked = [];
  const { tracker } = createTracker({
    onMarkedWatched: (itemId) => marked.push(itemId),
    http: { post: async () => ({ statusCode: 500 }) },
  });

  assert.equal(await tracker.markAsWatched('https://jf.example', 'itemA', 'key'), false);

  assert.deepEqual(marked, []);
});

test('an error in the watched callback does not fail the mark', async () => {
  const { tracker } = createTracker({
    onMarkedWatched: () => {
      throw new Error('menu gone');
    },
  });

  assert.equal(await tracker.markAsWatched('https://jf.example', 'itemA', 'key'), true);
});
