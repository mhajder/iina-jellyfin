/**
 * IINA Jellyfin Plugin - Global Entry
 * Handles creating new player instances for separate windows
 */

'use strict';

const { createDebugLogger } = require('./lib/debug-log.js');

const { global, console, preferences } = iina;

const debugLog = createDebugLogger(preferences, console);

debugLog('Jellyfin Plugin Global Entry loaded');

// Listen for messages from main entries to create new instances.
// Nothing is posted back to the requesting player. IINA delivers global
// messages synchronously, so a reply from here would re-enter that player's
// JavaScriptCore VM while it is still inside global.postMessage. The reply
// listener then can't resolve its own globals, and the strings it leaves
// behind crash IINA later during garbage collection.
global.onMessage('create-player', (data) => {
  debugLog('Global entry received create-player message', {
    hasData: !!data,
    url: data?.url,
    title: data?.title,
  });

  try {
    const { url, title } = data;

    // Create a new player instance with the media URL
    const playerId = global.createPlayerInstance({
      url: url,
      label: `jellyfin-${Date.now()}`, // Unique label
      // With false, IINA loads only this plugin in the new window, so the
      // viewer's other plugins (subtitle search, user scripts...) would be
      // missing from every Jellyfin video opened in a new window.
      enablePlugins: true,
      disableWindowAnimation: false, // Keep animations for better UX
    });

    debugLog(`Created new player instance ${playerId} for: ${title}`);
  } catch (error) {
    debugLog('Error creating player instance: ' + error);
  }
});

// "Open the Jellyfin browser when IINA starts". IINA loads this entry once per
// launch, right before the launch's first player, and again when the plugin is
// reloaded or turned back on. Every player asks here once it has loaded,
// saying whether it already has a file, and reports each file it opens later.
// The first player to ask is told to open the browser only if no player has a
// file by the end of the wait, so a reload while videos play in other windows,
// or a file opening in another player, opens no browser.

// IINA 1.5.1 decides 0.1 s after launch whether a file was asked for
// (otherwise it shows its welcome window) and opens the file 0.2 s after the
// request, so a launch's file has reached a player about 0.3 s after launch.
// The wait leaves a margin on that; longer waits make the browser feel slow.
const LAUNCH_FILE_GRACE_MS = 400;
// A file that reaches a player later than that (a slow cold start, iina-cli)
// closes the browser the launch opened, if it comes within this time.
const LATE_FILE_MS = 10000;

let launchPlayerAnswered = false;
let mediaSeen = false;
// The player told to open the browser, and when.
let launchBrowser = null;

function noteMedia() {
  mediaSeen = true;
  if (!launchBrowser) return;
  const { player, at } = launchBrowser;
  launchBrowser = null;
  if (Date.now() - at > LATE_FILE_MS) return;
  debugLog(`A file opened after the launch, closing the browser in player ${player}`);
  // Posted later for the same reason as the launch answer below.
  setTimeout(() => global.postMessage(player, 'close-browser-on-launch', {}), 0);
}

global.onMessage('launch-browser-check', (data, player) => {
  if (data?.hasMedia) noteMedia();
  if (launchPlayerAnswered || !player) return;
  launchPlayerAnswered = true;
  debugLog(`Player ${player} is the first player to ask`);
  // Answered from a timer, never at once: a reply inside the player's own call
  // to postMessage runs its handler there, and IINA's JavaScriptCore then
  // resolves none of that entry's top-level names (ReferenceError).
  setTimeout(() => {
    if (mediaSeen) {
      debugLog('A player has a file, not opening the browser on launch');
      return;
    }
    launchBrowser = { player, at: Date.now() };
    global.postMessage(player, 'open-browser-on-launch', {});
  }, LAUNCH_FILE_GRACE_MS);
});

global.onMessage('player-has-media', () => noteMedia());

debugLog('Global entry message listeners registered');
