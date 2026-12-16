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

// "Open the Jellyfin browser when IINA starts": IINA loads this entry once per
// launch, right before the launch's first player, and that player's main entry
// asks here once it has loaded. Only the first player to ask gets a yes, so
// players opened later never open the browser.
let launchPlayerAnswered = false;
global.onMessage('launch-browser-check', (data, player) => {
  if (launchPlayerAnswered || !player) return;
  launchPlayerAnswered = true;
  debugLog(`Player ${player} is the launch's first player`);
  // Replying at once would run the player's handler inside its own call to
  // postMessage, and IINA's JavaScriptCore then resolves none of that entry's
  // top-level names (ReferenceError). Reply once that call has returned.
  setTimeout(() => global.postMessage(player, 'open-browser-on-launch', {}), 0);
});

debugLog('Global entry message listeners registered');
