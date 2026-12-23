(function () {
  const STORAGE_ACCOUNT = "maxtv_account_v1";
  const STORAGE_CUSTOM_PROXY = "maxtv_hls_proxy_v1";
  const DEFAULT_WORKER_PROXY = "https://black-union-8272.sidorenko-maks.workers.dev/?url=";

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
  let workerProxyTried = false;
  let proxyRetryIndex = 0;
  let activeStreamToken = 0;
  let streamStartedAt = 0;
  let waitHeartbeatTimer = null;
  let errorSeq = 0;
  let errorLogVisible = false;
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
  const btnToggleErrors = document.getElementById("btnToggleErrors");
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

  function syncErrorStackVisibility() {
    const pageStack = document.getElementById("iptvPageErrorStack");
    if (pageStack) {
      const shouldShow = Boolean(errorLogVisible && pageStack.childElementCount > 0);
      pageStack.classList.toggle("open", shouldShow);
      pageStack.style.display = shouldShow ? "block" : "none";
    }
    if (btnToggleErrors) {
      btnToggleErrors.textContent = errorLogVisible ? "Скрыть ошибки" : "Показать ошибки";
    }
  }

  function ensureErrorStack() {
    const oldPlayerStack = document.getElementById("iptvPlayerErrorStack");
    if (oldPlayerStack) oldPlayerStack.remove();

    let pageStack = document.getElementById("iptvPageErrorStack");
    if (!pageStack) {
      const iptvRoot = document.getElementById("viewIptv");
      pageStack = document.createElement("div");
      pageStack.id = "iptvPageErrorStack";
      pageStack.className = "iptv-error-stack";
      if (activeSourceBox && activeSourceBox.parentNode) {
        activeSourceBox.insertAdjacentElement("afterend", pageStack);
      } else if (iptvRoot) {
        iptvRoot.prepend(pageStack);
      }
    }
    syncErrorStackVisibility();
    return pageStack;
  }

  function pushPersistentLog(msg, kind) {
    const pageStack = ensureErrorStack();
    if (!pageStack) return;
    const now = new Date();
    const ts = now.toTimeString().slice(0, 8);
    const prefix = kind === "ok" ? "OK" : kind === "error" ? "ERR" : "INF";
    const line = `#${++errorSeq} [${ts}] [${prefix}] ${msg}`;

    const row = document.createElement("div");
    row.textContent = line;
    if (kind === "ok") row.style.color = "#86efac";
    else if (kind === "info") row.style.color = "#fde68a";
    pageStack.appendChild(row);
    pageStack.scrollTop = pageStack.scrollHeight;
    syncErrorStackVisibility();
  }

  function clearPersistentLog() {
    const pageStack = ensureErrorStack();
    if (!pageStack) return;
    pageStack.innerHTML = "";
    syncErrorStackVisibility();
  }

  function clearWaitHeartbeat() {
    if (waitHeartbeatTimer) {
      clearInterval(waitHeartbeatTimer);
      waitHeartbeatTimer = null;
    }
  }

  function armWaitHeartbeat(token) {
    clearWaitHeartbeat();
    waitHeartbeatTimer = setInterval(() => {
      if (token !== activeStreamToken || !isPlayerOpen || !videoEl) {
        clearWaitHeartbeat();
        return;
      }
      if (!videoEl.paused && videoEl.readyState >= 3) {
        clearWaitHeartbeat();
        return;
      }
      const sec = Math.round((Date.now() - streamStartedAt) / 1000);
      pushPersistentLog(`Буферизация ${sec} с (readyState=${videoEl.readyState})`, "info");
    }, 5000);
  }

  function setStatus(msg, kind, timeoutMs) {
    pushPersistentLog(msg, kind || "info");
    if (window.TVApp && typeof window.TVApp.setStatus === "function") {
      window.TVApp.setStatus(msg, kind || "info", timeoutMs || 60000);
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

  function detectPlaybackPlatform() {
    const ua = navigator.userAgent || "";
    const isTvUa = /SmartTV|SMART-TV|Web0S|WebOS|Tizen|BRAVIA|AFT|AppleTV|HbbTV|NetCast|Viera|CrKey|GoogleTV|Android TV/i.test(ua);
    const isMobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
    const hasTouch = (navigator.maxTouchPoints && navigator.maxTouchPoints > 0) ||
      ("ontouchstart" in window) ||
      (window.matchMedia && window.matchMedia("(pointer: coarse)").matches);

    if (isTvUa) return "tv";
    if (isMobileUa && window.innerWidth <= 680) return "mobile";
    if (isMobileUa && !hasTouch) return "mobile";
    if (hasTouch) return "tv";
    return "pc";
  }

  function isMobileDevice() {
    return detectPlaybackPlatform() === "mobile";
  }

  function isHttpsPage() {
    return typeof location !== "undefined" && location.protocol === "https:";
  }

  function isAlreadyProxied(url) {
    return /workers\.dev\/\?url=/i.test(url || "") || /[?&]url=/i.test(url || "");
  }

  function unwrapProxiedUrl(url) {
    if (!url) return "";
    try {
      const parsed = new URL(url);
      const inner = parsed.searchParams.get("url");
      if (inner) return decodeURIComponent(inner);
    } catch (_) {}
    const m = String(url).match(/[?&]url=([^&]+)/i);
    if (m) {
      try { return decodeURIComponent(m[1]); } catch (_) {}
    }
    return url;
  }

  function toHttpsDirect(url) {
    const raw = unwrapProxiedUrl(url);
    if (!raw) return "";
    return isHttpsPage() ? raw.replace(/^http:\/\//i, "https://") : raw;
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
  window.MaxTV.clearErrorLog = clearPersistentLog;
  window.MaxTV.closePlayer = () => closePlayer(false);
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
    errorLogVisible = false;
    syncErrorStackVisibility();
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
    clearWaitHeartbeat();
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

  function getProxyList() {
    const list = [];
    const cfgObj = window.TV_CONFIG || {};
    try {
      const saved = String(localStorage.getItem(STORAGE_CUSTOM_PROXY) || "").trim();
      if (saved && !blockedProxies.has(saved)) list.push(saved);
    } catch (_) {}
    if (Array.isArray(window.MAXTV_HLS_PROXIES)) {
      for (const p of window.MAXTV_HLS_PROXIES) {
        const cand = String(p || "").trim();
        if (cand && !blockedProxies.has(cand)) list.push(cand);
      }
    }
    if (Array.isArray(cfgObj.hlsProxies)) {
      for (const p of cfgObj.hlsProxies) {
        const cand = String(p || "").trim();
        if (cand && !blockedProxies.has(cand)) list.push(cand);
      }
    }
    const single = String(window.MAXTV_HLS_PROXY || cfgObj.hlsProxy || "").trim();
    if (single && !blockedProxies.has(single)) list.push(single);
    if (!blockedProxies.has(DEFAULT_WORKER_PROXY)) list.push(DEFAULT_WORKER_PROXY);
    return Array.from(new Set(list));
  }

  function getProxyPrefix() {
    const list = getProxyList();
    return list.length ? list[0] : "";
  }

  function applyProxyPrefix(prefix, url) {
    if (!prefix || !url || isAlreadyProxied(url) || url.startsWith(prefix)) return url;
    try { new URL(prefix); } catch (_) { return url; }
    if (prefix.includes("{url}")) return prefix.replace("{url}", encodeURIComponent(url));
    return prefix + encodeURIComponent(url);
  }

  function playWhenReady() {
    if (!videoEl) return;
    const p = videoEl.play();
    if (p && typeof p.catch === "function") {
      p.catch((err) => {
        if (err && err.name && err.name !== "AbortError") {
          pushPersistentLog(`play() reject: ${err.name} ${err.message || ""}`, "info");
        }
      });
    }
  }

  function startMobileHls(token, url) {
    if (!videoEl || !url) return false;
    if (hls) { try { hls.destroy(); } catch (_) {} hls = null; }
    streamStartedAt = Date.now();
    pushPersistentLog(`Mobile HLS -> ${url}`, "info");
    videoEl.preload = "auto";
    videoEl.src = url;
    armWaitHeartbeat(token);
    videoEl.addEventListener("loadedmetadata", () => {
      if (token !== activeStreamToken) return;
      playWhenReady();
    }, { once: true });
    playWhenReady();
    return true;
  }

  class DirectSegmentLoader extends (window.Hls && window.Hls.DefaultConfig ? window.Hls.DefaultConfig.loader : Object) {
    load(context, config, callbacks) {
      if (context && context.type === "fragment" && context.url && isAlreadyProxied(context.url)) {
        const directFrag = unwrapProxiedUrl(context.url);
        if (directFrag && directFrag !== context.url) {
          context.url = directFrag;
        }
      }
      return super.load(context, config, callbacks);
    }
  }

  function startPcHlsStream(token, url, chName, originalUrl, viaWorker) {
    if (!window.Hls || !window.Hls.isSupported() || !videoEl) return false;
    if (hls) { try { hls.destroy(); } catch (_) {} hls = null; }
    mediaRecoverTried = false;
    streamStartedAt = Date.now();
    pushPersistentLog(`PC HLS${viaWorker ? " (worker)" : ""} -> ${url}`, "info");

    hls = new window.Hls({
      lowLatencyMode: false,
      backBufferLength: 30,
      xhrSetup: function (xhr) {
        xhr.withCredentials = false;
      }
    });
    hls.loadSource(url);
    hls.attachMedia(videoEl);
    armWaitHeartbeat(token);

    hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
      if (token !== activeStreamToken) return;
      pushPersistentLog(`MANIFEST_PARSED (${Date.now() - streamStartedAt} мс)`, "ok");
      playWhenReady();
    });

    hls.on(window.Hls.Events.ERROR, (_, data) => {
      if (token !== activeStreamToken || !data || !data.fatal || !hls) return;
      clearWaitHeartbeat();
      const details = data.details || "error";
      const code = data.response && data.response.code ? ` HTTP ${data.response.code}` : "";

      if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR) {
        const proxies = getProxyList();
        if (originalUrl && proxyRetryIndex < proxies.length) {
          const prefix = proxies[proxyRetryIndex++];
          pushPersistentLog(`Прокси #${proxyRetryIndex} для «${chName}»`, "info");
          startPcHlsStream(token, applyProxyPrefix(prefix, originalUrl), chName, originalUrl, true);
          return;
        }
        const isMixed = location.protocol === "https:" && /^http:\/\//i.test(originalUrl || "");
        const hint = isMixed
          ? " (HTTP-поток блокируется на HTTPS-странице)"
          : " (сервер не отдаёт CORS; нужен прокси в TV_CONFIG.hlsProxies)";
        setStatus(`CORS или сетевая ошибка манифеста «${chName}» (${details}${code})${hint}: ${originalUrl}`, "error", 60000);
        try { hls.destroy(); } catch (_) {}
        hls = null;
      } else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR && !mediaRecoverTried) {
        mediaRecoverTried = true;
        try { hls.recoverMediaError(); } catch (_) {}
      } else {
        setStatus(`Поток «${chName}» недоступен (${details}${code}).`, "error", 60000);
        try { hls.destroy(); } catch (_) {}
        hls = null;
      }
    });

    return true;
  }

  function startTvHlsStream(token, url, chName, rawUrl, viaWorker) {
    if (!window.Hls || !window.Hls.isSupported() || !videoEl) return false;
    if (hls) { try { hls.destroy(); } catch (_) {} hls = null; }
    mediaRecoverTried = false;
    let levelRecoverTried = false;
    streamStartedAt = Date.now();
    let timeoutStreak = 0;
    let lastReloadAt = 0;
    pushPersistentLog(`TV HLS${viaWorker ? " (worker manifest, direct TS)" : ""} -> ${url}`, "info");

    const cfg = {
      enableWorker: false,
      lowLatencyMode: false,
      liveSyncDurationCount: 2,
      liveMaxLatencyDurationCount: 5,
      maxBufferLength: 12,
      maxMaxBufferLength: 20,
      backBufferLength: 8,
      fragLoadingLoopAllowed: true,
      manifestLoadingTimeOut: 8000,
      manifestLoadingMaxRetry: 1,
      manifestLoadingRetryDelay: 300,
      levelLoadingTimeOut: 6000,
      levelLoadingMaxRetry: 2,
      levelLoadingRetryDelay: 300,
      fragLoadingTimeOut: 8000,
      fragLoadingMaxRetry: 2,
      fragLoadingRetryDelay: 300,
      xhrSetup: function (xhr) { xhr.withCredentials = false; }
    };
    if (window.Hls.DefaultConfig && window.Hls.DefaultConfig.loader) {
      cfg.loader = DirectSegmentLoader;
    }

    hls = new window.Hls(cfg);
    hls.loadSource(url);
    hls.attachMedia(videoEl);
    armWaitHeartbeat(token);

    hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
      if (token !== activeStreamToken) return;
      timeoutStreak = 0;
      levelRecoverTried = false;
      pushPersistentLog(`MANIFEST_PARSED (${Date.now() - streamStartedAt} мс)`, "ok");
      playWhenReady();
    });

    hls.on(window.Hls.Events.FRAG_LOADED, () => {
      timeoutStreak = 0;
    });

    hls.on(window.Hls.Events.ERROR, (_, data) => {
      if (token !== activeStreamToken || !data || !hls) return;
      const elapsedMs = Date.now() - streamStartedAt;
      const code = data.response && data.response.code ? ` HTTP ${data.response.code}` : "";
      const detail = `${data.details || "error"}${code} (${elapsedMs} мс, fatal=${Boolean(data.fatal)})`;
      pushPersistentLog(`TV HLS ${data.type || "ERR"}: ${detail}`, data.fatal ? "error" : "info");

      if (data.details === window.Hls.ErrorDetails.LEVEL_LOAD_TIMEOUT || data.details === window.Hls.ErrorDetails.FRAG_LOAD_TIMEOUT) {
        timeoutStreak++;
        const now = Date.now();
        if (timeoutStreak >= 2 && now - lastReloadAt > 6000) {
          lastReloadAt = now;
          timeoutStreak = 0;
          pushPersistentLog("TV HLS: быстрый прыжок на край эфира", "info");
          try {
            hls.stopLoad();
            hls.startLoad(-1);
          } catch (_) {}
        }
      }

      if (!data.fatal) return;
      clearWaitHeartbeat();

      if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR && !mediaRecoverTried) {
        mediaRecoverTried = true;
        try { hls.recoverMediaError(); } catch (_) {}
        return;
      }

      if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR && !levelRecoverTried) {
        levelRecoverTried = true;
        pushPersistentLog("TV HLS: сетевой сбой уровня — мягкий перезапуск загрузки", "info");
        try {
          hls.stopLoad();
          hls.startLoad(-1);
          armWaitHeartbeat(token);
          return;
        } catch (_) {}
      }

      if (isHttpsPage() && !workerProxyTried && rawUrl && !viaWorker) {
        const prefix = getProxyPrefix();
        const proxiedUrl = applyProxyPrefix(prefix, rawUrl);
        if (proxiedUrl && proxiedUrl !== url) {
          workerProxyTried = true;
          pushPersistentLog(`TV HLS: повтор манифеста через воркер -> ${proxiedUrl}`, "info");
          startTvHlsStream(token, proxiedUrl, chName, rawUrl, true);
          return;
        }
      }

      setStatus(`Фатальная ошибка «${chName}»: ${detail}`, "error", 60000);
      try { hls.destroy(); } catch (_) {}
      hls = null;
    });

    return true;
  }

  function playChannelAt(index) {
    if (!playQueue.length || !videoEl) return;
    const len = playQueue.length;
    playIndex = ((index % len) + len) % len;
    const ch = playQueue[playIndex];
    const token = ++activeStreamToken;
    returnChannelKey = favKey(ch);
    hlsFallbackTried = false;
    mediaRecoverTried = false;
    workerProxyTried = false;
    proxyRetryIndex = 0;
    showOsd(ch, playIndex, len);
    destroyPlayer();

    const url = (ch.url || "").trim();
    if (!url || !/^https?:\/\//i.test(url)) {
      setStatus("Некорректная ссылка потока у канала «" + (ch.name || "Канал") + "».", "error", 60000);
      return;
    }

    const platform = detectPlaybackPlatform();
    const canNative = Boolean(videoEl.canPlayType && videoEl.canPlayType("application/vnd.apple.mpegurl"));

    if (platform === "mobile") {
      const targetUrl = toHttpsDirect(url);
      if (canNative) {
        startMobileHls(token, targetUrl);
        return;
      }
      if (isHlsUrl(url)) {
        const prefix = isHttpsPage() ? getProxyPrefix() : "";
        const proxiedUrl = prefix ? applyProxyPrefix(prefix, url) : "";
        const useWorkerNow = Boolean(proxiedUrl && proxiedUrl !== url);
        if (useWorkerNow) workerProxyTried = true;
        if (startTvHlsStream(token, useWorkerNow ? proxiedUrl : targetUrl, ch.name || "Канал", url, useWorkerNow)) return;
      }
      videoEl.preload = "auto";
      videoEl.src = targetUrl;
      streamStartedAt = Date.now();
      armWaitHeartbeat(token);
      videoEl.addEventListener("loadedmetadata", () => {
        if (token !== activeStreamToken) return;
        playWhenReady();
      }, { once: true });
      playWhenReady();
      return;
    }

    if (platform === "tv") {
      const targetUrl = toHttpsDirect(url);
      if (isHlsUrl(url)) {
        const prefix = isHttpsPage() ? getProxyPrefix() : "";
        const proxiedUrl = prefix ? applyProxyPrefix(prefix, url) : "";
        const useWorkerNow = Boolean(proxiedUrl && proxiedUrl !== url);
        if (useWorkerNow) workerProxyTried = true;
        if (startTvHlsStream(token, useWorkerNow ? proxiedUrl : targetUrl, ch.name || "Канал", url, useWorkerNow)) return;
      }
      if (canNative) {
        startMobileHls(token, targetUrl);
        return;
      }
      videoEl.preload = "auto";
      videoEl.src = targetUrl;
      streamStartedAt = Date.now();
      armWaitHeartbeat(token);
      videoEl.addEventListener("loadedmetadata", () => {
        if (token !== activeStreamToken) return;
        playWhenReady();
      }, { once: true });
      playWhenReady();
      return;
    }

    const proxies = getProxyList();
    const isMixed = location.protocol === "https:" && /^http:\/\//i.test(url);
    const startUrl = isMixed && proxies.length
      ? applyProxyPrefix(proxies[proxyRetryIndex++], url)
      : url;

    if (isHlsUrl(url) && startPcHlsStream(token, startUrl, ch.name || "Канал", url, Boolean(isMixed && proxies.length))) return;

    const source = document.createElement("source");
    source.src = startUrl;
    if (/\.mp4($|\?)/i.test(url)) source.type = "video/mp4";
    else if (/\.webm($|\?)/i.test(url)) source.type = "video/webm";
    else if (/\.ts($|\?)/i.test(url)) source.type = "video/mp2t";
    videoEl.appendChild(source);
    videoEl.src = startUrl;
    streamStartedAt = Date.now();
    armWaitHeartbeat(token);
    videoEl.addEventListener("loadedmetadata", () => {
      if (token !== activeStreamToken) return;
      playWhenReady();
    }, { once: true });
    playWhenReady();
  }

  function openPlayer(queue, index) {
    if (!playerStage) return;
    ensureErrorStack();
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

  if (btnToggleErrors) {
    btnToggleErrors.addEventListener("click", () => {
      errorLogVisible = !errorLogVisible;
      syncErrorStackVisibility();
    });
  }

  if (videoEl) {
    videoEl.addEventListener("playing", () => {
      clearWaitHeartbeat();
      pushPersistentLog(`VIDEO playing (${Date.now() - streamStartedAt} мс)`, "ok");
    });
    videoEl.addEventListener("error", () => {
      if (!isPlayerOpen || !playQueue.length || hls) return;
      clearWaitHeartbeat();
      const ch = playQueue[playIndex] || {};
      const url = (ch.url || "").trim();
      const targetUrl = toHttpsDirect(url);
      const code = videoEl.error ? videoEl.error.code : 0;
      pushPersistentLog(`VIDEO error code=${code}`, "error");

      if (!hlsFallbackTried && isHlsUrl(url) && window.Hls && window.Hls.isSupported()) {
        hlsFallbackTried = true;
        const platform = detectPlaybackPlatform();
        if (platform === "pc") {
          startPcHlsStream(activeStreamToken, url, ch.name || "Канал", url, false);
          return;
        }
        const prefix = isHttpsPage() ? getProxyPrefix() : "";
        const proxiedUrl = prefix ? applyProxyPrefix(prefix, url) : "";
        const useWorkerNow = Boolean(proxiedUrl && proxiedUrl !== url);
        if (useWorkerNow) workerProxyTried = true;
        startTvHlsStream(activeStreamToken, useWorkerNow ? proxiedUrl : targetUrl, ch.name || "Канал", url, useWorkerNow);
        return;
      }

      let msg = `VIDEO error code=${code}.`;
      if (code === 4) msg = "Видео в поддерживаемом формате не найдено (CORS или недоступный поток).";
      else if (code === 2) msg = "Сетевая ошибка при загрузке потока.";
      else if (code === 3) msg = "Ошибка декодирования видеопотока.";
      setStatus(msg, "error", 60000);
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
        setStatus(`Загружен плейлист: ${f.name}`, "ok", 60000);
      } catch (err) {
        setStatus("Ошибка чтения M3U: " + (err && err.message ? err.message : err), "error", 60000);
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
          const proxies = getProxyList();
          if (!proxies.length) throw netErr;
          let lastErr = netErr;
          for (const prefix of proxies) {
            try {
              resp = await fetch(applyProxyPrefix(prefix, url));
              lastErr = null;
              break;
            } catch (pErr) {
              lastErr = pErr;
            }
          }
          if (lastErr) throw lastErr;
        }
        const text = await resp.text();
        registerAndActivatePlaylist(url, "url", parseM3U(text, "Без папки", url), url);
        setStatus("Плейлист загружен.", "ok", 60000);
      } catch (err) {
        setStatus("Ошибка загрузки M3U (возможно CORS): " + (err && err.message ? err.message : err), "error", 60000);
      }
    });
  }

  document.addEventListener("click", (e) => {
    const tabEl = e.target && e.target.closest ? e.target.closest('#tab-movies, #tabMovies, [data-tab="movies"]') : null;
    if (tabEl) {
      closePlayer(false);
    }
  }, true);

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
        if (viewId === "viewMovies") {
          closePlayer(false);
        }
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
  ensureErrorStack();
  loadUserState();
})();