'use strict';

// Segment types that get a skip button: the button label, the countdown
// text before an automatic skip, the OSD text after an immediate one, and the
// preference that turns its automatic skip on.
const SEGMENT_TYPES = {
  Intro: {
    chapter: 'Intro',
    label: 'Skip Intro',
    countdown: 'Skipping intro',
    skipped: 'Skipped intro',
    autoPref: 'auto_skip_intro',
  },
  Recap: {
    chapter: 'Recap',
    label: 'Skip Recap',
    countdown: 'Skipping recap',
    skipped: 'Skipped recap',
    autoPref: 'auto_skip_intro',
  },
  Outro: {
    chapter: 'Credits',
    label: 'Skip Credits',
    countdown: 'Skipping credits',
    skipped: 'Skipped credits',
    autoPref: 'auto_skip_outro',
  },
  Preview: {
    chapter: 'Preview',
    label: 'Skip Preview',
    countdown: 'Skipping preview',
    skipped: 'Skipped preview',
    autoPref: 'auto_skip_preview',
  },
  Commercial: {
    chapter: 'Commercial',
    label: 'Skip Commercial',
    countdown: 'Skipping commercial',
    skipped: 'Skipped commercial',
    autoPref: 'auto_skip_commercial',
  },
};

// Seconds of playback an automatic skip waits, with a Cancel button, when the
// countdown preference is on. Counted in playback time, so pausing pauses it.
const AUTO_SKIP_COUNTDOWN = 5;

// Entering a segment this close to its end (usually by seeking there) leaves
// too little time to count down and cancel, so it is not skipped
// automatically; its button still shows.
const MIN_COUNTDOWN = 2;

// A file IINA started at least this far in was resumed by IINA itself (its
// own resume point, kept even when Jellyfin has reset the item's to 0).
// Below it, the file is taken to start from the beginning, so an intro at
// 0:00 is still skipped automatically.
const PLAYER_RESUME_MIN = 5;

// IINA has no time-pos event, so the position is polled like the playback
// tracking tick does.
const SEGMENT_TICK_INTERVAL = 500;

// The button hides this many seconds before a segment ends, so a skip that
// lands a little short of the end does not bring it straight back.
const END_MARGIN = 1;

// A skip whose target is this close to the end of the file finishes the item.
const FILE_END_MARGIN = 2;

// After a resume seek, a position more than this past the target is taken as
// mpv not having landed yet. Until it lands the button is hidden and nothing
// is skipped: any skip seek would replace the resume seek still in flight,
// and the next progress report would overwrite the server's resume point. A
// seek to a remote server can take several seconds, so the wait is long, but
// capped (30s of ticks), so a seek that never lands (or that the viewer
// replaced with one of their own) does not turn the feature off for the file.
const RESUME_SETTLE_MARGIN = 5;
const RESUME_SETTLE_MAX_TICKS = 60;
// How far short of the target a landed seek may read.
const RESUME_LANDED_SHORT = 0.5;

/** Jellyfin segments as { id, type, start, end } in seconds, sorted by start. */
function normalizeSegments(items, ticksToSeconds) {
  if (!Array.isArray(items)) return [];
  // Own keys only: a Type such as "constructor" must not match Object's.
  const known = (type) => Object.prototype.hasOwnProperty.call(SEGMENT_TYPES, type);
  return items
    .filter((item) => item && known(item.Type))
    .map((item, index) => ({
      id: String(item.Id || `${item.Type}-${index}`),
      type: item.Type,
      start: ticksToSeconds(Number(item.StartTicks)),
      end: ticksToSeconds(Number(item.EndTicks)),
    }))
    .filter(
      (s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end - s.start > END_MARGIN
    )
    .sort((a, b) => a.start - b.start);
}

/** The segment playing at `position`, or null. */
function findActiveSegment(segments, position, duration) {
  // null >= 0 is true in JS, and IINA reports a null position before playback.
  if (typeof position !== 'number' || !(position >= 0)) return null;
  // Credits can end at the server's runtime, a little past the file's end:
  // the file's end must still count as past them.
  const fileEnd = duration > 0 ? duration : Infinity;
  return (
    segments.find((s) => position >= s.start && position < Math.min(s.end, fileEnd) - END_MARGIN) ||
    null
  );
}

// Two chapters this close together are one: the second is left out.
const CHAPTER_MATCH_MARGIN = 1;

/**
 * Chapters for mpv's chapter-list made from the segments alone: one at the
 * start and one at the end of each segment, or null without segments. They
 * replace the file's own chapters, which can be wrong (a recap named
 * "Intro") and would otherwise sit next to the segment marks. mpv takes the
 * list as given: it must be sorted, and mpv drops chapters at or past the
 * end of the file. IINA draws a seek bar mark for every chapter but the
 * first, which it takes to be the start, so the list must begin at 0.
 */
function segmentChapters(segments, duration) {
  const chapters = [];
  const fileEnd = duration > 0 ? duration : Infinity;
  const taken = (time) => chapters.some((c) => Math.abs(c.time - time) <= CHAPTER_MATCH_MARGIN);

  // Starts first: where one segment ends as the next begins, the chapter is
  // named after the one that begins.
  const marks = [
    ...segments.map((s) => ({ time: s.start, title: SEGMENT_TYPES[s.type].chapter })),
    ...segments.map((s) => ({ time: s.end, title: `${SEGMENT_TYPES[s.type].chapter} end` })),
  ];
  let added = 0;
  for (const mark of marks) {
    if (!(mark.time >= 0) || mark.time >= fileEnd - CHAPTER_MATCH_MARGIN) continue;
    if (taken(mark.time)) continue;
    chapters.push(mark);
    added++;
  }
  if (added === 0) return null;

  if (!chapters.some((c) => c.time <= CHAPTER_MATCH_MARGIN)) {
    chapters.push({ title: 'Start', time: 0 });
  }
  return chapters.sort((a, b) => a.time - b.time);
}

function createMediaSegmentsManager({
  core,
  overlay,
  preferences,
  fetchMediaSegments,
  ticksToSeconds,
  whenResumeSettled = () => Promise.resolve(null),
  onSkipToEnd = () => {},
  // What plays after this file: 'episode' (the next episode autoplay
  // queued), 'item' (any other later playlist entry) or null. A skip to the
  // end of the file then reads "Next Episode" or "Play Next".
  hasNextItem = () => null,
  // Whether the version `itemId` is the same cut as the item `fallbackItemId`
  // (same runtime), so the item's segment times fit it.
  sameCut = async () => true,
  log,
}) {
  let segments = [];
  let requestId = 0;
  let timer = null;
  // What the overlay shows: { segment, label, cancel } or null.
  let shown = null;
  // Whether the page confirmed it got the message for `shown`. Before IINA has
  // the overlay loaded, both the message and the handlers are dropped, so an
  // unconfirmed show is sent again on the next tick. Each show carries a
  // sequence number, so a late confirmation of an older label does not count.
  let confirmed = false;
  let showSeq = 0;
  // The first sequence number posted for `shown`: a confirmation of any later
  // resend of the same view counts too, so a round trip slower than a tick
  // does not keep it resending.
  let viewSeq = 0;
  // A pending automatic skip: { segment, from, until } where `from` is the
  // playback position it started at and `until` the one it skips at.
  let countdown = null;
  // Segments already skipped automatically: a viewer who seeks back into one
  // wants to watch it.
  const autoSkipped = new Set();
  // A segment just skipped. mpv reports the old position until the seek lands,
  // so it is ignored until a tick sees the position outside it.
  let pendingSkip = null;
  // The resume seek target the position has not reached yet, if any.
  let resumeTarget = null;
  let resumeSettleTicks = 0;
  // Seconds the file may have played on from the resume target by the first
  // tick: the seek was issued while the segments were still loading.
  let resumeSlack = 0;

  function position() {
    return core.status.position;
  }

  function sameView(a, b) {
    if (!a || !b) return a === b;
    return a.segment === b.segment && a.label === b.label && a.cancel === b.cancel;
  }

  function postShow(view) {
    showSeq++;
    overlay.postMessage('show', { label: view.label, cancel: view.cancel, seq: showSeq });
  }

  function render(view) {
    if (sameView(view, shown) && (!view || confirmed)) return;
    try {
      confirmed = false;
      if (view) {
        if (!sameView(view, shown)) viewSeq = showSeq + 1;
        postShow(view);
        overlay.setClickable(true);
        overlay.show();
      } else {
        // The page hides its button too, so the next show does not flash the
        // previous segment's label before the new one arrives.
        overlay.postMessage('hide', {});
        overlay.hide();
        overlay.setClickable(false);
      }
      // Only once the overlay took it, so a failed update is tried again.
      shown = view;
    } catch (error) {
      log(`Could not update the skip button: ${error.message}`);
    }
  }

  /** Whether skipping `segment` reaches the end of the file. */
  function endsFile(segment) {
    const duration = core.status.duration;
    return duration > 0 && segment.end >= duration - FILE_END_MARGIN;
  }

  // Labels for a skip that starts what plays next.
  const NEXT_LABELS = {
    episode: { label: 'Next Episode', countdown: 'Next episode' },
    item: { label: 'Play Next', countdown: 'Playing next' },
  };

  /** The labels for a skip of `segment` that starts the next item, or null. */
  function nextLabels(segment) {
    if (!endsFile(segment)) return null;
    let next;
    try {
      next = hasNextItem();
    } catch {
      return null;
    }
    if (next === true) next = 'episode';
    return NEXT_LABELS[next] || null;
  }

  function buttonView(segment) {
    const next = nextLabels(segment);
    const label = next ? next.label : SEGMENT_TYPES[segment.type].label;
    return { segment, label, cancel: false };
  }

  function countdownView(segment, remaining) {
    const seconds = Math.max(1, Math.ceil(remaining));
    const next = nextLabels(segment);
    const text = next ? next.countdown : SEGMENT_TYPES[segment.type].countdown;
    return { segment, label: `${text} in ${seconds}s`, cancel: true };
  }

  // The feature's own switch, read on every use so that turning it off while
  // a file plays hides the button and stops Cmd+Shift+K and auto-skip at once.
  function enabled() {
    return Boolean(preferences.get('skip_intro_credits_enabled'));
  }

  function skip(segment) {
    if (!enabled()) return false;
    if (segment === undefined) {
      // Until the resume seek lands (or the wait for it gives up) the position
      // is the one before it, and a skip from there would land after the
      // resume seek and override it. Only Cmd+Shift+K gets here then (the
      // button is hidden meanwhile), so it says why nothing happened.
      if (resumeTarget !== null) {
        core.osd('Still resuming, try again in a moment');
        return false;
      }
      segment = findActiveSegment(segments, position(), core.status.duration);
    }
    if (!segment) return false;
    log(`Skipping ${segment.type} to ${segment.end}s`);
    pendingSkip = segment;
    countdown = null;
    // Skipped once, by hand or automatically: a seek back into it is the
    // viewer wanting to watch it, so it is not skipped automatically again.
    autoSkipped.add(segment.id);
    if (endsFile(segment)) {
      try {
        onSkipToEnd();
      } catch (error) {
        log(`Could not finish the item after a skip to the end: ${error.message}`);
      }
    }
    core.seekTo(segment.end);
    render(null);
    return true;
  }

  /** Cancel the automatic skip counting down; the segment plays. */
  function cancel() {
    if (!countdown) return false;
    const { segment } = countdown;
    log(`Automatic skip of ${segment.type} cancelled`);
    autoSkipped.add(segment.id);
    countdown = null;
    render(preferences.get('skip_segments_enabled') ? buttonView(segment) : null);
    return true;
  }

  function tick() {
    if (!enabled()) {
      countdown = null;
      render(null);
      return;
    }

    if (resumeTarget !== null) {
      const now = position();
      // Landed means near the target. The file can also have started past it
      // (IINA's own resume point, or a seek before the resume), and a segment
      // there must not be skipped while the resume seek back is landing.
      // Playback moves on from the target once the seek lands, so a position
      // short of it is still the one from before the seek, however close.
      const landed =
        typeof now === 'number' &&
        now >= resumeTarget - RESUME_LANDED_SHORT &&
        now - resumeTarget <= RESUME_SETTLE_MARGIN + resumeSlack;
      if (!landed && resumeSettleTicks++ < RESUME_SETTLE_MAX_TICKS) {
        return;
      }
      if (!landed) {
        // Gave up waiting: the seek most likely failed or the viewer replaced
        // it, but it could still land after an auto-skip seek and be
        // overridden by it. Segments before the resume point, or before where
        // the file still is, get their button back but are never skipped
        // automatically.
        log(`Resume seek to ${resumeTarget}s has not landed, no auto-skip before it`);
        const before = Math.max(resumeTarget, typeof now === 'number' ? now : 0);
        for (const segment of segments) {
          if (segment.start <= before) autoSkipped.add(segment.id);
        }
      }
      resumeTarget = null;
    }

    const now = position();
    const segment = findActiveSegment(segments, now, core.status.duration);

    if (pendingSkip) {
      if (segment === pendingSkip) return;
      pendingSkip = null;
    }

    // A seek back during the countdown starts it over, so it never reads more
    // than its 5 seconds or skips straight past the part sought back to.
    if (countdown && (countdown.segment !== segment || now < countdown.from)) countdown = null;

    if (segment && !autoSkipped.has(segment.id)) {
      const type = SEGMENT_TYPES[segment.type];
      if (preferences.get(type.autoPref)) {
        if (!preferences.get('auto_skip_countdown')) {
          skip(segment);
          core.osd(type.skipped);
          return;
        }
        if (!countdown) {
          // Never past the point where the button hides: the skip must still
          // happen inside the segment.
          const fileEnd = core.status.duration > 0 ? core.status.duration : Infinity;
          const latest = Math.min(segment.end, fileEnd) - END_MARGIN - SEGMENT_TICK_INTERVAL / 1000;
          if (latest - now < MIN_COUNTDOWN) {
            log(`Too little of ${segment.type} left to count down, not skipping it automatically`);
            autoSkipped.add(segment.id);
            render(preferences.get('skip_segments_enabled') ? buttonView(segment) : null);
            return;
          }
          countdown = { segment, from: now, until: Math.min(now + AUTO_SKIP_COUNTDOWN, latest) };
        }
        const remaining = countdown.until - now;
        if (remaining <= 0) {
          skip(segment);
          return;
        }
        // Shown even with the button turned off: it is how an automatic skip
        // can be cancelled.
        render(countdownView(segment, remaining));
        return;
      }
    }

    // No automatic skip is pending here: one whose preference was turned off
    // mid-countdown must not resume, already due, if it is turned back on.
    countdown = null;
    // Auto-skip works on its own; the button is a separate preference, which
    // can also be turned off while a file plays.
    render(segment && preferences.get('skip_segments_enabled') ? buttonView(segment) : null);
  }

  function stop() {
    requestId++;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    segments = [];
    autoSkipped.clear();
    pendingSkip = null;
    countdown = null;
    resumeTarget = null;
    resumeSettleTicks = 0;
    resumeSlack = 0;
    render(null);
  }

  async function fetchSegments(serverBase, itemId, apiKey) {
    try {
      return normalizeSegments(
        await fetchMediaSegments(serverBase, itemId, apiKey),
        ticksToSeconds
      );
    } catch (error) {
      log(`No media segments for ${itemId}: ${error.message}`);
      return [];
    }
  }

  /**
   * The segments of `itemId`, or of `fallbackItemId` when it has none. A
   * version of an item is its own Jellyfin item, with its own segments, but
   * segment plugins may only have scanned the main version. Its times only
   * fit a version of the same cut: in an extended cut they would fall inside
   * the story, and auto-skip would jump over a real scene.
   */
  async function loadSegments(serverBase, itemId, apiKey, { fallbackItemId = null } = {}) {
    const loaded = await fetchSegments(serverBase, itemId, apiKey);
    if (loaded.length > 0 || !fallbackItemId || fallbackItemId === itemId) return loaded;
    let fits = false;
    try {
      fits = await sameCut(serverBase, itemId, fallbackItemId, apiKey);
    } catch (error) {
      log(`Could not compare version ${itemId} with ${fallbackItemId}: ${error.message}`);
    }
    if (!fits) {
      log(`No media segments for version ${itemId}, and it is not the same cut as the item's`);
      return [];
    }
    log(`No media segments for version ${itemId}, using the item's: ${fallbackItemId}`);
    return fetchSegments(serverBase, fallbackItemId, apiKey);
  }

  /**
   * Load the segments of the file playing, `itemId` being the version
   * playing (see loadSegments).
   * `startPosition` is where a version switch reopened the file, and
   * `playerStart` where IINA started it (its own resume point, if any). A
   * segment playing there, or at the Jellyfin resume point, is one the
   * viewer was watching, and is not auto-skipped.
   */
  async function start(
    serverBase,
    itemId,
    apiKey,
    { fallbackItemId = null, startPosition = null, playerStart = null } = {}
  ) {
    stop();
    const request = requestId;

    // Asked for in the same tick as the file's playback tracking start, so
    // this waits for this file's resume seek, not the previous file's.
    // When it settled too: segments that load later than the resume seek find
    // the file already playing on from the target.
    let settledAt = null;
    const resumeSettled = Promise.resolve(whenResumeSettled())
      .catch(() => null)
      .then((value) => {
        settledAt = Date.now();
        return value;
      });

    const loaded = await loadSegments(serverBase, itemId, apiKey, { fallbackItemId });
    if (request !== requestId) return;

    // Until the resume seek is done the file plays from 0, where an intro
    // would be auto-skipped and its seek could override the resume.
    const waitStarted = Date.now();
    const target = await resumeSettled;
    if (request !== requestId) return;
    log(
      `Resume settled after ${Date.now() - waitStarted}ms (target: ${target ?? 'none'}), ` +
        `position ${position()}s`
    );
    segments = loaded;
    // Where the file reopened (a version switch) or resumes: a segment
    // playing there is one the viewer was watching when they stopped, so it
    // keeps its button but is not skipped automatically. The resume is
    // Jellyfin's when it seeks, else IINA's own, seen as where the file
    // started (a Jellyfin resume seek moves away from that position).
    const jellyfinResume = typeof target === 'number' && target > 0 ? target : null;
    const iinaResume =
      jellyfinResume === null && typeof playerStart === 'number' && playerStart >= PLAYER_RESUME_MIN
        ? playerStart
        : null;
    for (const reopenedAt of [startPosition, jellyfinResume, iinaResume]) {
      if (typeof reopenedAt !== 'number' || !(reopenedAt > 0)) continue;
      const watching = findActiveSegment(segments, reopenedAt, core.status.duration);
      if (watching) {
        log(`Reopened inside ${watching.type} at ${reopenedAt}s, not skipping it automatically`);
        autoSkipped.add(watching.id);
      }
    }
    log(
      `Media segments for ${itemId}: ${
        segments.map((s) => `${s.type} ${s.start.toFixed(1)}-${s.end.toFixed(1)}s`).join(', ') ||
        'none'
      }`
    );
    if (segments.length === 0) return;

    // Only with segments: no tick runs without them to clear it, and
    // Cmd+Shift+K would say "Still resuming" for the whole file.
    if (typeof target === 'number' && target > 0) {
      resumeTarget = target;
      resumeSettleTicks = 0;
      resumeSlack = settledAt === null ? 0 : Math.max(0, (Date.now() - settledAt) / 1000);
    }

    timer = setInterval(() => {
      try {
        tick();
      } catch (error) {
        log(`Error in media segment tick: ${error.message}`);
      }
    }, SEGMENT_TICK_INTERVAL);
  }

  /** Register the page's message handlers. Registering again replaces them. */
  function listen() {
    overlay.onMessage('skip', () => skip());
    overlay.onMessage('cancel', () => cancel());
    overlay.onMessage('shown', (seq) => {
      if (seq === undefined || seq === null || seq >= viewSeq) confirmed = true;
    });
    // The page asks for the current state once it is ready, in case a
    // segment started before its script ran.
    overlay.onMessage('ready', () => {
      if (shown) postShow(shown);
    });
  }

  /**
   * Call on IINA's "iina.plugin-overlay-loaded" event, which fires when the
   * overlay page has loaded. Not right after overlay.loadFile(): IINA marks
   * the overlay loaded only asynchronously and onMessage() silently does
   * nothing until then, while loadFile() also clears earlier handlers. The
   * page loads with its button hidden.
   */
  function onOverlayLoaded() {
    listen();
    // A freshly loaded page shows nothing, whatever it confirmed before, and
    // its "ready" was posted before these handlers existed: the next tick
    // sends the current view again.
    confirmed = false;
  }

  return { start, stop, skip, cancel, tick, onOverlayLoaded, loadSegments };
}

module.exports = {
  createMediaSegmentsManager,
  segmentChapters,
  normalizeSegments,
  findActiveSegment,
};
