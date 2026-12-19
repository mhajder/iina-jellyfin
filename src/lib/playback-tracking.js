'use strict';

function createPlaybackTrackingManager({
  core,
  http,
  preferences,
  buildJellyfinHeaders,
  fetchPlaybackInfo,
  fetchItemMetadata,
  secondsToTicks,
  ticksToSeconds,
  t = (key) => key,
  // Told the item id and where it was marked ({ serverBase, apiKey }) once an
  // item is marked watched, so the menu and the browser can follow.
  onMarkedWatched = () => {},
  log,
}) {
  let currentPlaybackSession = null;
  // Bumped by every start and stop so an in-flight startPlaybackTracking can
  // tell that its session is no longer the one being played.
  let sessionRequestCounter = 0;
  let lastKnownPosition = 0;
  // A position of 0 means two different things: the file has not started yet
  // (including the moment before the resume seek runs), or the user rewound to
  // the beginning. Only after a position above 0 has been seen is 0 a real
  // playback position worth reporting.
  let hasStartedPlayback = false;
  // Set when mpv ended the tracked file but the stop is deferred until the next
  // file loads. core.status then describes the next file, so its position must
  // not be read for this one.
  let trackedFileEnded = false;
  let playbackTickCount = 0;
  let playbackTickTimer = null;
  // The last stop report sent. Reopening the same item reads its resume point
  // only after this has landed, or the server still has the older position.
  // The wait is capped: a slow report must not hold the resume seek back
  // until the first progress report has already overwritten the position.
  let pendingStopReport = null;
  const STOP_REPORT_WAIT_MS = 3000;
  // Settles once the file's resume seek has been issued (with its target) or
  // it is known there will be none (null). Until then the file plays from 0,
  // and other features must not act on that position: an intro at 0 would
  // be auto-skipped and its seek could land after the resume seek.
  let resumeGate = settledGate(null);

  // The same item and server can be written differently: a GUID with dashes
  // or in upper case, a host in another case or with a trailing slash.
  const itemKey = (id) =>
    String(id || '')
      .replace(/-/g, '')
      .toLowerCase();
  const serverKey = (url) =>
    String(url || '')
      .replace(/\/+$/, '')
      .toLowerCase();

  function waitForStopReportOf(serverBase, itemId) {
    const pending = pendingStopReport;
    if (
      !pending ||
      serverKey(pending.serverBase) !== serverKey(serverBase) ||
      itemKey(pending.itemId) !== itemKey(itemId)
    ) {
      return Promise.resolve();
    }

    let timer = null;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(resolve, STOP_REPORT_WAIT_MS);
    });
    return Promise.race([pending.report, timeout]).finally(() => clearTimeout(timer));
  }

  /**
   * Current playback position, or null when it carries no information yet.
   */
  function samplePosition() {
    const position = core.status.position;

    if (position === null || position === undefined || position < 0) {
      return null;
    }

    if (position > 0) {
      hasStartedPlayback = true;
      return position;
    }

    return hasStartedPlayback ? 0 : null;
  }

  /**
   * The position a progress report should carry. Until playback has started
   * the sampled 0 says nothing, and Jellyfin saves every reported position as
   * the resume point, so the position the server already has is sent back
   * instead, or nothing while that is not known yet.
   */
  function reportablePosition() {
    if (hasStartedPlayback) return lastKnownPosition;
    return currentPlaybackSession.resumePosition ?? null;
  }

  function settledGate(value) {
    return { promise: Promise.resolve(value), resolve() {}, settled: true };
  }

  function openGate() {
    let done;
    const gate = { settled: false };
    gate.promise = new Promise((resolve) => {
      done = resolve;
    });
    gate.resolve = (value) => {
      gate.settled = true;
      done(value);
    };
    return gate;
  }

  /** Resolves with the resume seek target, or null when there is none. */
  function whenResumeSettled() {
    return resumeGate.promise;
  }

  const PLAYBACK_TICK_INTERVAL = 1000;
  const PROGRESS_REPORT_TICKS = 10;
  const WATCHED_THRESHOLD = 0.95;

  async function fetchResumePosition(serverBase, itemId, apiKey) {
    try {
      if (!preferences.get('sync_playback_progress')) {
        log('Playback progress sync disabled, skipping resume position fetch');
        return null;
      }

      const metadata = await fetchItemMetadata(serverBase, itemId, apiKey);

      if (!metadata || !metadata.UserData) {
        log('No UserData found in metadata');
        return null;
      }

      const playbackPositionTicks = metadata.UserData.PlaybackPositionTicks;

      // A finished item has its position reset to 0 by Jellyfin, so a played
      // item with a position is being watched again and resumes like any
      // other, as in Jellyfin's own clients. 0 is a known position; null
      // below means the server's is unknown.
      if (!playbackPositionTicks || playbackPositionTicks === 0) {
        log('No resume position available');
        return 0;
      }

      const positionSeconds = ticksToSeconds(playbackPositionTicks);
      log(`Found resume position: ${positionSeconds.toFixed(1)}s (${playbackPositionTicks} ticks)`);

      return positionSeconds;
    } catch (error) {
      log(`Error fetching resume position: ${error.message}`);
      return null;
    }
  }

  async function resumeFromJellyfin(serverBase, itemId, apiKey, gate) {
    // The session this resume belongs to. The user can load another file while
    // the metadata request or the 1s delay is still pending — seeking then
    // would jump the *new* file to this item's resume position.
    const session = currentPlaybackSession;
    let seekScheduled = false;

    try {
      await waitForStopReportOf(serverBase, itemId);
      const resumePosition = await fetchResumePosition(serverBase, itemId, apiKey);

      // Keep what the server had, so stopping without playing anything can
      // report it back unchanged instead of resetting the item. A failed
      // lookup stays null: the position is unknown, not 0.
      if (session) {
        session.resumePosition = resumePosition;
      }

      if (resumePosition === null || resumePosition < 15) {
        log('No significant resume position, starting from beginning');
        return;
      }

      if (currentPlaybackSession !== session) {
        log(`Playback session changed while fetching resume position for ${itemId}, not seeking`);
        return;
      }

      seekScheduled = true;
      setTimeout(() => {
        let seekTarget = null;
        try {
          // After the file ended, the player already shows the next one.
          if (currentPlaybackSession !== session || trackedFileEnded) {
            log(`Playback session changed before resume seek for ${itemId}, not seeking`);
            return;
          }

          log(`Resuming playback at ${resumePosition.toFixed(1)}s`);
          core.seekTo(resumePosition);
          seekTarget = resumePosition;

          if (preferences.get('show_notifications')) {
            const minutes = Math.floor(resumePosition / 60);
            const seconds = Math.floor(resumePosition % 60);
            core.osd(
              t('osd.resumingAt', { time: `${minutes}:${seconds.toString().padStart(2, '0')}` })
            );
          }
        } catch (error) {
          log(`Error seeking to resume position: ${error.message}`);
        } finally {
          gate.resolve(seekTarget);
        }
      }, 1000);
    } catch (error) {
      log(`Error resuming from Jellyfin: ${error.message}`);
    } finally {
      if (!seekScheduled) gate.resolve(null);
    }
  }

  async function reportPlaybackStart(serverBase, itemId, apiKey, playSessionId, mediaSourceId) {
    try {
      if (!preferences.get('sync_playback_progress')) {
        log('Playback progress sync disabled, skipping playback start report');
        return false;
      }

      const url = `${serverBase}/Sessions/Playing?ApiKey=${encodeURIComponent(apiKey)}`;
      log(`Reporting playback start for item: ${itemId}`);

      const response = await http.post(url, {
        headers: buildJellyfinHeaders(
          apiKey,
          { 'Content-Type': 'application/json', Accept: 'application/json' },
          serverBase
        ),
        data: {
          ItemId: itemId,
          MediaSourceId: mediaSourceId || itemId,
          PlaySessionId: playSessionId,
          CanSeek: true,
          PlayMethod: 'DirectPlay',
          PositionTicks: 0,
        },
      });

      if (response.statusCode >= 400) {
        log(`Playback start failed with status: ${response.statusCode}`);
        return false;
      }

      log(`Playback start reported, status: ${response.statusCode}`);
      return response.statusCode === 204 || response.statusCode === 200;
    } catch (error) {
      log(
        `Error reporting playback start: ${error && error.message ? error.message : JSON.stringify(error)}`
      );
      return false;
    }
  }

  async function reportPlaybackProgress(
    serverBase,
    itemId,
    apiKey,
    positionSeconds,
    playSessionId,
    mediaSourceId,
    isPaused = false
  ) {
    try {
      if (!preferences.get('sync_playback_progress')) {
        return false;
      }

      const positionTicks = secondsToTicks(positionSeconds);
      const url = `${serverBase}/Sessions/Playing/Progress?ApiKey=${encodeURIComponent(apiKey)}`;

      const response = await http.post(url, {
        headers: buildJellyfinHeaders(
          apiKey,
          { 'Content-Type': 'application/json', Accept: 'application/json' },
          serverBase
        ),
        data: {
          ItemId: itemId,
          MediaSourceId: mediaSourceId || itemId,
          PlaySessionId: playSessionId,
          PositionTicks: positionTicks,
          IsPaused: isPaused,
          CanSeek: true,
          PlayMethod: 'DirectPlay',
        },
      });

      if (response.statusCode >= 400) {
        log(`Progress report failed with status: ${response.statusCode}`);
        return false;
      }

      return response.statusCode === 204 || response.statusCode === 200;
    } catch (error) {
      log(
        `Error reporting playback progress: ${error && error.message ? error.message : JSON.stringify(error)}`
      );
      return false;
    }
  }

  async function reportPlaybackStop(
    serverBase,
    itemId,
    apiKey,
    positionSeconds,
    playSessionId,
    mediaSourceId,
    failed = false
  ) {
    try {
      if (!preferences.get('sync_playback_progress')) {
        log('Playback progress sync disabled, skipping playback stop report');
        return false;
      }

      const positionTicks = secondsToTicks(positionSeconds);
      const url = `${serverBase}/Sessions/Playing/Stopped?ApiKey=${encodeURIComponent(apiKey)}`;

      log(`Reporting playback stop: position=${positionSeconds}s (${positionTicks} ticks)`);

      const response = await http.post(url, {
        headers: buildJellyfinHeaders(
          apiKey,
          { 'Content-Type': 'application/json', Accept: 'application/json' },
          serverBase
        ),
        data: {
          ItemId: itemId,
          MediaSourceId: mediaSourceId || itemId,
          PlaySessionId: playSessionId,
          PositionTicks: positionTicks,
          Failed: failed,
        },
      });

      if (response.statusCode >= 400) {
        log(`Playback stop failed with status: ${response.statusCode}`);
        return false;
      }

      log(`Playback stop reported, status: ${response.statusCode}`);
      return response.statusCode === 204 || response.statusCode === 200;
    } catch (error) {
      log(
        `Error reporting playback stop: ${error && error.message ? error.message : JSON.stringify(error)}`
      );
      return false;
    }
  }

  async function markAsWatched(serverBase, itemId, apiKey) {
    try {
      if (!preferences.get('sync_playback_progress')) {
        log('Playback progress sync disabled, skipping mark as watched');
        return false;
      }

      const url = `${serverBase}/UserPlayedItems/${itemId}?ApiKey=${encodeURIComponent(apiKey)}`;
      log(`Marking item as watched: ${itemId}`);

      const response = await http.post(url, {
        headers: buildJellyfinHeaders(
          apiKey,
          { 'Content-Type': 'application/json', Accept: 'application/json' },
          serverBase
        ),
      });

      if (response.statusCode >= 400) {
        log(`Mark as watched failed with status: ${response.statusCode}`);
        return false;
      }

      log(`Item marked as watched, status: ${response.statusCode}`);
      if (response.statusCode === 200 || response.statusCode === 204) {
        try {
          onMarkedWatched(itemId, { serverBase, apiKey });
        } catch (error) {
          log(`Could not pass on the watched state: ${error.message}`);
        }
      }

      if (
        (response.statusCode === 200 || response.statusCode === 204) &&
        preferences.get('show_notifications')
      ) {
        core.osd(t('osd.markedWatched'));
      }

      return response.statusCode === 200 || response.statusCode === 204;
    } catch (error) {
      log(
        `Error marking item as watched: ${error && error.message ? error.message : JSON.stringify(error)}`
      );
      return false;
    }
  }

  /**
   * Options:
   * - mediaSourceId: the version playing, from the URL. Without it Jellyfin
   *   plays (and so reports) its first media source.
   * - startPosition: where a version switch reopened the item. It stands in
   *   for the resume point, and there is no resume seek, as the file already
   *   started there. Also used when tracking resumes after a seek back from
   *   the end.
   * - alreadyWatched: the item was marked watched in this playback already.
   */
  async function startPlaybackTracking(
    serverBase,
    itemId,
    apiKey,
    {
      mediaSourceId: requestedMediaSourceId = null,
      startPosition = null,
      alreadyWatched = false,
    } = {}
  ) {
    stopPlaybackTracking();

    if (!preferences.get('sync_playback_progress')) {
      log('Playback progress sync disabled');
      return;
    }

    // Opened before the first await, so a caller in the same tick waits for
    // this file's resume seek rather than the previous file's.
    const gate = openGate();
    resumeGate = gate;

    log(`Starting playback tracking for item: ${itemId}`);

    const requestId = ++sessionRequestCounter;

    let playSessionId = null;
    let mediaSourceId = requestedMediaSourceId;
    try {
      const playbackInfo = await fetchPlaybackInfo(serverBase, itemId, apiKey);
      if (playbackInfo) {
        playSessionId = playbackInfo.PlaySessionId || null;
        if (!mediaSourceId && playbackInfo.MediaSources && playbackInfo.MediaSources.length > 0) {
          mediaSourceId = playbackInfo.MediaSources[0].Id || null;
        }
        log(`PlaySessionId: ${playSessionId}, MediaSourceId: ${mediaSourceId}`);
      }
    } catch (error) {
      log(`Could not fetch playback info for session: ${error.message}`);
    }

    if (requestId !== sessionRequestCounter) {
      // Another file was loaded (or playback stopped) while the playback info
      // request was in flight — installing this session now would report
      // progress for the wrong item.
      log(`Playback tracking for ${itemId} is stale, not starting`);
      gate.resolve(null);
      return;
    }

    currentPlaybackSession = {
      serverBase,
      itemId,
      apiKey,
      playSessionId,
      mediaSourceId,
      startTime: Date.now(),
      resumePosition: startPosition,
      duration: null,
      hasReportedWatched: alreadyWatched,
    };

    reportPlaybackStart(serverBase, itemId, apiKey, playSessionId, mediaSourceId);
    if (startPosition === null) {
      resumeFromJellyfin(serverBase, itemId, apiKey, gate);
    } else {
      log(`Playback already at ${startPosition}s, not seeking to the resume point`);
      gate.resolve(null);
    }

    try {
      const duration = core.status.duration;
      if (duration) {
        currentPlaybackSession.duration = duration;
        log(`Media duration: ${duration}s`);
      }
    } catch (error) {
      log(`Could not get duration: ${error.message}`);
    }

    startPlaybackTick();

    log('Playback tracking started');
  }

  function startPlaybackTick() {
    stopPlaybackTick();
    playbackTickCount = 0;

    playbackTickTimer = setInterval(() => {
      if (!currentPlaybackSession) {
        stopPlaybackTick();
        return;
      }

      try {
        const position = samplePosition();
        if (position !== null && !currentPlaybackSession.skippedToEnd) {
          lastKnownPosition = position;
        }

        if (!currentPlaybackSession.duration) {
          const duration = core.status.duration;
          if (duration) {
            currentPlaybackSession.duration = duration;
          }
        }

        playbackTickCount++;

        if (playbackTickCount >= PROGRESS_REPORT_TICKS) {
          playbackTickCount = 0;
          const isPaused = core.status.paused || false;
          const { serverBase, itemId, apiKey, playSessionId, mediaSourceId } =
            currentPlaybackSession;

          const reportPosition = reportablePosition();
          if (reportPosition !== null) {
            reportPlaybackProgress(
              serverBase,
              itemId,
              apiKey,
              reportPosition,
              playSessionId,
              mediaSourceId,
              isPaused
            );
          }

          const duration = currentPlaybackSession.duration;
          if (duration && !currentPlaybackSession.hasReportedWatched) {
            const percentComplete = lastKnownPosition / duration;
            log(`Playback progress: ${(percentComplete * 100).toFixed(1)}%`);

            if (percentComplete >= WATCHED_THRESHOLD) {
              log(`Reached ${WATCHED_THRESHOLD * 100}% threshold, marking as watched`);
              markAsWatched(serverBase, itemId, apiKey);
              currentPlaybackSession.hasReportedWatched = true;
            }
          }
        }

        const duration = currentPlaybackSession.duration;
        if (duration && lastKnownPosition > 0) {
          const remaining = duration - lastKnownPosition;
          if (remaining <= 0.5) {
            log('EOF detected via tick, stopping playback tracking');

            // This runs before mpv reports eof-reached and clears the session,
            // so the watched state has to be sent from here. The progress
            // threshold above only runs every PROGRESS_REPORT_TICKS ticks and
            // can be missed entirely on short files or after a seek to the end.
            const finished = currentPlaybackSession;
            if (!finished.hasReportedWatched) {
              finished.hasReportedWatched = true;
              markAsWatched(finished.serverBase, finished.itemId, finished.apiKey);
            }

            stopPlaybackTracking();
            // The file can stay open at its end, and the viewer may only have
            // scrubbed there: a seek back starts tracking again.
            watchForSeekBack(finished, duration);
          }
        }
      } catch (error) {
        log(`Error in playback tick: ${error.message}`);
      }
    }, PLAYBACK_TICK_INTERVAL);
  }

  function stopPlaybackTick() {
    if (playbackTickTimer) {
      clearInterval(playbackTickTimer);
      playbackTickTimer = null;
    }
    playbackTickCount = 0;
  }

  /**
   * Send the current position at once instead of waiting for the next tick's
   * report, so Jellyfin sees a pause, resume or seek as it happens.
   */
  function reportCurrentProgress(reason) {
    // After the tracked file ended, core.status describes the next file.
    if (!currentPlaybackSession || trackedFileEnded) return;

    try {
      const position = samplePosition();
      if (position !== null && !currentPlaybackSession.skippedToEnd) {
        lastKnownPosition = position;
      }

      const isPaused = core.status.paused || false;
      log(
        `Immediate progress report (${reason}): isPaused=${isPaused}, position=${lastKnownPosition}`
      );

      const { serverBase, itemId, apiKey, playSessionId, mediaSourceId } = currentPlaybackSession;

      const reportPosition = reportablePosition();
      if (reportPosition === null) {
        log(`Playback has not started yet, not reporting the ${reason}`);
        return;
      }

      reportPlaybackProgress(
        serverBase,
        itemId,
        apiKey,
        reportPosition,
        playSessionId,
        mediaSourceId,
        isPaused
      );

      playbackTickCount = 0;
    } catch (error) {
      log(`Error reporting progress after a ${reason}: ${error.message}`);
    }
  }

  function handlePauseChange() {
    reportCurrentProgress('pause');
  }

  // A drag along the seek bar lands many seeks; only the last is reported,
  // once no further seek has landed for this long.
  const SEEK_REPORT_DELAY_MS = 1000;
  let seekReportTimer = null;

  function cancelSeekReport() {
    if (seekReportTimer) {
      clearTimeout(seekReportTimer);
      seekReportTimer = null;
    }
  }

  /**
   * A seek has landed (mpv's playback-restart), so core.status has the new
   * position. It also fires when a file starts. Until the resume seek has
   * been issued the file plays from 0 (or IINA's own resume point), and
   * reporting that could overwrite the resume point before it is read.
   */
  function handleSeek() {
    const session = currentPlaybackSession;
    if (!session || trackedFileEnded) return;
    if (!resumeGate.settled) return;

    cancelSeekReport();
    seekReportTimer = setTimeout(() => {
      seekReportTimer = null;
      // A skip to the end already recorded the end; mpv may still report
      // the skipped segment's position.
      if (currentPlaybackSession !== session || session.skippedToEnd) return;
      reportCurrentProgress('seek');
    }, SEEK_REPORT_DELAY_MS);
  }

  /**
   * A skip jumped to the end of the file (credits that run to the end). mpv
   * can end the file before the tick samples a position near the end, so the
   * watched state and the end position are recorded here instead.
   */
  function finishCurrentItem() {
    const session = currentPlaybackSession;
    if (!session || trackedFileEnded) return;

    const duration = session.duration || core.status.duration;
    if (duration) {
      // Until the seek lands mpv still reports the old position; the tick
      // and the stop report must not take it back to the skipped segment.
      session.skippedToEnd = true;
      session.skippedFrom = core.status.position;
      session.duration = duration;
      lastKnownPosition = duration;
      hasStartedPlayback = true;
    }

    if (!session.hasReportedWatched) {
      log('Skipped to the end, marking as watched');
      session.hasReportedWatched = true;
      markAsWatched(session.serverBase, session.itemId, session.apiKey);
    }
  }

  /**
   * The tracked file ended but its stop report waits for the next file. Freeze
   * the last sampled position so the tick cannot overwrite it with the next
   * file's.
   */
  function markTrackedFileEnded() {
    // The file is gone: neither a start still waiting on its playback info
    // nor a seek-back watch may install a session for it, which would then
    // report the next file's position as this item's.
    sessionRequestCounter++;
    cancelSeekBackWatch();
    cancelSeekReport();
    if (!currentPlaybackSession) return;

    trackedFileEnded = true;
    stopPlaybackTick();
  }

  // How far before the end a seek must land to count as watching again,
  // rather than the end-of-file jitter that ended the session.
  const SEEK_BACK_MARGIN = 2;
  // After a skip to the end: how far from the skip's starting position mpv's
  // stale position can drift while the seek lands, and how many ticks to
  // wait for it before taking a position there as the viewer's own.
  const SKIP_STALE_MARGIN = 10;
  const SKIP_LANDING_MAX_TICKS = 10;
  let seekBackTimer = null;

  function cancelSeekBackWatch() {
    if (seekBackTimer) {
      clearInterval(seekBackTimer);
      seekBackTimer = null;
    }
  }

  /**
   * After the end was reached the session is closed, but the file is still
   * the one playing until mpv ends it (which cancels this watch). If the
   * viewer seeks back, track the rest as a new session from there.
   */
  function watchForSeekBack(finished, duration) {
    cancelSeekBackWatch();
    const { serverBase, itemId, apiKey, mediaSourceId } = finished;
    // After a skip to the end, mpv can still report the skipped segment's
    // position until the seek lands; that is not the viewer seeking back.
    // A position away from where the skip started is: the viewer may seek
    // back before the end was ever sampled. Close to it the two cannot be
    // told apart, so that waits a few ticks for the seek to land.
    let reachedEnd = !finished.skippedToEnd;
    const skippedFrom = finished.skippedFrom;
    let waitedTicks = 0;
    const timer = setInterval(() => {
      // A tick already queued when the watch was cancelled.
      if (seekBackTimer !== timer) return;
      try {
        const position = core.status.position;
        if (!(position > 0)) return;
        if (duration - position <= SEEK_BACK_MARGIN) {
          reachedEnd = true;
          return;
        }
        if (!reachedEnd) {
          const stale =
            typeof skippedFrom === 'number' &&
            Math.abs(position - skippedFrom) <= SKIP_STALE_MARGIN &&
            waitedTicks++ < SKIP_LANDING_MAX_TICKS;
          if (stale) return;
          reachedEnd = true;
        }

        cancelSeekBackWatch();
        log(`Seek back to ${position}s after the end, tracking ${itemId} again`);
        startPlaybackTracking(serverBase, itemId, apiKey, {
          mediaSourceId,
          startPosition: position,
          alreadyWatched: true,
        });
      } catch (error) {
        log(`Error watching for a seek back: ${error.message}`);
      }
    }, PLAYBACK_TICK_INTERVAL);
    seekBackTimer = timer;
  }

  function stopPlaybackTracking() {
    // Invalidate any start that is still waiting on its playback info request,
    // even when there is no session to stop yet.
    sessionRequestCounter++;
    cancelSeekBackWatch();
    cancelSeekReport();
    // Nothing will seek this file any more; waiters must not hang. A start
    // that opens no gate of its own (sync turned off) must not hand out this
    // file's resume target to the next file.
    resumeGate.resolve(null);
    resumeGate = settledGate(null);

    if (currentPlaybackSession) {
      stopPlaybackTick();

      const { serverBase, itemId, apiKey, playSessionId, mediaSourceId } = currentPlaybackSession;

      let finalPosition = lastKnownPosition;
      if (!trackedFileEnded && !currentPlaybackSession.skippedToEnd) {
        try {
          const position = samplePosition();
          if (position !== null) {
            finalPosition = position;
          }
        } catch {
          log(`Could not get final position from core, using lastKnownPosition: ${finalPosition}`);
        }
      }

      // Nothing ever played, so report what the item already had. Sending 0
      // here would drop it out of Continue Watching just for being opened.
      // When that is unknown too, the stop is sent as failed: Jellyfin then
      // ends the session without touching the saved position, where leaving
      // the position out would mark the item played.
      let failed = false;
      if (!hasStartedPlayback) {
        const preserved = currentPlaybackSession.resumePosition;
        if (preserved === null || preserved === undefined) {
          log('No playback observed and the stored position is unknown, stopping as failed');
          failed = true;
          finalPosition = 0;
        } else {
          log(`No playback observed, reporting the stored position (${preserved}s)`);
          finalPosition = preserved;
        }
      }

      pendingStopReport = {
        serverBase,
        itemId,
        report: reportPlaybackStop(
          serverBase,
          itemId,
          apiKey,
          finalPosition,
          playSessionId,
          mediaSourceId,
          failed
        ),
      };

      currentPlaybackSession = null;
      lastKnownPosition = 0;
      hasStartedPlayback = false;
      trackedFileEnded = false;
      log('Playback session ended');
    }
  }

  function getCurrentPlaybackSession() {
    return currentPlaybackSession;
  }

  return {
    startPlaybackTracking,
    stopPlaybackTracking,
    markTrackedFileEnded,
    handlePauseChange,
    handleSeek,
    markAsWatched,
    getCurrentPlaybackSession,
    whenResumeSettled,
    finishCurrentItem,
  };
}

module.exports = {
  createPlaybackTrackingManager,
};
