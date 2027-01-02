// English help page (help.html), and the fallback for every other language.
// Values are HTML: keep the tags (<strong>, <code>, <kbd>, <a>) and translate
// the text around and inside them, except code and key names.
(function (strings) {
  if (typeof module === 'object') module.exports = strings;
  else (window.JELLYFIN_HELP = window.JELLYFIN_HELP || {}).en = strings;
})({
  'help.pageTitle': 'Jellyfin Plugin Help',
  'help.intro.title': 'Jellyfin for IINA',
  'help.intro.1':
    'Browse your Jellyfin server inside IINA and play its movies, shows and music directly, with titles, subtitles, progress and next episodes handled for you.',
  'help.start.title': 'Getting started',
  'help.start.1':
    "Open the Jellyfin browser: <strong>Plugin → Show Jellyfin Browser</strong> (<kbd>⌘⇧J</kbd>), or the <strong>Jellyfin</strong> tab in the player's sidebar.",
  'help.start.2':
    'Click <strong>Add Server</strong> and enter your server URL, for example <code>http://192.168.1.100:8096</code>.',
  'help.start.3':
    'Sign in with your username and password, or use <strong>Quick Connect</strong> and approve the code from another Jellyfin app.',
  'help.start.4':
    'Opening a Jellyfin link that contains an API key (such as a download link) also adds that server and signs you in, unless <strong>Sign in from Jellyfin links</strong> is turned off.',
  'help.browse.title': 'Browsing and playing',
  'help.browse.1':
    'Continue Watching and Up Next cards play in one click. A movie, series or album opens its page first: press <strong>Play</strong> there, or click an episode or track to play it. Search, Continue Watching, your libraries, favorites and music albums are all in the browser; playing an album queues all of its tracks. <strong>Libraries</strong> lists every video and music library on the server, home videos included, and opens it folder by folder.',
  'help.browse.2':
    'By default each video opens in a new IINA window so you can keep browsing. Turn off <strong>Open media in a new IINA window</strong> to play in the current one.',
  'help.browse.3':
    'You can add several servers and switch between them in the browser. Logging out removes that server; you will need its URL and credentials to add it again.',
  'help.browse.userData':
    'The ✓ and ♥ buttons on a movie or episode mark it watched or unwatched and add it to or remove it from your favorites. Series, albums, artists and songs have ♥ only.',
  'help.playing.title': 'While a Jellyfin video plays',
  'help.playing.1': "Each of these can be turned off in the plugin's settings:",
  'help.playing.2':
    "<strong>Title</strong>: the window shows the Jellyfin title, not the stream's file name.",
  'help.playing.3':
    '<strong>Progress</strong>: playback resumes where you left off, your position is sent to Jellyfin every 10 seconds, and the item is marked watched at 95%.',
  'help.playing.4':
    '<strong>Next episode</strong>: the next episode is queued and starts when the current one ends, continuing into the next season.',
  'help.playing.5':
    "<strong>Skip intro and credits</strong>: during an intro, recap, credits, preview or commercial, a <strong>Skip</strong> button appears over the video. Click it or press <kbd>⌘⇧K</kbd>. When the credits run to the end and another episode is queued, it reads <strong>Next Episode</strong>, or <strong>Play Next</strong> when something else follows in the playlist. Each kind can also be skipped automatically, after a 5-second countdown with a <strong>Cancel</strong> button, and marked as chapters (shown on the seek bar with IINA's chapter-position setting on). Needs Jellyfin 10.10 or newer with a segment plugin such as Intro Skipper on the server.",
  'help.playing.6':
    "<strong>Audio and subtitles</strong>: the audio in your most preferred language is selected. Subtitles are turned on only when you prefer another language over the audio's; with <strong>Always show subtitles</strong>, also in the audio's own language.",
  'help.playing.7':
    "<strong>Subtitle files</strong>: the item's external subtitle files in your preferred languages are downloaded. Subtitles inside the video file are already available in IINA.",
  'help.menu.title': 'Plugin menu',
  'help.menu.1': 'Under <strong>Plugin</strong> in the menu bar, in the Jellyfin section:',
  'help.menu.2': '<strong>Download Jellyfin Subtitles</strong>: download the subtitle files again.',
  'help.menu.3': '<strong>Set Jellyfin Title</strong>: fetch the title again.',
  'help.menu.4': '<strong>Show Jellyfin Browser</strong> (<kbd>⌘⇧J</kbd>): open the browser.',
  'help.menu.5':
    '<strong>Skip Intro/Credits</strong> (<kbd>⌘⇧K</kbd>): jump past the intro, recap, credits, preview or commercial playing now, also during an automatic-skip countdown.',
  'help.menu.userData':
    '<strong>Watched</strong> and <strong>Favorite</strong>: checked when the playing item is watched or a favorite in Jellyfin. Click to change it, in the same account playback progress goes to.',
  'help.menu.6':
    '<strong>Jellyfin Version</strong>: only for items with several versions in Jellyfin (for example 4K and 1080p). Switches version and keeps your position.',
  'help.links.title': 'Opening Jellyfin links directly',
  'help.links.1':
    'Links opened in IINA some other way (Open URL, a browser extension, Syncplay) get the same handling when they point at a Jellyfin item and carry an API key, for example:',
  'help.links.2':
    'Servers behind a reverse-proxy path, such as <code>https://example.com/jellyfin</code>, work too.',
  'help.links.3':
    "Jellyfin web page links work too, such as <code>https://server/web/#/details?id={ItemId}</code> from Jellyfin's address bar, for a server you are signed in to in the Jellyfin Browser. A movie, episode or song plays; a playlist, album or season plays all its items in order; a series plays its next episode.",
  'help.troubleshooting.title': 'Troubleshooting',
  'help.troubleshooting.1': 'No subtitles were downloaded',
  'help.troubleshooting.2':
    "Only external subtitle files are downloaded, and only in your preferred languages. Check the language codes in the settings, or turn on <strong>Download subtitles in every language</strong>. Subtitles embedded in the file are in IINA's Subtitles menu.",
  'help.troubleshooting.3': 'The wrong audio or subtitle track is selected',
  'help.troubleshooting.4':
    "Put your languages in order of preference, most preferred first. A preferred language set in IINA's own Audio or Subtitles settings takes precedence over the plugin. To keep the file's own default tracks, turn off <strong>Pick audio and subtitles in my languages</strong>.",
  'help.troubleshooting.5': 'Subtitles are off when the audio is in my language',
  'help.troubleshooting.6':
    "That is the default: subtitles in the language you are already listening to are left off. To have them on anyway, turn on <strong>Always show subtitles</strong>. It needs <strong>Pick audio and subtitles in my languages</strong>, and a preferred subtitle language set in IINA's own settings takes precedence.",
  'help.troubleshooting.7': 'Progress does not show up in Jellyfin',
  'help.troubleshooting.8':
    'Check that <strong>Sync playback progress with Jellyfin</strong> is on. Progress goes to the account whose API key is in the link, unless <strong>Report to my signed-in account</strong> is on.',
  'help.troubleshooting.9': 'No Skip Intro button appears',
  'help.troubleshooting.10':
    "The intro and credits times come from the Jellyfin server, not from IINA. The server needs Jellyfin 10.10 or newer and a plugin that detects them, such as Intro Skipper. After installing the plugin, run its detection task in Jellyfin's Scheduled Tasks.",
  'help.troubleshooting.11': 'Reporting a problem',
  'help.troubleshooting.12':
    "Turn on <strong>Debug logging</strong> in the plugin's settings and logging in IINA's Advanced settings, reproduce the problem, then open an issue at <a href=\"https://github.com/mhajder/iina-jellyfin/issues\">github.com/mhajder/iina-jellyfin</a> with the log attached. API keys and tokens are removed from the plugin's logs.",
});
