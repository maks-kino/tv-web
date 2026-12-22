(function () {
  const STORAGE_ACCOUNT = "maxtv_account_v1";
  const STORAGE_CUSTOM_PROXY = "maxtv_hls_proxy_v1";
  const DEFAULT_WORKER_PROXY = "https://black-union-8272.sidorenko-maks.workers.dev/?url=";
  const MOBILE_TEST_STREAM_URL = "http://ottlinks.club/high/2neuk5sz8p/53.m3u8";

  let account = localStorage.getItem(STORAGE_ACCOUNT) || "Гость";
  let channels = [];
  let favorites = [];
  let savedPlaylists = [];
  let activePlaylistId = null;
  let activeFolder = "__ALL__";
  let viewMode = "list";
  let channelSearchQuery = "";
  let hls = null;
  let hlsFallbackTried = false;
  let mediaRecoverTried = false;
  let manifestRetryTried = false;
  let proxyRetryIndex = 0;
  let mobileStallTimer = null;
  let activeStreamToken = 0;
  let streamStartedAt = 0;
  const blockedProxies = new Set();

  let playQueue = [];
  let playIndex = -1;
  let returnScrollY = 0;
  let returnChannelKey = "";
  let isPlayerOpen = false;
  let historyPushed = false;
  let osdTimer = null;

  let touchStartX = 0;
  let touchStartY = 0;
  let touchActive = false;

  const accountLabel = document.getElementById("accountLabel");
  const accountInput = document.getElementById("accountInput");
  const uploadControls = document.getElementById("uploadControls");
  const activeSourceBox = document.getElementById("activeSourceBox");
  const activeSourceText = document.getElementById("activeSourceText");
  const savedPlaylistsBar = document.getElementById("savedPlaylistsBar");
  const folderList = document.getElementById("folderList");
  const channelList = document.getElementById("channelList");
  const channelColTitle = document.getElementById("channelColTitle");
  const playerStage = document.getElementById("playerStage");
  const playerCloseBtn = document.getElementById("playerCloseBtn");
  const osdBadge = document.getElementById("osdBadge");
  const osdTitle = document.getElementById("osdTitle");
  const osdSub = document.getElementById("osdSub");
  const videoEl = document.getElementById("videoEl");

  function setStatus(msg, kind, timeoutMs) {
    if (window.TVApp && typeof window.TVApp.setStatus === "function") {
      window.TVApp.setStatus(msg, kind || "info", timeoutMs || 7000);
    }
  }

  function currentAccountName() {
    if (window.MaxTVAuth && typeof window.MaxTVAuth.getAccountLabel === "function") {
      return window.MaxTVAuth.getAccountLabel();
    }
    return account || "Гость";
  }

  function userKey(suffix) {
    return `maxtv_${encodeURIComponent(currentAccountName())}_${suffix}`;
  }

  function setHidden(node, hidden) {
    if (!node) return;
    node.classList.toggle("hidden", Boolean(hidden));
  }

  function isMobileDevice() {
    return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "") || window.innerWidth <= 680;
  }

  function isHttpsPage() {
    return typeof location !== "undefined" && location.protocol === "https:";
  }

  function clearMobileStallTimer() {
    if (mobileStallTimer) {
      clearTimeout(mobileStallTimer);
      mobileStallTimer = null;
    }
  }

  function isAlreadyProxied(url) {
    return /workers\.dev\/\?url=/i.test(url || "") || /[?&]url=/i.test(url || "");
  }

  function ensureChannelHeaderControls() {
    if (!channelColTitle) return;

    const btnList = document.getElementById("btnViewList");
    const btnGrid = document.getElementById("btnViewGrid");
    const parent = channelColTitle.parentElement;

    if (parent) {
      parent.classList.add("iptv-channels-header");
      let leftCluster = parent.querySelector(".iptv-header-left");
      if (!leftCluster) {
        leftCluster = document.createElement("div");
        leftCluster.className = "iptv-header-left";
        parent.insertBefore(leftCluster, channelColTitle);
        leftCluster.appendChild(channelColTitle);
      }
      if (btnList && btnList.parentElement !== leftCluster) leftCluster.appendChild(btnList);
      if (btnGrid && btnGrid.parentElement !== leftCluster) leftCluster.appendChild(btnGrid);

      let searchWrap = document.getElementById("iptvSearchWrap");
      if (!searchWrap) {
        searchWrap = document.createElement("div");
        searchWrap.id = "iptvSearchWrap";
        searchWrap.className = "iptv-search-wrap";

        const input = document.createElement("input");
        input.type = "search";
        input.id = "iptvChannelSearch";
        input.className = "iptv-search-input";
        input.placeholder = "Поиск по каналам...";
        input.setAttribute("aria-label", "Поиск по каналам");
        input.addEventListener("input", () => {
          channelSearchQuery = input.value.trim();
          renderTree(true);
        });

        const clearBtn = document.createElement("button");
        clearBtn.type = "button";
        clearBtn.id = "iptvChannelSearchClear";
        clearBtn.className = "iptv-search-clear";
        clearBtn.title = "Очистить поиск";
        clearBtn.textContent = "×";
        clearBtn.addEventListener("click", () => {
          input.value = "";
          channelSearchQuery = "";
          renderTree(true);
          input.focus();
        });

        searchWrap.append(input, clearBtn);
        parent.insertAdjacentElement("afterend", searchWrap);
      }
    }

    if (btnList) {
      btnList.classList.add("view-mode-btn");
      btnList.setAttribute("aria-label", "Список");
      btnList.title = "Список";
      btnList.innerHTML =
        '<svg viewBox="0 0 20 20" aria-hidden="true">' +
        '<rect x="3" y="4.5" width="14" height="2.2" rx="1.1"></rect>' +
        '<rect x="3" y="8.9" width="14" height="2.2" rx="1.1"></rect>' +
        '<rect x="3" y="13.3" width="14" height="2.2" rx="1.1"></rect>' +
        "</svg>";
      btnList.classList.toggle("active", viewMode === "list");
    }
    if (btnGrid) {
      btnGrid.classList.add("view-mode-btn");
      btnGrid.setAttribute("aria-label", "Плитка");
      btnGrid.title = "Плитка";
      btnGrid.innerHTML =
        '<svg viewBox="0 0 20 20" aria-hidden="true">' +
        '<rect x="3.5" y="3.5" width="5.2" height="5.2" rx="1.3"></rect>' +
        '<rect x="11.3" y="3.5" width="5.2" height="5.2" rx="1.3"></rect>' +
        '<rect x="3.5" y="11.3" width="5.2" height="5.2" rx="1.3"></rect>' +
        '<rect x="11.3" y="11.3" width="5.2" height="5.2" rx="1.3"></rect>' +
        "</svg>";
      btnGrid.classList.toggle("active", viewMode === "grid");
    }
  }

  window.MaxTV = window.MaxTV || {};
  window.MaxTV.getAccount = currentAccountName;
  window.MaxTV.userKey = userKey;
  window.MaxTV.setHlsProxy = function (prefix) {
    try {
      if (prefix) localStorage.setItem(STORAGE_CUSTOM_PROXY, String(prefix).trim());
      else localStorage.removeItem(STORAGE_CUSTOM_PROXY);
      blockedProxies.clear();
    } catch (_) {}
  };

  function resolveSavedFolder(preferredFolder) {
    if (preferredFolder === "__FAV__" && favorites.length > 0) return "__FAV__";
    if (preferredFolder === "__ALL__") return "__ALL__";
    if (preferredFolder && channels.some((c) => (c.group || "Без папки") === preferredFolder)) {
      return preferredFolder;
    }
    return favorites.length > 0 ? "__FAV__" : "__ALL__";
  }

  function loadUserState() {
    account = currentAccountName();
    if (accountLabel) accountLabel.textContent = `Профиль: ${account}`;
    if (accountInput) accountInput.value = account === "Гость" ? "" : account;

    try {
      favorites = JSON.parse(localStorage.getItem(userKey("fav_v1")) || "[]");
      if (!Array.isArray(favorites)) favorites = [];
    } catch (_) { favorites = []; }

    try {
      savedPlaylists = JSON.parse(localStorage.getItem(userKey("playlists_v1")) || "[]");
      if (!Array.isArray(savedPlaylists)) savedPlaylists = [];
    } catch (_) { savedPlaylists = []; }

    const lastState = (window.TVApp && typeof window.TVApp.getLastState === "function")
      ? window.TVApp.getLastState()
      : { tab: "movies", collectionId: "", folder: "__ALL__" };

    const lastId = localStorage.getItem(userKey("active_pl_v1"));
    const found = savedPlaylists.find((p) => p.id === lastId) || savedPlaylists[0];
    if (found) {
      activateSavedPlaylist(found.id, false, lastState.folder);
    } else {
      activePlaylistId = null;
      channels = [];
      activeFolder = resolveSavedFolder(lastState.folder);
      setHidden(uploadControls, false);
      setHidden(activeSourceBox, true);
      renderSavedBar();
      renderTree();
    }

    if (typeof window.MaxTV.onAccountChange === "function") {
      window.MaxTV.onAccountChange(account);
    }
  }

  function saveUserPlaylists() {
    try { localStorage.setItem(userKey("playlists_v1"), JSON.stringify(savedPlaylists)); } catch (_) {}
  }

  function saveFavorites() {
    try { localStorage.setItem(userKey("fav_v1"), JSON.stringify(favorites)); } catch (_) {}
    if (window.TVApp && typeof window.TVApp.syncFavoritesToCloud === "function") {
      window.TVApp.syncFavoritesToCloud(favorites);
    }
  }

  function favKey(ch) {
    return `${ch.tvgId || ""}|||${ch.name}|||${ch.url}`;
  }

  function isFav(ch) {
    return favorites.some((f) => f.key === favKey(ch));
  }

  function toggleFav(ch) {
    const key = favKey(ch);
    const idx = favorites.findIndex((f) => f.key === key);
    if (idx >= 0) {
      favorites.splice(idx, 1);
      if (activeFolder === "__FAV__" && favorites.length === 0) activeFolder = "__ALL__";
    } else {
      favorites.push({
        key,
        tvgId: ch.tvgId || "",
        name: ch.name,
        group: ch.group || "Без папки",
        url: ch.url,
        logo: ch.logo || ""
      });
    }
    saveFavorites();
    persistFolderState();
    renderTree();
  }

  function persistFolderState() {
    if (window.TVApp && typeof window.TVApp.saveLastState === "function") {
      window.TVApp.saveLastState({ tab: "iptv", folder: activeFolder });
    }
  }

  function extractAttr(line, name) {
    const m = line.match(new RegExp(`${name}="([^"]*)"`, "i"));
    return m ? m[1].trim() : "";
  }

  function resolveUrl(rawUrl, baseUrl) {
    if (!rawUrl) return "";
    if (!baseUrl) return rawUrl;
    try { return new URL(rawUrl, baseUrl).href; } catch (_) { return rawUrl; }
  }

  function parseM3U(text, fallbackGroup, baseUrl) {
    const lines = text.split(/\r?\n/);
    const out = [];
    let cur = null;
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith("#EXTM3U")) continue;
      if (line.startsWith("#EXTINF:")) {
        const group = extractAttr(line, "group-title") || fallbackGroup || "Без папки";
        const logo = resolveUrl(extractAttr(line, "tvg-logo"), baseUrl);
        const rawTvgId = extractAttr(line, "tvg-id");
        const tvgId = rawTvgId === "0" ? "" : rawTvgId;
        const idx = line.lastIndexOf(",");
        const name = idx >= 0 ? line.slice(idx + 1).trim() : "Канал";
        cur = { tvgId, name, group, url: "", logo };
      } else if (!line.startsWith("#") && cur) {
        cur.url = line;
        out.push(cur);
        cur = null;
      }
    }
    return out;
  }

  function registerAndActivatePlaylist(name, sourceType, list, url) {
    const id = `${sourceType}:${name}`;
    const existing = savedPlaylists.find((p) => p.id === id);
    const record = { id, name, sourceType, url: url || "", channels: list };
    if (existing) Object.assign(existing, record);
    else savedPlaylists.unshift(record);
    saveUserPlaylists();
    activateSavedPlaylist(id, true, "__ALL__");
  }

  function activateSavedPlaylist(id, persistActive, preferredFolder) {
    const pl = savedPlaylists.find((p) => p.id === id);
    if (!pl) return;
    activePlaylistId = pl.id;
    channels = pl.channels || [];
    activeFolder = resolveSavedFolder(preferredFolder || "__ALL__");
    if (persistActive) {
      try { localStorage.setItem(userKey("active_pl_v1"), pl.id); } catch (_) {}
    }
    setHidden(uploadControls, true);
    setHidden(activeSourceBox, false);
    if (activeSourceText) activeSourceText.textContent = `Источник: ${pl.name}`;
    renderSavedBar();
    renderTree();
  }

  function clearActiveSource() {
    activePlaylistId = null;
    channels = [];
    activeFolder = favorites.length > 0 ? "__FAV__" : "__ALL__";
    try { localStorage.removeItem(userKey("active_pl_v1")); } catch (_) {}
    const urlInput = document.getElementById("urlInput");
    if (urlInput) urlInput.value = "";
    setHidden(uploadControls, false);
    setHidden(activeSourceBox, true);
    if (activeSourceText) activeSourceText.textContent = "";
    renderSavedBar();
    renderTree();
  }

  function deleteSavedPlaylist(id) {
    savedPlaylists = savedPlaylists.filter((p) => p.id !== id);
    saveUserPlaylists();
    if (activePlaylistId === id) clearActiveSource();
    else renderSavedBar();
  }

  function renderSavedBar() {
    if (!savedPlaylistsBar) return;
    savedPlaylistsBar.innerHTML = "";
    if (!savedPlaylists.length) return;
    const title = document.createElement("span");
    title.className = "account-tag";
    title.textContent = "Сохранённые плейлисты:";
    savedPlaylistsBar.appendChild(title);
    for (const pl of savedPlaylists) {
      const chip = document.createElement("div");
      chip.className = "saved-chip" + (pl.id === activePlaylistId ? " active" : "");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "label-btn";
      btn.textContent = `${pl.name} (${(pl.channels || []).length})`;
      btn.onclick = () => activateSavedPlaylist(pl.id, true, activeFolder);
      const del = document.createElement("button");
      del.type = "button";
      del.title = "Удалить из сохранённых";
      del.textContent = "×";
      del.onclick = () => deleteSavedPlaylist(pl.id);
      chip.append(btn, del);
      savedPlaylistsBar.appendChild(chip);
    }
  }

  function createLogoBadge(ch) {
    const box = document.createElement("div");
    box.className = "logo-badge";
    const words = (ch.name || "TV").trim().split(/\s+/);
    const initials = (words.length > 1
      ? words.slice(0, 2).map((w) => w[0]).join("")
      : (ch.name || "TV").slice(0, 3)).toUpperCase();
    box.textContent = initials;
    if (ch.logo) {
      const img = document.createElement("img");
      img.src = ch.logo;
      img.alt = ch.name || "";
      img.referrerPolicy = "no-referrer";
      img.onerror = () => { img.remove(); box.textContent = initials; };
      box.textContent = "";
      box.appendChild(img);
    }
    return box;
  }

  function getVisibleChannels() {
    let list;
    if (activeFolder === "__FAV__") list = favorites;
    else if (activeFolder === "__ALL__") list = channels;
    else list = channels.filter((c) => (c.group || "Без папки") === activeFolder);

    const q = channelSearchQuery.toLowerCase();
    if (!q) return list;
    return list.filter((c) => {
      const name = String(c.name || "").toLowerCase();
      const group = String(c.group || "").toLowerCase();
      return name.includes(q) || group.includes(q);
    });
  }

  function renderTree(preserveSearchFocus) {
    if (!folderList || !channelList || !channelColTitle) return;

    const counts = new Map();
    for (const ch of channels) {
      const g = ch.group || "Без папки";
      counts.set(g, (counts.get(g) || 0) + 1);
    }
    const folders = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
    folderList.innerHTML = "";

    if (favorites.length > 0) {
      const favDiv = document.createElement("div");
      favDiv.className = "folder-row fav-folder" + (activeFolder === "__FAV__" ? " active" : "");
      favDiv.innerHTML = `<span>★ Избранное</span><strong>${favorites.length}</strong>`;
      favDiv.onclick = () => { activeFolder = "__FAV__"; persistFolderState(); renderTree(); };
      folderList.appendChild(favDiv);
    }
    if (channels.length > 0) {
      const allDiv = document.createElement("div");
      allDiv.className = "folder-row" + (activeFolder === "__ALL__" ? " active" : "");
      allDiv.innerHTML = `<span>Все каналы</span><strong>${channels.length}</strong>`;
      allDiv.onclick = () => { activeFolder = "__ALL__"; persistFolderState(); renderTree(); };
      folderList.appendChild(allDiv);
    }
    for (const [grp, cnt] of folders) {
      const div = document.createElement("div");
      div.className = "folder-row" + (activeFolder === grp ? " active" : "");
      div.innerHTML = `<span>${grp}</span><strong>${cnt}</strong>`;
      div.onclick = () => { activeFolder = grp; persistFolderState(); renderTree(); };
      folderList.appendChild(div);
    }

    const visible = getVisibleChannels();
    channelColTitle.textContent = `Каналы (${visible.length})`;

    ensureChannelHeaderControls();
    const clearBtn = document.getElementById("iptvChannelSearchClear");
    if (clearBtn) clearBtn.classList.toggle("visible", Boolean(channelSearchQuery));
    if (!preserveSearchFocus) {
      const input = document.getElementById("iptvChannelSearch");
      if (input && input.value !== channelSearchQuery) input.value = channelSearchQuery;
    }

    channelList.className = viewMode === "grid" ? "channels-grid" : "channels-list";
    channelList.innerHTML = "";

    if (!visible.length) {
      channelList.innerHTML = channelSearchQuery
        ? `<div style="color:var(--muted)">Каналы по запросу «${channelSearchQuery}» не найдены.</div>`
        : `<div style="color:var(--muted)">Загрузите файл плейлиста или укажите ссылку.</div>`;
      return;
    }

    for (let i = 0; i < visible.length; i++) {
      const ch = visible[i];
      const key = favKey(ch);
      const isFocused = returnChannelKey && returnChannelKey === key;

      const favBtn = document.createElement("button");
      favBtn.type = "button";
      favBtn.className = "fav-btn" + (isFav(ch) ? " active" : "");
      favBtn.textContent = isFav(ch) ? "★" : "☆";
      favBtn.onclick = () => toggleFav(ch);

      const watchBtn = document.createElement("button");
      watchBtn.type = "button";
      watchBtn.className = "primary";
      watchBtn.textContent = "Смотреть";
      watchBtn.onclick = () => openPlayer(visible, i);

      const meta = document.createElement("div");
      meta.className = "channel-meta";
      meta.textContent = ch.group || "Без папки";

      if (viewMode === "grid") {
        const card = document.createElement("div");
        card.className = "channel-card" + (isFocused ? " focused" : "");
        card.dataset.key = key;
        const top = document.createElement("div");
        top.className = "card-top";
        const text = document.createElement("div");
        const title = document.createElement("div");
        title.className = "channel-name";
        title.textContent = ch.name;
        text.append(title, meta);
        top.append(favBtn, createLogoBadge(ch), text);
        card.append(top, watchBtn);
        channelList.appendChild(card);
      } else {
        const row = document.createElement("div");
        row.className = "channel-row" + (isFocused ? " focused" : "");
        row.dataset.key = key;
        const info = document.createElement("div");
        const title = document.createElement("div");
        title.className = "channel-name";
        title.textContent = ch.name;
        info.append(title, meta);
        row.append(favBtn, createLogoBadge(ch), info, watchBtn);
        channelList.appendChild(row);
      }
    }
  }

  function showOsd(ch, index, total) {
    if (!osdBadge || !osdTitle || !osdSub) return;
    if (osdTimer) clearTimeout(osdTimer);
    osdTitle.textContent = ch.name || "Канал";
    osdSub.textContent = `${index + 1} / ${total} • ${ch.group || "Без папки"}`;
    osdBadge.classList.add("visible");
    osdTimer = setTimeout(() => { osdBadge.classList.remove("visible"); osdTimer = null; }, 3000);
  }

  function destroyPlayer() {
    clearMobileStallTimer();
    if (hls) {
      try { hls.destroy(); } catch (_) {}
      hls = null;
    }
    if (!videoEl) return;
    videoEl.pause();
    videoEl.removeAttribute("src");
    videoEl.innerHTML = "";
    videoEl.load();
  }

  function isHlsUrl(url) {
    return /\.m3u8($|\?)/i.test(url) || /\/hls\//i.test(url) || /format=m3u8/i.test(url) || /type=m3u8/i.test(url) || /m3u8/i.test(url);
  }

  function getProxyList(includeBlocked) {
    const list = [];
    const cfgObj = window.TV_CONFIG || {};
    try {
      const saved = String(localStorage.getItem(STORAGE_CUSTOM_PROXY) || "").trim();
      if (saved) list.push(saved);
    } catch (_) {}
    if (Array.isArray(window.MAXTV_HLS_PROXIES)) {
      for (const p of window.MAXTV_HLS_PROXIES) if (p) list.push(String(p).trim());
    }
    if (Array.isArray(cfgObj.hlsProxies)) {
      for (const p of cfgObj.hlsProxies) if (p) list.push(String(p).trim());
    }
    const single = String(window.MAXTV_HLS_PROXY || cfgObj.hlsProxy || "").trim();
    if (single) list.push(single);
    if (!list.length) list.push(DEFAULT_WORKER_PROXY);
    const unique = Array.from(new Set(list));
    if (includeBlocked) return unique;
    const filtered = unique.filter((p) => !blockedProxies.has(p));
    return filtered.length ? filtered : unique;
  }

  function applyProxyPrefix(prefix, url) {
    if (!prefix || !url || isAlreadyProxied(url) || url.startsWith(prefix)) return url;
    try {
      new URL(prefix);
    } catch (_) {
      return url;
    }
    if (prefix.includes("{url}")) {
      return prefix.replace("{url}", encodeURIComponent(url));
    }
    return prefix + encodeURIComponent(url);
  }

  function tryPlayPlayPromise() {
    if (!videoEl) return;
    const p = videoEl.play();
    if (p && typeof p.catch === "function") p.catch(() => {});
  }

  function tryNativeHlsFallback(token, url, chName) {
    if (!videoEl || !url) return false;
    if (isHttpsPage() && /^http:\/\//i.test(url)) return false;
    if (hls) {
      try { hls.destroy(); } catch (_) {}
      hls = null;
    }
    videoEl.src = url;
    setStatus(`Нативный плеер для «${chName}»...`, "info", 5000);
    videoEl.addEventListener("loadedmetadata", () => {
      if (token !== activeStreamToken) return;
      clearMobileStallTimer();
      tryPlayPlayPromise();
    }, { once: true });
    tryPlayPlayPromise();
    return true;
  }

  function tryNextMobileFallback(token, chName, originalUrl) {
    if (!originalUrl || hlsFallbackTried) return false;
    hlsFallbackTried = true;

    const httpsDirect = originalUrl.replace(/^http:\/\//i, "https://");
    if (httpsDirect !== originalUrl && startHlsStream(token, httpsDirect, chName, httpsDirect, "")) {
      return true;
    }
    if (!isHttpsPage() && startHlsStream(token, originalUrl, chName, originalUrl, "")) {
      return true;
    }
    if (videoEl && videoEl.canPlayType("application/vnd.apple.mpegurl")) {
      const nativeUrl = isHttpsPage() ? httpsDirect : originalUrl;
      return tryNativeHlsFallback(token, nativeUrl, chName);
    }
    return false;
  }

  function armMobileStallWatchdog(token, chName, activeUrl, originalUrl) {
    clearMobileStallTimer();
    if (!isMobileDevice() || !videoEl) return;
    mobileStallTimer = setTimeout(() => {
      if (token !== activeStreamToken || !isPlayerOpen || !videoEl) return;
      if (videoEl.readyState >= 2 && !videoEl.paused) return;
      if (!tryNextMobileFallback(token, chName, originalUrl)) {
        setStatus(`Мобильная сеть: прокси не ответил за 5.5 с (${activeUrl}).`, "error", 8000);
      }
    }, 5500);
  }

  function startHlsStream(token, url, chName, originalUrl, proxyPrefixUsed) {
    if (!window.Hls || !window.Hls.isSupported() || !videoEl) return false;
    if (hls) {
      try { hls.destroy(); } catch (_) {}
      hls = null;
    }
    mediaRecoverTried = false;
    streamStartedAt = Date.now();
    const mobile = isMobileDevice();
    hls = new window.Hls({
      enableWorker: !mobile,
      lowLatencyMode: false,
      backBufferLength: mobile ? 15 : 30,
      manifestLoadingTimeOut: mobile ? 6000 : 12000,
      manifestLoadingMaxRetry: mobile ? 0 : 3,
      manifestLoadingRetryDelay: 800,
      fragLoadingTimeOut: mobile ? 12000 : 15000,
      xhrSetup: function (xhr) {
        xhr.withCredentials = false;
      }
    });
    hls.loadSource(url);
    hls.attachMedia(videoEl);
    armMobileStallWatchdog(token, chName, url, originalUrl);

    hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
      if (token !== activeStreamToken) return;
      clearMobileStallTimer();
      tryPlayPlayPromise();
    });

    hls.on(window.Hls.Events.ERROR, (_, data) => {
      if (token !== activeStreamToken || !data || !data.fatal || !hls) return;
      clearMobileStallTimer();
      const details = data.details || "error";
      const code = data.response && data.response.code ? ` HTTP ${data.response.code}` : "";
      const elapsedMs = Date.now() - streamStartedAt;
      const isInstantProxyTypeError = Boolean(proxyPrefixUsed) && elapsedMs <= 2000 && (!data.response || data.response.code === 0);

      if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR) {
        if (isInstantProxyTypeError) {
          blockedProxies.add(proxyPrefixUsed);
        }

        const shouldRetry = !manifestRetryTried && (!data.response || data.response.code === 429 || data.response.code >= 500);
        if (details === window.Hls.ErrorDetails.MANIFEST_LOAD_ERROR && shouldRetry) {
          manifestRetryTried = true;
          const sep = url.includes("?") ? "&" : "?";
          const retryUrl = `${url}${sep}_t=${Date.now()}`;
          try { hls.destroy(); } catch (_) {}
          hls = null;
          setStatus(`Манифест «${chName}»${code} — повтор...`, "info", 3500);
          startHlsStream(token, retryUrl, chName, originalUrl, proxyPrefixUsed);
          return;
        }

        const proxies = getProxyList(false);
        if (originalUrl && !isAlreadyProxied(url) && proxyRetryIndex < proxies.length) {
          const prefix = proxies[proxyRetryIndex++];
          const proxiedUrl = applyProxyPrefix(prefix, originalUrl);
          try { hls.destroy(); } catch (_) {}
          hls = null;
          setStatus(`Сеть/CORS: пробуем прокси #${proxyRetryIndex} для «${chName}»...`, "info", 3500);
          startHlsStream(token, proxiedUrl, chName, originalUrl, prefix);
          return;
        }

        if (mobile && tryNextMobileFallback(token, chName, originalUrl)) {
          setStatus(`Пробуем запасной маршрут для «${chName}»...`, "info", 4000);
          return;
        }

        const reason = isInstantProxyTypeError
          ? `прокси заблокирован/недоступен в мобильной сети (${elapsedMs} мс)`
          : `${details}${code}`;
        setStatus(`Ошибка «${chName}»: ${reason}.`, "error", 8500);
        try { hls.destroy(); } catch (_) {}
        hls = null;
      } else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR && !mediaRecoverTried) {
        mediaRecoverTried = true;
        try { hls.recoverMediaError(); } catch (_) {}
      } else {
        setStatus(`Поток «${chName}» недоступен (${details}${code}).`, "error", 6000);
        try { hls.destroy(); } catch (_) {}
        hls = null;
      }
    });

    return true;
  }

  async function probeProxyReachability(prefix, targetUrl) {
    if (!prefix || typeof fetch !== "function") return true;
    const probeUrl = applyProxyPrefix(prefix, targetUrl);
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 2500) : null;
    try {
      const resp = await fetch(probeUrl, {
        method: "GET",
        mode: "cors",
        cache: "no-store",
        signal: ctrl ? ctrl.signal : undefined
      });
      return resp.ok || resp.status === 206 || resp.status === 403 || resp.status === 404;
    } catch (_) {
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function playChannelAt(index) {
    if (!playQueue.length || !videoEl) return;
    const len = playQueue.length;
    playIndex = ((index % len) + len) % len;
    const ch = playQueue[playIndex];
    const token = ++activeStreamToken;
    returnChannelKey = favKey(ch);
    hlsFallbackTried = false;
    mediaRecoverTried = false;
    manifestRetryTried = false;
    proxyRetryIndex = 0;
    blockedProxies.clear();
    showOsd(ch, playIndex, len);
    destroyPlayer();

    const url = (ch.url || "").trim();
    if (!url || !/^https?:\/\//i.test(url)) {
      setStatus("Некорректная ссылка потока у канала «" + (ch.name || "Канал") + "».", "error", 4500);
      return;
    }

    const proxies = getProxyList(false);
    const needsProxy = /^http:\/\//i.test(url) && isHttpsPage() && !isAlreadyProxied(url) && proxies.length > 0;
    let activePrefix = needsProxy ? proxies[proxyRetryIndex++] : "";

    if (needsProxy && isMobileDevice() && activePrefix) {
      const reachable = await probeProxyReachability(activePrefix, url);
      if (token !== activeStreamToken) return;
      if (!reachable) {
        blockedProxies.add(activePrefix);
        const nextPrefix = proxies.find((p) => !blockedProxies.has(p));
        if (nextPrefix) {
          activePrefix = nextPrefix;
        } else {
          setStatus(`Мобильная сеть: прокси недоступен, пробуем прямой HTTPS для «${ch.name || "Канал"}»...`, "info", 4500);
          const httpsDirect = url.replace(/^http:\/\//i, "https://");
          if (isHlsUrl(httpsDirect) && startHlsStream(token, httpsDirect, ch.name || "Канал", httpsDirect, "")) return;
        }
      }
    }

    const startUrl = activePrefix ? applyProxyPrefix(activePrefix, url) : url;

    if (isHlsUrl(url) && startHlsStream(token, startUrl, ch.name || "Канал", url, activePrefix)) return;

    if (isHlsUrl(url) && videoEl.canPlayType("application/vnd.apple.mpegurl")) {
      tryNativeHlsFallback(token, startUrl, ch.name || "Канал");
      return;
    }

    const source = document.createElement("source");
    source.src = startUrl;
    if (/\.mp4($|\?)/i.test(url)) source.type = "video/mp4";
    else if (/\.webm($|\?)/i.test(url)) source.type = "video/webm";
    else if (/\.ts($|\?)/i.test(url)) source.type = "video/mp2t";
    videoEl.appendChild(source);
    videoEl.src = startUrl;
    armMobileStallWatchdog(token, ch.name || "Канал", startUrl, url);
    videoEl.addEventListener("loadedmetadata", () => {
      if (token !== activeStreamToken) return;
      clearMobileStallTimer();
      tryPlayPlayPromise();
    }, { once: true });
    tryPlayPlayPromise();
  }

  function openPlayer(queue, index) {
    if (!playerStage) return;
    returnScrollY = window.scrollY || window.pageYOffset || 0;
    playQueue = queue.slice();
    isPlayerOpen = true;
    persistFolderState();
    try { history.pushState({ maxtvPlayer: true }, "", location.href); historyPushed = true; } catch (_) { historyPushed = false; }
    playerStage.classList.add("open");
    playChannelAt(index);
  }

  function stepChannel(delta) {
    if (!isPlayerOpen || !playQueue.length) return;
    playChannelAt(playIndex + delta);
  }

  function closePlayer(fromPopState) {
    if (!isPlayerOpen) return;
    isPlayerOpen = false;
    activeStreamToken++;
    if (osdTimer) { clearTimeout(osdTimer); osdTimer = null; }
    if (osdBadge) osdBadge.classList.remove("visible");
    destroyPlayer();
    if (playerStage) playerStage.classList.remove("open");
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsEl) {
      if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
      else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
    }
    if (!fromPopState && historyPushed) { historyPushed = false; try { history.back(); } catch (_) {} }
    else historyPushed = false;
    renderTree();
    requestAnimationFrame(() => {
      window.scrollTo(0, returnScrollY);
      if (returnChannelKey && channelList) {
        const target = channelList.querySelector(`[data-key="${CSS.escape(returnChannelKey)}"]`);
        const btn = target && target.querySelector("button.primary");
        if (btn) btn.focus({ preventScroll: true });
      }
    });
  }

  if (playerCloseBtn) playerCloseBtn.addEventListener("click", () => closePlayer(false));

  if (videoEl) {
    videoEl.addEventListener("playing", clearMobileStallTimer);
    videoEl.addEventListener("canplay", clearMobileStallTimer);

    videoEl.addEventListener("error", () => {
      if (!isPlayerOpen || !playQueue.length) return;
      clearMobileStallTimer();
      const ch = playQueue[playIndex] || {};
      const url = (ch.url || "").trim();
      const err = videoEl.error;
      const code = err ? err.code : 0;

      if (code === 4 && !hls && !hlsFallbackTried && url && window.Hls && window.Hls.isSupported()) {
        hlsFallbackTried = true;
        const proxies = getProxyList(false);
        const activePrefix = (/^http:\/\//i.test(url) && isHttpsPage() && !isAlreadyProxied(url) && proxies.length)
          ? proxies[0]
          : "";
        const fallbackUrl = activePrefix ? applyProxyPrefix(activePrefix, url) : url;
        if (startHlsStream(activeStreamToken, fallbackUrl, ch.name || "Канал", url, activePrefix)) return;
      }

      let msg = "Ошибка воспроизведения потока.";
      if (code === 4) msg = "Видео в поддерживаемом формате или MIME-типе не найдено (поток недоступен, блокируется CORS или требует HLS).";
      else if (code === 2) msg = "Сетевая ошибка при загрузке потока.";
      else if (code === 3) msg = "Ошибка декодирования видеопотока.";
      setStatus(msg, "error", 6000);
    });
  }

  if (playerStage) {
    playerStage.addEventListener("touchstart", (e) => {
      if (!isPlayerOpen || !e.touches || e.touches.length !== 1) return;
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
      touchActive = true;
    }, { passive: true });

    playerStage.addEventListener("touchend", (e) => {
      if (!isPlayerOpen || !touchActive) return;
      touchActive = false;
      const t = e.changedTouches && e.changedTouches[0];
      if (!t) return;
      const dx = t.clientX - touchStartX;
      const dy = t.clientY - touchStartY;
      if (Math.abs(dx) >= 60 && Math.abs(dx) > Math.abs(dy) * 1.4) stepChannel(dx < 0 ? 1 : -1);
    }, { passive: true });
  }

  window.addEventListener("popstate", () => { if (isPlayerOpen) closePlayer(true); });
  document.addEventListener("keydown", (e) => {
    if (!isPlayerOpen) return;
    if (e.key === "ArrowRight" || e.key === "ChannelUp" || e.keyCode === 39 || e.keyCode === 427) { e.preventDefault(); stepChannel(1); return; }
    if (e.key === "ArrowLeft" || e.key === "ChannelDown" || e.keyCode === 37 || e.keyCode === 428) { e.preventDefault(); stepChannel(-1); return; }
    if (e.key === "Escape" || e.key === "Backspace" || e.key === "BrowserBack" || e.keyCode === 4 || e.keyCode === 461) { e.preventDefault(); closePlayer(false); }
  });

  const btnViewList = document.getElementById("btnViewList");
  const btnViewGrid = document.getElementById("btnViewGrid");
  ensureChannelHeaderControls();

  if (btnViewList) {
    btnViewList.addEventListener("click", () => { viewMode = "list"; ensureChannelHeaderControls(); renderTree(); });
  }
  if (btnViewGrid) {
    btnViewGrid.addEventListener("click", () => { viewMode = "grid"; ensureChannelHeaderControls(); renderTree(); });
  }

  const btnClearSource = document.getElementById("btnClearSource");
  if (btnClearSource) btnClearSource.addEventListener("click", clearActiveSource);

  const fileInput = document.getElementById("fileInput");
  if (fileInput) {
    fileInput.addEventListener("change", async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      try {
        const text = await f.text();
        registerAndActivatePlaylist(f.name, "file", parseM3U(text, "Без папки", ""), "");
        setStatus(`Загружен плейлист: ${f.name}`, "ok", 3000);
      } catch (err) {
        setStatus("Ошибка чтения M3U: " + (err && err.message ? err.message : err), "error", 4500);
      }
      e.target.value = "";
    });
  }

  const btnLoadUrl = document.getElementById("btnLoadUrl");
  if (btnLoadUrl) {
    btnLoadUrl.addEventListener("click", async () => {
      const urlInput = document.getElementById("urlInput");
      const url = urlInput ? urlInput.value.trim() : "";
      if (!url) return;
      try {
        let resp;
        try {
          resp = await fetch(url);
        } catch (netErr) {
          const proxies = getProxyList(false);
          if (!proxies.length) throw netErr;
          let lastErr = netErr;
          for (const prefix of proxies) {
            try {
              resp = await fetch(applyProxyPrefix(prefix, url));
              lastErr = null;
              break;
            } catch (pErr) {
              lastErr = pErr;
              if (pErr instanceof TypeError) blockedProxies.add(prefix);
            }
          }
          if (lastErr) throw lastErr;
        }
        const text = await resp.text();
        registerAndActivatePlaylist(url, "url", parseM3U(text, "Без папки", url), url);
        setStatus("Плейлист загружен.", "ok", 2500);
      } catch (err) {
        setStatus("Ошибка загрузки M3U (возможно CORS): " + (err && err.message ? err.message : err), "error", 5000);
      }
    });
  }

  const tabTestBtn = document.getElementById("tab-test");
  if (tabTestBtn) {
    tabTestBtn.addEventListener("click", () => {
      openPlayer([{ name: "Тест 53", group: "Тест", url: MOBILE_TEST_STREAM_URL }], 0);
    });
  }

  const tabPairs = [
    [["tabIptv", "tab-iptv"], "viewIptv"],
    [["tabMovies", "tab-movies"], "viewMovies"],
    [["tabTorrents", "tab-torrents"], "viewTorrents"]
  ];
  for (const [btnIds, viewId] of tabPairs) {
    for (const btnId of btnIds) {
      const btn = document.getElementById(btnId);
      if (!btn) continue;
      btn.addEventListener("click", () => {
        if (window.TVApp && typeof window.TVApp.switchMainTab === "function") {
          window.TVApp.switchMainTab(viewId);
        } else {
          for (const [ids, v] of tabPairs) {
            const sec = document.getElementById(v);
            if (sec) sec.classList.toggle("hidden", v !== viewId);
            for (const id of ids) {
              const b = document.getElementById(id);
              if (b) b.classList.toggle("active", b === btn);
            }
          }
        }
      });
    }
  }

  window.MaxTV.reloadUserState = loadUserState;
  loadUserState();
})();