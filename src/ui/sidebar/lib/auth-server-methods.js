window.createSidebarAuthServerMethods = function createSidebarAuthServerMethods(
  debugLog,
  t = (key) => key
) {
  // How long a server URL typed without a scheme may take to answer over HTTPS
  const HTTPS_PROBE_TIMEOUT_MS = 5000;

  // The sidebar's HTTP client resolves for every HTTP status and throws only
  // when the request never got an answer, always with status 0. The browser's
  // own message for that ("Load failed" in IINA's WebKit, "Failed to fetch"
  // elsewhere) means nothing to the user, so name the likely cause instead.
  function describeAuthError(error) {
    if (error && error.status === 0) {
      return t('sidebar.error.network');
    }
    return t('sidebar.error.authFailedReason', {
      reason: (error && error.message) || t('sidebar.error.unknown'),
    });
  }

  return {
    handleClientIdentity(identity) {
      if (!identity || !identity.deviceId) {
        debugLog('Ignoring client identity without a device id');
        return;
      }
      this.clientIdentity = identity;
      debugLog(`Client identity set: device ${identity.deviceId}, version ${identity.version}`);
    },

    /**
     * Build the MediaBrowser Authorization header. The device id comes from the
     * plugin (persisted in preferences) so the webview authenticates as the
     * same Jellyfin device as the rest of the plugin. Jellyfin keys sessions
     * and tokens by DeviceId, so a value shared across installs would make
     * different users collide on the same server.
     *
     * Each server address gets its own id (see deviceIdForServer). The address
     * defaults to the connected server's; a request to any other server, such
     * as a sign-in, must pass its own, or that sign-in would revoke the
     * connected server's token.
     */
    buildAuthorizationHeader(token, serverUrl = this.currentServer && this.currentServer.url) {
      const identity = this.clientIdentity || {};

      if (!identity.deviceId && !this.fallbackDeviceId) {
        // Identity message hasn't arrived — use a unique id for this webview
        // rather than a constant shared by every install.
        this.fallbackDeviceId = `iina-jellyfin-webview-${Date.now()}-${Math.floor(Math.random() * 1000000)}`;
        debugLog('No client identity yet, using generated device id');
      }

      const parts = [
        `Client="${identity.clientName || 'IINA Jellyfin Plugin'}"`,
        `Device="${identity.deviceName || 'IINA'}"`,
        `DeviceId="${this.deviceIdForServer(identity.deviceId || this.fallbackDeviceId, serverUrl)}"`,
        `Version="${identity.version || '0.0.0'}"`,
      ];

      if (token) {
        parts.push(`Token="${token}"`);
      }

      return `MediaBrowser ${parts.join(', ')}`;
    },

    /**
     * Jellyfin revokes a user's earlier token when they sign in again from the
     * same DeviceId, so addresses of one server (LAN, VPN, public domain)
     * sharing an id would sign each other out. Must match deviceIdForServer in
     * src/lib/jellyfin-api.js; a test keeps the two in step.
     */
    deviceIdForServer(baseId, serverUrl) {
      const key = String(serverUrl || '')
        .replace(/[?#].*$/, '')
        .replace(/^https?:\/\//i, '')
        .replace(/\/+$/, '')
        .toLowerCase();
      if (!key) return baseId;
      let hash = 0x811c9dc5;
      for (let i = 0; i < key.length; i++) {
        hash = Math.imul(hash ^ key.charCodeAt(i), 0x01000193) >>> 0;
      }
      return `${baseId}-${hash.toString(16).padStart(8, '0')}`;
    },

    handleServersList(data) {
      if (!data) return;
      this.servers = data.servers || [];
      this.activeServerId = data.activeServerId || null;
      // The plugin answers switches in the order they were requested, so while
      // this view still waits for one, any list it sends predates that switch.
      // A request for a server the plugin no longer has will never be answered.
      this.requestedSwitches = (this.requestedSwitches || []).filter((id) =>
        this.servers.some((server) => server.id === id)
      );
      if (this.requestedSwitches.length > 0) {
        this.activeServerId = this.requestedSwitches[this.requestedSwitches.length - 1];
      }
      this.adoptStoredServerId();
      // The other browser view removed the server this one is connecting to.
      if (
        this.connectingServerId &&
        !this.servers.some((server) => server.id === this.connectingServerId)
      ) {
        debugLog(`Server ${this.connectingServerId} was removed while connecting`);
        this.abandonConnect();
      }
      this.renderServerList();

      if (!this.initialAutoConnectDone && !this.currentServer) {
        // A userId is not required: a session captured from a played URL only
        // gains one once connectToServer has read /Users/Me.
        const validServers = this.servers.filter((server) => server.accessToken);
        if (validServers.length > 0) {
          const activeServer =
            validServers.find((server) => server.id === this.activeServerId) || validServers[0];
          this.connectToServer(activeServer);
          // Only an attempted connection counts as done. An empty list simply
          // means the plugin has not sent the servers yet.
          this.initialAutoConnectDone = true;
        }
      }
    },

    /**
     * Password, Quick Connect and legacy-session connections start without the
     * plugin's stored id; it only exists once the plugin has saved the session
     * and sent the list back. Without it, removing or disconnecting that server
     * cannot tell it is the connected one.
     */
    adoptStoredServerId() {
      if (!this.currentServer || this.currentServer.serverId) return;

      const stored = this.servers.find((server) =>
        this.isSameServerEntry(server, this.currentServer.url, this.currentServer.userId)
      );
      if (stored) {
        this.currentServer.serverId = stored.id;
        debugLog(`Connected server identified as: ${stored.id}`);
      }
    },

    renderServerList() {
      const listEl = document.getElementById('savedServerList');

      const validServers = this.servers.filter((server) => server.accessToken);

      if (validServers.length === 0) {
        listEl.style.display = 'none';
        return;
      }

      listEl.style.display = 'flex';

      listEl.innerHTML = validServers
        .map(
          (server) => `
      <div class="saved-server-item ${server.id === this.activeServerId ? 'active' : ''}" data-server-id="${server.id}">
        <div class="saved-server-dot"></div>
        <div class="saved-server-info">
          <div class="saved-server-name">${this.escapeHtml(server.serverName || server.serverUrl)}</div>
          <div class="saved-server-url">${this.escapeHtml(server.serverUrl)}</div>
          ${server.username ? `<div class="saved-server-user">${this.escapeHtml(server.username)}</div>` : ''}
        </div>
        <button class="server-remove-btn" data-server-id="${server.id}" title="${this.escapeHtml(t('sidebar.server.remove'))}">✕</button>
      </div>
    `
        )
        .join('');

      listEl.querySelectorAll('.saved-server-item').forEach((item) => {
        item.addEventListener('click', (event) => {
          if (event.target.closest('.server-remove-btn')) return;
          const serverId = item.dataset.serverId;
          this.switchToServer(serverId);
        });
      });

      listEl.querySelectorAll('.server-remove-btn').forEach((btn) => {
        btn.addEventListener('click', (event) => {
          event.stopPropagation();
          const serverId = btn.dataset.serverId;
          this.removeServerFromStorage(serverId);
        });
      });
    },

    switchToServer(serverId) {
      const server = this.servers.find((item) => item.id === serverId);
      if (!server) return;

      debugLog(`Switching to server: ${server.serverName}`);
      if (typeof this.closeAccountPanel === 'function') this.closeAccountPanel();
      this.activeServerId = serverId;
      // A chosen server replaces the initial auto-connect; otherwise the next
      // server list would start connecting to the stored active server too.
      this.initialAutoConnectDone = true;

      this.requestSwitch(serverId);
      this.connectToServer(server, { ownSwitch: true });
      this.renderServerList();
    },

    /**
     * The server being connected was removed. Stay on the server still
     * connected, if any, and point the plugin's active server back at it;
     * otherwise disconnect. Finishing the connect would store the removed
     * server again.
     */
    abandonConnect() {
      const removedId = this.connectingServerId;
      this.cancelPendingConnect();
      this.requestedSwitches = (this.requestedSwitches || []).filter((id) => id !== removedId);
      if (this.currentServer && this.currentUser) {
        const stayId = this.currentServer.serverId;
        if (stayId && this.servers.some((server) => server.id === stayId)) {
          this.activeServerId = stayId;
          this.requestSwitch(stayId);
        }
        this.updateServerStatus(
          t('sidebar.status.connectedTo', {
            server: this.currentServer.name,
            user: this.currentUser.Name,
          }),
          'connected'
        );
      } else {
        this.disconnectFromServer();
      }
    },

    /**
     * Make the plugin's stored active server follow this view. The plugin
     * echoes the switch to both views; this view remembers its requests so it
     * can recognise the echoes.
     */
    requestSwitch(serverId) {
      if (typeof iina !== 'undefined' && iina.postMessage) {
        this.requestedSwitches = this.requestedSwitches || [];
        this.requestedSwitches.push(serverId);
        iina.postMessage('switch-server', { serverId });
      }
    },

    /**
     * The plugin announces every switch to both browser views, including the
     * one that asked for it and has already started connecting. Connecting
     * again there would only race the first attempt.
     */
    handleServerSwitched(data) {
      if (!data || !data.server) return;

      const serverId = data.server.id;
      // The echo of a switch this view asked for: it connected directly
      // already, and may have switched again since, so the echo is old news.
      const ownIndex = (this.requestedSwitches || []).indexOf(serverId);
      if (ownIndex >= 0) {
        this.requestedSwitches.splice(0, ownIndex + 1);
        this.handleServersList({ ...data, activeServerId: serverId });
        debugLog(`Echo of this view's switch to ${serverId}, already handled`);
        return;
      }

      this.handleServersList(data);
      // Another view switched before this view's own pending switch reached
      // the plugin, so this view's newer choice wins.
      if (this.requestedSwitches.length > 0) {
        debugLog(`Switch to ${serverId} predates this view's own switch, not following it`);
        return;
      }

      // While another server is still connecting, the current one is about to
      // be replaced, so being connected to it does not make the echo redundant.
      const alreadyThere = this.connectingServerId
        ? serverId === this.connectingServerId
        : this.isConnectedTo(serverId);
      if (serverId && alreadyThere) {
        debugLog(`Already connecting or connected to server ${serverId}, skipping reconnect`);
        return;
      }
      this.connectToServer(data.server);
    },

    isConnectedTo(serverId) {
      return Boolean(this.currentServer && this.currentServer.serverId === serverId);
    },

    /**
     * Drop any connection still in flight so it cannot replace the server the
     * user chose afterwards. A dropped startup connect no longer reaches its
     * own cleanup, so the sign-in sheet stops hiding here.
     */
    cancelPendingConnect() {
      this.connectRequestCounter = (this.connectRequestCounter || 0) + 1;
      this.connectingServerId = null;
      this.setAutoConnecting(false);
    },

    /**
     * A finished login replaces connects that were already running when it
     * started, but not a server the user picked while it was in progress.
     */
    cancelConnectsStartedBefore(connectsAtStart) {
      if ((this.connectRequestCounter || 0) === connectsAtStart) {
        this.cancelPendingConnect();
      }
    },

    /**
     * Options: ownSwitch for a server the user picked in this view. Only then
     * does a failure point the plugin back at the server still connected; a
     * switch made in the other view stays that view's choice.
     */
    async connectToServer(serverData, { ownSwitch = false } = {}) {
      // Only the latest attempt may update the view: a slower response for a
      // server the user has since switched away from must not win.
      const requestId = (this.connectRequestCounter = (this.connectRequestCounter || 0) + 1);
      const isStale = () => {
        if (requestId === this.connectRequestCounter) return false;
        debugLog(`Connect request #${requestId} is stale, ignoring`);
        return true;
      };
      this.connectingServerId = serverData.id || serverData.serverId || null;
      // The saved server connecting at startup: the sign-in sheet stays
      // hidden meanwhile, unless it is opened on purpose (showLoginForm).
      if (!this.initialAutoConnectDone) this.setAutoConnecting(true);
      // Any connection attempt replaces the initial auto-connect.
      this.initialAutoConnectDone = true;

      try {
        debugLog('Connecting to server: ' + serverData.serverUrl);
        this.updateServerStatus(t('sidebar.status.connecting'), 'connecting');

        const response = await this.getHttpClient().get(`${serverData.serverUrl}/System/Info`, {
          headers: {
            Authorization: this.buildAuthorizationHeader(
              serverData.accessToken,
              serverData.serverUrl
            ),
          },
        });
        if (isStale()) return;
        let failedStatus = response.status;
        // A proxy or single sign-on login page also answers 200, with HTML:
        // only Jellyfin's JSON (and a user with an id) is a connection.
        const isJson = (data) => Boolean(data) && typeof data === 'object';

        if (response.status === 200 && isJson(response.data)) {
          const userResponse = await this.getHttpClient().get(`${serverData.serverUrl}/Users/Me`, {
            headers: {
              Authorization: this.buildAuthorizationHeader(
                serverData.accessToken,
                serverData.serverUrl
              ),
            },
          });
          if (isStale()) return;
          failedStatus = userResponse.status;

          if (userResponse.status === 200 && isJson(userResponse.data) && userResponse.data.Id) {
            // Lists, selections and pickers on screen hold the previous
            // server's items, whose ids mean nothing on this one.
            this.resetMediaView();
            this.currentServer = {
              name: response.data.ServerName || serverData.serverName || serverData.serverUrl,
              url: serverData.serverUrl,
              userId: userResponse.data.Id,
              accessToken: serverData.accessToken,
              // Stored server entries carry "id"; session payloads sent to the
              // webview carry "serverId". Both reach this function.
              serverId: serverData.id || serverData.serverId,
              jellyfinServerId: response.data.Id || null,
              version: response.data.Version || null,
            };

            this.currentUser = userResponse.data;

            if (typeof iina !== 'undefined' && iina.postMessage) {
              iina.postMessage('store-session', {
                serverUrl: serverData.serverUrl,
                accessToken: serverData.accessToken,
                serverName: response.data.ServerName || serverData.serverName || '',
                userId: userResponse.data.Id,
                username: userResponse.data.Name,
              });
            }

            debugLog('Connected as: ' + this.currentUser.Name);
            // A sign-in the user is in the middle of stays open: closing the
            // sheet would cancel its Quick Connect code and wipe the form.
            if (!this.isSigningIn()) this.hideLoginForm();
            this.showMainContent();
            this.showLogoutButton();
            this.updateServerStatus(
              t('sidebar.status.connectedTo', {
                server: this.currentServer.name,
                user: this.currentUser.Name,
              }),
              'connected'
            );
            this.loadHomeTab();
            return;
          }
        }

        // Only a rejected token means signing in again. Anything else (a
        // server error, a proxy page) says nothing about the session.
        if (failedStatus === 401 || failedStatus === 403) {
          debugLog('Token invalid for server, prompting re-login');
          this.reportConnectFailure(serverData, t('sidebar.status.sessionExpired'), ownSwitch);
          this.showLoginFormWithServer(serverData.serverUrl);
        } else {
          debugLog(`Connection failed with status ${failedStatus}`);
          this.reportConnectFailure(
            serverData,
            failedStatus === 200
              ? t('sidebar.status.connectionNoData')
              : t('sidebar.status.connectionStatus', { status: failedStatus }),
            ownSwitch
          );
        }
      } catch (error) {
        if (isStale()) return;
        debugLog('Connection failed: ' + error.message);
        this.reportConnectFailure(serverData, t('sidebar.status.connectionFailed'), ownSwitch);
      } finally {
        if (requestId === this.connectRequestCounter) {
          this.connectingServerId = null;
          this.setAutoConnecting(false);
        }
      }
    },

    /** Whether a password or Quick Connect sign-in is under way in the sheet. */
    isSigningIn() {
      return Boolean(
        this.loginInFlight || this.qcStarting || this.qcSecret || this.qcPollingInterval
      );
    },

    setAutoConnecting(on) {
      if (typeof document !== 'undefined' && document.body && document.body.classList) {
        document.body.classList.toggle('auto-connecting', on);
      }
    },

    /**
     * A connection that failed while another server is still connected
     * leaves the view on that server, so the plugin's active server is
     * pointed back at it too. Otherwise the sidebar would browse one server
     * while the plugin, and the other view, use the one that failed.
     */
    reportConnectFailure(serverData, message, ownSwitch = false) {
      const targetId = serverData.id || serverData.serverId || null;
      const stay = this.currentUser ? this.currentServer : null;
      if (!stay || (targetId && stay.serverId === targetId)) {
        this.updateServerStatus(message, 'error');
        return;
      }

      const stayId = stay.serverId;
      if (ownSwitch && stayId && this.servers.some((server) => server.id === stayId)) {
        debugLog(`Staying on server ${stayId} after the failed connection`);
        this.activeServerId = stayId;
        this.requestSwitch(stayId);
        this.renderServerList();
      }
      this.updateServerStatus(
        t('sidebar.status.stillConnected', { message, server: stay.name }),
        'error'
      );
    },

    /** Drop everything shown for the previous server or session. */
    resetMediaView() {
      this.clearAllMediaContent();
      this.hideMainContent();
    },

    showLoginFormWithServer(serverUrl) {
      this.showLoginForm();
      if (serverUrl) {
        document.getElementById('serverUrl').value = serverUrl;
        document.getElementById('qcServerUrl').value = serverUrl;
      }
    },

    removeServerFromStorage(serverId) {
      debugLog(`Removing server: ${serverId}`);

      if (typeof iina !== 'undefined' && iina.postMessage) {
        iina.postMessage('remove-server', { serverId });
      }

      this.servers = this.servers.filter((server) => server.id !== serverId);
      if (this.activeServerId === serverId) {
        this.activeServerId = this.servers.length > 0 ? this.servers[0].id : null;
      }

      if (this.isConnectedTo(serverId) && this.connectingServerId) {
        // Already switching to another server: drop the removed one but let
        // that connect finish.
        this.currentServer = null;
        this.currentUser = null;
        this.clearAllMediaContent();
        this.hideMainContent();
      } else if (this.isConnectedTo(serverId)) {
        this.disconnectFromServer();
      } else if (this.connectingServerId === serverId) {
        this.abandonConnect();
      }

      this.renderServerList();
    },

    /**
     * Escape a server-provided value for interpolation into innerHTML.
     * Quotes are escaped too so the result is also safe inside an attribute.
     */
    escapeHtml(str) {
      if (str === null || str === undefined) return '';
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    },

    handleSessionAvailable(sessionData) {
      if (!sessionData || !sessionData.serverUrl || !sessionData.accessToken) {
        debugLog('Invalid session data received');
        return;
      }

      if (this.servers.length > 0) {
        debugLog('Servers already loaded, skipping legacy session-available');
        return;
      }

      debugLog('Attempting auto-login with legacy session data');
      this.connectToServer(sessionData);
    },

    handleSessionData(sessionData) {
      if (!sessionData) {
        debugLog('No stored session data available');
        return;
      }

      if (this.servers.length > 0) return;

      debugLog('Retrieved stored session data, attempting auto-login');
      this.connectToServer(sessionData);
    },

    handleSessionCleared() {
      debugLog('Session cleared');
      this.servers = [];
      this.activeServerId = null;
      this.renderServerList();
      if (this.currentServer) {
        this.disconnectFromServer();
      }
    },

    storeSessionData(serverUrl, accessToken, serverName, userId, username) {
      debugLog('Requesting session storage from main plugin');
      if (typeof iina !== 'undefined' && iina.postMessage) {
        iina.postMessage('store-session', {
          serverUrl: serverUrl,
          accessToken: accessToken,
          serverName: serverName || '',
          userId: userId || '',
          username: username || '',
        });
      }
    },

    /**
     * "Disconnect" in the UI: drop the connected server's stored credentials,
     * then reset the view. Without this the access token stays in preferences
     * and the next window silently auto-connects again.
     */
    logoutActiveServer() {
      // A sign-in only gets its stored id once the plugin's list comes back.
      // Until then the active id still names the server used before, so the
      // connected server is identified by its URL and user instead.
      this.adoptStoredServerId();
      const connected = this.currentServer;
      const serverId = connected ? connected.serverId : this.activeServerId;

      if (typeof iina !== 'undefined' && iina.postMessage) {
        if (serverId) {
          debugLog(`Removing stored credentials for server: ${serverId}`);
          iina.postMessage('remove-server', { serverId });
          this.servers = this.servers.filter((server) => server.id !== serverId);
        } else if (connected) {
          debugLog(`Removing stored credentials for ${connected.url} by URL`);
          iina.postMessage('remove-server', {
            serverUrl: connected.url,
            userId: connected.userId || '',
          });
          this.servers = this.servers.filter(
            (server) => !this.isSameServerEntry(server, connected.url, connected.userId)
          );
        } else {
          debugLog('No connected or active server, no credentials to remove');
        }
      }

      this.disconnectFromServer();
    },

    isSameServerEntry(server, url, userId) {
      const base = (value) =>
        String(value || '')
          .replace(/\/+$/, '')
          .toLowerCase();
      return (
        Boolean(server.serverUrl) &&
        base(server.serverUrl) === base(url) &&
        (server.userId || '') === (userId || '')
      );
    },

    disconnectFromServer() {
      debugLog('Disconnecting from current server');
      // A disconnected view stays so until the user picks a server; the next
      // server list must not auto-connect it to another one.
      this.initialAutoConnectDone = true;
      this.cancelPendingConnect();
      this.currentUser = null;
      this.currentServer = null;
      this.activeServerId = null;
      this.updateServerStatus(t('sidebar.status.notConnected'), '');
      this.clearAllMediaContent();
      this.hideMainContent();
      this.showConnectButton();
      this.renderServerList();
      this.clearLoginForm();
    },

    updateServerStatus(message, status = '') {
      const statusEl = document.getElementById('serverStatus');
      statusEl.textContent = message;
      statusEl.className = `server-status ${status}`;
      if (typeof this.renderAccount === 'function') this.renderAccount();
    },

    showConnectButton() {
      document.getElementById('connectBtn').style.display = 'block';
      document.getElementById('addServerBtn').style.display = 'none';
      document.getElementById('logoutBtn').style.display = 'none';
    },

    showLogoutButton() {
      document.getElementById('connectBtn').style.display = 'none';
      document.getElementById('addServerBtn').style.display = 'block';
      document.getElementById('logoutBtn').style.display = 'block';
    },

    showLoginForm() {
      if (typeof this.closeAccountPanel === 'function') this.closeAccountPanel();
      this.setAutoConnecting(false);
      document.getElementById('loginSection').style.display = 'block';
      this.switchLoginMethod('password');
      this.scrollToTop();
    },

    hideLoginForm() {
      document.getElementById('loginSection').style.display = 'none';
      this.cancelQuickConnect();
      this.clearLoginForm();
    },

    clearLoginForm() {
      document.getElementById('serverUrl').value = '';
      document.getElementById('username').value = '';
      document.getElementById('password').value = '';
      document.getElementById('loginError').textContent = '';
      document.getElementById('qcServerUrl').value = '';
      document.getElementById('qcError').textContent = '';
    },

    switchLoginMethod(method) {
      document.querySelectorAll('.login-method-tab').forEach((tab) => {
        tab.classList.toggle('active', tab.dataset.method === method);
      });

      const passwordForm = document.getElementById('passwordLoginForm');
      const qcForm = document.getElementById('quickConnectForm');

      if (method === 'quickconnect') {
        passwordForm.style.display = 'none';
        qcForm.style.display = 'flex';
        const serverUrl = document.getElementById('serverUrl').value.trim();
        if (serverUrl && !document.getElementById('qcServerUrl').value.trim()) {
          document.getElementById('qcServerUrl').value = serverUrl;
        }
      } else {
        passwordForm.style.display = 'flex';
        qcForm.style.display = 'none';
        const qcUrl = document.getElementById('qcServerUrl').value.trim();
        if (qcUrl && !document.getElementById('serverUrl').value.trim()) {
          document.getElementById('serverUrl').value = qcUrl;
        }
        this.cancelQuickConnect();
      }
    },

    async startQuickConnect() {
      const serverUrl = document.getElementById('qcServerUrl').value.trim();
      const errorEl = document.getElementById('qcError');
      errorEl.textContent = '';

      if (!serverUrl) {
        errorEl.textContent = t('sidebar.error.enterServerUrl');
        return;
      }

      // Enter in the URL field bypasses the disabled button: a second start
      // still in flight would race this one for the code shown.
      if (this.qcStarting) {
        debugLog('Quick Connect already started, ignoring');
        return;
      }

      const startBtn = document.getElementById('qcStartBtn');
      this.qcStarting = true;
      startBtn.disabled = true;
      startBtn.textContent = t('sidebar.qc.checking');

      let normalizedUrl;
      try {
        normalizedUrl = await this.resolveServerUrl(serverUrl);
      } catch (error) {
        errorEl.textContent = error.message;
        startBtn.disabled = false;
        startBtn.textContent = t('sidebar.qc.start');
        this.qcStarting = false;
        return;
      }

      try {
        const httpClient = this.getHttpClient();

        const enabledResponse = await httpClient.get(`${normalizedUrl}/QuickConnect/Enabled`);
        debugLog('Quick Connect enabled response', {
          status: enabledResponse.status,
          enabled: enabledResponse.data,
        });

        if (enabledResponse.data !== true && enabledResponse.data !== 'true') {
          errorEl.textContent = t('sidebar.qc.notEnabled');
          startBtn.disabled = false;
          startBtn.textContent = t('sidebar.qc.start');
          return;
        }

        const initiateResponse = await httpClient.post(`${normalizedUrl}/QuickConnect/Initiate`, {
          headers: {
            'Content-Type': 'application/json',
            Authorization: this.buildAuthorizationHeader(undefined, normalizedUrl),
          },
        });

        debugLog('Quick Connect initiate response', {
          status: initiateResponse.status,
          hasSecret: !!initiateResponse?.data?.Secret,
          code: initiateResponse?.data?.Code,
        });

        if (
          !initiateResponse.data ||
          !initiateResponse.data.Secret ||
          !initiateResponse.data.Code
        ) {
          errorEl.textContent = t('sidebar.qc.initiateFailed');
          startBtn.disabled = false;
          startBtn.textContent = t('sidebar.qc.start');
          return;
        }

        this.qcSecret = initiateResponse.data.Secret;
        this.qcServerUrl = normalizedUrl;
        // A server picked while waiting for approval must outlive the login.
        this.qcConnectsAtStart = this.connectRequestCounter || 0;

        document.getElementById('qcCode').textContent = initiateResponse.data.Code;
        document.getElementById('qcCodeSection').style.display = 'block';
        startBtn.style.display = 'none';

        this.pollQuickConnect();
      } catch (error) {
        debugLog('Quick Connect error: ' + error.message);
        errorEl.textContent = t('sidebar.qc.startFailed');
        startBtn.disabled = false;
        startBtn.textContent = t('sidebar.qc.start');
      } finally {
        this.qcStarting = false;
      }
    },

    pollQuickConnect() {
      if (this.qcPollingInterval) {
        clearInterval(this.qcPollingInterval);
      }

      let attempts = 0;
      const maxAttempts = 60;
      let pollInFlight = false;

      const pollingInterval = setInterval(async () => {
        attempts++;
        if (attempts > maxAttempts) {
          this.cancelQuickConnect();
          document.getElementById('qcError').textContent = t('sidebar.qc.timedOut');
          return;
        }

        // A check slower than the interval must not overlap the next one:
        // both could see the approval and sign in twice. Skipped ticks still
        // count above, so the timeout stays at five minutes.
        if (pollInFlight) return;
        pollInFlight = true;

        try {
          const httpClient = this.getHttpClient();
          const response = await httpClient.get(
            `${this.qcServerUrl}/QuickConnect/Connect?secret=${encodeURIComponent(this.qcSecret)}`
          );

          debugLog('Quick Connect poll response', {
            status: response.status,
            authenticated: response?.data?.Authenticated,
          });

          // Cancelled or restarted while this check was in flight: its answer
          // belongs to an old code, and acting on it would stop the new poll.
          if (this.qcPollingInterval !== pollingInterval) return;

          if (response.data && response.data.Authenticated === true) {
            debugLog('Quick Connect approved! Authenticating...');
            clearInterval(this.qcPollingInterval);
            this.qcPollingInterval = null;

            const statusEl = document.getElementById('qcPollingStatus');
            statusEl.innerHTML = `<span style="color: #4ade80;">${this.escapeHtml(
              t('sidebar.qc.approved')
            )}</span>`;

            await this.authenticateWithQuickConnect();
          }
        } catch (error) {
          debugLog('Quick Connect poll error: ' + error.message);
        } finally {
          pollInFlight = false;
        }
      }, 5000);
      this.qcPollingInterval = pollingInterval;
    },

    async authenticateWithQuickConnect() {
      // The poll that triggers this may already have been cancelled, which
      // clears both values — without this the request would go to "null/Users/
      // AuthenticateWithQuickConnect" and report a login failure the user
      // never attempted.
      if (!this.qcServerUrl || !this.qcSecret) {
        debugLog('Quick Connect was cancelled before authentication, ignoring');
        return;
      }
      // Held locally: cancelling while a request below is in flight clears
      // the fields, and the login must neither finish nor use null values.
      const qcServerUrl = this.qcServerUrl;
      const qcSecret = this.qcSecret;
      // Logging in clears the fields too, which is not a cancellation: an
      // error after that point must still be reported.
      let loggedIn = false;
      const isCancelled = () => !loggedIn && this.qcSecret !== qcSecret;
      const connectsAtStart = this.qcConnectsAtStart ?? (this.connectRequestCounter || 0);

      try {
        const httpClient = this.getHttpClient();
        const response = await httpClient.post(
          `${qcServerUrl}/Users/AuthenticateWithQuickConnect`,
          {
            headers: {
              'Content-Type': 'application/json',
              Authorization: this.buildAuthorizationHeader(undefined, qcServerUrl),
            },
            data: JSON.stringify({ Secret: qcSecret }),
          }
        );

        if (isCancelled()) {
          debugLog('Quick Connect was cancelled during authentication, ignoring');
          return;
        }

        debugLog('Quick Connect auth response', {
          status: response.status,
          hasAccessToken: !!response?.data?.AccessToken,
          userId: response?.data?.User?.Id,
          userName: response?.data?.User?.Name,
        });

        if (response.data && response.data.AccessToken) {
          const accessToken = response.data.AccessToken;
          const user = response.data.User;

          let serverName = qcServerUrl;
          let publicInfo = {};
          try {
            const infoResponse = await httpClient.get(`${qcServerUrl}/System/Info/Public`);
            publicInfo =
              (infoResponse.data && typeof infoResponse.data === 'object' && infoResponse.data) ||
              {};
            if (publicInfo.ServerName) {
              serverName = publicInfo.ServerName;
            }
          } catch (infoError) {
            debugLog('Could not get server info: ' + infoError);
          }

          if (isCancelled()) {
            debugLog('Quick Connect was cancelled during authentication, ignoring');
            return;
          }

          this.cancelConnectsStartedBefore(connectsAtStart);
          this.initialAutoConnectDone = true;
          this.resetMediaView();
          this.currentServer = {
            name: serverName,
            url: qcServerUrl,
            userId: user.Id,
            accessToken: accessToken,
            jellyfinServerId: publicInfo.Id || response.data.ServerId || null,
            version: publicInfo.Version || null,
          };
          this.currentUser = user;

          this.storeSessionData(qcServerUrl, accessToken, serverName, user.Id, user.Name);

          loggedIn = true;
          this.qcSecret = null;
          this.qcServerUrl = null;

          this.hideLoginForm();
          this.showMainContent();
          this.showLogoutButton();
          this.updateServerStatus(
            t('sidebar.status.connectedAs', { user: user.Name }),
            'connected'
          );
          this.loadHomeTab();

          debugLog(`Quick Connect login successful as ${user.Name} on ${qcServerUrl}`);
        } else {
          document.getElementById('qcError').textContent = t('sidebar.qc.authFailed');
          this.resetQuickConnectUI();
        }
      } catch (error) {
        if (isCancelled()) return;
        debugLog('Quick Connect auth error: ' + error.message);
        document.getElementById('qcError').textContent = describeAuthError(error);
        this.resetQuickConnectUI();
      }
    },

    cancelQuickConnect() {
      if (this.qcPollingInterval) {
        clearInterval(this.qcPollingInterval);
        this.qcPollingInterval = null;
      }
      this.qcSecret = null;
      this.qcServerUrl = null;
      this.resetQuickConnectUI();
    },

    resetQuickConnectUI() {
      document.getElementById('qcCodeSection').style.display = 'none';
      document.getElementById('qcCode').textContent = '';
      const startBtn = document.getElementById('qcStartBtn');
      startBtn.style.display = 'block';
      startBtn.disabled = false;
      startBtn.textContent = t('sidebar.qc.start');
      const statusEl = document.getElementById('qcPollingStatus');
      // Also runs from init, before the strings arrive: data-i18n lets them
      // replace the key shown until then.
      statusEl.innerHTML = `<span class="qc-spinner"></span><span data-i18n="sidebar.qc.waiting">${this.escapeHtml(
        t('sidebar.qc.waiting')
      )}</span>`;
    },

    async login() {
      debugLog('Login function called');
      const serverUrl = document.getElementById('serverUrl').value.trim();
      const username = document.getElementById('username').value.trim();
      const password = document.getElementById('password').value;
      const errorEl = document.getElementById('loginError');

      debugLog('Login inputs', { serverUrl, username, password: '[HIDDEN]' });

      if (!serverUrl || !username || !password) {
        errorEl.textContent = t('sidebar.error.fillAllFields');
        return;
      }

      // Enter in a field bypasses the disabled button. A second sign-in with
      // the same device id makes Jellyfin revoke the first token, and the
      // slower reply could store the revoked one.
      if (this.loginInFlight) {
        debugLog('Login already in progress, ignoring');
        return;
      }
      this.loginInFlight = true;
      const connectsAtStart = this.connectRequestCounter || 0;

      try {
        document.getElementById('loginBtn').disabled = true;
        document.getElementById('loginBtn').textContent = t('sidebar.login.loggingIn');
        errorEl.textContent = '';

        let normalizedUrl;
        try {
          normalizedUrl = await this.resolveServerUrl(serverUrl);
        } catch (error) {
          errorEl.textContent = error.message || t('sidebar.error.invalidServerUrl');
          return;
        }
        debugLog('Normalized URL: ' + normalizedUrl);

        debugLog('Starting authentication...');
        const authResult = await this.authenticateUser(normalizedUrl, username, password);
        debugLog('Authentication result', {
          success: authResult?.success,
          hasAccessToken: !!authResult?.accessToken,
          userId: authResult?.user?.Id,
          userName: authResult?.user?.Name,
          serverName: authResult?.serverName,
          error: authResult?.error,
        });

        if (authResult.success) {
          debugLog('Authentication successful');

          this.cancelConnectsStartedBefore(connectsAtStart);
          this.initialAutoConnectDone = true;
          this.resetMediaView();
          this.currentServer = {
            name: authResult.serverName || normalizedUrl,
            url: normalizedUrl,
            userId: authResult.user.Id,
            accessToken: authResult.accessToken,
            jellyfinServerId: authResult.jellyfinServerId || null,
            version: authResult.version || null,
          };

          this.currentUser = authResult.user;

          this.storeSessionData(
            normalizedUrl,
            authResult.accessToken,
            authResult.serverName || '',
            authResult.user.Id,
            authResult.user.Name
          );

          this.hideLoginForm();
          this.showMainContent();
          this.showLogoutButton();
          this.updateServerStatus(
            t('sidebar.status.connectedAs', { user: authResult.user.Name }),
            'connected'
          );
          this.loadHomeTab();
        } else {
          debugLog('Authentication failed: ' + authResult.error);
          errorEl.textContent = authResult.error || t('sidebar.error.loginFailed');
        }
      } catch (error) {
        debugLog('Login error: ' + error);
        errorEl.textContent = t('sidebar.error.connectionFailed');
      } finally {
        this.loginInFlight = false;
        document.getElementById('loginBtn').disabled = false;
        document.getElementById('loginBtn').textContent = t('sidebar.login.submit');
      }
    },

    normalizeServerUrl(url) {
      if (!url || typeof url !== 'string') {
        throw new Error(t('sidebar.error.invalidServerUrl'));
      }

      let normalized = url.trim();
      if (!normalized) {
        throw new Error(t('sidebar.error.emptyServerUrl'));
      }

      // The scheme is matched without case ("HTTPS://") and written in
      // lowercase. Any other scheme is rejected below rather than prefixed.
      const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(normalized);
      if (scheme) {
        normalized = scheme[1].toLowerCase() + normalized.slice(scheme[1].length);
      } else {
        normalized = 'http://' + normalized;
      }

      const urlPattern = /^https?:\/\/[^\s/$.?#].[^\s]*$/i;
      if (!urlPattern.test(normalized)) {
        throw new Error(t('sidebar.error.invalidServerUrlFormat'));
      }

      return normalized.replace(/\/+$/, '');
    },

    /**
     * The URL to sign in at. Without a scheme, HTTPS is tried first and plain
     * HTTP only when no Jellyfin answers over HTTPS in time, so a server with
     * a trusted certificate gets the password encrypted. One with a
     * self-signed certificate fails the check and gets plain HTTP, as before;
     * typing https:// avoids that.
     */
    async resolveServerUrl(input) {
      const trimmed = String(input || '').trim();
      if (!trimmed || /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
        return this.normalizeServerUrl(trimmed);
      }

      const httpsUrl = this.normalizeServerUrl(`https://${trimmed}`);
      // A firewall that drops port 443 must not hold the login for the
      // browser's own timeout.
      let timer = null;
      const timeout = new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), HTTPS_PROBE_TIMEOUT_MS);
      });
      try {
        const response = await Promise.race([
          this.getHttpClient().get(`${httpsUrl}/System/Info/Public`),
          timeout,
        ]);
        if (
          response &&
          response.status === 200 &&
          response.data &&
          typeof response.data === 'object'
        ) {
          debugLog(`${httpsUrl} answers over HTTPS`);
          return httpsUrl;
        }
      } catch {
        // No HTTPS on this server
      } finally {
        clearTimeout(timer);
      }
      debugLog(`No Jellyfin over HTTPS at ${httpsUrl}, using HTTP`);
      return this.normalizeServerUrl(`http://${trimmed}`);
    },

    async authenticateUser(serverUrl, username, password) {
      try {
        debugLog('Starting authentication for: ' + serverUrl);
        const authUrl = `${serverUrl}/Users/AuthenticateByName`;

        if (!username || !password) {
          throw new Error(t('sidebar.error.credentialsRequired'));
        }

        const authData = {
          Username: username,
          Pw: password,
        };

        debugLog('Auth URL: ' + authUrl);
        debugLog('Auth data', {
          Username: username,
          Pw: '[HIDDEN]',
        });

        const httpClient = this.getHttpClient();
        try {
          debugLog('Checking server reachability...');
          const publicInfoResponse = await httpClient.get(`${serverUrl}/System/Info/Public`);
          debugLog('Server public info', {
            status: publicInfoResponse.status,
            serverName: publicInfoResponse?.data?.ServerName,
            version: publicInfoResponse?.data?.Version,
            startupWizardCompleted: publicInfoResponse?.data?.StartupWizardCompleted,
          });
          debugLog('Server is reachable');
        } catch (serverError) {
          debugLog('Server reachability check failed: ' + serverError);
          debugLog('Error details', {
            message: serverError.message,
            status: serverError.status,
            statusText: serverError.statusText,
          });
          debugLog('Warning: Server reachability check failed, but proceeding with authentication');
        }

        const response = await httpClient.post(authUrl, {
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: this.buildAuthorizationHeader(undefined, serverUrl),
          },
          data: JSON.stringify(authData),
        });

        debugLog('Auth response status: ' + response.status);
        debugLog('Auth response data', {
          hasAccessToken: !!response?.data?.AccessToken,
          userId: response?.data?.User?.Id,
          userName: response?.data?.User?.Name,
          serverId: response?.data?.ServerId,
        });
        debugLog('Auth response headers', {
          headerCount: response?.headers ? Object.keys(response.headers).length : 0,
        });

        if (response.data && response.data.AccessToken) {
          debugLog('Authentication successful');
          let serverName = serverUrl;
          let publicInfo = {};
          try {
            const infoResponse = await httpClient.get(`${serverUrl}/System/Info/Public`);
            publicInfo =
              (infoResponse.data && typeof infoResponse.data === 'object' && infoResponse.data) ||
              {};
            if (publicInfo.ServerName) {
              serverName = publicInfo.ServerName;
            }
          } catch (infoError) {
            debugLog('Could not get server info: ' + infoError);
          }

          return {
            success: true,
            user: response.data.User,
            accessToken: response.data.AccessToken,
            serverName: serverName,
            jellyfinServerId: publicInfo.Id || response.data.ServerId || null,
            version: publicInfo.Version || null,
          };
        }

        debugLog('Authentication failed - no access token in response');
        debugLog('Response data details', {
          responseKeys: response?.data ? Object.keys(response.data) : [],
        });

        if (response.data && response.data.error) {
          return {
            success: false,
            error: t('sidebar.error.authFailedReason', { reason: response.data.error }),
          };
        }
        if (response.status === 401) {
          return {
            success: false,
            error: t('sidebar.error.invalidCredentials'),
          };
        }
        if (response.status === 403) {
          return {
            success: false,
            error: t('sidebar.error.forbidden'),
          };
        }
        if (response.status === 404) {
          return {
            success: false,
            error: t('sidebar.error.authEndpointNotFound'),
          };
        }
        return {
          success: false,
          error: t('sidebar.error.authFailedStatus', { status: response.status }),
        };
      } catch (error) {
        debugLog('Auth error details:', error);
        debugLog('Auth error message:', error.message);
        debugLog('Auth error status:', error.status);
        debugLog('Auth error statusText:', error.statusText);

        return {
          success: false,
          error: describeAuthError(error),
        };
      }
    },
  };
};
