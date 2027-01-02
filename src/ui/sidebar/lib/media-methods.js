window.createSidebarMediaMethods = function createSidebarMediaMethods(debugLog, t = (key) => key) {
  // Items per request in the paged lists (movies, series, music)
  const PAGE_SIZE = 50;
  // The library tabs and the method that loads each one's list
  const LIBRARY_LOADERS = {
    movies: 'loadMovies',
    series: 'loadSeries',
    music: 'loadMusic',
    libraries: 'loadLibraries',
  };

  // How long a failed Watched or Favorite toggle stays red
  const USER_DATA_FAILURE_MS = 2000;

  function escapeText(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // A status line for a list, e.g. state('loading', 'sidebar.loading').
  const state = (cls, key, params) => `<div class="${cls}">${escapeText(t(key, params))}</div>`;
  // A placeholder entry of a select, with no value.
  const placeholderOption = (key) => `<option value="">${escapeText(t(key))}</option>`;
  // An icon from the page's sprite (index.html).
  const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  const hasNumber = (value) => value !== undefined && value !== null;
  // Types that play by themselves; the rest open a page or a list.
  const PLAYABLE_TYPES = ['Movie', 'Episode', 'Video', 'Audio', 'MusicVideo'];
  // A library itself (a channel is listed as one), and everything the
  // Libraries tab opens as a folder.
  const LIBRARY_TYPES = ['CollectionFolder', 'UserView', 'Channel'];
  const FOLDER_TYPES = [...LIBRARY_TYPES, 'Folder', 'PhotoAlbum', 'Season', 'BoxSet'];
  // What Jellyfin also calls a folder, but has a page of its own here.
  const PAGE_TYPES = ['Series', 'MusicAlbum', 'MusicArtist'];
  const opensAsFolder = (item) =>
    FOLDER_TYPES.includes(item.Type) || (item.IsFolder === true && !PAGE_TYPES.includes(item.Type));
  // Folders whose details page in Jellyfin's web client lists what is in them.
  const WEB_DETAILS_FOLDERS = ['Season', 'BoxSet', 'Playlist'];
  // Folders with an order of their own, which the server applies unasked.
  const ORDERED_FOLDERS = ['BoxSet', 'Playlist'];
  // Libraries with nothing this browser can play, and such items elsewhere.
  const HIDDEN_LIBRARIES = ['books', 'playlists', 'livetv'];
  const HIDDEN_ITEM_TYPES = ['Photo', 'Book', 'AudioBook'];

  return {
    /**
     * Take a ticket for a container before starting a request. Responses are
     * rendered only while they hold the newest ticket, so a slow reply cannot
     * overwrite fresher results (fast typing in search, flipping filters, ...).
     */
    nextRequestId(key) {
      if (!this.requestIds) this.requestIds = {};
      this.requestIds[key] = (this.requestIds[key] || 0) + 1;
      return this.requestIds[key];
    },

    isLatestRequest(key, requestId) {
      const current = this.requestIds ? this.requestIds[key] : undefined;
      if (current !== requestId) {
        debugLog(`Dropping stale ${key} response (#${requestId}, current #${current})`);
        return false;
      }
      return true;
    },

    /**
     * Mark a load as running until `settleLoad` with the same ticket. A quiet
     * refresh skips a container whose load is still running: that load shows
     * fresh data anyway, and taking its ticket would leave its loading state
     * behind if the quiet one then failed.
     */
    startLoad(key) {
      const requestId = this.nextRequestId(key);
      if (!this.pendingLoads) this.pendingLoads = {};
      this.pendingLoads[key] = requestId;
      return requestId;
    },

    settleLoad(key, requestId) {
      if (this.pendingLoads && this.pendingLoads[key] === requestId) {
        delete this.pendingLoads[key];
      }
    },

    /**
     * Whether a quiet reload may replace its list now. It waits while a mouse
     * button is held: the click that brought the browser back into focus
     * started the reload, and replacing the row under the pointer before the
     * button is released would swallow that click. Afterwards the reply must
     * still be the latest.
     */
    async mayRenderQuietly(key, requestId) {
      if (typeof this.whenPointerReleased === 'function') {
        await this.whenPointerReleased();
      }
      return this.isLatestRequest(key, requestId);
    },

    isLoadPending(key) {
      const pending = this.pendingLoads ? this.pendingLoads[key] : undefined;
      return pending !== undefined && pending === this.requestIds[key];
    },

    /**
     * Move every ticket on so no reply to a request already in flight is
     * rendered. Requests started afterwards take fresh tickets.
     */
    invalidatePendingRequests() {
      if (!this.requestIds) return;
      for (const key of Object.keys(this.requestIds)) {
        this.requestIds[key]++;
      }
    },

    showMainContent() {
      // Called once a login or server switch succeeds: anything still in
      // flight was asked of the previous server or session.
      this.invalidatePendingRequests();
      document.getElementById('mainContent').style.display = 'block';
      if (document.body) document.body.classList.add('signed-in');
      this.scrollToTop();
      this.loadGenres();
      this.loadMusicGenres();
    },

    async loadGenres() {
      if (!this.currentServer || !this.currentUser) return;
      const requestId = this.nextRequestId('genres');

      try {
        const params = new URLSearchParams({
          userId: this.currentUser.Id,
          Recursive: true,
          IncludeItemTypes: 'Movie,Series',
        });

        const fullUrl = `${this.currentServer.url}/Genres?${params.toString()}`;

        const response = await this.getHttpClient().get(fullUrl, {
          headers: {
            Authorization: this.buildAuthorizationHeader(this.currentServer.accessToken),
          },
        });

        if (!this.isLatestRequest('genres', requestId)) return;

        if (response.data && response.data.Items) {
          const moviesGenreSelect = document.getElementById('moviesGenreSelect');
          const seriesGenreSelect = document.getElementById('seriesGenreSelect');

          const allOption = `<option value="all" selected>${escapeText(t('sidebar.filter.allGenres'))}</option>`;
          let optionsHtml = allOption;

          response.data.Items.forEach((genre) => {
            const genreName = this.escapeHtml(genre.Name);
            optionsHtml += `<option value="${genreName}">${genreName}</option>`;
          });

          moviesGenreSelect.innerHTML = optionsHtml;
          seriesGenreSelect.innerHTML = optionsHtml;
        }
      } catch (error) {
        debugLog('Error loading genres:', error);
      }
    },

    hideMainContent() {
      // The whole content area is going away, so an open page must not show
      // the lists again when it closes.
      this.closeDetail({ restore: false });
      document.getElementById('mainContent').style.display = 'none';
      if (document.body) document.body.classList.remove('signed-in');
    },

    /**
     * Clears all media content from the DOM and resets selection state.
     * Called when disconnecting from a server or logging out to prevent
     * stale content from a previous server being visible on reconnect.
     */
    clearAllMediaContent() {
      // Requests still in flight belong to the previous server or session:
      // none of their replies may be rendered.
      this.invalidatePendingRequests();

      // Reset selection state
      this.selectedItem = null;
      this.selectedSeason = null;
      this.selectedEpisode = null;
      this.selectedAlbum = null;
      this.selectedTrack = null;
      this.albumTracks = [];

      // Clear media list containers
      const listIds = [
        'recentList',
        'continueWatchingList',
        'nextUpList',
        'moviesList',
        'seriesList',
        'musicList',
        'librariesList',
        'searchResults',
        'artistAlbumsList',
      ];
      for (const id of listIds) {
        const el = document.getElementById(id);
        if (el) el.innerHTML = '';
      }

      // The open folder belongs to the previous server.
      this.libraryPath = [];
      this.renderLibraryHead();

      // Clear search input
      const searchInput = document.getElementById('searchInput');
      if (searchInput) searchInput.value = '';

      // Reset genre / filter selects to defaults
      const selectIds = [
        'moviesGenreSelect',
        'seriesGenreSelect',
        'musicGenreSelect',
        'moviesSortSelect',
        'seriesSortSelect',
        'musicSortSelect',
        'moviesFilterSelect',
        'seriesFilterSelect',
        'musicViewSelect',
      ];
      for (const id of selectIds) {
        const el = document.getElementById(id);
        if (el) el.selectedIndex = 0;
      }

      // Hide filter panels
      const filterPanelIds = ['moviesFilterPanel', 'seriesFilterPanel', 'musicFilterPanel'];
      for (const id of filterPanelIds) {
        const el = document.getElementById(id);
        if (el) el.style.display = 'none';
      }

      // Reset active tab to Home
      const tabButtons = document.querySelectorAll('.tab-button');
      const tabContents = document.querySelectorAll('.tab-content');
      tabButtons.forEach((btn) => btn.classList.toggle('active', btn.dataset.tab === 'home'));
      tabContents.forEach((content) => content.classList.remove('active'));
      const homeTab = document.getElementById('homeTab');
      if (homeTab) homeTab.classList.add('active');
    },

    scrollToTop() {
      window.scrollTo({ top: 0, behavior: 'instant' });
    },

    async loadRecentItems() {
      debugLog('loadRecentItems called');
      if (!this.currentServer || !this.currentUser) {
        debugLog('Missing server or user, skipping loadRecentItems');
        return;
      }

      debugLog('Loading recent items for user:', this.currentUser.Name);
      const recentList = document.getElementById('recentList');
      recentList.innerHTML = state('loading', 'sidebar.list.loadingRecent');
      this.syncHomeRow(recentList);
      const requestId = this.nextRequestId('recent');

      try {
        const params = new URLSearchParams({
          userId: this.currentUser.Id,
          limit: 20,
          fields:
            'BasicSyncInfo,CanDelete,PrimaryImageAspectRatio,ProductionYear,Status,EndDate,RunTimeTicks,ImageTags,BackdropImageTags,SeriesId',
          imageTypeLimit: 1,
          enableImageTypes: 'Primary,Backdrop,Thumb',
          // No Series: Jellyfin already groups new episodes under their series,
          // and a new series would then be listed a second time on its own.
          includeItemTypes: 'Movie,Episode',
        });

        const fullUrl = `${this.currentServer.url}/Items/Latest?${params.toString()}`;

        const response = await this.getHttpClient().get(fullUrl, {
          headers: {
            Authorization: this.buildAuthorizationHeader(this.currentServer.accessToken),
          },
        });

        debugLog('=== HTTP RESPONSE RECEIVED ===');
        debugLog('Response data:', response.data);
        debugLog('Response data type:', typeof response.data);
        debugLog('Response data is array:', Array.isArray(response.data));

        if (!this.isLatestRequest('recent', requestId)) return;

        if (response.data && Array.isArray(response.data)) {
          this.renderMediaList(response.data, recentList);
        } else {
          recentList.innerHTML = state('empty-state', 'sidebar.list.noRecent');
          this.syncHomeRow(recentList);
        }
      } catch (error) {
        debugLog('Error loading recent items:', error);
        if (!this.isLatestRequest('recent', requestId)) return;
        recentList.innerHTML = state('error', 'sidebar.list.recentFailed');
        this.syncHomeRow(recentList);
      }
    },

    async loadHomeTab() {
      if (!this.currentServer || !this.currentUser) return;

      await Promise.all([this.loadContinueWatching(), this.loadNextUp(), this.loadRecentItems()]);
      this.scrollToTop();
    },

    async loadContinueWatching({ silent = false } = {}) {
      if (!this.currentServer || !this.currentUser) return;

      if (silent && this.isLoadPending('continueWatching')) return;

      const container = document.getElementById('continueWatchingList');
      if (!silent) {
        container.innerHTML = state('loading', 'sidebar.loading');
        this.syncHomeRow(container);
      }
      const requestId = this.startLoad('continueWatching');

      try {
        const params = new URLSearchParams({
          userId: this.currentUser.Id,
          Limit: 10,
          MediaTypes: 'Video',
          Fields:
            'Overview,UserData,RunTimeTicks,SeriesName,ProductionYear,ParentIndexNumber,IndexNumber,SeriesId,ImageTags,BackdropImageTags',
        });

        const fullUrl = `${this.currentServer.url}/UserItems/Resume?${params.toString()}`;

        const response = await this.getHttpClient().get(fullUrl, {
          headers: {
            Authorization: this.buildAuthorizationHeader(this.currentServer.accessToken),
          },
        });

        if (!this.isLatestRequest('continueWatching', requestId)) return;
        if (silent && !(await this.mayRenderQuietly('continueWatching', requestId))) return;

        if (response.data && response.data.Items && response.data.Items.length > 0) {
          this.renderMediaList(response.data.Items, container);
        } else {
          container.innerHTML = state('empty-state', 'sidebar.list.nothingToResume');
          this.syncHomeRow(container);
        }
      } catch (error) {
        debugLog('Error loading continue watching:', error);
        // A quiet refresh keeps what is shown rather than an error.
        if (!this.isLatestRequest('continueWatching', requestId) || silent) return;
        container.innerHTML = state('error', 'sidebar.list.loadFailed');
        this.syncHomeRow(container);
      } finally {
        this.settleLoad('continueWatching', requestId);
      }
    },

    async loadNextUp({ silent = false } = {}) {
      if (!this.currentServer || !this.currentUser) return;

      if (silent && this.isLoadPending('nextUp')) return;

      const container = document.getElementById('nextUpList');
      if (!silent) {
        container.innerHTML = state('loading', 'sidebar.loading');
        this.syncHomeRow(container);
      }
      const requestId = this.startLoad('nextUp');

      try {
        const params = new URLSearchParams({
          UserId: this.currentUser.Id,
          Limit: 10,
          Fields:
            'Overview,UserData,RunTimeTicks,SeriesName,ProductionYear,ParentIndexNumber,IndexNumber,SeriesId,ImageTags,BackdropImageTags',
        });

        const fullUrl = `${this.currentServer.url}/Shows/NextUp?${params.toString()}`;

        const response = await this.getHttpClient().get(fullUrl, {
          headers: {
            Authorization: this.buildAuthorizationHeader(this.currentServer.accessToken),
          },
        });

        if (!this.isLatestRequest('nextUp', requestId)) return;
        if (silent && !(await this.mayRenderQuietly('nextUp', requestId))) return;

        if (response.data && response.data.Items && response.data.Items.length > 0) {
          this.renderMediaList(response.data.Items, container);
        } else {
          container.innerHTML = state('empty-state', 'sidebar.list.noUpcoming');
          this.syncHomeRow(container);
        }
      } catch (error) {
        debugLog('Error loading next up:', error);
        // A quiet refresh keeps what is shown rather than an error.
        if (!this.isLatestRequest('nextUp', requestId) || silent) return;
        container.innerHTML = state('error', 'sidebar.list.loadFailed');
        this.syncHomeRow(container);
      } finally {
        this.settleLoad('nextUp', requestId);
      }
    },

    loadMovies(startIndex = 0, button = null, options = {}) {
      return this.loadLibraryPage('movies', 'Movie', startIndex, button, options);
    },

    loadSeries(startIndex = 0, button = null, options = {}) {
      return this.loadLibraryPage('series', 'Series', startIndex, button, options);
    },

    /**
     * One page of the Movies or Series tab, by its filters. Page 1 replaces
     * the list; later pages come from its "Load more" button. `silent`
     * reloads the list in place, as many items as were loaded (see
     * quietPageLimit).
     */
    async loadLibraryPage(section, itemType, startIndex, button, { silent = false } = {}) {
      if (!this.currentServer || !this.currentUser) return;

      if (silent && this.isLoadPending(section)) return;

      const container = document.getElementById(`${section}List`);
      if (!button && !silent) container.innerHTML = state('loading', `sidebar.${section}.loading`);
      const requestId = this.pageRequestId(section, button, { silent });

      try {
        const sortValue = document.getElementById(`${section}SortSelect`).value.split(',');
        const filterValue = document.getElementById(`${section}FilterSelect`).value;
        const genreValue = document.getElementById(`${section}GenreSelect`).value;

        const params = new URLSearchParams({
          userId: this.currentUser.Id,
          IncludeItemTypes: itemType,
          Recursive: true,
          SortBy: sortValue[0],
          SortOrder: sortValue[1],
          // The episode count, for series only: it tells which have nothing
          // to play.
          Fields: `Overview,UserData,RunTimeTicks,ProductionYear,ImageTags,BackdropImageTags${itemType === 'Series' ? ',RecursiveItemCount' : ''}`,
          EnableImageTypes: 'Primary,Backdrop,Thumb',
          StartIndex: startIndex,
          Limit: silent ? this.quietPageLimit(container) : PAGE_SIZE,
        });

        if (filterValue === 'unwatched') {
          params.append('IsPlayed', 'false');
        } else if (filterValue === 'favorites') {
          params.append('Filters', 'IsFavorite');
        }

        if (genreValue !== 'all') {
          params.append('Genres', genreValue);
        }

        const fullUrl = `${this.currentServer.url}/Items?${params.toString()}`;

        const response = await this.getHttpClient().get(fullUrl, {
          headers: {
            Authorization: this.buildAuthorizationHeader(this.currentServer.accessToken),
          },
        });

        if (!this.isLatestRequest(section, requestId)) return;
        if (silent && !(await this.mayRenderQuietly(section, requestId))) return;
        this.settleLoad(section, requestId);

        this.renderPage(container, response, {
          startIndex,
          button,
          emptyHtml: state('empty-state', `sidebar.${section}.none`),
          // A series without a single episode (an empty folder, or only
          // metadata) has nothing to browse. Only a count the server gives
          // as 0 hides it; without one the series stays.
          filter: itemType === 'Series' ? (item) => item.RecursiveItemCount !== 0 : null,
          render: (items, append) => this.renderMediaList(items, container, { append }),
          loadMore: (next, nextButton) => this.loadLibraryPage(section, itemType, next, nextButton),
        });
      } catch (error) {
        debugLog(`Error loading ${section}:`, error);
        this.settleLoad(section, requestId);
        // A quiet reload keeps the list it had rather than an error.
        if (!this.isLatestRequest(section, requestId) || silent) return;
        this.pageFailed(container, button, state('error', `sidebar.${section}.failed`));
      }
    },

    /**
     * The Libraries tab: the account's libraries by name or, in a library,
     * one page of the open folder. Page 1 replaces the list; later pages come
     * from "Load more". `silent` reloads the list in place, as loadLibraryPage
     * does. `restore` is the libraryPath entry Back has just left: the list
     * returns with as many items as it had, scrolled to where it was.
     */
    async loadLibraries(startIndex = 0, button = null, { silent = false, restore = null } = {}) {
      if (!this.currentServer || !this.currentUser) return;

      if (silent && this.isLoadPending('libraries')) return;

      const container = document.getElementById('librariesList');
      const folder = this.openLibraryFolder();
      const text = folder
        ? {
            loading: 'sidebar.loading',
            none: 'sidebar.libraries.folderEmpty',
            failed: 'sidebar.libraries.folderFailed',
          }
        : {
            loading: 'sidebar.libraries.loading',
            none: 'sidebar.libraries.none',
            failed: 'sidebar.libraries.failed',
          };
      if (!button && !silent) container.innerHTML = state('loading', text.loading);
      const requestId = this.pageRequestId('libraries', button, { silent });

      try {
        const params = new URLSearchParams({ userId: this.currentUser.Id });
        let limit = PAGE_SIZE;
        if (folder) {
          if (silent) limit = this.quietPageLimit(container);
          else if (restore) limit = Math.max(PAGE_SIZE, restore.loaded);
          const query = {
            ParentId: folder.Id,
            ...(ORDERED_FOLDERS.includes(folder.Type)
              ? {}
              : { SortBy: 'IsFolder,SortName', SortOrder: 'Ascending' }),
            ExcludeItemTypes: HIDDEN_ITEM_TYPES.join(','),
            Fields:
              'Overview,UserData,RunTimeTicks,ProductionYear,ImageTags,BackdropImageTags,PrimaryImageAspectRatio',
            EnableImageTypes: 'Primary,Backdrop,Thumb',
            StartIndex: startIndex,
            Limit: limit,
          };
          Object.entries(query).forEach(([key, value]) => params.append(key, value));
        }

        const response = await this.getHttpClient().get(
          `${this.currentServer.url}/${folder ? 'Items' : 'UserViews'}?${params.toString()}`,
          {
            headers: {
              Authorization: this.buildAuthorizationHeader(this.currentServer.accessToken),
            },
          }
        );

        if (!this.isLatestRequest('libraries', requestId)) return;
        // An error page is not an empty folder.
        if (response.status >= 400) throw new Error(`status ${response.status}`);
        if (silent && !(await this.mayRenderQuietly('libraries', requestId))) return;
        this.settleLoad('libraries', requestId);

        const items = (response.data && response.data.Items) || [];
        if (startIndex === 0) {
          container.dataset.shape = folder ? this.folderShape(items) : 'landscape';
        }
        this.renderPage(container, response, {
          startIndex,
          button,
          limit: folder ? limit : 0,
          emptyHtml: state('empty-state', text.none),
          // An episode the server knows of but has no file for cannot play. A
          // season without a folder on disk is virtual too, with real episodes.
          filter: folder
            ? (item) => item.LocationType !== 'Virtual' || opensAsFolder(item)
            : (library) => !HIDDEN_LIBRARIES.includes(library.CollectionType),
          render: (visible, append) => this.renderMediaList(visible, container, { append }),
          loadMore: (next, nextButton) => this.loadLibraries(next, nextButton),
        });
        if (restore) this.restoreLibraryPlace(container, restore);
      } catch (error) {
        debugLog('Error loading libraries:', error);
        this.settleLoad('libraries', requestId);
        // A quiet reload keeps the list it had rather than an error.
        if (!this.isLatestRequest('libraries', requestId) || silent) return;
        this.pageFailed(container, button, state('error', text.failed));
      }
    },

    /** The folder open in the Libraries tab, or null on the library list. */
    openLibraryFolder() {
      const path = this.libraryPath || [];
      return path.length > 0 ? path[path.length - 1].item : null;
    },

    /**
     * The card shape that suits a folder, by its first page: covers for
     * music, posters when most of the artwork is upright, else wide cards, as
     * home videos have stills or no artwork at all.
     */
    folderShape(items) {
      const page = items.slice(0, PAGE_SIZE);
      const music = page.filter((item) =>
        ['MusicAlbum', 'MusicArtist', 'Audio'].includes(item.Type)
      );
      if (music.length > page.length / 2) return 'square';
      const ratios = page.map((item) => item.PrimaryImageAspectRatio).filter((ratio) => ratio > 0);
      const upright = ratios.filter((ratio) => ratio < 1);
      return upright.length > ratios.length / 2 ? 'poster' : 'landscape';
    },

    /**
     * Open a library or a folder in the Libraries tab. One chosen elsewhere
     * (a collection Jellyfin lists among the movies) switches to that tab, in
     * place of a folder left open there, and Back returns where it came from.
     */
    openFolder(item) {
      if (!item || !item.Id) return;
      const focusBack = () => {
        // The card that had focus is gone; the folder starts at Back.
        const back = document.getElementById('libraryBackBtn');
        if (back && typeof back.focus === 'function') back.focus({ preventScroll: true });
      };
      const activeTab = document.querySelector('.tab-button.active');
      if (activeTab && activeTab.dataset.tab !== 'libraries') {
        const fromTab = activeTab.dataset.tab;
        this.libraryPath = [{ item, scroll: window.scrollY || 0, loaded: 0, fromTab }];
        this.renderLibraryHead();
        // Emptied, so the tab loads the folder rather than quietly reloading
        // the list it showed before.
        document.getElementById('librariesList').innerHTML = '';
        this.showTab('libraries');
        focusBack();
        return;
      }
      const loaded = (this.loadedCounts && this.loadedCounts.librariesList) || 0;
      this.libraryPath = [
        ...(this.libraryPath || []),
        // Where the list it opens from was, for Back.
        { item, scroll: window.scrollY || 0, loaded },
      ];
      this.renderLibraryHead();
      this.scrollToTop();
      focusBack();
      return this.loadLibraries();
    },

    /**
     * Back from a folder to the one it is in, to the library list, or to the
     * tab it was opened from. False when there is no folder to leave or
     * another tab is shown.
     */
    leaveFolder() {
      const activeTab = document.querySelector('.tab-button.active');
      if (!activeTab || activeTab.dataset.tab !== 'libraries' || !this.openLibraryFolder()) {
        return false;
      }
      const left = this.libraryPath[this.libraryPath.length - 1];
      this.libraryPath = this.libraryPath.slice(0, -1);
      this.renderLibraryHead();
      if (left.fromTab) {
        // The Libraries tab starts from its list next time, so neither the
        // folder's items nor a reply still on its way may stay behind.
        this.nextRequestId('libraries');
        document.getElementById('librariesList').innerHTML = '';
        this.showTab(left.fromTab);
        // That tab's list is still there and reloads in place.
        window.scrollTo({ top: left.scroll, behavior: 'instant' });
        return true;
      }
      this.loadLibraries(0, null, { restore: left });
      return true;
    },

    /** Scroll back to where the list was and return focus to the folder left. */
    restoreLibraryPlace(container, { item, scroll }) {
      // A page opened, or another tab chosen, while the list was loading.
      const activeTab = document.querySelector('.tab-button.active');
      if (!activeTab || activeTab.dataset.tab !== 'libraries' || this.isDetailOpen()) return;
      window.scrollTo({ top: scroll, behavior: 'instant' });
      // Focus moved on meanwhile (the sign-in form, say) stays where it is.
      const focused = document.activeElement;
      if (focused && focused !== document.body && focused.id !== 'libraryBackBtn') return;
      const card = Array.from(container.children).find(
        (child) => child.dataset && child.dataset.itemId === item.Id
      );
      const main = card && card.querySelector('.card-main');
      if (main && typeof main.focus === 'function') main.focus({ preventScroll: true });
    },

    /** The Libraries tab clicked while it is shown: back to the library list. */
    showLibraryList() {
      if (this.openLibraryFolder()) {
        this.libraryPath = [];
        this.renderLibraryHead();
        return this.loadLibraries();
      }
      const shown = Boolean(document.querySelector('#librariesList .media-item'));
      return this.loadLibraries(0, null, { silent: shown });
    },

    /** The Libraries tab's title, the open folder's name, and its Back. */
    renderLibraryHead() {
      const folder = this.openLibraryFolder();
      const title = document.getElementById('librariesTitle');
      const back = document.getElementById('libraryBackBtn');
      if (title) {
        title.textContent = folder
          ? folder.Name || t('sidebar.item.unknownTitle')
          : t('sidebar.tab.libraries');
      }
      if (back) back.style.display = folder ? '' : 'none';
    },

    /**
     * The ticket for a page, marked as running like startLoad. A further
     * page keeps the list's ticket, so changing a filter while it loads still
     * drops its reply. The load settles before its page is rendered, since a
     * page with nothing to show starts the next one from there.
     *
     * A further page asked for while a quiet reload is out takes a new ticket
     * instead: sharing the reload's would let both replies through, and the
     * reload's would then replace the page just added. The reload's reply is
     * dropped, and the list keeps the page the user asked for.
     */
    pageRequestId(key, button, { silent = false } = {}) {
      if (!this.quietLoads) this.quietLoads = {};
      const current = this.requestIds ? this.requestIds[key] : undefined;
      const quietReloadOut = this.isLoadPending(key) && this.quietLoads[key] === current;
      const requestId =
        button && current !== undefined && !quietReloadOut ? current : this.nextRequestId(key);
      if (silent) this.quietLoads[key] = requestId;
      if (!this.pendingLoads) this.pendingLoads = {};
      this.pendingLoads[key] = requestId;
      return requestId;
    },

    /**
     * How many items a quiet reload of a paged list asks for: all it has
     * loaded so far in one request, so the pages opened with "Load more"
     * stay on screen.
     */
    quietPageLimit(container) {
      const loaded = (this.loadedCounts && this.loadedCounts[container.id]) || 0;
      return Math.max(PAGE_SIZE, loaded);
    },

    /**
     * Show one page of a list. Jellyfin pages large libraries, so when it has
     * more than are shown a "Load more" button fetches the next page.
     *
     * filter drops items from the display only: the paging still counts every
     * item the server sent, or the next page would start in the wrong place.
     * A page with nothing left to show loads the next one by itself.
     *
     * limit is how many items were asked for, given when the request excludes
     * item types: Jellyfin 10.11.0 drops those after cutting the page, so a
     * short or even empty page is not the last one, and the next page starts
     * after all that were asked for.
     */
    renderPage(
      container,
      response,
      { startIndex, button, limit = 0, emptyHtml, filter, render, loadMore }
    ) {
      // The list this button belonged to was replaced meanwhile (a quiet
      // reload): its page would land after the wrong items.
      if (button && button.parentNode !== container) return;
      const data = response.data || {};
      const items = Array.isArray(data.Items) ? data.Items : [];
      if (button) button.remove();
      const total = Number(data.TotalRecordCount);
      let shown = startIndex + items.length;
      if (limit && Number.isFinite(total)) {
        shown = Math.max(shown, Math.min(startIndex + limit, total));
      }
      this.loadedCounts = this.loadedCounts || {};
      this.loadedCounts[container.id] = shown;

      if (items.length === 0 && !limit) {
        if (startIndex === 0) container.innerHTML = emptyHtml;
        return;
      }

      const visible = filter ? items.filter(filter) : items;
      this.visibleCounts = this.visibleCounts || {};
      const visibleSoFar =
        (startIndex === 0 ? 0 : this.visibleCounts[container.id] || 0) + visible.length;
      this.visibleCounts[container.id] = visibleSoFar;

      if (visible.length > 0) {
        render(visible, startIndex > 0);
      } else if (startIndex === 0) {
        container.innerHTML = '';
      }

      const hasMore = Number.isFinite(total) ? total > shown : items.length >= PAGE_SIZE;
      if (!hasMore) {
        if (visibleSoFar === 0) container.innerHTML = emptyHtml;
        return;
      }

      const more = document.createElement('button');
      more.className = 'button secondary load-more-btn';
      more.textContent = Number.isFinite(total)
        ? t('sidebar.list.loadMoreCount', { shown, total })
        : t('sidebar.list.loadMore');
      const loadNext = () => {
        if (more.disabled) return;
        more.disabled = true;
        more.textContent = t('sidebar.loading');
        loadMore(shown, more);
      };
      more.addEventListener('click', (event) => {
        event.stopPropagation();
        loadNext();
      });
      container.appendChild(more);
      if (visible.length === 0) loadNext();
    },

    pageFailed(container, button, errorHtml) {
      if (button) {
        button.disabled = false;
        button.textContent = t('sidebar.list.loadMoreFailed');
      } else {
        container.innerHTML = errorHtml;
      }
    },

    debounceSearch(term) {
      if (this.searchTimeout) {
        clearTimeout(this.searchTimeout);
      }

      this.searchTimeout = setTimeout(() => {
        this.search(term);
      }, 500);
    },

    getSelectedSearchTypes() {
      const activeChips = document.querySelectorAll('.search-type-chip.active');
      return Array.from(activeChips).map((chip) => chip.dataset.type);
    },

    async search(term) {
      // Take the ticket before any early return: clearing the box or the type
      // chips must also invalidate a search still in flight, or its slow reply
      // would replace the prompt shown below.
      const requestId = this.nextRequestId('search');

      if (!this.currentServer || !this.currentUser || !term.trim()) {
        document.getElementById('searchResults').innerHTML = state(
          'empty-state',
          'sidebar.search.prompt'
        );
        return;
      }

      const selectedTypes = this.getSelectedSearchTypes();
      const searchResults = document.getElementById('searchResults');

      if (selectedTypes.length === 0) {
        searchResults.innerHTML = state('empty-state', 'sidebar.search.selectType');
        return;
      }

      searchResults.innerHTML = state('loading', 'sidebar.search.searching');

      try {
        const params = new URLSearchParams({
          userId: this.currentUser.Id,
          searchTerm: term,
          limit: 20,
          includeItemTypes: selectedTypes.join(','),
        });

        const fullUrl = `${this.currentServer.url}/Search/Hints?${params.toString()}`;

        const response = await this.getHttpClient().get(fullUrl, {
          headers: {
            Authorization: this.buildAuthorizationHeader(this.currentServer.accessToken),
          },
        });

        if (!this.isLatestRequest('search', requestId)) return;

        if (response.data && response.data.SearchHints) {
          this.renderSearchResults(response.data.SearchHints, searchResults);
        } else {
          searchResults.innerHTML = state('empty-state', 'sidebar.search.noResults');
        }
      } catch (error) {
        debugLog('Search error:', error);
        if (!this.isLatestRequest('search', requestId)) return;
        searchResults.innerHTML = state('error', 'sidebar.search.failed');
      }
    },

    renderMediaList(items, container, { append = false } = {}) {
      debugLog('renderMediaList called with ' + (items?.length || 0) + ' items');
      if (!items || items.length === 0) {
        if (!append) container.innerHTML = state('empty-state', 'sidebar.list.noItems');
        this.syncHomeRow(container);
        return;
      }

      if (!append) container.innerHTML = '';
      const shape = (container.dataset && container.dataset.shape) || 'poster';
      items.forEach((item) => {
        container.appendChild(this.createMediaItemElement(item, shape));
      });
      debugLog('Finished rendering ' + items.length + ' media items');
      this.syncHomeRow(container);
      if (typeof this.updateRowArrows === 'function') this.updateRowArrows(container);
    },

    /** Home rows show their state by classes (view-methods' syncRowState). */
    syncHomeRow(container) {
      if (typeof this.syncRowState === 'function') this.syncRowState(container);
    },

    renderSearchResults(hints, container) {
      if (!hints || hints.length === 0) {
        container.innerHTML = state('empty-state', 'sidebar.search.noResults');
        return;
      }

      container.innerHTML = '';
      hints.forEach((hint) => {
        const itemEl = this.createSearchItemElement(hint);
        container.appendChild(itemEl);
      });
    },

    /**
     * The artwork of a card in its shape: a poster (2:3), a wide still
     * (16:9) or a square cover. Null when the item has none.
     */
    getCardImageUrl(item, shape) {
      if (!this.currentServer) return null;
      const base = this.currentServer.url;
      const image = (id, type, width) =>
        `${base}/Items/${encodeURIComponent(id)}/Images/${type}?maxWidth=${width}&quality=90`;
      const tags = item.ImageTags || {};
      const backdrops = item.BackdropImageTags || [];

      if (shape === 'landscape') {
        if (item.Type === 'Episode') {
          if (tags.Primary) return image(item.Id, 'Primary', 640);
          if (item.ParentThumbItemId) return image(item.ParentThumbItemId, 'Thumb', 640);
          if (item.ParentBackdropItemId) return image(item.ParentBackdropItemId, 'Backdrop', 640);
          if (item.SeriesId) return image(item.SeriesId, 'Thumb', 640);
          return null;
        }
        if (tags.Thumb) return image(item.Id, 'Thumb', 640);
        if (backdrops.length > 0) return image(item.Id, 'Backdrop', 640);
        if (tags.Primary) return image(item.Id, 'Primary', 640);
        return null;
      }

      if (item.Type === 'Episode' && item.SeriesId && item.SeriesPrimaryImageTag) {
        return image(item.SeriesId, 'Primary', 400);
      }
      if (tags.Primary) return image(item.Id, 'Primary', 400);
      if (item.AlbumId && item.AlbumPrimaryImageTag) return image(item.AlbumId, 'Primary', 400);
      return null;
    },

    /** "S1:E2" for an episode, or '' when it is not numbered. */
    episodeCode(item) {
      if (!hasNumber(item.ParentIndexNumber) || !hasNumber(item.IndexNumber)) return '';
      return t('sidebar.card.episodeCode', {
        season: item.ParentIndexNumber,
        episode: item.IndexNumber,
      });
    },

    /** "23m left" for something watched part of the way, else ''. */
    timeLeft(item) {
      const position = item.UserData && item.UserData.PlaybackPositionTicks;
      if (!position || !item.RunTimeTicks || position >= item.RunTimeTicks) return '';
      return t('sidebar.card.timeLeft', { time: this.formatRuntime(item.RunTimeTicks - position) });
    },

    /** The years of an item: "2019", or a series' run, "2008–2013" or "2019–". */
    yearText(item) {
      const start = item.ProductionYear;
      if (!start) return '';
      if (item.Type !== 'Series') return String(start);
      const end = item.EndDate ? new Date(item.EndDate).getFullYear() : null;
      if (item.Status === 'Continuing') return `${start}–`;
      if (end && end !== start) return `${start}–${end}`;
      return String(start);
    },

    /**
     * The two lines under a card. A wide card stands for an episode to go on
     * with, so the series names it and the episode follows.
     */
    cardText(item, shape) {
      const name = item.Name || t('sidebar.item.unknownTitle');
      if (item.Type === 'Episode') {
        const code = this.episodeCode(item);
        if (shape === 'landscape' && item.SeriesName) {
          return {
            title: item.SeriesName,
            subtitle: [code, name].filter(Boolean).join(' · '),
          };
        }
        return { title: name, subtitle: [item.SeriesName, code].filter(Boolean).join(' · ') };
      }
      if (item.Type === 'MusicAlbum') {
        const artist =
          item.AlbumArtist || (item.AlbumArtists || []).map((a) => a.Name).join(', ') || '';
        return { title: name, subtitle: [artist, item.ProductionYear].filter(Boolean).join(' · ') };
      }
      if (item.Type === 'MusicArtist') return { title: name, subtitle: '' };
      return { title: name, subtitle: this.yearText(item) };
    },

    /** The item type shown under a title, translated when there is a name for it. */
    typeLabel(type) {
      const key = `sidebar.type.${type}`;
      const label = t(key);
      return label === key ? type : label;
    },

    /**
     * Which of Watched ('played') and Favorite ('favorite') a card offers.
     * Watching a whole series or album at once is ambiguous, so only what
     * plays by itself gets Watched. A whole library gets neither.
     */
    userDataKinds(item) {
      if (LIBRARY_TYPES.includes(item.Type)) return [];
      return ['Movie', 'Episode', 'Video'].includes(item.Type)
        ? ['played', 'favorite']
        : ['favorite'];
    },

    userDataValue(item, kind) {
      const field = kind === 'played' ? 'Played' : 'IsFavorite';
      return Boolean(item.UserData && item.UserData[field]);
    },

    userDataTitle(kind, on) {
      if (kind === 'played') {
        return t(on ? 'sidebar.action.markUnwatched' : 'sidebar.action.markWatched');
      }
      return t(on ? 'sidebar.action.removeFavorite' : 'sidebar.action.addFavorite');
    },

    /**
     * The ✓ and ♥ toggles of a card, pressed when set. None without user
     * data (search hints carry none).
     */
    userDataTogglesHtml(item, kinds) {
      if (!item.UserData) return '';
      return kinds
        .map((kind) => {
          const on = this.userDataValue(item, kind);
          const label = this.escapeHtml(this.userDataTitle(kind, on));
          return `<button class="icon-button media-toggle-btn" data-toggle="${kind}" aria-pressed="${on}" title="${label}" aria-label="${label}">${icon(kind === 'played' ? 'check' : 'heart')}</button>`;
        })
        .join('');
    },

    bindUserDataToggles(itemEl, item) {
      itemEl.querySelectorAll('.media-toggle-btn').forEach((button) => {
        button.addEventListener('click', (e) => {
          // The card itself plays or opens the item on a click.
          e.stopPropagation();
          this.toggleUserData(item, button.dataset.toggle, button);
        });
      });
    },

    /**
     * Flip an item's Watched or Favorite state on the server, then show the
     * server's answer and tell the plugin, whose menu shows it for the
     * playing item.
     */
    async toggleUserData(item, kind, button) {
      const server = this.currentServer;
      if (!server || !this.currentUser || button.disabled) return;
      const field = kind === 'played' ? 'Played' : 'IsFavorite';
      const path = kind === 'played' ? 'UserPlayedItems' : 'UserFavoriteItems';
      // The button, not the card's copy of the item: another card of the
      // same item, or the plugin's menu, may have changed it since.
      const wanted = button.getAttribute('aria-pressed') !== 'true';
      const url = `${server.url}/${path}/${encodeURIComponent(item.Id)}?userId=${encodeURIComponent(this.currentUser.Id)}`;
      const options = {
        headers: { Authorization: this.buildAuthorizationHeader(server.accessToken) },
      };

      button.disabled = true;
      try {
        const client = this.getHttpClient();
        const response = wanted
          ? await client.post(url, options)
          : await client.delete(url, options);
        if (!response || response.status >= 400) {
          throw new Error(`status ${response ? response.status : 'none'}`);
        }
        const data = response.data;
        const confirmed =
          data && typeof data === 'object' && typeof data[field] === 'boolean'
            ? data[field]
            : wanted;
        item.UserData = { ...item.UserData, [field]: confirmed };
        this.renderUserDataToggle(button, kind, confirmed);
        this.showUserData(item.Id, { [kind]: confirmed });
        if (typeof iina !== 'undefined' && iina.postMessage) {
          iina.postMessage('user-data-changed', {
            itemId: item.Id,
            serverUrl: server.url,
            // The plugin's menu only follows a change in its own account.
            accessToken: server.accessToken,
            [kind]: confirmed,
          });
        }
      } catch (error) {
        debugLog(`Could not change ${kind} of ${item.Id}: ${error.message}`);
        this.flashUserDataFailure(button, kind);
      } finally {
        button.disabled = false;
      }
    },

    /**
     * A failed toggle flashes red for a moment, its tooltip saying why, then
     * shows its unchanged state again.
     */
    flashUserDataFailure(button, kind) {
      button.classList.add('failed');
      button.title = t('sidebar.error.userDataFailed');
      // A failure again within the flash restarts it, not cut short by the first.
      clearTimeout(button.failureTimer);
      button.failureTimer = setTimeout(() => {
        button.failureTimer = null;
        button.classList.remove('failed');
        this.renderUserDataToggle(button, kind, button.getAttribute('aria-pressed') === 'true');
      }, USER_DATA_FAILURE_MS);
    },

    renderUserDataToggle(button, kind, on) {
      button.setAttribute('aria-pressed', String(on));
      // The card's ✓ badge follows (a class, not :has(), for older WebKit).
      const card =
        kind === 'played' && typeof button.closest === 'function' ? button.closest('.card') : null;
      if (card) card.classList.toggle('is-played', on);
      button.title = this.userDataTitle(kind, on);
      button.setAttribute('aria-label', button.title);
    },

    /**
     * Show a new Watched or Favorite state on every card of the item: it can
     * be listed more than once (Continue Watching and Recently Added).
     * `changes` holds `played` and/or `favorite`.
     */
    showUserData(itemId, changes) {
      // Jellyfin writes ids as 32 lowercase hex digits; the plugin may have one
      // with dashes or in upper case from a URL.
      const ids = new Set([String(itemId), String(itemId).replace(/-/g, '').toLowerCase()]);
      for (const id of ids) {
        const quotedId = id.replace(/["\\]/g, '\\$&');
        document.querySelectorAll(`[data-item-id="${quotedId}"]`).forEach((card) => {
          card.querySelectorAll('.media-toggle-btn').forEach((button) => {
            const value = changes[button.dataset.toggle];
            if (typeof value === 'boolean') {
              this.renderUserDataToggle(button, button.dataset.toggle, value);
            }
          });
        });
      }
    },

    /**
     * Watched or Favorite changed in the plugin (its menu, or the mark at
     * 95%). The cards follow when the browser is signed in to the same
     * account on the same server.
     */
    handleUserDataChanged(data) {
      const server = this.currentServer;
      if (!data || !data.itemId || !server || data.accessToken !== server.accessToken) return;
      // As the plugin compares servers: scheme, query, case and trailing
      // slashes do not make another server.
      const base = (url) =>
        String(url || '')
          .replace(/[?#].*$/, '')
          .replace(/^https?:\/\//i, '')
          .replace(/\/+$/, '')
          .toLowerCase();
      if (base(data.serverUrl) !== base(server.url)) return;
      this.showUserData(data.itemId, { played: data.played, favorite: data.favorite });
    },

    formatRuntime(ticks) {
      if (!ticks) return '';
      const totalMinutes = Math.floor(ticks / 600000000);
      // Anything under a minute (a short track, an intro) would read "0m".
      if (totalMinutes === 0) return `${Math.max(1, Math.floor(ticks / 10000000))}s`;
      const hours = Math.floor(totalMinutes / 60);
      const minutes = totalMinutes % 60;
      if (hours > 0) return `${hours}h ${minutes}m`;
      return `${minutes}m`;
    },

    /** A song's length the way music apps show it: 3:42, 1:02:05. */
    formatTrackTime(ticks) {
      if (!ticks) return '';
      const total = Math.round(ticks / 10000000);
      const pad = (value) => String(value).padStart(2, '0');
      const hours = Math.floor(total / 3600);
      const minutes = Math.floor((total % 3600) / 60);
      const seconds = total % 60;
      return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
    },

    /**
     * A card in a row or a grid. Its art is one big button for the card's
     * main action; the small tools (Watched, Favorite, Open in Jellyfin)
     * sit on top of it. shape is the container's: 'poster', 'landscape' or
     * 'square'. A wide card of a video plays from its art, and its name opens
     * the page. Any other card opens the item's page or folder; a song, which
     * has no page, plays.
     */
    createMediaItemElement(item, shape = 'poster') {
      const itemEl = document.createElement('div');
      itemEl.className = `media-item card card-${shape}`;
      if (this.userDataValue(item, 'played')) itemEl.classList.add('is-played');
      if (shape === 'square' && item.Type === 'MusicArtist') itemEl.classList.add('card-round');
      // A folder has no page to hold its tools, so its card always offers them.
      if (opensAsFolder(item)) itemEl.classList.add('card-folder');
      itemEl.dataset.itemId = item.Id;
      itemEl.dataset.itemType = item.Type;

      const { title, subtitle } = this.cardText(item, shape);
      const playable = PLAYABLE_TYPES.includes(item.Type);
      const playsFromArt = shape === 'landscape' && playable && item.Type !== 'Audio';
      const imageUrl = this.getCardImageUrl(item, shape);
      const percent = item.UserData && item.UserData.PlayedPercentage;
      const left = playsFromArt ? this.timeLeft(item) : '';
      const unplayed = item.UserData && item.UserData.UnplayedItemCount;
      const resumable = Boolean(item.UserData && item.UserData.PlaybackPositionTicks > 0);
      const verb = t(resumable ? 'sidebar.action.resume' : 'sidebar.action.play');
      // A wide card plays at once, so its name says what will play.
      const mainLabel = playsFromArt
        ? `${verb}: ${[title, subtitle].filter(Boolean).join(', ')}`
        : item.Type === 'Audio'
          ? `${t('sidebar.action.play')}: ${title}`
          : [title, subtitle].filter(Boolean).join(', ');
      const esc = (value) => this.escapeHtml(value);

      const imageHtml = imageUrl
        ? `<img class="card-img" src="${esc(imageUrl)}" loading="lazy" alt="" onerror="this.parentElement.classList.add('no-art'); this.remove();" />`
        : '';
      // A rewatch keeps the item's Watched mark: where it was left counts
      // more, so it shows the bar and not the tick.
      const progressHtml =
        percent > 0 && (resumable || !(item.UserData && item.UserData.Played))
          ? `<div class="card-progress"><span style="width: ${Math.min(100, Math.max(2, percent))}%"></span></div>`
          : '';
      const badgeHtml =
        item.Type === 'Series' && unplayed > 0
          ? `<span class="card-badge">${esc(unplayed)}</span>`
          : this.userDataKinds(item).includes('played') && !resumable
            ? `<span class="card-badge card-badge-played">${icon('check')}</span>`
            : '';
      // On a wide card the art plays and the name opens the page: an
      // episode's series, or the movie's own.
      const titleHtml = playsFromArt
        ? `<button class="media-title card-link media-action-btn" data-action="page" title="${esc(title)}" aria-label="${esc(t('sidebar.action.details'))}: ${esc(title)}">${esc(title)}</button>`
        : `<div class="media-title" title="${esc(title)}">${esc(title)}</div>`;

      itemEl.innerHTML = `
        <div class="card-art${imageUrl ? '' : ' no-art'}">
          ${imageHtml}
          <div class="card-fallback" aria-hidden="true">${opensAsFolder(item) ? icon('folder') : esc(title)}</div>
          <button class="card-main media-action-btn" data-action="select" aria-label="${esc(mainLabel)}"></button>
          ${playable && !playsFromArt ? `<button class="card-play media-action-btn" data-action="play" aria-label="${esc(t('sidebar.action.play'))}: ${esc(title)}">${icon('play')}</button>` : ''}
          ${playsFromArt ? `<span class="card-play-hint" aria-hidden="true">${icon('play')}</span>` : ''}
          ${badgeHtml}
          ${progressHtml}
          <div class="card-tools">
            ${this.userDataTogglesHtml(item, this.userDataKinds(item))}
            <button class="icon-button card-tool media-action-btn" data-action="open-jellyfin" title="${esc(t('sidebar.action.openInJellyfin'))}" aria-label="${esc(t('sidebar.action.openInJellyfin'))}">${icon('external')}</button>
          </div>
        </div>
        <div class="card-text">
          ${titleHtml}
          ${subtitle ? `<div class="media-subtitle">${esc(subtitle)}</div>` : ''}
          ${left ? `<div class="media-meta">${esc(left)}</div>` : ''}
        </div>
      `;
      this.bindUserDataToggles(itemEl, item);

      const main = () => (playsFromArt ? this.playMedia(item) : this.selectMediaItem(item));
      itemEl.querySelectorAll('.media-action-btn').forEach((button) => {
        button.addEventListener('click', (e) => {
          e.stopPropagation();
          const action = button.dataset.action;
          if (action === 'select') main();
          else if (action === 'play') this.playMedia(item);
          else if (action === 'page') this.openItemPage(item);
          else if (action === 'open-jellyfin') this.openInJellyfin(item);
        });
      });

      // The text under the art: on a wide card it opens the page like the
      // name does, elsewhere it does the same as the art.
      itemEl.addEventListener('click', playsFromArt ? () => this.openItemPage(item) : main);

      return itemEl;
    },

    /** The page an item belongs to: an episode's series, or the item's own. */
    openItemPage(item) {
      if (item.Type === 'Episode' && item.SeriesId) {
        this.openDetail({ Id: item.SeriesId, Type: 'Series', Name: item.SeriesName });
      } else {
        this.openDetail(item);
      }
    },

    /** A search result: one row with a small picture, its kind and year. */
    createSearchItemElement(hint) {
      const itemEl = document.createElement('div');
      itemEl.className = 'media-item list-row';
      itemEl.dataset.itemId = hint.ItemId;
      itemEl.dataset.itemType = hint.Type;

      const title = hint.Name || t('sidebar.item.unknownTitle');
      const detail = [this.typeLabel(hint.Type), hint.ProductionYear, hint.AlbumArtist]
        .filter(Boolean)
        .join(' · ');
      const esc = (value) => this.escapeHtml(value);

      let thumbUrl = null;
      if (this.currentServer) {
        const base = this.currentServer.url;
        if (hint.PrimaryImageTag) {
          thumbUrl = `${base}/Items/${hint.ItemId}/Images/Primary?maxWidth=160&quality=90`;
        } else if (hint.ThumbImageTag && hint.ThumbImageItemId) {
          thumbUrl = `${base}/Items/${hint.ThumbImageItemId}/Images/Thumb?maxWidth=240&quality=90`;
        } else if (hint.BackdropImageTag && hint.BackdropImageItemId) {
          thumbUrl = `${base}/Items/${hint.BackdropImageItemId}/Images/Backdrop?maxWidth=240&quality=90`;
        }
      }
      const shape = ['MusicAlbum', 'Audio', 'MusicArtist'].includes(hint.Type)
        ? 'square'
        : 'poster';

      itemEl.innerHTML = `
        <div class="row-thumb row-thumb-${shape}${thumbUrl ? '' : ' no-art'}">
          ${thumbUrl ? `<img src="${esc(thumbUrl)}" loading="lazy" alt="" onerror="this.parentElement.classList.add('no-art'); this.remove();" />` : ''}
        </div>
        <div class="row-text">
          <div class="media-title">${esc(title)}</div>
          ${detail ? `<div class="media-subtitle">${esc(detail)}</div>` : ''}
        </div>
        <button class="row-main search-action-btn" data-action="select" aria-label="${esc(title)}"></button>
        <div class="row-tools">
          <button class="icon-button card-tool search-action-btn" data-action="open-jellyfin" title="${esc(t('sidebar.action.openInJellyfin'))}" aria-label="${esc(t('sidebar.action.openInJellyfin'))}">${icon('external')}</button>
        </div>
      `;

      itemEl.querySelectorAll('.search-action-btn').forEach((button) => {
        button.addEventListener('click', (e) => {
          e.stopPropagation();
          if (button.dataset.action === 'select') {
            this.selectSearchItem(hint);
          } else if (button.dataset.action === 'open-jellyfin') {
            this.openInJellyfin({
              Id: hint.ItemId,
              Type: hint.Type,
              Name: hint.Name,
              ProductionYear: hint.ProductionYear,
            });
          }
        });
      });

      itemEl.addEventListener('click', () => {
        this.selectSearchItem(hint);
      });

      return itemEl;
    },

    /**
     * Choose an item: a library or folder opens in the Libraries tab; a
     * movie, series, album or artist opens its page; anything else plays.
     */
    selectMediaItem(item) {
      debugLog('selectMediaItem called', {
        id: item?.Id,
        type: item?.Type,
        name: item?.Name,
      });
      // A search result still being looked up must not replace this choice.
      this.nextRequestId('searchItem');

      if (opensAsFolder(item)) {
        this.openFolder(item);
      } else if ([...PAGE_TYPES, 'Movie', 'Video'].includes(item.Type)) {
        this.openDetail(item);
      } else {
        this.playMedia(item);
      }
    },

    async selectSearchItem(hint) {
      // A result chosen before signing out or switching server must not
      // start playing once its slow reply arrives.
      const requestId = this.nextRequestId('searchItem');

      try {
        const params = new URLSearchParams({
          userId: this.currentUser.Id,
        });

        const response = await this.getHttpClient().get(
          `${this.currentServer.url}/Items/${hint.ItemId}?${params.toString()}`,
          {
            headers: {
              Authorization: this.buildAuthorizationHeader(this.currentServer.accessToken),
            },
          }
        );

        if (!this.isLatestRequest('searchItem', requestId)) return;

        if (response.data) {
          this.selectMediaItem(response.data);
        }
      } catch (error) {
        if (!this.isLatestRequest('searchItem', requestId)) return;
        // The webview has no core API — iina here only exposes postMessage and
        // onMessage — so report failures in the UI, not through an OSD.
        debugLog('Error getting item details:', error);
        const searchResults = document.getElementById('searchResults');
        if (searchResults) {
          searchResults.innerHTML = state('error', 'sidebar.search.openFailed');
        }
      }
    },

    /**
     * The episodes of a series page. Its seasons and its Next Up are asked
     * together: the page opens on the season of the episode to watch next,
     * which the page's main button plays. A series with no Next Up opens on
     * its first numbered season and has no main button.
     */
    async showEpisodeSelection(series) {
      const episodeList = document.getElementById('episodeList');
      const seasonSelect = document.getElementById('seasonSelect');
      document.getElementById('episodeSection').style.display = 'block';
      episodeList.innerHTML = state('loading', 'sidebar.episodes.loading');
      this.selectedEpisode = null;
      this.selectedSeason = null;
      this.renderEpisodeTarget();
      // A slower response for a series viewed before this one must not fill
      // the season list, and its episodes must not land under this series.
      const requestId = this.nextRequestId('seasons');
      this.nextRequestId('episodes');
      seasonSelect.innerHTML = placeholderOption('sidebar.episodes.loadingSeasons');
      seasonSelect.disabled = true;

      try {
        const params = new URLSearchParams({ userId: this.currentUser.Id });
        const seasonsRequest = this.getHttpClient().get(
          `${this.currentServer.url}/Shows/${series.Id}/Seasons?${params.toString()}`,
          {
            headers: {
              Authorization: this.buildAuthorizationHeader(this.currentServer.accessToken),
            },
          }
        );
        // Never rejects: without it the page only lacks its main button.
        const [response, nextUp] = await Promise.all([
          seasonsRequest,
          this.fetchNextUpEpisode(series.Id),
        ]);

        if (!this.isLatestRequest('seasons', requestId)) return;

        // Jellyfin can send null for an unnumbered season. It is listed by
        // name rather than as "Season null", and not hidden, or its episodes
        // could not be reached at all.
        const label = (season) =>
          hasNumber(season.IndexNumber)
            ? t('sidebar.episodes.season', { number: season.IndexNumber })
            : season.Name;
        const seasons = ((response.data && response.data.Items) || []).filter(label);

        if (seasons.length === 0) {
          seasonSelect.innerHTML = placeholderOption('sidebar.episodes.noSeasons');
          episodeList.innerHTML = state('empty-state', 'sidebar.episodes.none');
          return;
        }

        seasonSelect.innerHTML = '';
        seasons.forEach((season) => {
          const option = document.createElement('option');
          option.value = season.Id;
          option.textContent = label(season);
          seasonSelect.appendChild(option);
        });
        seasonSelect.disabled = false;

        this.selectedEpisode = nextUp || null;
        this.renderEpisodeTarget();

        const target = nextUp && seasons.find((season) => season.Id === nextUp.SeasonId);
        const opening = target || seasons.find((season) => season.IndexNumber >= 1) || seasons[0];
        seasonSelect.value = opening.Id;
        await this.loadEpisodes(opening.Id);
      } catch (error) {
        if (!this.isLatestRequest('seasons', requestId)) return;
        debugLog('Error loading seasons:', error);
        seasonSelect.innerHTML = placeholderOption('sidebar.episodes.noSeasons');
        episodeList.innerHTML = state('error', 'sidebar.episodes.seasonsFailed');
      }
    },

    /**
     * The episode Jellyfin's Next Up offers for one series, or null when it
     * has none. A failed request gives undefined, so a quiet refresh can keep
     * what it showed.
     */
    async fetchNextUpEpisode(seriesId) {
      try {
        const params = new URLSearchParams({
          UserId: this.currentUser.Id,
          SeriesId: seriesId,
          Limit: 1,
          Fields: 'UserData,RunTimeTicks,MediaSources,LocationType',
        });
        const response = await this.getHttpClient().get(
          `${this.currentServer.url}/Shows/NextUp?${params.toString()}`,
          {
            headers: {
              Authorization: this.buildAuthorizationHeader(this.currentServer.accessToken),
            },
          }
        );
        const items = response && response.data && response.data.Items;
        return (Array.isArray(items) && items[0]) || null;
      } catch (error) {
        debugLog('Error loading the next episode of the series:', error);
        return undefined;
      }
    },

    /**
     * Show the episode to watch next: the series page's main button names it
     * ("Play S2:E4", "Resume S2:E4") and its row is marked Up Next. Hidden
     * when there is none.
     */
    renderEpisodeTarget() {
      const episode = this.selectedEpisode;
      document.querySelectorAll('.episode-item').forEach((row) => {
        row.classList.toggle('selected', Boolean(episode) && row.dataset.episodeId === episode.Id);
      });
      const button = document.getElementById('playEpisodeBtn');
      if (!button) return;
      button.style.display = episode ? '' : 'none';
      if (!episode) return;
      const target = this.episodeCode(episode) || episode.Name || '';
      const resume = episode.UserData && episode.UserData.PlaybackPositionTicks > 0;
      const text = t(resume ? 'sidebar.action.resumeTarget' : 'sidebar.action.playTarget', {
        target,
      });
      const labelEl = button.querySelector('.label');
      if (labelEl) labelEl.textContent = text;
      else button.textContent = text;
      button.title = this.mediaTitle(episode);
    },

    clearEpisodeSelection() {
      this.selectedEpisode = null;
      this.renderEpisodeTarget();
    },

    /**
     * Quietly reload what the browser shows, after it was out of view: on a
     * series page its episode to watch next and the open season's episodes,
     * or else the Home tab's Continue Watching and Next Up rows, or the
     * Movies, Series or Music list.
     */
    async refreshVisibleContent() {
      if (!this.currentServer || !this.currentUser) return;

      const episodeSection = document.getElementById('episodeSection');
      if (episodeSection && episodeSection.style.display === 'block') {
        const seasonId = document.getElementById('seasonSelect').value;
        const series = this.selectedItem;
        if (!seasonId || !series) return;
        debugLog('Refreshing the series page after the browser was shown again');
        const nextUp = await this.fetchNextUpEpisode(series.Id);
        if (this.selectedItem !== series) return;
        if (nextUp !== undefined) {
          this.selectedEpisode = nextUp;
          this.renderEpisodeTarget();
        }
        // Another season picked meanwhile has loaded its own episodes.
        if (document.getElementById('seasonSelect').value !== seasonId) return;
        await this.loadEpisodes(seasonId, { silent: true });
        return;
      }

      if (this.isDetailOpen && this.isDetailOpen()) return;
      const activeTab = document.querySelector('.tab-button.active');
      if (!activeTab) return;
      const tab = activeTab.dataset.tab;
      // Watching changes a library list's ticks and progress, and what the
      // Unwatched filter lets through.
      if (LIBRARY_LOADERS[tab]) {
        if (!document.querySelector(`#${tab}List .media-item`)) return;
        debugLog(`Refreshing the ${tab} tab after the browser was shown again`);
        await this[LIBRARY_LOADERS[tab]](0, null, { silent: true });
        return;
      }
      if (tab !== 'home') return;
      debugLog('Refreshing the Home tab after the browser was shown again');
      await Promise.all([
        this.loadContinueWatching({ silent: true }),
        this.loadNextUp({ silent: true }),
      ]);
    },

    /**
     * List a season's episodes; a click on one plays it. `silent` reloads
     * the list in place: no loading state, and a failure keeps the episodes
     * already shown.
     */
    async loadEpisodes(seasonId, { silent = false } = {}) {
      const episodeList = document.getElementById('episodeList');
      if (!seasonId) {
        episodeList.innerHTML = state('loading', 'sidebar.episodes.selectSeason');
        return;
      }

      if (silent && this.isLoadPending('episodes')) return;

      if (!silent) episodeList.innerHTML = state('loading', 'sidebar.episodes.loading');
      const requestId = this.startLoad('episodes');
      const series = this.selectedItem;

      try {
        const params = new URLSearchParams({
          userId: this.currentUser.Id,
          seasonId: seasonId,
          fields:
            'MediaSources,Path,LocationType,IsFolder,CanDownload,UserData,BasicSyncInfo,RunTimeTicks,ImageTags,Overview,PremiereDate',
        });

        const response = await this.getHttpClient().get(
          `${this.currentServer.url}/Shows/${series.Id}/Episodes?${params.toString()}`,
          {
            headers: {
              Authorization: this.buildAuthorizationHeader(this.currentServer.accessToken),
            },
          }
        );

        if (!this.isLatestRequest('episodes', requestId)) return;
        if (silent && !(await this.mayRenderQuietly('episodes', requestId))) return;

        const episodes = (response.data && response.data.Items) || [];
        if (episodes.length === 0) {
          episodeList.innerHTML = state('empty-state', 'sidebar.episodes.none');
          return;
        }

        episodeList.innerHTML = '';
        episodes.forEach((episode) => {
          episodeList.appendChild(this.createEpisodeElement(episode, series));
          // The target cannot be played after all (only metadata is left).
          if (
            this.selectedEpisode &&
            this.selectedEpisode.Id === episode.Id &&
            !this.isEpisodeAvailable(episode)
          ) {
            this.selectedEpisode = null;
          }
        });
        this.renderEpisodeTarget();
      } catch (error) {
        debugLog('Error loading episodes:', error);
        if (!this.isLatestRequest('episodes', requestId) || silent) return;
        episodeList.innerHTML = state('error', 'sidebar.episodes.failed');
      } finally {
        this.settleLoad('episodes', requestId);
      }
    },

    /** One episode row: still, number and title, length, a short overview. */
    createEpisodeElement(episode, series) {
      const episodeEl = document.createElement('div');
      const isAvailable = this.isEpisodeAvailable(episode);
      const esc = (value) => this.escapeHtml(value);

      episodeEl.className = `episode-item${isAvailable ? '' : ' unavailable'}`;
      episodeEl.dataset.episodeId = episode.Id;
      // Lets a Watched or Favorite change elsewhere find this row too.
      episodeEl.dataset.itemId = episode.Id;
      episodeEl.dataset.available = isAvailable.toString();

      const number = episode.IndexNumber ?? '';
      const title =
        episode.Name || t('sidebar.episodes.episode', { number: episode.IndexNumber ?? '?' });
      const meta = [
        this.formatRuntime(episode.RunTimeTicks),
        this.timeLeft(episode),
        isAvailable ? '' : t('sidebar.episodes.unavailableShort'),
      ].filter(Boolean);
      const percent = episode.UserData && episode.UserData.PlayedPercentage;

      let thumbUrl = null;
      if (this.currentServer) {
        const base = this.currentServer.url;
        if (episode.ImageTags && episode.ImageTags.Primary) {
          thumbUrl = `${base}/Items/${episode.Id}/Images/Primary?maxWidth=400&quality=90`;
        } else if (series && series.Id) {
          thumbUrl = `${base}/Items/${series.Id}/Images/Thumb?maxWidth=400&quality=90`;
        }
      }

      episodeEl.innerHTML = `
        <div class="ep-thumb${thumbUrl ? '' : ' no-art'}">
          ${thumbUrl ? `<img class="ep-img" src="${esc(thumbUrl)}" loading="lazy" alt="" onerror="this.parentElement.classList.add('no-art'); this.remove();" />` : ''}
          ${isAvailable ? `<span class="ep-play" aria-hidden="true">${icon('play')}</span>` : ''}
          ${percent > 0 && (episode.UserData.PlaybackPositionTicks > 0 || !episode.UserData.Played) ? `<div class="card-progress"><span style="width: ${Math.min(100, Math.max(2, percent))}%"></span></div>` : ''}
        </div>
        <div class="ep-body">
          <div class="ep-head">
            <span class="ep-title">${number !== '' ? `<span class="ep-number">${esc(number)}</span>` : ''}${esc(title)}</span>
            <span class="ep-pill">${esc(t('sidebar.home.upNext'))}</span>
          </div>
          ${meta.length ? `<div class="ep-meta">${esc(meta.join(' · '))}</div>` : ''}
          ${episode.Overview ? `<p class="ep-overview">${esc(episode.Overview)}</p>` : ''}
        </div>
        ${isAvailable ? `<button class="ep-main" aria-label="${esc(t('sidebar.action.play'))}: ${esc(title)}"></button>` : ''}
        <div class="ep-toggles">
          ${this.userDataTogglesHtml(episode, ['played', 'favorite'])}
          <button class="icon-button card-tool ep-open" title="${esc(t('sidebar.action.openInJellyfin'))}" aria-label="${esc(t('sidebar.action.openInJellyfin'))}">${icon('external')}</button>
        </div>
      `;
      // A virtual episode can be marked too, as in Jellyfin itself.
      this.bindUserDataToggles(episodeEl, episode);
      episodeEl.querySelector('.ep-open').addEventListener('click', (e) => {
        e.stopPropagation();
        this.openInJellyfin(episode);
      });

      if (isAvailable) {
        episodeEl.addEventListener('click', () => this.playMedia(episode));
      } else {
        episodeEl.title = t('sidebar.episodes.unavailable');
      }
      return episodeEl;
    },

    playSelectedEpisode() {
      if (this.selectedEpisode) {
        this.playMedia(this.selectedEpisode);
      }
    },

    openSelectedEpisodeInJellyfin() {
      if (this.selectedEpisode) {
        this.openInJellyfin(this.selectedEpisode);
      } else {
        debugLog('No episode selected');
      }
    },

    /**
     * Empty the series page's episode part. returnToMain also closes the
     * page and shows the lists again.
     */
    hideEpisodeSelection(returnToMain = true) {
      document.getElementById('episodeSection').style.display = 'none';
      this.selectedEpisode = null;
      this.selectedSeason = null;
      // Seasons, Next Up or episodes still in flight belong to the series
      // left behind and must not fill (or select in) the hidden section.
      this.nextRequestId('seasons');
      this.nextRequestId('episodes');
      document.getElementById('episodeList').innerHTML = '';
      document.getElementById('seasonSelect').innerHTML = '';
      if (returnToMain && this.isDetailOpen && this.isDetailOpen()) this.closeDetail();
    },

    /**
     * The item's details page in Jellyfin's web client. 10.9 moved its routes
     * from "#!/" to "#/" and only redirects the old form as deprecated, while
     * 10.8 and older only know "#!/". The serverId tells the web client which
     * of its servers the item is on.
     *
     * The details page of a library or a plain folder lists nothing, so those
     * open as a list, a route that lost its ".html" in 10.11.
     */
    buildJellyfinWebUrl(item) {
      const server = this.currentServer;
      const [major, minor] = String(server.version || '')
        .split('.')
        .map(Number);
      const modern = major > 10 || (major === 10 && minor >= 9);
      const asList = opensAsFolder(item) && !WEB_DETAILS_FOLDERS.includes(item.Type);
      const listRoute = major > 10 || (major === 10 && minor >= 11) ? 'list' : 'list.html';
      const route = asList ? listRoute : 'details';
      const params = [`${asList ? 'parentId' : 'id'}=${encodeURIComponent(item.Id)}`];
      if (server.jellyfinServerId) {
        params.push(`serverId=${encodeURIComponent(server.jellyfinServerId)}`);
      }
      return `${server.url}/web/index.html#${modern ? '' : '!'}/${route}?${params.join('&')}`;
    },

    openInJellyfin(item) {
      if (!this.currentServer || !item) {
        debugLog('Cannot open in Jellyfin: missing server or item');
        debugLog('Debug info:', {
          hasServer: !!this.currentServer,
          hasItem: !!item,
          serverUrl: this.currentServer?.url,
          itemId: item?.Id,
          itemType: item?.Type,
        });
        return;
      }

      try {
        debugLog(`Opening item in Jellyfin: ${item.Name} (${item.Type})`);
        debugLog('Item details:', item);
        debugLog('Server details:', this.currentServer);

        const jellyfinUrl = this.buildJellyfinWebUrl(item);

        debugLog(`Constructed Jellyfin URL: ${jellyfinUrl}`);
        debugLog('Using IINA postMessage API to open URL in default browser');

        const messageData = {
          url: jellyfinUrl,
          title: `${item.Name} - Jellyfin`,
        };

        debugLog('Sending message', {
          url: messageData.url,
          title: messageData.title,
        });
        iina.postMessage('open-external-url', messageData);

        debugLog('Successfully sent open-external-url message to IINA');
      } catch (error) {
        // No core API in the webview; the plugin shows the OSD for this action
        debugLog(`Failed to open Jellyfin page: ${error.message}`);
      }
    },

    isEpisodeAvailable(episode) {
      try {
        if (episode.LocationType && episode.LocationType === 'Virtual') {
          debugLog(`Episode ${episode.Name} marked as Virtual (unavailable)`);
          return false;
        }

        if (!episode.MediaSources || episode.MediaSources.length === 0) {
          debugLog(`Episode ${episode.Name} has no MediaSources`);
          return false;
        }

        // Filesystem paths are deliberately not checked: Jellyfin withholds
        // Path from non-admin accounts, and an episode that is playable by
        // streaming does not need one. LocationType and MediaSources already
        // say whether the file exists on the server, which is the same test
        // the autoplay manager uses.

        if (episode.IsFolder === true) {
          debugLog(`Episode ${episode.Name} marked as folder`);
          return false;
        }

        debugLog(`Episode ${episode.Name} appears to be available`);
        return true;
      } catch (error) {
        debugLog(`Error checking episode availability for ${episode.Name}: ${error.message}`);
        return false;
      }
    },

    /**
     * One page of the Music tab in its current view (albums, artists or
     * songs). Page 1 replaces the list; later pages come from "Load more".
     * `silent` reloads the list in place, as loadLibraryPage does.
     */
    async loadMusic(startIndex = 0, button = null, { silent = false } = {}) {
      if (!this.currentServer || !this.currentUser) return;

      if (silent && this.isLoadPending('music')) return;

      const container = document.getElementById('musicList');
      if (!button && !silent) container.innerHTML = state('loading', 'sidebar.music.loading');
      const requestId = this.pageRequestId('music', button, { silent });

      try {
        const viewMode = document.getElementById('musicViewSelect').value;
        document.querySelectorAll('#musicViewSwitch .view-switch-btn').forEach((segment) => {
          segment.setAttribute('aria-pressed', String(segment.dataset.view === viewMode));
        });
        const sortValue = document.getElementById('musicSortSelect').value.split(',');
        const genreValue = document.getElementById('musicGenreSelect').value;

        const views = {
          artists: {
            path: 'Artists',
            viewType: 'artist',
            empty: 'sidebar.music.noArtists',
            params: { Fields: 'Overview,UserData,ImageTags,BackdropImageTags' },
          },
          songs: {
            path: 'Items',
            viewType: 'song',
            empty: 'sidebar.music.noSongs',
            params: {
              IncludeItemTypes: 'Audio',
              Recursive: true,
              Fields:
                'Overview,UserData,RunTimeTicks,ProductionYear,ImageTags,AlbumArtist,Album,AlbumId',
            },
          },
          albums: {
            path: 'Items',
            viewType: 'album',
            empty: 'sidebar.music.noAlbums',
            params: {
              IncludeItemTypes: 'MusicAlbum',
              Recursive: true,
              Fields:
                'Overview,UserData,RunTimeTicks,ProductionYear,ImageTags,BackdropImageTags,AlbumArtist,ChildCount',
            },
          },
        };
        const view = views[viewMode] || views.albums;

        const params = new URLSearchParams({
          userId: this.currentUser.Id,
          ...view.params,
          SortBy: sortValue[0],
          SortOrder: sortValue[1],
          EnableImageTypes: 'Primary',
          StartIndex: startIndex,
          Limit: silent ? this.quietPageLimit(container) : PAGE_SIZE,
        });

        if (genreValue !== 'all') {
          params.append('Genres', genreValue);
        }

        const fullUrl = `${this.currentServer.url}/${view.path}?${params.toString()}`;

        const response = await this.getHttpClient().get(fullUrl, {
          headers: {
            Authorization: this.buildAuthorizationHeader(this.currentServer.accessToken),
          },
        });

        if (!this.isLatestRequest('music', requestId)) return;
        if (silent && !(await this.mayRenderQuietly('music', requestId))) return;
        this.settleLoad('music', requestId);

        this.renderPage(container, response, {
          startIndex,
          button,
          emptyHtml: state('empty-state', view.empty),
          render: (items, append) =>
            this.renderMusicList(items, container, view.viewType, { append }),
          loadMore: (next, nextButton) => this.loadMusic(next, nextButton),
        });
      } catch (error) {
        debugLog('Error loading music:', error);
        this.settleLoad('music', requestId);
        if (!this.isLatestRequest('music', requestId) || silent) return;
        this.pageFailed(container, button, state('error', 'sidebar.music.failed'));
      }
    },

    async loadMusicGenres() {
      if (!this.currentServer || !this.currentUser) return;
      const requestId = this.nextRequestId('musicGenres');

      try {
        const params = new URLSearchParams({
          userId: this.currentUser.Id,
          IncludeItemTypes: 'MusicAlbum,Audio',
        });

        const fullUrl = `${this.currentServer.url}/MusicGenres?${params.toString()}`;

        const response = await this.getHttpClient().get(fullUrl, {
          headers: {
            Authorization: this.buildAuthorizationHeader(this.currentServer.accessToken),
          },
        });

        if (!this.isLatestRequest('musicGenres', requestId)) return;

        if (response.data && response.data.Items) {
          const musicGenreSelect = document.getElementById('musicGenreSelect');
          let optionsHtml = `<option value="all" selected>${escapeText(t('sidebar.filter.allGenres'))}</option>`;

          response.data.Items.forEach((genre) => {
            const genreName = this.escapeHtml(genre.Name);
            optionsHtml += `<option value="${genreName}">${genreName}</option>`;
          });

          musicGenreSelect.innerHTML = optionsHtml;
        }
      } catch (error) {
        debugLog('Error loading music genres:', error);
      }
    },

    getMusicThumbnailUrl(item, maxWidth = 96) {
      if (!this.currentServer) return null;
      const base = this.currentServer.url;

      if (item.ImageTags && item.ImageTags.Primary) {
        return `${base}/Items/${item.Id}/Images/Primary?maxWidth=${maxWidth}&quality=90`;
      }
      if (item.AlbumId) {
        return `${base}/Items/${item.AlbumId}/Images/Primary?maxWidth=${maxWidth}&quality=90`;
      }
      if (item.BackdropImageTags && item.BackdropImageTags.length > 0) {
        return `${base}/Items/${item.Id}/Images/Backdrop?maxWidth=${maxWidth * 2}&quality=90`;
      }
      return null;
    },

    renderMusicList(items, container, viewType, { append = false } = {}) {
      debugLog('renderMusicList called with ' + (items?.length || 0) + ' items, view: ' + viewType);
      if (!items || items.length === 0) {
        if (!append) container.innerHTML = state('empty-state', 'sidebar.list.noItems');
        return;
      }

      if (!append) container.innerHTML = '';
      // Songs are a list; albums and artists a grid of covers.
      container.dataset.view = viewType;
      items.forEach((item) => {
        container.appendChild(this.createMusicItemElement(item, viewType));
      });
    },

    /**
     * An album or artist is a cover in the grid (an artist's round) that
     * opens its page; a song is a row that plays.
     */
    createMusicItemElement(item, viewType) {
      if (viewType !== 'song') {
        const itemEl = this.createMediaItemElement(item, 'square');
        itemEl.classList.add('music-item');
        if (viewType === 'artist') itemEl.classList.add('card-round');
        return itemEl;
      }

      const itemEl = document.createElement('div');
      // media-item, like every other list entry: it tells a list already
      // shown, which switching back to the tab or a refresh keeps in place.
      itemEl.className = 'media-item music-item list-row song-row';
      itemEl.dataset.itemId = item.Id;
      itemEl.dataset.itemType = item.Type;
      const esc = (value) => this.escapeHtml(value);

      const title = item.Name || t('sidebar.item.unknownTitle');
      const thumbUrl = this.getMusicThumbnailUrl(item, 160);
      const artist =
        item.AlbumArtist || (item.AlbumArtists || []).map((a) => a.Name).join(', ') || '';
      const detail = [artist, item.Album].filter(Boolean).join(' · ');
      const duration = this.formatTrackTime(item.RunTimeTicks);

      itemEl.innerHTML = `
        <div class="row-thumb row-thumb-square${thumbUrl ? '' : ' no-art'}">
          ${thumbUrl ? `<img src="${esc(thumbUrl)}" loading="lazy" alt="" onerror="this.parentElement.classList.add('no-art'); this.remove();" />` : ''}
          <span class="row-play" aria-hidden="true">${icon('play')}</span>
        </div>
        <div class="row-text">
          <div class="media-title">${esc(title)}</div>
          ${detail ? `<div class="media-subtitle">${esc(detail)}</div>` : ''}
        </div>
        <button class="row-main media-action-btn" data-action="select" aria-label="${esc(t('sidebar.action.play'))}: ${esc(title)}"></button>
        ${duration ? `<div class="row-duration">${esc(duration)}</div>` : ''}
        <div class="row-tools">
          ${this.userDataTogglesHtml(item, ['favorite'])}
          <button class="icon-button card-tool media-action-btn" data-action="open-jellyfin" title="${esc(t('sidebar.action.openInJellyfin'))}" aria-label="${esc(t('sidebar.action.openInJellyfin'))}">${icon('external')}</button>
        </div>
      `;
      this.bindUserDataToggles(itemEl, item);

      itemEl.querySelectorAll('.media-action-btn').forEach((button) => {
        button.addEventListener('click', (e) => {
          e.stopPropagation();
          if (button.dataset.action === 'select') this.selectMusicItem(item, viewType);
          else if (button.dataset.action === 'open-jellyfin') this.openInJellyfin(item);
        });
      });

      itemEl.addEventListener('click', () => {
        this.selectMusicItem(item, viewType);
      });

      return itemEl;
    },

    selectMusicItem(item, viewType) {
      debugLog('selectMusicItem called', {
        id: item?.Id,
        type: item?.Type,
        name: item?.Name,
        viewType,
      });

      if (viewType === 'album' || viewType === 'artist') {
        this.openDetail(item);
      } else {
        // Song - play directly
        this.playMedia(item);
      }
    },

    /** An artist page's albums, newest first, in its own grid. */
    async showArtistAlbums(artist, startIndex = 0, button = null) {
      if (!this.currentServer || !this.currentUser) return;

      document.getElementById('artistAlbumsSection').style.display = 'block';
      const container = document.getElementById('artistAlbumsList');
      if (!button) container.innerHTML = state('loading', 'sidebar.music.loadingAlbums');
      const requestId = this.pageRequestId('artistAlbums', button);

      try {
        const params = new URLSearchParams({
          userId: this.currentUser.Id,
          IncludeItemTypes: 'MusicAlbum',
          Recursive: true,
          SortBy: 'ProductionYear,SortName',
          SortOrder: 'Descending',
          AlbumArtistIds: artist.Id,
          Fields: 'Overview,UserData,RunTimeTicks,ProductionYear,ImageTags,AlbumArtist,ChildCount',
          EnableImageTypes: 'Primary',
          StartIndex: startIndex,
          Limit: PAGE_SIZE,
        });

        const fullUrl = `${this.currentServer.url}/Items?${params.toString()}`;

        const response = await this.getHttpClient().get(fullUrl, {
          headers: {
            Authorization: this.buildAuthorizationHeader(this.currentServer.accessToken),
          },
        });

        if (!this.isLatestRequest('artistAlbums', requestId)) return;
        this.settleLoad('artistAlbums', requestId);

        this.renderPage(container, response, {
          startIndex,
          button,
          emptyHtml: state('empty-state', 'sidebar.music.noArtistAlbums', { artist: artist.Name }),
          render: (items, append) => this.renderMusicList(items, container, 'album', { append }),
          loadMore: (next, nextButton) => this.showArtistAlbums(artist, next, nextButton),
        });
        if (startIndex === 0) this.restorePendingScroll();
      } catch (error) {
        debugLog('Error loading artist albums:', error);
        if (!this.isLatestRequest('artistAlbums', requestId)) return;
        this.pageFailed(container, button, state('error', 'sidebar.music.albumsFailed'));
      }
    },

    /** An album page's tracks; a click on one plays it. */
    async showAlbumTracks(album) {
      debugLog('showAlbumTracks called for album:', album.Name);

      document.getElementById('albumTracksSection').style.display = 'block';
      this.selectedAlbum = album;
      this.selectedTrack = null;
      this.albumTracks = [];

      const tracksList = document.getElementById('albumTracksList');
      tracksList.innerHTML = state('loading', 'sidebar.music.loadingTracks');
      const requestId = this.nextRequestId('albumTracks');

      try {
        const params = new URLSearchParams({
          userId: this.currentUser.Id,
          ParentId: album.Id,
          SortBy: 'ParentIndexNumber,IndexNumber,SortName',
          SortOrder: 'Ascending',
          Fields: 'RunTimeTicks,MediaSources,Path,UserData,ImageTags,AlbumArtist,Artists',
          IncludeItemTypes: 'Audio',
        });

        const fullUrl = `${this.currentServer.url}/Items?${params.toString()}`;

        const response = await this.getHttpClient().get(fullUrl, {
          headers: {
            Authorization: this.buildAuthorizationHeader(this.currentServer.accessToken),
          },
        });

        if (!this.isLatestRequest('albumTracks', requestId)) return;

        if (response.data && response.data.Items && response.data.Items.length > 0) {
          this.albumTracks = response.data.Items;
          this.renderAlbumTracks(response.data.Items, tracksList);
          // Play All waits for something to play.
          const playAll = document.getElementById('playAllTracksBtn');
          if (playAll) playAll.disabled = false;
          this.restorePendingScroll();
        } else {
          this.albumTracks = [];
          tracksList.innerHTML = state('empty-state', 'sidebar.music.noTracks');
        }
      } catch (error) {
        debugLog('Error loading album tracks:', error);
        if (!this.isLatestRequest('albumTracks', requestId)) return;
        tracksList.innerHTML = state('error', 'sidebar.music.tracksFailed');
      }
    },

    /**
     * The track list. An album on more than one disc gets a heading per
     * disc; an artist is named only when it differs from the album's.
     */
    renderAlbumTracks(tracks, container) {
      container.innerHTML = '';
      const albumArtist = this.selectedAlbum && this.selectedAlbum.AlbumArtist;
      const discs = new Set(tracks.map((track) => track.ParentIndexNumber).filter(hasNumber));
      let disc = null;

      tracks.forEach((track, index) => {
        if (
          discs.size > 1 &&
          hasNumber(track.ParentIndexNumber) &&
          track.ParentIndexNumber !== disc
        ) {
          disc = track.ParentIndexNumber;
          const heading = document.createElement('div');
          heading.className = 'disc-heading';
          heading.textContent = t('sidebar.detail.disc', { number: disc });
          container.appendChild(heading);
        }

        const trackEl = document.createElement('div');
        trackEl.className = 'track-item';
        trackEl.dataset.trackId = track.Id;
        trackEl.dataset.itemId = track.Id;

        const trackNum = track.IndexNumber || index + 1;
        const title = track.Name || t('sidebar.music.track', { number: trackNum });
        const duration = this.formatTrackTime(track.RunTimeTicks);
        const artists = track.Artists?.join(', ') || track.AlbumArtist || '';
        const showArtist = artists && artists !== albumArtist;
        const esc = (value) => this.escapeHtml(value);

        trackEl.innerHTML = `
          <span class="track-number">${esc(trackNum)}</span>
          <span class="track-play" aria-hidden="true">${icon('play')}</span>
          <div class="track-body">
            <span class="track-title">${esc(title)}</span>
            ${showArtist ? `<span class="track-artist">${esc(artists)}</span>` : ''}
          </div>
          <button class="row-main" aria-label="${esc(t('sidebar.action.play'))}: ${esc(title)}"></button>
          <span class="track-tools">${this.userDataTogglesHtml(track, ['favorite'])}</span>
          ${duration ? `<span class="track-duration">${esc(duration)}</span>` : ''}
        `;
        this.bindUserDataToggles(trackEl, track);

        trackEl.addEventListener('click', () => {
          container
            .querySelectorAll('.track-item')
            .forEach((el) => el.classList.remove('selected'));
          trackEl.classList.add('selected');
          this.selectedTrack = track;
          this.playMedia(track);
        });

        container.appendChild(trackEl);
      });
    },

    playAllAlbumTracks() {
      if (!this.albumTracks || this.albumTracks.length === 0) {
        debugLog('No album tracks to play');
        return;
      }

      const items = this.albumTracks
        .map((track) => ({
          streamUrl: this.buildStreamUrl(track),
          title: track.Name || t('sidebar.item.unknownTitle'),
        }))
        .filter((item) => item.streamUrl);

      if (items.length === 0) {
        debugLog('No playable album tracks');
        return;
      }

      debugLog('Playing all album tracks, count:', items.length);

      if (typeof iina !== 'undefined' && iina.postMessage) {
        // The plugin plays the first track and appends the rest to the playlist
        iina.postMessage('play-media-list', { items });
      } else {
        debugLog('iina.postMessage not available, playing the first track only');
        this.playMedia(this.albumTracks[0]);
      }
    },

    openAlbumInJellyfin() {
      if (this.selectedAlbum) {
        this.openInJellyfin(this.selectedAlbum);
      }
    },

    /**
     * Empty the album page's track part. returnToMain also closes the page
     * and shows the lists again.
     */
    hideAlbumTracks(returnToMain = true) {
      document.getElementById('albumTracksSection').style.display = 'none';
      this.selectedAlbum = null;
      this.selectedTrack = null;
      this.albumTracks = [];
      this.nextRequestId('albumTracks');
      document.getElementById('albumTracksList').innerHTML = '';
      if (returnToMain && this.isDetailOpen && this.isDetailOpen()) this.closeDetail();
    },

    /**
     * Build a direct-play URL. The streaming routes are what Jellyfin's own
     * clients use; /Items/{id}/Download additionally requires the account to
     * have media download permission, which browsing does not.
     * static=true asks for the original file without transcoding.
     */
    buildStreamUrl(item) {
      if (!this.currentServer || !item || !item.Id) return null;
      const route = item.Type === 'Audio' ? 'Audio' : 'Videos';
      return `${this.currentServer.url}/${route}/${item.Id}/stream?static=true&ApiKey=${encodeURIComponent(this.currentServer.accessToken)}`;
    },

    /**
     * The title the player shows, in the plugin's own format (see
     * titleFromMetadata in media-actions.js). mpv names the playlist entry
     * after the first title it sees, so an episode sent by name alone would
     * stay just "Pilot" in the playlist.
     */
    mediaTitle(item) {
      const name = item.Name || t('sidebar.item.unknownTitle');
      const isNumber = (value) => value !== undefined && value !== null;
      if (item.Type === 'Episode' && item.SeriesName) {
        let title = item.SeriesName;
        if (isNumber(item.ParentIndexNumber) && isNumber(item.IndexNumber)) {
          const pad = (value) => String(value).padStart(2, '0');
          title += ` S${pad(item.ParentIndexNumber)}E${pad(item.IndexNumber)}`;
        }
        return `${title} - ${name}`;
      }
      if (item.Type === 'Movie' && item.ProductionYear) {
        return `${name} (${item.ProductionYear})`;
      }
      return name;
    },

    async playMedia(item) {
      debugLog('playMedia called with item type:', item.Type, 'name:', item.Name, 'id:', item.Id);
      // A search result still being looked up must not play after this.
      this.nextRequestId('searchItem');
      try {
        const streamUrl = this.buildStreamUrl(item);
        if (!streamUrl) {
          debugLog('Cannot build a stream URL: missing server or item id');
          return;
        }
        debugLog('Built download URL:', streamUrl);
        debugLog('Item details:', {
          Type: item.Type,
          Name: item.Name,
          Id: item.Id,
          Path: item.Path,
          MediaSources: item.MediaSources,
        });

        if (typeof iina !== 'undefined' && iina.postMessage) {
          debugLog('Sending play-media message to main plugin');
          iina.postMessage('play-media', {
            streamUrl: streamUrl,
            title: this.mediaTitle(item),
          });
          // The page stays as it is: the plugin closes the window, and one
          // opened again starts from Home.
        } else {
          debugLog('iina.postMessage not available, opening in a new window');
          window.open(streamUrl, '_blank');
        }
      } catch (error) {
        debugLog('Error playing media:', error);
      }
    },
  };
};
