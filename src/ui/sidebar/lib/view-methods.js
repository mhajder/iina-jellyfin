/**
 * The browser's pages and chrome: the detail page of a movie, series, album
 * or artist (with Back), the account panel, the scroll buttons of the Home
 * rows and the keyboard shortcuts. Lists and requests stay in media-methods.
 */
window.createSidebarViewMethods = function createSidebarViewMethods(debugLog, t = (key) => key) {
  const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  const PLAYABLE_TYPES = ['Movie', 'Episode', 'Video', 'MusicVideo'];
  // How many genres the page names.
  const MAX_GENRES = 3;

  return {
    isDetailOpen() {
      const view = document.getElementById('detailView');
      return Boolean(view && view.style.display === 'block');
    },

    /**
     * Open an item's page. From a list, the list keeps its place for Back;
     * from another page (an artist's album), that page goes on the stack.
     */
    openDetail(item) {
      if (!item || !item.Id) return;
      if (this.isDetailOpen() && this.detailItem) {
        this.detailStack = this.detailStack || [];
        this.detailStack.push({ item: this.detailItem, scroll: window.scrollY || 0 });
      } else {
        this.detailStack = [];
        this.listScroll = window.scrollY || 0;
        // Back returns the keyboard to the card the page came from.
        this.listFocus = document.activeElement;
      }
      this.showDetail(item);
    },

    showDetail(item, { scroll = 0 } = {}) {
      this.closeAccountPanel();
      this.resetDetailSections();
      this.detailItem = item;
      this.selectedItem = item;

      document.getElementById('mainContent').style.display = 'none';
      document.getElementById('detailView').style.display = 'block';
      if (document.body) document.body.classList.add('detail-open');

      this.renderDetailHeader(item);
      this.renderDetailInfo(item);
      this.renderDetailActions(item);
      window.scrollTo({ top: scroll, behavior: 'instant' });
      // Back to a page whose lists load again: scroll there once they are in.
      this.pendingScroll = scroll > 0 ? scroll : null;
      // The card that had focus is hidden now; the page starts at Back.
      const back = document.getElementById('detailBackBtn');
      if (back && typeof back.focus === 'function') back.focus({ preventScroll: true });

      if (item.Type === 'Series') this.showEpisodeSelection(item);
      else if (item.Type === 'MusicAlbum') this.showAlbumTracks(item);
      else if (item.Type === 'MusicArtist') this.showArtistAlbums(item);

      this.loadDetailItem(item);
    },

    /**
     * The card's copy of an item lacks the overview, genres and ratings;
     * the page asks for the whole item and fills them in when it arrives.
     */
    async loadDetailItem(item) {
      if (!this.currentServer || !this.currentUser) return;
      const requestId = this.nextRequestId('detail');
      try {
        const params = new URLSearchParams({ userId: this.currentUser.Id });
        const response = await this.getHttpClient().get(
          `${this.currentServer.url}/Items/${encodeURIComponent(item.Id)}?${params.toString()}`,
          {
            headers: {
              Authorization: this.buildAuthorizationHeader(this.currentServer.accessToken),
            },
          }
        );
        if (!this.isLatestRequest('detail', requestId) || this.detailItem !== item) return;
        const full = response && response.data;
        if (!full || typeof full !== 'object' || full.Id === undefined) return;

        const merged = { ...item, ...full };
        this.detailItem = merged;
        this.selectedItem = merged;
        if (item.Type === 'MusicAlbum') this.selectedAlbum = merged;
        this.renderDetailHeader(merged);
        this.renderDetailInfo(merged);
        // Buttons are rebuilt only when nobody is using them.
        const actions = document.getElementById('detailActions');
        if (!actions.contains(document.activeElement)) {
          this.renderDetailActions(merged);
          if (merged.Type === 'Series') this.renderEpisodeTarget();
        }
      } catch (error) {
        debugLog('Error loading the item page:', error);
      }
    },

    /** The page's picture: a wide backdrop, or a poster, cover or portrait. */
    renderDetailHeader(item) {
      const header = document.getElementById('detailHeader');
      const art = document.getElementById('detailArt');
      const base = this.currentServer ? this.currentServer.url : '';
      const id = encodeURIComponent(item.Id);
      const tags = item.ImageTags || {};
      const backdrop =
        item.BackdropImageTags && item.BackdropImageTags.length > 0
          ? `${base}/Items/${id}/Images/Backdrop?maxWidth=1920&quality=85`
          : null;
      const primary = tags.Primary
        ? `${base}/Items/${id}/Images/Primary?maxWidth=600&quality=90`
        : null;
      const wide = backdrop && ['Movie', 'Series', 'Video', 'BoxSet'].includes(item.Type);
      const shape = ['MusicAlbum', 'Audio'].includes(item.Type)
        ? 'square'
        : item.Type === 'MusicArtist'
          ? 'round'
          : 'poster';

      header.dataset.mode = wide ? 'backdrop' : 'art';
      if (document.body) document.body.classList.toggle('detail-art', !wide);
      header.dataset.type = item.Type;
      const src = wide ? backdrop : primary;
      const key = `${header.dataset.mode}:${src || ''}`;
      if (art.dataset.key !== key) {
        art.dataset.key = key;
        art.className = `detail-art detail-art-${wide ? 'backdrop' : shape}${src ? '' : ' no-art'}`;
        art.innerHTML = src
          ? `<img src="${this.escapeHtml(src)}" alt="" onerror="this.parentElement.classList.add('no-art'); this.remove();" />`
          : `<span class="detail-art-fallback" aria-hidden="true">${icon(item.Type === 'MusicAlbum' || item.Type === 'MusicArtist' ? 'music' : item.Type === 'Series' ? 'tv' : 'film')}</span>`;
      }
      this.setAmbient(backdrop || primary);
    },

    /** The dimmed, blurred picture behind the page. */
    setAmbient(url) {
      const ambient = document.getElementById('ambient');
      if (!ambient) return;
      ambient.style.backgroundImage = url ? `url("${String(url).replace(/"/g, '%22')}")` : '';
      ambient.classList.toggle('visible', Boolean(url));
    },

    /** Title, facts line, genres and the overview. */
    renderDetailInfo(item) {
      const info = document.getElementById('detailInfo');
      const esc = (value) => this.escapeHtml(value);
      const title = item.Name || t('sidebar.item.unknownTitle');
      const base = this.currentServer ? this.currentServer.url : '';
      const header = document.getElementById('detailHeader');
      const logo =
        header.dataset.mode === 'backdrop' && item.ImageTags && item.ImageTags.Logo
          ? `${base}/Items/${encodeURIComponent(item.Id)}/Images/Logo?maxWidth=720&quality=90`
          : null;

      const facts = [];
      const year = this.yearText(item);
      if (year) facts.push(esc(year));
      if (item.OfficialRating) {
        facts.push(`<span class="rating-badge">${esc(item.OfficialRating)}</span>`);
      }
      if (item.CommunityRating) {
        facts.push(
          `<span class="star-rating">★ ${esc(Number(item.CommunityRating).toFixed(1))}</span>`
        );
      }
      if (item.Type === 'MusicAlbum') {
        const count = item.ChildCount || (this.albumTracks || []).length;
        if (count) {
          facts.push(
            esc(
              t(count === 1 ? 'sidebar.music.trackCountOne' : 'sidebar.music.trackCount', { count })
            )
          );
        }
      }
      if (item.RunTimeTicks && item.Type !== 'Series' && item.Type !== 'MusicArtist') {
        facts.push(esc(this.formatRuntime(item.RunTimeTicks)));
      }
      const left = this.timeLeft(item);
      if (left) facts.push(esc(left));
      if (item.RunTimeTicks && PLAYABLE_TYPES.includes(item.Type)) {
        const position = (item.UserData && item.UserData.PlaybackPositionTicks) || 0;
        const end = new Date(Date.now() + (item.RunTimeTicks - position) / 10000);
        const time = end.toLocaleTimeString(document.documentElement.lang || undefined, {
          hour: 'numeric',
          minute: '2-digit',
        });
        facts.push(esc(t('sidebar.detail.endsAt', { time })));
      }

      let byline = '';
      if (item.Type === 'MusicAlbum') {
        const artists = item.AlbumArtists || [];
        if (artists.length > 0 && artists[0].Id) {
          byline = `<button class="detail-link" data-artist-id="${esc(artists[0].Id)}">${esc(artists.map((a) => a.Name).join(', '))}</button>`;
        } else if (item.AlbumArtist) {
          byline = esc(item.AlbumArtist);
        }
      } else if (item.Type === 'Episode' && item.SeriesName) {
        byline = esc([item.SeriesName, this.episodeCode(item)].filter(Boolean).join(' · '));
      }

      const genres = (item.Genres || []).slice(0, MAX_GENRES).join(' · ');
      const titleHtml = logo
        ? `<h1 class="detail-title detail-title-logo"><img class="detail-logo" src="${esc(logo)}" alt="${esc(title)}" onerror="this.parentElement.classList.remove('detail-title-logo'); this.parentElement.textContent=this.alt;" /></h1>`
        : `<h1 class="detail-title">${esc(title)}</h1>`;

      info.innerHTML = `
        ${titleHtml}
        ${byline ? `<div class="detail-byline">${byline}</div>` : ''}
        ${facts.length ? `<div class="detail-facts">${facts.map((f) => `<span>${f}</span>`).join('')}</div>` : ''}
        ${genres ? `<div class="detail-genres">${esc(genres)}</div>` : ''}
        ${item.Overview ? `<div class="detail-overview-wrap"><p id="detailOverview" class="detail-overview">${esc(item.Overview)}</p><button class="overview-toggle" aria-controls="detailOverview" aria-expanded="false" hidden>${esc(t('sidebar.detail.more'))}</button></div>` : ''}
      `;

      const artistLink = info.querySelector('.detail-link');
      if (artistLink) {
        artistLink.addEventListener('click', () => {
          this.openDetail({
            Id: artistLink.dataset.artistId,
            Type: 'MusicArtist',
            Name: artistLink.textContent,
          });
        });
      }

      const overview = info.querySelector('.detail-overview');
      const toggle = info.querySelector('.overview-toggle');
      if (this.overviewObserver) this.overviewObserver.disconnect();
      this.overviewObserver = null;
      if (overview && toggle) {
        // Only an overview longer than its few lines gets More; the window
        // can be resized, so it is measured again when its width changes.
        const measure = () => {
          if (overview.classList.contains('expanded')) return;
          toggle.hidden = overview.scrollHeight <= overview.clientHeight + 2;
        };
        measure();
        if (typeof window.requestAnimationFrame === 'function') {
          window.requestAnimationFrame(measure);
        }
        if (typeof window.ResizeObserver === 'function') {
          this.overviewObserver = new window.ResizeObserver(measure);
          this.overviewObserver.observe(overview);
        }
        toggle.addEventListener('click', () => {
          const open = overview.classList.toggle('expanded');
          toggle.setAttribute('aria-expanded', String(open));
          toggle.textContent = t(open ? 'sidebar.detail.less' : 'sidebar.detail.more');
          if (!open) measure();
        });
      }
    },

    /** The main button (Play, Resume, Play S2:E4, Play All) and the tools. */
    renderDetailActions(item) {
      const actions = document.getElementById('detailActions');
      const esc = (value) => this.escapeHtml(value);
      actions.dataset.itemId = item.Id;

      let primary = '';
      if (PLAYABLE_TYPES.includes(item.Type)) {
        const resume = item.UserData && item.UserData.PlaybackPositionTicks > 0;
        primary = `<button id="detailPlayBtn" class="button primary play-button">${icon('play')}<span class="label">${esc(t(resume ? 'sidebar.action.resume' : 'sidebar.action.play'))}</span></button>`;
      } else if (item.Type === 'Series') {
        primary = `<button id="playEpisodeBtn" class="button primary play-button" style="display: none">${icon('play')}<span class="label"></span></button>`;
      } else if (item.Type === 'MusicAlbum') {
        // The tracks may have arrived before the full album did.
        const ready =
          this.selectedAlbum &&
          this.selectedAlbum.Id === item.Id &&
          (this.albumTracks || []).length > 0;
        primary = `<button id="playAllTracksBtn" class="button primary play-button"${ready ? '' : ' disabled'}>${icon('play')}<span class="label">${esc(t('sidebar.action.playAll'))}</span></button>`;
      }

      const openId = item.Type === 'MusicAlbum' ? 'openAlbumInJellyfinBtn' : 'detailOpenBtn';
      actions.innerHTML = `
        ${primary}
        ${this.userDataTogglesHtml(item, this.userDataKinds(item))}
        <button id="${openId}" class="icon-button detail-tool" title="${esc(t('sidebar.action.openInJellyfin'))}" aria-label="${esc(t('sidebar.action.openInJellyfin'))}">${icon('external')}</button>
      `;
      this.bindUserDataToggles(actions, item);

      const on = (id, handler) => {
        const button = document.getElementById(id);
        if (button) button.addEventListener('click', handler);
      };
      on('detailPlayBtn', () => this.playMedia(item));
      on('playEpisodeBtn', () => this.playSelectedEpisode());
      on('playAllTracksBtn', () => this.playAllAlbumTracks());
      on(openId, () => this.openInJellyfin(item));
    },

    /** Hide and empty the parts of the page that belong to one kind of item. */
    resetDetailSections() {
      this.hideEpisodeSelection(false);
      this.hideAlbumTracks(false);
      const artist = document.getElementById('artistAlbumsSection');
      if (artist) artist.style.display = 'none';
      const albums = document.getElementById('artistAlbumsList');
      if (albums) albums.innerHTML = '';
      this.nextRequestId('artistAlbums');
      this.nextRequestId('detail');
      // Opening or leaving a page outdates a search result still being looked up.
      this.nextRequestId('searchItem');
    },

    /** Scroll a page reopened by Back to where it was, once its list is in. */
    restorePendingScroll() {
      if (!this.pendingScroll) return;
      window.scrollTo({ top: this.pendingScroll, behavior: 'instant' });
      this.pendingScroll = null;
    },

    /**
     * Back: to the page before, or to the list the page was opened from. On
     * the Libraries tab's list, to the folder above.
     */
    goBack() {
      if (!this.isDetailOpen()) return this.leaveFolder();
      const previous = (this.detailStack || []).pop();
      if (previous) {
        this.showDetail(previous.item, { scroll: previous.scroll });
      } else {
        this.closeDetail();
      }
      return true;
    },

    /**
     * Close the page. restore shows the list again where it was left; a
     * sign-out or server switch closes it without.
     */
    closeDetail({ restore = true } = {}) {
      const view = document.getElementById('detailView');
      if (!view) return;
      const wasOpen = this.isDetailOpen();
      this.resetDetailSections();
      view.style.display = 'none';
      if (document.body) document.body.classList.remove('detail-open');
      this.setAmbient(null);
      this.detailItem = null;
      this.detailStack = [];
      this.selectedItem = null;
      if (restore && wasOpen) {
        document.getElementById('mainContent').style.display = 'block';
        window.scrollTo({ top: this.listScroll || 0, behavior: 'instant' });
        const origin = this.listFocus;
        if (origin && origin.isConnected && typeof origin.focus === 'function') {
          origin.focus({ preventScroll: true });
        }
      }
      this.listFocus = null;
    },

    /**
     * The account button: the server's name and the user, from the status
     * line the connection code keeps.
     */
    renderAccount() {
      const name = document.getElementById('accountName');
      const detail = document.getElementById('accountDetail');
      const avatar = document.getElementById('accountAvatar');
      if (!name || !detail || !avatar) return;
      const signedIn = Boolean(this.currentServer && this.currentUser);
      const status = document.getElementById('serverStatus');
      const statusText = status ? status.textContent.trim() : '';
      // Signed in, the status line sits in the closed account panel: a
      // connect in progress or failed (a server switch) shows here instead.
      const state = ['connecting', 'error'].find(
        (kind) => status && status.classList && status.classList.contains(kind)
      );
      const server = signedIn ? this.currentServer.name : 'Jellyfin';
      name.textContent = server;
      detail.textContent = signedIn && !state ? this.currentUser.Name : statusText;
      const button = document.getElementById('accountBtn');
      if (button && button.classList) {
        button.classList.toggle('connecting', state === 'connecting');
        button.classList.toggle('error', state === 'error');
      }
      const initial = (signedIn ? this.currentUser.Name : server) || 'J';
      avatar.textContent = initial.trim().charAt(0).toUpperCase();
    },

    toggleAccountPanel() {
      const section = document.getElementById('serverSection');
      // Signed out, the server list is the page itself.
      if (!document.body.classList.contains('signed-in')) {
        section.scrollIntoView({ block: 'start' });
        return;
      }
      const open = !section.classList.contains('open');
      section.classList.toggle('open', open);
      document.getElementById('accountBtn').setAttribute('aria-expanded', String(open));
    },

    closeAccountPanel() {
      const section = document.getElementById('serverSection');
      if (!section || !section.classList.contains('open')) return false;
      section.classList.remove('open');
      const button = document.getElementById('accountBtn');
      if (button) button.setAttribute('aria-expanded', 'false');
      return true;
    },

    isLoginOpen() {
      const login = document.getElementById('loginSection');
      return Boolean(login && login.style.display === 'block');
    },

    /** Show a tab as if its button were clicked. */
    showTab(name) {
      const button = document.querySelector(`.tab-button[data-tab="${name}"]`);
      if (button) button.click();
    },

    /**
     * The page's own controls: Back, the account panel, the Home rows'
     * scroll buttons and the keyboard.
     */
    setupViewControls() {
      ['detailBackBtn', 'libraryBackBtn'].forEach((id) => {
        document.getElementById(id).addEventListener('click', () => this.goBack());
      });

      document.getElementById('accountBtn').addEventListener('click', (e) => {
        e.stopPropagation();
        this.toggleAccountPanel();
      });
      // A click anywhere else closes the panel.
      document.addEventListener('click', (e) => {
        const section = document.getElementById('serverSection');
        if (section.classList.contains('open') && !section.contains(e.target)) {
          this.closeAccountPanel();
        }
      });

      document.addEventListener('keydown', (e) => this.handleKeydown(e));

      document.querySelectorAll('.row-scroll[data-row]').forEach((holder) => {
        const list = document.getElementById(holder.dataset.row);
        if (!list) return;
        holder.innerHTML = ['back', 'forward']
          .map(
            (way) =>
              // Built before the strings arrive: data-i18n-title translates the
              // title (the button's only name) once they do.
              `<button class="icon-button row-arrow" data-way="${way}" data-i18n-title="sidebar.row.${way}" title="${this.escapeHtml(t(`sidebar.row.${way}`))}">${icon(way === 'back' ? 'chevron-left' : 'chevron-right')}</button>`
          )
          .join('');
        holder.querySelectorAll('.row-arrow').forEach((button) => {
          button.addEventListener('click', () => {
            const step = Math.max(200, list.clientWidth * 0.85);
            list.scrollBy({
              left: button.dataset.way === 'back' ? -step : step,
              behavior: 'smooth',
            });
          });
        });
        list.addEventListener('scroll', () => this.updateRowArrows(list), { passive: true });
        // A row filled while hidden (another page or tab on screen) measures
        // nothing; it is measured again once it is shown.
        if (typeof window.ResizeObserver === 'function') {
          new window.ResizeObserver(() => this.updateRowArrows(list)).observe(list);
        }
        this.addRowMore(holder, list);
      });
      window.addEventListener('resize', () => {
        document.querySelectorAll('.media-row').forEach((list) => this.updateRowArrows(list));
      });
    },

    /**
     * In a slim sidebar a row stops scrolling sideways and shows its first few
     * items as a list or a grid: this button shows the rest. The stylesheet
     * shows it only there, and only when there is more.
     */
    addRowMore(holder, list) {
      const more = document.createElement('button');
      more.className = 'row-more';
      more.setAttribute('aria-controls', list.id);
      const set = (open) => {
        const key = open ? 'sidebar.row.showLess' : 'sidebar.row.showAll';
        list.classList.toggle('expanded', open);
        more.setAttribute('aria-expanded', String(open));
        // Built before the strings arrive: data-i18n translates it once they do.
        more.dataset.i18n = key;
        more.textContent = t(key);
      };
      set(false);
      more.addEventListener('click', () => set(!list.classList.contains('expanded')));
      holder.after(more);
    },

    /**
     * Mark a Home row for the stylesheet: empty (an optional row hides), or
     * holding more than a slim sidebar shows (Show all appears). A class,
     * not :has(), which older WebKit does not know.
     */
    syncRowState(list) {
      const row = list && typeof list.closest === 'function' ? list.closest('.home-row') : null;
      if (!row) return;
      const limit = list.dataset.shape === 'landscape' ? 4 : 6;
      row.classList.toggle('is-empty', Boolean(list.querySelector('.empty-state')));
      const cards = Array.from(list.children || []).filter(
        (child) => child.classList && child.classList.contains('card')
      ).length;
      row.classList.toggle('has-more', cards > limit);
    },

    /** Enable a row's scroll buttons by whether there is more that way. */
    updateRowArrows(list) {
      if (!list || !list.id || typeof document.querySelector !== 'function') return;
      const holder = document.querySelector(`.row-scroll[data-row="${list.id}"]`);
      if (!holder) return;
      const back = holder.querySelector('[data-way="back"]');
      const forward = holder.querySelector('[data-way="forward"]');
      if (!back || !forward) return;
      const max = list.scrollWidth - list.clientWidth;
      holder.classList.toggle('scrollable', max > 4);
      back.disabled = list.scrollLeft <= 4;
      forward.disabled = list.scrollLeft >= max - 4;
    },

    /**
     * Esc closes what is on top (the account panel, the sign-in, a page),
     * Cmd+[ goes back, Cmd+F searches.
     */
    handleKeydown(e) {
      const typing = e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
      if (e.key === 'Escape') {
        if (this.closeAccountPanel()) {
          e.preventDefault();
        } else if (this.isLoginOpen()) {
          e.preventDefault();
          this.cancelQuickConnect();
          this.hideLoginForm();
        } else if (!typing && this.goBack()) {
          e.preventDefault();
        }
        return;
      }
      // The sign-in dialog covers the page: its shortcuts would act behind it.
      if (!e.metaKey || e.altKey || e.ctrlKey || this.isLoginOpen()) return;
      if (e.key === '[' && !typing) {
        if (this.goBack()) e.preventDefault();
      } else if ((e.key === 'f' || e.key === 'F') && this.currentUser) {
        e.preventDefault();
        this.showTab('search');
      }
    },
  };
};
