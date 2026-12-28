(function () {
  "use strict";

  var cfg = window.TV_CONFIG || {};
  var storageCfg = cfg.storage || {};
  var endpoints = cfg.endpoints || {};
  var watchUrls = cfg.watchUrls || {};
  var apiKeys = Array.isArray(cfg.apiKeys) && cfg.apiKeys.length ? cfg.apiKeys : [];
  var keyIdx = 0;

  var DETAILS_CACHE_KEY = storageCfg.detailsCache || "kp_tv_cache_details_v1";
  var SEASONS_CACHE_KEY = storageCfg.seasonsCache || "kp_tv_cache_seasons_v1";
  var SEARCH_CACHE_KEY = "kp_tv_cache_search_v1";
  var MIRROR_CACHE_KEY = "kp_tv_mirror_cache_v1";
  var DETAILS_TTL = storageCfg.detailsTtlMs || (48 * 60 * 60 * 1000);
  var SEASONS_TTL = storageCfg.seasonsTtlMs || (24 * 60 * 60 * 1000);
  var SEARCH_TTL = 24 * 60 * 60 * 1000;
  var MIRROR_TTL = 6 * 60 * 60 * 1000;
  var KP_MIRRORS = ["ws", "cx"];

  var MONTHS_RU = [
    "JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE",
    "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"
  ];

  var lastRows = [];
  var lastTotal = 0;
  var lastQuery = "";
  var feedMode = "search";
  var activeView = "search";
  var viewMode = "list";
  var sortKey = "";
  var sortDir = "";
  var categoryFilter = "";
  var currentPage = 1;
  var totalPages = 1;
  var isLoading = false;
  var premieresOffset = 0;
  var popularPage = 1;
  var pickerEl = null;
  var fallbackRows = [];
  var dragFromIdx = -1;
  var touchDragFromIdx = -1;
  var touchTargetIdx = -1;
  var touchStartY = 0;
  var touchActive = false;
  var pendingConfirmAction = null;

  function el(id) { return document.getElementById(id); }
  function hasText(v) { return v !== undefined && v !== null && String(v).trim() !== ""; }
  function escapeHtml(v) {
    return String(v || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  function sanitizeUrl(u) {
    var s = String(u || "").trim();
    return /^https?:\/\//i.test(s) ? s : "#";
  }
  function extractNumericKpId(itemOrUrl) {
    if (itemOrUrl && typeof itemOrUrl === "object") {
      var rawId = String(itemOrUrl.filmId || "").trim();
      if (/^\d+$/.test(rawId)) return rawId;
      itemOrUrl = itemOrUrl.url || "";
    }
    var m = String(itemOrUrl || "").match(/(?:iframe\.cloud\/see\/|kinopoisk\.(?:ru|cx|ws|gg)\/(?:film|series)\/)(\d+)/i);
    return m ? m[1] : "";
  }
  function buildIframeCloudUrl(id) {
    var cleanId = String(id || "").replace(/\D+/g, "");
    return cleanId ? ("https://iframe.cloud/see/" + encodeURIComponent(cleanId)) : "";
  }
  function normalizeKpMirrorUrl(url, tld) {
    var s = sanitizeUrl(url);
    if (s === "#") return "#";
    var zone = tld || "ws";
    return s.replace(/(kinopoisk)\.(ru|cx|ws|gg)(?=(?:[/?#]|$))/gi, "$1." + zone);
  }
  function isKinopoiskMirrorUrl(url) {
    return /^https?:\/\/(?:www\.)?kinopoisk\.(?:ru|cx|ws|gg)(?:[/?#]|$)/i.test(String(url || "").trim());
  }
  function buildWatchCandidates(item) {
    var rawUrl = sanitizeUrl(item && item.url);
    var kpId = extractNumericKpId(item);
    var isSer = Boolean(item && (item.isSeries || /сериал/i.test(String(item.category || ""))));
    var list = [];

    if (kpId) {
      list.push(buildIframeCloudUrl(kpId));
      var baseWs = isSer ? "https://www.kinopoisk.ws/series/" : "https://www.kinopoisk.ws/film/";
      var baseCx = isSer ? "https://www.kinopoisk.cx/series/" : "https://www.kinopoisk.cx/film/";
      list.push(baseWs + encodeURIComponent(kpId) + "/");
      list.push(baseCx + encodeURIComponent(kpId) + "/");
      return list;
    }

    if (rawUrl !== "#") {
      if (isKinopoiskMirrorUrl(rawUrl)) {
        KP_MIRRORS.forEach(function (tld) {
          var u = normalizeKpMirrorUrl(rawUrl, tld);
          if (list.indexOf(u) === -1) list.push(u);
        });
      } else {
        list.push(rawUrl);
      }
    }
    return list;
  }
  function isStubResponse(status, bodyText) {
    if (status < 200 || status >= 400) return true;
    var txt = String(bodyText || "").trim();
    if (!txt) return false;
    var low = txt.toLowerCase();
    return (
      low.indexOf(" заглуш") !== -1 ||
      low.indexOf("temporarily unavailable") !== -1 ||
      low.indexOf("service unavailable") !== -1 ||
      low.indexOf("domain parked") !== -1 ||
      low.indexOf("coming soon") !== -1 ||
      (low.indexOf("cloudflare") !== -1 && low.indexOf("error 10") !== -1)
    );
  }
  function probeCandidateUrl(candidateUrl, timeoutMs, done) {
    var xhr = new XMLHttpRequest();
    xhr.open("GET", candidateUrl, true);
    xhr.timeout = timeoutMs || 2400;
    var finished = false;
    function finish(ok) {
      if (finished) return;
      finished = true;
      try { xhr.abort(); } catch (e) {}
      done(ok);
    }
    xhr.onreadystatechange = function () {
      if (xhr.readyState === 2) {
        if (xhr.status >= 400 || xhr.status === 0) finish(false);
        return;
      }
      if (xhr.readyState === 4) {
        if (xhr.status === 0) {
          finish(false);
          return;
        }
        finish(!isStubResponse(xhr.status, xhr.responseText));
      }
    };
    xhr.ontimeout = function () { finish(false); };
    xhr.onerror = function () { finish(false); };
    xhr.send();
  }
  function resolveWatchUrl(item, onResolved) {
    var candidates = buildWatchCandidates(item);
    if (!candidates.length) {
      onResolved("#");
      return;
    }
    if (candidates.length === 1) {
      onResolved(candidates[0]);
      return;
    }
    var kpId = extractNumericKpId(item);
    var cacheKey = kpId ? ("kp_" + kpId) : normalizeKpMirrorUrl(item && item.url, "ru");
    var mCache = loadCache(MIRROR_CACHE_KEY);
    var cached = mCache[cacheKey];
    if (cached && (Date.now() - cached.ts < MIRROR_TTL) && cached.url) {
      onResolved(cached.url);
      return;
    }
    var idx = 0;
    function next() {
      if (idx >= candidates.length) {
        onResolved(candidates[candidates.length - 1]);
        return;
      }
      var candidate = candidates[idx++];
      probeCandidateUrl(candidate, 2200, function (ok) {
        if (ok) {
          mCache[cacheKey] = { ts: Date.now(), url: candidate };
          saveCache(MIRROR_CACHE_KEY, mCache);
          onResolved(candidate);
          return;
        }
        next();
      });
    }
    next();
  }
  function bindWatchLink(linkEl, item) {
    var candidates = buildWatchCandidates(item);
    var initialUrl = candidates.length ? candidates[0] : "#";
    linkEl.href = initialUrl;
    linkEl.target = "_blank";
    linkEl.rel = "noopener noreferrer";
    if (candidates.length <= 1) return;

    linkEl.addEventListener("click", function (ev) {
      if (ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
      ev.preventDefault();
      var win = window.open("", "_blank");
      resolveWatchUrl(item, function (resolved) {
        linkEl.href = resolved;
        if (win && !win.closed) {
          try { win.opener = null; } catch (e) {}
          win.location.replace(resolved);
        } else {
          window.open(resolved, "_blank", "noopener,noreferrer");
        }
      });
    });
  }
  function stripHtml(v) {
    return String(v || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  }
  function isMobile() {
    return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "") || window.innerWidth <= 680;
  }
  function effMode() { return (isMobile() && viewMode === "list") ? "list" : viewMode; }

  function syncFeedButtons() {
    var newRelBtn = el("new-releases-btn");
    var popBtn = el("popular-btn");
    if (newRelBtn) newRelBtn.classList.toggle("active-feed", feedMode === "premieres" && activeView === "search");
    if (popBtn) popBtn.classList.toggle("active-feed", feedMode === "popular" && activeView === "search");
  }

  function syncBackSearchButton() {
    var btn = el("back-search-btn");
    if (!btn) return;
    var hasSearchResults = Array.isArray(lastRows) && lastRows.length > 0;
    var inCollection = activeView !== "search";
    btn.classList.toggle("hidden", !(hasSearchResults && inCollection));
  }

  function renderSkeletons() {
    var out = el("out");
    var pag = el("movies-pagination");
    if (pag) pag.classList.add("hidden");
    if (!out) return;
    var grid = document.createElement("div");
    grid.className = "kp-cards-grid";
    for (var i = 0; i < 6; i++) {
      var sk = document.createElement("div");
      sk.className = "skeleton-card";
      grid.appendChild(sk);
    }
    out.innerHTML = "";
    out.appendChild(grid);
  }

  function renderEmptyState(title, desc, actionLabel, onAction) {
    var out = el("out");
    if (!out) return;
    out.innerHTML = "";
    var box = document.createElement("div");
    box.className = "empty-state-card";
    box.innerHTML =
      '<div class="empty-state-title">' + escapeHtml(title) + "</div>" +
      '<div class="empty-state-desc">' + escapeHtml(desc) + "</div>";
    if (actionLabel && typeof onAction === "function") {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "bar-action-btn";
      btn.textContent = actionLabel;
      btn.addEventListener("click", onAction);
      box.appendChild(btn);
    }
    out.appendChild(box);
  }

  function renderPagination(isCol) {
    var pag = el("movies-pagination");
    if (!pag) return;
    if (isCol || feedMode === "premieres" || totalPages <= 1) {
      pag.classList.add("hidden");
      pag.innerHTML = "";
      return;
    }
    pag.classList.remove("hidden");
    pag.innerHTML = "";

    var prevBtn = document.createElement("button");
    prevBtn.type = "button";
    prevBtn.className = "bar-action-btn";
    prevBtn.textContent = "← Назад";
    prevBtn.disabled = currentPage <= 1 || isLoading;
    prevBtn.addEventListener("click", function () { fetchFeed(currentPage - 1, false); });

    var label = document.createElement("span");
    label.className = "pagination-label";
    label.textContent = "Страница " + currentPage + " из " + totalPages;

    var nextBtn = document.createElement("button");
    nextBtn.type = "button";
    nextBtn.className = "bar-action-btn";
    nextBtn.textContent = "Далее →";
    nextBtn.disabled = currentPage >= totalPages || isLoading;
    nextBtn.addEventListener("click", function () { fetchFeed(currentPage + 1, false); });

    pag.append(prevBtn, label, nextBtn);
  }

  function openConfirmModal(opts, onConfirm) {
    var backdrop = el("confirm-modal-backdrop");
    var titleEl = el("confirm-modal-title");
    var textEl = el("confirm-modal-text");
    var okBtn = el("confirm-modal-ok");
    if (!backdrop) {
      if (typeof onConfirm === "function") onConfirm();
      return;
    }
    pendingConfirmAction = typeof onConfirm === "function" ? onConfirm : null;
    if (titleEl) titleEl.textContent = (opts && opts.title) || "Подтверждение";
    if (textEl) textEl.textContent = (opts && opts.text) || "Вы уверены?";
    if (okBtn) okBtn.textContent = (opts && opts.okText) || "Удалить";
    backdrop.classList.add("open");
    backdrop.setAttribute("aria-hidden", "false");
    setCollectionScrollLock(true);
    if (okBtn) setTimeout(function () { okBtn.focus(); }, 20);
  }

  function closeConfirmModal() {
    var backdrop = el("confirm-modal-backdrop");
    pendingConfirmAction = null;
    if (backdrop) {
      backdrop.classList.remove("open");
      backdrop.setAttribute("aria-hidden", "true");
    }
    var list = el("col-list");
    var infoBackdrop = el("info-modal-backdrop");
    var infoOpen = Boolean(infoBackdrop && infoBackdrop.classList.contains("open"));
    var listOpen = Boolean(list && list.classList.contains("open"));
    setCollectionScrollLock(Boolean(pickerEl || infoOpen || listOpen));
  }

  function renderMoviesViewIcons(activeMode) {
    var btnList = el("view-list-btn");
    var btnCards = el("view-cards-btn");
    if (btnList) {
      btnList.classList.add("iptv-icon-btn");
      btnList.setAttribute("aria-label", "Список");
      btnList.title = "Список";
      btnList.innerHTML =
        '<svg viewBox="0 0 20 20" aria-hidden="true">' +
        '<rect x="3" y="4.5" width="14" height="2.2" rx="1.1"></rect>' +
        '<rect x="3" y="8.9" width="14" height="2.2" rx="1.1"></rect>' +
        '<rect x="3" y="13.3" width="14" height="2.2" rx="1.1"></rect>' +
        "</svg>";
      btnList.classList.toggle("active", activeMode === "list");
    }
    if (btnCards) {
      btnCards.classList.add("iptv-icon-btn");
      btnCards.setAttribute("aria-label", "Карточки");
      btnCards.title = "Карточки";
      btnCards.innerHTML =
        '<svg viewBox="0 0 20 20" aria-hidden="true">' +
        '<rect x="3.5" y="3.5" width="5.2" height="5.2" rx="1.3"></rect>' +
        '<rect x="11.3" y="3.5" width="5.2" height="5.2" rx="1.3"></rect>' +
        '<rect x="3.5" y="11.3" width="5.2" height="5.2" rx="1.3"></rect>' +
        '<rect x="11.3" y="11.3" width="5.2" height="5.2" rx="1.3"></rect>' +
        "</svg>";
      btnCards.classList.toggle("active", activeMode === "cards");
    }
  }

  function parseNum(v) {
    var m = String(v || "").replace(",", ".").match(/-?\d+(?:\.\d+)?/);
    return m ? parseFloat(m[0]) : NaN;
  }

  function getCurrentSourceRows() {
    if (activeView !== "search") {
      var col = findCol(activeView);
      return (col && col.items) || [];
    }
    return lastRows || [];
  }

  function applySortAndFilter(rows) {
    var list = (rows || []).slice();
    if (categoryFilter) {
      list = list.filter(function (r) { return String(r.category || "").trim() === categoryFilter; });
    }
    if (sortKey && sortDir) {
      var factor = sortDir === "asc" ? 1 : -1;
      list.sort(function (a, b) {
        if (sortKey === "category") {
          var cmpCat = String(a.category || "").localeCompare(String(b.category || ""), "ru");
          if (cmpCat !== 0) return cmpCat * factor;
          return String(a.title || "").localeCompare(String(b.title || ""), "ru");
        }
        var na = parseNum(a[sortKey]);
        var nb = parseNum(b[sortKey]);
        var aEmpty = Number.isNaN(na);
        var bEmpty = Number.isNaN(nb);
        if (aEmpty && bEmpty) return 0;
        if (aEmpty) return 1;
        if (bEmpty) return -1;
        if (na !== nb) return (na - nb) * factor;
        return String(a.title || "").localeCompare(String(b.title || ""), "ru");
      });
    }
    return list;
  }

  function cycleHeader(key) {
    var sourceRows = getCurrentSourceRows();
    if (sortKey !== key) { sortKey = key; sortDir = key === "category" ? "asc" : "desc"; }
    else if (sortDir === "desc") { sortDir = "asc"; }
    else if (sortDir === "asc" && key === "category") { sortKey = ""; sortDir = ""; }
    else if (sortDir === "asc") { sortKey = ""; sortDir = ""; }
    else { sortDir = "desc"; }
    var isCol = activeView !== "search";
    renderRows(sourceRows, isCol, isCol ? sourceRows.length : lastTotal);
  }

  function headerLabel(key) {
    if (key === "year") return sortKey !== "year" || !sortDir ? "Год ↕" : (sortDir === "desc" ? "Год ↓" : "Год ↑");
    if (key === "rating") return sortKey !== "rating" || !sortDir ? "Рейтинг ↕" : (sortDir === "desc" ? "Рейтинг ↓" : "Рейтинг ↑");
    if (key === "category") return sortKey !== "category" || !sortDir ? "Категория ↕" : (sortDir === "asc" ? "Категория ↑" : "Категория ↓");
    return "Категория";
  }

  function loadCache(key) {
    try { var raw = window.localStorage.getItem(key); return raw ? JSON.parse(raw) : {}; } catch (e) { return {}; }
  }
  function saveCache(key, obj) {
    try { window.localStorage.setItem(key, JSON.stringify(obj)); } catch (e) {}
  }

  function setCollectionScrollLock(locked) {
    var confirmBackdrop = el("confirm-modal-backdrop");
    var confirmOpen = Boolean(confirmBackdrop && confirmBackdrop.classList.contains("open"));
    var shouldLock = Boolean(locked || pickerEl || confirmOpen || touchActive);
    document.body.classList.toggle("col-lock", shouldLock);
    document.documentElement.classList.toggle("col-lock", shouldLock);
  }

  function closeColDropdown() {
    var list = el("col-list");
    var trigger = el("col-trigger");
    if (list) list.classList.remove("open");
    if (trigger) trigger.setAttribute("aria-expanded", "false");
    setCollectionScrollLock(false);
  }

  function toggleColDropdown() {
    var list = el("col-list");
    var trigger = el("col-trigger");
    if (!list) return;
    syncCollectionsUi();
    var isOpen = list.classList.toggle("open");
    if (trigger) trigger.setAttribute("aria-expanded", isOpen ? "true" : "false");
    setCollectionScrollLock(isOpen);
  }

  function buildProxiedUrl(url) {
    var proxyBase = cfg.hlsProxy || (Array.isArray(cfg.hlsProxies) && cfg.hlsProxies[0]) || "";
    if (!proxyBase) return "";
    if (proxyBase.indexOf("{url}") !== -1) return proxyBase.replace("{url}", encodeURIComponent(url));
    return proxyBase + encodeURIComponent(url);
  }

  function httpJsonGet(targetUrl, headers, timeoutMs, ok, fail) {
    var xhr = new XMLHttpRequest();
    xhr.open("GET", targetUrl, true);
    if (headers) {
      Object.keys(headers).forEach(function (k) {
        if (headers[k]) xhr.setRequestHeader(k, headers[k]);
      });
    }
    xhr.timeout = timeoutMs || 6000;
    var finished = false;
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4 || finished) return;
      if (xhr.status >= 200 && xhr.status < 300) {
        finished = true;
        try { ok(JSON.parse(xhr.responseText)); } catch (e) { fail(new Error("parse")); }
        return;
      }
      finished = true;
      fail(new Error(xhr.status === 0 ? "HTTP 0" : ("HTTP " + xhr.status)));
    };
    xhr.ontimeout = function () {
      if (finished) return;
      finished = true;
      fail(new Error("timeout"));
    };
    xhr.onerror = function () {
      if (finished) return;
      finished = true;
      fail(new Error("HTTP 0"));
    };
    xhr.send();
  }

  function apiGet(url, ok, fail, attempt, useProxy) {
    var tryNum = attempt || 0;
    var key = apiKeys.length ? (apiKeys[keyIdx % apiKeys.length] || "") : "";
    var targetUrl = useProxy ? buildProxiedUrl(url) : url;
    if (!targetUrl) {
      fail(new Error("no_proxy"));
      return;
    }

    var headers = { Accept: "application/json" };
    if (key) headers["X-API-KEY"] = key;

    httpJsonGet(targetUrl, headers, 3500, ok, function (err) {
      var msg = err && err.message ? err.message : "HTTP 0";
      if (/HTTP (402|429)/.test(msg) && tryNum + 1 < Math.min(apiKeys.length || 1, 2)) {
        if (apiKeys.length > 1) keyIdx = (keyIdx + 1) % apiKeys.length;
        apiGet(url, ok, fail, tryNum + 1, useProxy);
        return;
      }
      if (!useProxy && buildProxiedUrl(url)) {
        apiGet(url, ok, fail, 0, true);
        return;
      }
      fail(new Error(msg));
    });
  }

  function mapTvMazeShow(entry) {
    var show = (entry && entry.show) ? entry.show : (entry || {});
    if (!show || !show.name) return null;
    var id = String(show.id || "").trim();
    var premiered = String(show.premiered || "");
    var year = premiered.length >= 4 ? premiered.slice(0, 4) : "—";
    var ratingVal = show.rating && show.rating.average != null ? String(show.rating.average) : "";
    var poster = show.image ? sanitizeUrl(show.image.medium || show.image.original || "") : "";
    if (poster === "#") poster = "";
    var genres = Array.isArray(show.genres) ? show.genres.join(", ") : "";
    var country = (show.network && show.network.country && show.network.country.name) ||
      (show.webChannel && show.webChannel.country && show.webChannel.country.name) || "";
    var runtime = show.runtime || show.averageRuntime;
    return {
      filmId: id ? ("tvmaze_" + id) : "",
      title: String(show.name).trim(),
      subtitle: show.language ? ("TVMaze • " + show.language) : "TVMaze",
      year: year,
      category: "Сериал",
      rating: ratingVal,
      duration: runtime ? (runtime + " мин") : "",
      genres: genres,
      countries: country,
      description: stripHtml(show.summary || ""),
      slogan: "",
      poster: poster,
      isSeries: true,
      url: sanitizeUrl(show.officialSite || show.url || ("https://www.tvmaze.com/shows/" + encodeURIComponent(id)))
    };
  }

  function fetchTvMazeFallback(mode, query, page, done) {
    var upstream = mode === "search" && query
      ? ("https://api.tvmaze.com/search/shows?q=" + encodeURIComponent(query))
      : ("https://api.tvmaze.com/shows?page=" + Math.max(0, (page || 1) - 1));
    var proxied = buildProxiedUrl(upstream);
    var target = proxied || upstream;

    httpJsonGet(target, { Accept: "application/json" }, 6000, function (payload) {
      var list = Array.isArray(payload) ? payload : [];
      var mapped = list.map(mapTvMazeShow).filter(Boolean);
      if (mode !== "search") mapped = mapped.slice(0, 40);
      done(null, mapped);
    }, function (err) {
      done(err || new Error("tvmaze_fail"), []);
    });
  }

  function loadCatalogFallback() {
    var xhr = new XMLHttpRequest();
    xhr.open("GET", "catalog.json", true);
    xhr.onreadystatechange = function () {
      if (xhr.readyState === 4 && xhr.status >= 200 && xhr.status < 300) {
        try {
          var d = JSON.parse(xhr.responseText);
          if (d && Array.isArray(d.fallbackMovies)) fallbackRows = d.fallbackMovies;
        } catch (e) {}
      }
    };
    xhr.send();
  }

  function collectCollectionRows() {
    var cols = getCollections();
    var out = [];
    cols.forEach(function (c) {
      if (Array.isArray(c.items)) {
        c.items.forEach(function (it) { out.push(it); });
      }
    });
    return out;
  }

  function filterFallbackRows(query) {
    var base = fallbackRows.map(mapRecord).filter(Boolean).concat(collectCollectionRows());
    var q = String(query || "").trim().toLowerCase();
    if (!q) return base;
    var matches = base.filter(function (r) {
      return (
        String(r.title || "").toLowerCase().indexOf(q) !== -1 ||
        String(r.subtitle || "").toLowerCase().indexOf(q) !== -1 ||
        String(r.genres || "").toLowerCase().indexOf(q) !== -1 ||
        String(r.description || "").toLowerCase().indexOf(q) !== -1
      );
    });
    return matches.length ? matches : base;
  }

  function mapRecord(f) {
    f = f || {};
    var title = hasText(f.nameRu) ? f.nameRu.trim() : (hasText(f.nameEn) ? f.nameEn.trim() : (hasText(f.nameOriginal) ? f.nameOriginal.trim() : (f.title || "")));
    if (!title) return null;
    var id = String(f.filmId || f.kinopoiskId || "").trim();
    var poster = sanitizeUrl(f.posterUrlPreview || f.posterUrl || f.poster || "");
    if (poster === "#") poster = "";
    var isSer = /series/i.test(String(f.type || "")) || Boolean(f.isSeries);
    var cat = /мульт|anim/i.test(String(f.type || "")) ? "Мультфильм" : (isSer ? "Сериал" : "Фильм");
    var rating = String(f.ratingKinopoisk || f.rating || "").trim();
    var year = String(f.year || "").trim() || "—";
    var duration = hasText(f.duration) ? String(f.duration).trim() : (f.filmLength ? (f.filmLength + " мин") : "");
    var base = isSer ? (watchUrls.seriesCx || "https://www.kinopoisk.cx/series/") : (watchUrls.filmCx || "https://www.kinopoisk.cx/film/");
    var rawUrl = hasText(f.url)
      ? sanitizeUrl(f.url)
      : (/^\d+$/.test(id)
        ? buildIframeCloudUrl(id)
        : ((watchUrls.queryCx || "https://www.kinopoisk.cx/index.php?kp_query=") + encodeURIComponent(title)));
    return {
      filmId: id,
      title: title,
      subtitle: f.nameOriginal || f.subtitle || "",
      year: year,
      category: cat,
      rating: rating,
      duration: duration,
      genres: Array.isArray(f.genres) ? f.genres.map(function (g) { return g.genre; }).join(", ") : (f.genres || ""),
      countries: Array.isArray(f.countries) ? f.countries.map(function (c) { return c.country; }).join(", ") : (f.countries || ""),
      description: f.description || "",
      slogan: f.slogan || "",
      poster: poster,
      isSeries: isSer,
      url: rawUrl
    };
  }

  function getProfileSafe() {
    if (window.TVApp && typeof window.TVApp.getProfile === "function") return window.TVApp.getProfile();
    return { collections: [], viewMode: "list", lastCollectionId: "" };
  }

  function saveProfileSafe(nextProfile) {
    if (window.TVApp && typeof window.TVApp.saveProfile === "function") window.TVApp.saveProfile(nextProfile);
  }

  function getCollections() { return getProfileSafe().collections || []; }
  function findCol(id) { return getCollections().find(function (c) { return c.id === id; }) || null; }

  function isSameItem(a, b) {
    if (!a || !b) return false;
    var idA = String(a.filmId || "").trim();
    var idB = String(b.filmId || "").trim();
    if (idA && idB && idA === idB) return true;
    return String(a.title || "").trim() === String(b.title || "").trim() &&
      String(a.year || "").trim() === String(b.year || "").trim();
  }

  function isItemInAnyCollection(item) {
    var cols = getCollections();
    return cols.some(function (c) {
      return Array.isArray(c.items) && c.items.some(function (x) { return isSameItem(x, item); });
    });
  }

  function syncCollectionsUi() {
    var p = getProfileSafe();
    var cols = p.collections || [];
    var col = activeView !== "search" ? findCol(activeView) : null;
    if (!col) activeView = "search";
    syncBackSearchButton();
    syncFeedButtons();
    if (el("col-trigger-label")) {
      el("col-trigger-label").textContent = col ? (col.name + " (" + (col.items || []).length + ")") : "Выберите коллекцию";
    }
    if (el("del-col-btn")) el("del-col-btn").disabled = !col;
    var list = el("col-list");
    if (!list) return;
    list.innerHTML = "";
    if (!cols.length) {
      list.innerHTML = '<div class="col-option">—</div>';
      return;
    }
    cols.forEach(function (c) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "col-option" + (col && col.id === c.id ? " active" : "");
      b.textContent = c.name + " (" + (c.items || []).length + ")";
      b.addEventListener("click", function (ev) {
        ev.stopPropagation();
        closeColDropdown();
        openCollection(c.id);
      });
      list.appendChild(b);
    });
  }

  function openCollection(id, skipSave) {
    var p = getProfileSafe();
    var col = findCol(id);
    if (!col) return;
    activeView = col.id;
    categoryFilter = "";
    sortKey = "";
    sortDir = "";
    if (!skipSave) {
      saveProfileSafe({ collections: p.collections, viewMode: viewMode, lastCollectionId: col.id });
      if (window.TVApp && typeof window.TVApp.saveLastState === "function") {
        window.TVApp.saveLastState({ tab: "movies", collectionId: col.id });
      }
    }
    syncCollectionsUi();
    renderRows(col.items || [], true, (col.items || []).length);
  }

  function restoreSavedCollectionOnBoot() {
    var p = getProfileSafe();
    var st = (window.TVApp && typeof window.TVApp.getLastState === "function")
      ? window.TVApp.getLastState()
      : { collectionId: "" };
    var savedId = st.collectionId || p.lastCollectionId || "";
    if (savedId && findCol(savedId)) {
      openCollection(savedId, true);
      return true;
    }
    syncCollectionsUi();
    renderEmptyState(
      "Каталог готов к поиску",
      "Введите название фильма или сериала, откройте «Премьеры» или «Популярное» либо выберите коллекцию.",
      "Открыть популярное",
      function () {
        feedMode = "popular";
        popularPage = 1;
        fetchFeed(1, false);
      }
    );
    return false;
  }

  function closePicker() {
    if (pickerEl && pickerEl.parentNode) pickerEl.parentNode.removeChild(pickerEl);
    pickerEl = null;
    var list = el("col-list");
    setCollectionScrollLock(Boolean(list && list.classList.contains("open")));
  }

  function openPicker(btn, item) {
    if (isItemInAnyCollection(item)) return;
    closePicker();
    var p = getProfileSafe();
    var cols = (p.collections || []).slice();
    if (!cols.length) {
      cols.push({ id: "col_" + Date.now(), name: "Посмотрю позже", items: [] });
      saveProfileSafe({ collections: cols, viewMode: viewMode, lastCollectionId: p.lastCollectionId });
      syncCollectionsUi();
    }
    var menu = document.createElement("div");
    menu.className = "picker-menu";
    cols.forEach(function (c) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "picker-item";
      b.textContent = "+ " + c.name;
      b.addEventListener("click", function (ev) {
        ev.stopPropagation();
        closePicker();
        c.items = c.items || [];
        if (!c.items.some(function (x) { return isSameItem(x, item); })) {
          c.items.push(Object.assign({}, item));
        }
        saveProfileSafe({ collections: cols, viewMode: viewMode, lastCollectionId: p.lastCollectionId });
        syncCollectionsUi();
        renderRows(lastRows, false, lastTotal);
        if (window.TVApp && window.TVApp.setStatus) {
          window.TVApp.setStatus("Добавлено в «" + c.name + "».", "ok", 2200);
        }
      });
      menu.appendChild(b);
    });
    document.body.appendChild(menu);
    pickerEl = menu;
    setCollectionScrollLock(true);
    var r = btn.getBoundingClientRect();
    menu.style.left = Math.max(12, Math.min(window.innerWidth - 245, r.left)) + "px";
    menu.style.top = Math.max(12, r.bottom + 6) + "px";
  }

  function moveInCol(fromIdx, toIdx) {
    var p = getProfileSafe();
    var cols = (p.collections || []).slice();
    var col = cols.find(function (c) { return c.id === activeView; });
    if (!col || !Array.isArray(col.items) || fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= col.items.length || toIdx >= col.items.length) return;
    var moved = col.items.splice(fromIdx, 1)[0];
    col.items.splice(toIdx, 0, moved);
    saveProfileSafe({ collections: cols, viewMode: viewMode, lastCollectionId: col.id });
    renderRows(col.items, true, col.items.length);
  }

  function attachDragHandlers(node, idx) {
    node.draggable = true;
    node.addEventListener("dragstart", function (ev) {
      dragFromIdx = idx;
      node.classList.add("dragging");
      if (ev.dataTransfer) {
        ev.dataTransfer.effectAllowed = "move";
        ev.dataTransfer.setData("text/plain", String(idx));
      }
    });
    node.addEventListener("dragover", function (ev) {
      ev.preventDefault();
      if (dragFromIdx !== -1 && dragFromIdx !== idx) node.classList.add("drag-over");
    });
    node.addEventListener("dragleave", function () { node.classList.remove("drag-over"); });
    node.addEventListener("drop", function (ev) {
      ev.preventDefault();
      node.classList.remove("drag-over");
      var from = dragFromIdx;
      dragFromIdx = -1;
      if (from !== -1 && from !== idx) moveInCol(from, idx);
    });
    node.addEventListener("dragend", function () {
      dragFromIdx = -1;
      document.querySelectorAll(".dragging, .drag-over").forEach(function (n) {
        n.classList.remove("dragging", "drag-over");
      });
    });
  }

  function findCardIdxByY(clientY) {
    var cards = document.querySelectorAll(".mobile-list-item[data-col-idx]");
    for (var i = 0; i < cards.length; i++) {
      var rect = cards[i].getBoundingClientRect();
      if (clientY >= rect.top && clientY <= rect.bottom) {
        var val = parseInt(cards[i].getAttribute("data-col-idx"), 10);
        return Number.isNaN(val) ? -1 : val;
      }
    }
    return -1;
  }

  function attachMobileReorder(cardNode, handleNode, idx) {
    if (!handleNode) return;
    function beginDrag(clientY) {
      touchDragFromIdx = idx;
      touchTargetIdx = idx;
      touchStartY = clientY;
      touchActive = true;
      cardNode.classList.add("dragging");
      setCollectionScrollLock(true);
    }
    function updateDrag(clientY) {
      if (!touchActive || touchDragFromIdx === -1) return;
      var targetIdx = findCardIdxByY(clientY);
      document.querySelectorAll(".touch-drag-over").forEach(function (n) { n.classList.remove("touch-drag-over"); });
      if (targetIdx !== -1) {
        touchTargetIdx = targetIdx;
        if (targetIdx !== touchDragFromIdx) {
          var targetCard = document.querySelector('.mobile-list-item[data-col-idx="' + targetIdx + '"]');
          if (targetCard) targetCard.classList.add("touch-drag-over");
        }
      }
    }
    function endDrag() {
      if (!touchActive) return;
      var from = touchDragFromIdx;
      var to = touchTargetIdx;
      touchDragFromIdx = -1;
      touchTargetIdx = -1;
      touchActive = false;
      document.querySelectorAll(".dragging, .touch-drag-over").forEach(function (n) {
        n.classList.remove("dragging", "touch-drag-over");
      });
      setCollectionScrollLock(false);
      if (from !== -1 && to !== -1 && from !== to) moveInCol(from, to);
    }
    handleNode.addEventListener("touchstart", function (ev) {
      if (ev.touches && ev.touches.length) beginDrag(ev.touches[0].clientY);
    }, { passive: true });
    handleNode.addEventListener("touchmove", function (ev) {
      if (!touchActive || !ev.touches || !ev.touches.length) return;
      ev.preventDefault();
      updateDrag(ev.touches[0].clientY);
    }, { passive: false });
    handleNode.addEventListener("touchend", endDrag, { passive: true });
    handleNode.addEventListener("touchcancel", endDrag, { passive: true });
    handleNode.addEventListener("mousedown", function (ev) {
      if (ev.button !== 0) return;
      ev.preventDefault();
      beginDrag(ev.clientY);
      function onMouseMove(mEv) { if (touchActive) updateDrag(mEv.clientY); }
      function onMouseUp() {
        document.removeEventListener("mousemove", onMouseMove);
        document.removeEventListener("mouseup", onMouseUp);
        endDrag();
      }
      document.addEventListener("mousemove", onMouseMove);
      document.addEventListener("mouseup", onMouseUp);
    });
  }

  function removeFromCol(idx) {
    var p = getProfileSafe();
    var cols = (p.collections || []).slice();
    var col = cols.find(function (c) { return c.id === activeView; });
    if (!col || !Array.isArray(col.items)) return;
    col.items.splice(idx, 1);
    saveProfileSafe({ collections: cols, viewMode: viewMode, lastCollectionId: col.id });
    syncCollectionsUi();
    renderRows(col.items, true, col.items.length);
  }

  function renderInfoModal(item, seasonsInfo) {
    var titleEl = el("info-modal-title");
    var subEl = el("info-modal-sub");
    var poster = el("info-modal-poster");
    var tagsEl = el("info-modal-tags");
    var sloganEl = el("info-modal-slogan");
    var descEl = el("info-modal-desc");

    if (titleEl) titleEl.textContent = item.title || "";
    if (subEl) subEl.textContent = item.subtitle || "";
    if (poster) {
      var pUrl = sanitizeUrl(item.poster || "");
      poster.src = pUrl === "#" ? "" : pUrl;
      poster.style.display = pUrl !== "#" ? "block" : "none";
    }
    var tags = [
      item.year,
      item.category,
      item.rating ? "★ " + item.rating : "",
      seasonsInfo || "",
      item.duration || "",
      item.genres,
      item.countries
    ].filter(hasText);
    if (tagsEl) {
      tagsEl.innerHTML = tags.map(function (t) { return '<span class="info-tag">' + escapeHtml(t) + "</span>"; }).join("");
    }
    if (sloganEl) sloganEl.textContent = item.slogan ? "«" + item.slogan + "»" : "";
    if (descEl) descEl.textContent = item.description || "Описание отсутствует.";
  }

  function openInfo(rawItem) {
    var item = Object.assign({}, rawItem);
    renderInfoModal(item, item.seasonsText || "");
    var backdrop = el("info-modal-backdrop");
    if (backdrop) backdrop.classList.add("open");
    setCollectionScrollLock(true);

    var id = String(item.filmId || "").trim();
    if (!id || id.indexOf("tvmaze_") === 0 || !endpoints.filmDetail) return;

    var now = Date.now();
    var dCache = loadCache(DETAILS_CACHE_KEY);
    var sCache = loadCache(SEASONS_CACHE_KEY);
    var cachedDetail = dCache[id] && (now - dCache[id].ts < DETAILS_TTL) ? dCache[id].data : null;

    var applyDetail = function (d) {
      if (!d) return;
      item.subtitle = d.nameOriginal || d.nameEn || item.subtitle;
      item.description = d.description || d.shortDescription || item.description;
      item.slogan = d.slogan || item.slogan;
      item.genres = Array.isArray(d.genres) && d.genres.length ? d.genres.map(function (g) { return g.genre; }).join(", ") : item.genres;
      item.countries = Array.isArray(d.countries) && d.countries.length ? d.countries.map(function (c) { return c.country; }).join(", ") : item.countries;
      if (d.filmLength) item.duration = d.filmLength + " мин";
      if (d.ratingKinopoisk) item.rating = String(d.ratingKinopoisk);
      if (d.serial) item.isSeries = true;
      renderInfoModal(item, item.seasonsText || "");
    };

    if (cachedDetail) applyDetail(cachedDetail);
    else {
      apiGet(endpoints.filmDetail + encodeURIComponent(id), function (d) {
        dCache[id] = { ts: Date.now(), data: d };
        saveCache(DETAILS_CACHE_KEY, dCache);
        applyDetail(d);
      }, function () {}, 0, false);
    }

    var isSer = Boolean(item.isSeries || /сериал/i.test(String(item.category || "")));
    if (!isSer) return;

    var cachedSeasons = sCache[id] && (now - sCache[id].ts < SEASONS_TTL) ? sCache[id].data : null;
    var applySeasons = function (sData) {
      var total = sData && typeof sData.total === "number"
        ? sData.total
        : (sData && Array.isArray(sData.items) ? sData.items.length : 0);
      if (total > 0) {
        item.seasonsText = "Сезонов: " + total;
        renderInfoModal(item, item.seasonsText);
      }
    };

    if (cachedSeasons) applySeasons(cachedSeasons);
    else {
      apiGet(endpoints.filmDetail + encodeURIComponent(id) + "/seasons", function (sData) {
        sCache[id] = { ts: Date.now(), data: sData };
        saveCache(SEASONS_CACHE_KEY, sCache);
        applySeasons(sData);
      }, function () {}, 0, false);
    }
  }

  function renderRows(rawRows, isCol, total) {
    closePicker();
    syncBackSearchButton();
    syncFeedButtons();
    var out = el("out");
    if (!out) return;
    out.innerHTML = "";

    var rows = applySortAndFilter(rawRows || []);
    var mode = effMode();
    var mobileList = isMobile() && mode === "list";
    renderMoviesViewIcons(mode);
    if (el("results-toolbar")) el("results-toolbar").classList.toggle("visible", (rawRows || []).length > 0);
    if (el("results-count")) {
      el("results-count").textContent = rows.length
        ? ("Результатов: " + (categoryFilter ? rows.length : (total || rows.length)))
        : "";
    }
    renderPagination(isCol);

    if (!rows.length) {
      if (isCol) {
        renderEmptyState(
          "Коллекция пуста",
          "Найдите фильмы или сериалы в поиске и нажмите «+ В коллекцию»."
        );
      }
      return;
    }

    var container = document.createElement("div");
    container.className = mode === "cards" ? "kp-cards-grid" : (mobileList ? "mobile-list-wrap" : "");
    var tbody = null;
    if (mode === "list" && !mobileList) {
      var table = document.createElement("table");
      table.className = "kp-table";
      table.innerHTML =
        "<thead><tr>" +
        "<th>Постер</th>" +
        "<th style='text-align:left'>Название</th>" +
        "<th><button type='button' data-sort='year' style='background:none;border:0;color:inherit;font:inherit;text-transform:inherit;cursor:pointer;'>" + headerLabel("year") + "</button></th>" +
        "<th><button type='button' data-sort='category' style='background:none;border:0;color:inherit;font:inherit;text-transform:inherit;cursor:pointer;'>" + headerLabel("category") + "</button></th>" +
        "<th><button type='button' data-sort='rating' style='background:none;border:0;color:inherit;font:inherit;text-transform:inherit;cursor:pointer;'>" + headerLabel("rating") + "</button></th>" +
        "<th>Действия</th>" +
        "</tr></thead>";
      table.querySelectorAll("thead button[data-sort]").forEach(function (thBtn) {
        thBtn.addEventListener("click", function () { cycleHeader(thBtn.getAttribute("data-sort")); });
      });
      tbody = document.createElement("tbody");
      table.appendChild(tbody);
      container.appendChild(table);
    }

    rows.forEach(function (item, idx) {
      var numText = (idx + 1) + ".";
      var safePoster = sanitizeUrl(item.poster || "");
      var hasPoster = safePoster !== "#";
      var alreadyInCol = !isCol && isItemInAnyCollection(item);

      if (mobileList) {
        var mCard = document.createElement("div");
        mCard.className = "mobile-list-item";
        if (isCol) mCard.setAttribute("data-col-idx", String(idx));

        var posterBox = document.createElement("div");
        posterBox.className = "mobile-poster-box";
        posterBox.innerHTML =
          '<span class="mobile-poster-num">' + escapeHtml(numText) + "</span>" +
          (hasPoster
            ? '<img class="mobile-poster-img" src="' + escapeHtml(safePoster) + '" alt="">'
            : '<div class="mobile-poster-empty">—</div>');

        var contentBox = document.createElement("div");
        contentBox.className = "mobile-item-content";

        var titleEl = document.createElement("div");
        titleEl.className = "mobile-item-title";
        titleEl.textContent = item.title || "";

        var metaParts = [item.year, item.category, item.rating ? "★ " + item.rating : "", item.duration || ""].filter(hasText);
        var metaEl = document.createElement("div");
        metaEl.className = "mobile-item-meta";
        metaEl.textContent = metaParts.join(" • ");

        var actionsRow = document.createElement("div");
        actionsRow.className = "mobile-item-actions";

        var watchLink = document.createElement("a");
        watchLink.className = "watch-btn";
        watchLink.textContent = "Смотреть";
        bindWatchLink(watchLink, item);
        actionsRow.appendChild(watchLink);

        if (!isCol) {
          var addBtnMobile = document.createElement("button");
          addBtnMobile.type = "button";
          addBtnMobile.className = "col-btn" + (alreadyInCol ? " added" : "");
          addBtnMobile.disabled = alreadyInCol;
          addBtnMobile.textContent = alreadyInCol ? "✓ В коллекции" : "+ В коллекцию";
          if (!alreadyInCol) {
            addBtnMobile.addEventListener("click", function (ev) { ev.stopPropagation(); openPicker(addBtnMobile, item); });
          }
          actionsRow.appendChild(addBtnMobile);
        } else {
          var rmMobile = document.createElement("button");
          rmMobile.type = "button";
          rmMobile.className = "rm-btn";
          rmMobile.textContent = "Убрать";
          rmMobile.addEventListener("click", function () { removeFromCol(idx); });
          actionsRow.appendChild(rmMobile);
        }

        var infoMobile = document.createElement("button");
        infoMobile.type = "button";
        infoMobile.className = "info-btn";
        infoMobile.textContent = "i";
        infoMobile.addEventListener("click", function () { openInfo(item); });
        actionsRow.appendChild(infoMobile);

        contentBox.append(titleEl, metaEl, actionsRow);

        if (isCol && !sortKey && !categoryFilter) {
          var moveRow = document.createElement("div");
          moveRow.className = "mobile-move-row";
          var upBtn = document.createElement("button");
          upBtn.type = "button";
          upBtn.className = "move-btn";
          upBtn.textContent = "↑";
          upBtn.disabled = idx === 0;
          upBtn.addEventListener("click", function () { moveInCol(idx, idx - 1); });

          var downBtn = document.createElement("button");
          downBtn.type = "button";
          downBtn.className = "move-btn";
          downBtn.textContent = "↓";
          downBtn.disabled = idx >= rows.length - 1;
          downBtn.addEventListener("click", function () { moveInCol(idx, idx + 1); });

          var dragHandle = document.createElement("button");
          dragHandle.type = "button";
          dragHandle.className = "move-btn mobile-drag-handle";
          dragHandle.textContent = "⠿";
          moveRow.append(upBtn, downBtn, dragHandle);
          contentBox.appendChild(moveRow);
          attachMobileReorder(mCard, dragHandle, idx);
        }

        mCard.append(posterBox, contentBox);
        container.appendChild(mCard);
        return;
      }

      var watch = document.createElement("a");
      watch.className = "watch-btn";
      watch.textContent = "Смотреть";
      bindWatchLink(watch, item);

      var infoBtn = document.createElement("button");
      infoBtn.type = "button";
      infoBtn.className = "info-btn";
      infoBtn.textContent = "i";
      infoBtn.addEventListener("click", function () { openInfo(item); });

      var act = document.createElement("div");
      act.className = "kp-card-actions";
      act.appendChild(watch);

      if (!isCol) {
        var addBtn = document.createElement("button");
        addBtn.type = "button";
        addBtn.className = "col-btn" + (alreadyInCol ? " added" : "");
        addBtn.disabled = alreadyInCol;
        addBtn.textContent = alreadyInCol ? "✓" : "+ В коллекцию";
        if (!alreadyInCol) {
          addBtn.addEventListener("click", function (ev) { ev.stopPropagation(); openPicker(addBtn, item); });
        }
        act.appendChild(addBtn);
      } else {
        var mainRow = document.createElement("div");
        mainRow.className = "card-main-row";
        var rm = document.createElement("button");
        rm.type = "button";
        rm.className = "rm-btn";
        rm.textContent = "Убрать";
        rm.addEventListener("click", function () { removeFromCol(idx); });
        mainRow.append(watch, rm);

        var moves = document.createElement("div");
        moves.className = "reorder-bar";
        var dirs = mode === "cards"
          ? [["←", idx - 1], ["↑", idx - 6], ["↓", idx + 6], ["→", idx + 1]]
          : [["↑", idx - 1], ["↓", idx + 1]];
        dirs.forEach(function (pair) {
          var mb = document.createElement("button");
          mb.type = "button";
          mb.className = "move-btn";
          mb.textContent = pair[0];
          mb.disabled = pair[1] < 0 || pair[1] >= rows.length;
          mb.addEventListener("click", function () { moveInCol(idx, pair[1]); });
          moves.appendChild(mb);
        });
        act.innerHTML = "";
        act.append(mainRow, moves);
      }

      var metaText = escapeHtml(item.year) + (item.rating ? " • ★ " + escapeHtml(item.rating) : "");

      if (mode === "cards") {
        var card = document.createElement("div");
        card.className = "kp-card";
        card.innerHTML =
          '<div class="kp-card-top"><div class="kp-card-top-left"><span class="index-num">' + escapeHtml(numText) + '</span></div><span class="cat-badge">' + escapeHtml(item.category) + '</span></div>' +
          '<div class="kp-card-header">' +
            '<div class="kp-card-title" title="' + escapeHtml(item.title) + '">' + escapeHtml(item.title) + '</div>' +
            '<div class="kp-card-meta">' + metaText + '</div>' +
          '</div>' +
          '<div class="kp-card-poster-wrap">' + (hasPoster ? '<img class="kp-card-poster" src="' + escapeHtml(safePoster) + '" alt="">' : '<div class="kp-card-poster-empty">Нет постера</div>') + '</div>';
        card.querySelector(".kp-card-top-left").appendChild(infoBtn);
        card.appendChild(act);
        if (isCol && !sortKey && !categoryFilter) attachDragHandlers(card, idx);
        container.appendChild(card);
      } else {
        var tr = document.createElement("tr");
        tr.innerHTML =
          '<td><div class="poster-cell-wrap"><div class="index-stack"><span class="index-num">' + escapeHtml(numText) + '</span></div>' + (hasPoster ? '<img class="poster-img" src="' + escapeHtml(safePoster) + '" alt="">' : '<div class="poster-empty">—</div>') + '</div></td>' +
          '<td class="title-cell"><div class="title-clamp" title="' + escapeHtml(item.title) + '">' + escapeHtml(item.title) + '</div></td>' +
          '<td style="text-align:center">' + escapeHtml(item.year) + '</td>' +
          '<td style="text-align:center"><span class="cat-badge">' + escapeHtml(item.category) + '</span></td>' +
          '<td style="text-align:center">' + (item.rating ? "★ " + escapeHtml(item.rating) : "—") + '</td>' +
          '<td></td>';
        tr.firstChild.firstChild.firstChild.appendChild(infoBtn);
        tr.lastChild.appendChild(act);
        if (isCol && !sortKey && !categoryFilter) attachDragHandlers(tr, idx);
        tbody.appendChild(tr);
      }
    });
    out.appendChild(container);
  }

  function fetchFeed(page, append) {
    if (isLoading) return;
    isLoading = true;
    renderSkeletons();
    if (window.TVApp && window.TVApp.setStatus) window.TVApp.setStatus("Загрузка...", "", 0);

    var url = "";
    var cacheKey = "";
    if (feedMode === "premieres") {
      var d = new Date();
      d.setMonth(d.getMonth() - premieresOffset);
      url = (endpoints.premieres || "") + "?year=" + d.getFullYear() + "&month=" + MONTHS_RU[d.getMonth()];
      cacheKey = "premieres:" + d.getFullYear() + ":" + MONTHS_RU[d.getMonth()];
    } else if (feedMode === "popular") {
      var popP = popularPage + page - 1;
      url = (endpoints.collections || "") + "?type=TOP_POPULAR_ALL&page=" + popP;
      cacheKey = "popular:" + popP;
    } else {
      url = (endpoints.search || "") + "?keyword=" + encodeURIComponent(lastQuery) + "&page=" + page;
      cacheKey = "search:" + lastQuery.toLowerCase() + ":" + page;
    }

    apiGet(url, function (data) {
      isLoading = false;
      if (window.TVApp && window.TVApp.setStatus) window.TVApp.setStatus("", "", 0);
      var safeData = data || {};
      var mapped = ((safeData.items || safeData.films) || []).map(mapRecord).filter(Boolean);
      currentPage = page;
      totalPages = feedMode === "premieres" ? 1 : (safeData.pagesCount || safeData.totalPages || 1);
      lastTotal = safeData.searchFilmsCountResult || safeData.total || mapped.length;
      activeView = "search";
      categoryFilter = "";
      sortKey = "";
      sortDir = "";
      lastRows = append ? lastRows.concat(mapped) : mapped;

      var sCache = loadCache(SEARCH_CACHE_KEY);
      sCache[cacheKey] = { ts: Date.now(), rows: mapped, total: lastTotal, totalPages: totalPages };
      saveCache(SEARCH_CACHE_KEY, sCache);

      syncBackSearchButton();
      renderRows(lastRows, false, lastTotal);
    }, function (err) {
      var sCache = loadCache(SEARCH_CACHE_KEY);
      var cached = sCache[cacheKey] && (Date.now() - sCache[cacheKey].ts < SEARCH_TTL) ? sCache[cacheKey] : null;

      activeView = "search";
      categoryFilter = "";
      sortKey = "";
      sortDir = "";

      if (cached && Array.isArray(cached.rows) && cached.rows.length) {
        isLoading = false;
        lastRows = cached.rows;
        lastTotal = cached.total || cached.rows.length;
        totalPages = cached.totalPages || 1;
        syncBackSearchButton();
        renderRows(lastRows, false, lastTotal);
        if (window.TVApp && window.TVApp.setStatus) {
          window.TVApp.setStatus("API недоступен (" + err.message + "), показан кэш.", "error", 4500);
        }
        return;
      }

      fetchTvMazeFallback(feedMode, lastQuery, page, function (tvErr, tvRows) {
        isLoading = false;
        if (!tvErr && Array.isArray(tvRows) && tvRows.length) {
          lastRows = tvRows;
          lastTotal = tvRows.length;
          totalPages = 1;
          var nextCache = loadCache(SEARCH_CACHE_KEY);
          nextCache[cacheKey] = { ts: Date.now(), rows: tvRows, total: lastTotal, totalPages: 1 };
          saveCache(SEARCH_CACHE_KEY, nextCache);
          syncBackSearchButton();
          renderRows(lastRows, false, lastTotal);
          if (window.TVApp && window.TVApp.setStatus) {
            window.TVApp.setStatus("Kinopoisk недоступен, показаны результаты TVMaze.", "ok", 4500);
          }
          return;
        }

        var fbRows = filterFallbackRows(feedMode === "search" ? lastQuery : "");
        if (fbRows.length) {
          lastRows = fbRows;
          lastTotal = fbRows.length;
          totalPages = 1;
          syncBackSearchButton();
          renderRows(lastRows, false, lastTotal);
        } else {
          renderEmptyState("Не удалось загрузить каталог", "Ошибка: " + err.message + ". Попробуйте повторить запрос.");
        }
        if (window.TVApp && window.TVApp.setStatus) {
          window.TVApp.setStatus("API недоступен (" + err.message + "), показан локальный каталог.", "error", 4500);
        }
      });
    }, 0, false);
  }

  document.addEventListener("DOMContentLoaded", function () {
    loadCatalogFallback();
    renderMoviesViewIcons(viewMode);
    restoreSavedCollectionOnBoot();
    syncBackSearchButton();
    syncFeedButtons();

    if (window.TVApp && typeof window.TVApp.onProfileChange === "function") {
      window.TVApp.onProfileChange(function (p) {
        viewMode = p.viewMode || "list";
        renderMoviesViewIcons(viewMode);
        syncCollectionsUi();
        if (activeView !== "search") {
          var col = findCol(activeView);
          if (col) renderRows(col.items || [], true, (col.items || []).length);
        } else {
          restoreSavedCollectionOnBoot();
        }
      });
    }

    var goBtn = el("go");
    var qInp = el("q");
    var clearQ = el("clear-q");
    if (qInp) {
      qInp.value = "";
      if (clearQ) clearQ.classList.remove("visible");
    }
    if (goBtn && qInp) {
      goBtn.addEventListener("click", function () {
        var q = (qInp.value || "").trim();
        if (!q) {
          if (window.TVApp && window.TVApp.setStatus) window.TVApp.setStatus("Введите запрос.", "error", 2500);
          return;
        }
        feedMode = "search";
        lastQuery = q;
        fetchFeed(1, false);
      });
      qInp.addEventListener("keydown", function (ev) { if (ev.key === "Enter") goBtn.click(); });
      qInp.addEventListener("input", function () { if (clearQ) clearQ.classList.toggle("visible", Boolean(qInp.value)); });
    }
    if (clearQ && qInp) {
      clearQ.addEventListener("click", function () {
        qInp.value = "";
        lastQuery = "";
        clearQ.classList.remove("visible");
        qInp.focus();
      });
    }

    var newRelBtn = el("new-releases-btn");
    if (newRelBtn) {
      newRelBtn.addEventListener("click", function () {
        feedMode = "premieres";
        premieresOffset = (premieresOffset + 1) % 3;
        fetchFeed(1, false);
      });
    }

    var popBtn = el("popular-btn");
    if (popBtn) {
      popBtn.addEventListener("click", function () {
        feedMode = "popular";
        popularPage = (popularPage % 5) + 1;
        fetchFeed(1, false);
      });
    }

    var viewListBtn = el("view-list-btn");
    if (viewListBtn) {
      viewListBtn.addEventListener("click", function () {
        viewMode = "list";
        renderMoviesViewIcons(viewMode);
        var col = activeView !== "search" ? findCol(activeView) : null;
        renderRows(col ? (col.items || []) : lastRows, Boolean(col), col ? (col.items || []).length : lastTotal);
      });
    }

    var viewCardsBtn = el("view-cards-btn");
    if (viewCardsBtn) {
      viewCardsBtn.addEventListener("click", function () {
        viewMode = "cards";
        renderMoviesViewIcons(viewMode);
        var col = activeView !== "search" ? findCol(activeView) : null;
        renderRows(col ? (col.items || []) : lastRows, Boolean(col), col ? (col.items || []).length : lastTotal);
      });
    }

    var colTrigger = el("col-trigger");
    if (colTrigger) colTrigger.addEventListener("click", function (ev) { ev.stopPropagation(); toggleColDropdown(); });

    var newColBtn = el("new-col-btn");
    if (newColBtn) {
      newColBtn.addEventListener("click", function () {
        var wrap = el("new-col-wrap");
        if (wrap) wrap.classList.toggle("open");
      });
    }

    var createColBtn = el("create-col-confirm");
    if (createColBtn) {
      createColBtn.addEventListener("click", function () {
        var nameInp = el("new-col-name");
        var name = nameInp ? (nameInp.value || "").trim() : "";
        if (!name) return;
        var p = getProfileSafe();
        var cols = (p.collections || []).slice();
        var id = "col_" + Date.now();
        cols.push({ id: id, name: name, items: [] });
        if (nameInp) nameInp.value = "";
        var wrap = el("new-col-wrap");
        if (wrap) wrap.classList.remove("open");
        saveProfileSafe({ collections: cols, viewMode: viewMode, lastCollectionId: id });
        openCollection(id);
      });
    }

    var delColBtn = el("del-col-btn");
    if (delColBtn) {
      delColBtn.addEventListener("click", function () {
        var col = activeView !== "search" ? findCol(activeView) : null;
        if (!col) return;
        openConfirmModal({
          title: "Удаление коллекции",
          text: "Удалить коллекцию «" + col.name + "» и все сохранённые в ней элементы?",
          okText: "Удалить"
        }, function () {
          var p = getProfileSafe();
          var cols = (p.collections || []).filter(function (c) { return c.id !== col.id; });
          activeView = "search";
          categoryFilter = "";
          sortKey = "";
          sortDir = "";
          saveProfileSafe({ collections: cols, viewMode: viewMode, lastCollectionId: "" });
          if (window.TVApp && typeof window.TVApp.saveLastState === "function") {
            window.TVApp.saveLastState({ tab: "movies", collectionId: "" });
          }
          syncCollectionsUi();
          renderRows(lastRows, false, lastTotal);
          if (window.TVApp && window.TVApp.setStatus) {
            window.TVApp.setStatus("Коллекция «" + col.name + "» удалена.", "ok", 2500);
          }
        });
      });
    }

    var confirmOk = el("confirm-modal-ok");
    var confirmCancel = el("confirm-modal-cancel");
    var confirmClose = el("confirm-modal-close");
    var confirmBackdrop = el("confirm-modal-backdrop");
    if (confirmOk) {
      confirmOk.addEventListener("click", function () {
        var action = pendingConfirmAction;
        closeConfirmModal();
        if (action) action();
      });
    }
    if (confirmCancel) confirmCancel.addEventListener("click", closeConfirmModal);
    if (confirmClose) confirmClose.addEventListener("click", closeConfirmModal);
    if (confirmBackdrop) {
      confirmBackdrop.addEventListener("click", function (ev) {
        if (ev.target === confirmBackdrop) closeConfirmModal();
      });
    }

    var backSearchBtn = el("back-search-btn");
    if (backSearchBtn) {
      backSearchBtn.addEventListener("click", function () {
        activeView = "search";
        categoryFilter = "";
        sortKey = "";
        sortDir = "";
        saveProfileSafe({ collections: getCollections(), viewMode: viewMode, lastCollectionId: "" });
        if (window.TVApp && typeof window.TVApp.saveLastState === "function") {
          window.TVApp.saveLastState({ tab: "movies", collectionId: "" });
        }
        syncCollectionsUi();
        renderRows(lastRows, false, lastTotal);
      });
    }

    var infoCloseBtn = el("info-modal-close");
    if (infoCloseBtn) {
      infoCloseBtn.addEventListener("click", function () {
        var backdrop = el("info-modal-backdrop");
        if (backdrop) backdrop.classList.remove("open");
        closeColDropdown();
      });
    }

    window.addEventListener("wheel", function (ev) {
      var list = el("col-list");
      var isListOpen = Boolean(list && list.classList.contains("open"));
      if (!isListOpen && !pickerEl) return;
      if (isListOpen && list.contains(ev.target)) return;
      ev.preventDefault();
    }, { passive: false });

    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") {
        var cBackdrop = el("confirm-modal-backdrop");
        if (cBackdrop && cBackdrop.classList.contains("open")) {
          closeConfirmModal();
          return;
        }
        var backdrop = el("info-modal-backdrop");
        if (backdrop) backdrop.classList.remove("open");
        if (window.MaxTVAuth && typeof window.MaxTVAuth.closeModal === "function") window.MaxTVAuth.closeModal();
        closeColDropdown();
        closePicker();
      }
    });

    document.addEventListener("click", function (ev) {
      var dropdown = el("col-dropdown");
      if (dropdown && !dropdown.contains(ev.target)) closeColDropdown();
      if (pickerEl && !pickerEl.contains(ev.target) && !ev.target.classList.contains("col-btn")) closePicker();
    });

    window.addEventListener("resize", function () {
      if (activeView !== "search") {
        var col = findCol(activeView);
        if (col) renderRows(col.items || [], true, (col.items || []).length);
      } else if (lastRows.length) {
        renderRows(lastRows, false, lastTotal);
      }
    });
  });
})();