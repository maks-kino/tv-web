(function () {
  "use strict";

  var cfg = window.TV_CONFIG || {};
  var storageCfg = cfg.storage || {};
  var STORAGE_CUSTOM_PROXY = storageCfg.customProxy || "maxtv_hls_proxy_v1";
  var DEFAULT_WORKER_PROXY = cfg.hlsProxy || "https://black-union-8272.sidorenko-maks.workers.dev/?url=";

  var PROBE_TIMEOUT_MS = 2200;
  var START_WATCHDOG_MS = 4500;

  var DEFAULT_TEST_STREAMS = [
    {
      name: "Apple BipBop HLS",
      group: "Демо HLS",
      url: "https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_ts/master.m3u8",
      logo: ""
    },
    {
      name: "Mux Test Stream",
      group: "Демо HLS",
      url: "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8",
      logo: ""
    },
    {
      name: "Big Buck Bunny MP4",
      group: "Демо MP4",
      url: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4",
      logo: ""
    }
  ];

  var hls = null;
  var initialized = false;
  var activeFolder = "__ALL__";
  var viewMode = "list";
  var searchQuery = "";
  var activeStreamKey = "";
  var streamRunId = 0;
  var streamStartedAt = 0;
  var lastLogAt = 0;
  var videoListenersBound = false;
  var logVisible = true;
  var uploadedChannels = [];
  var uploadedSourceName = "";
  var badgeObserverBound = false;
  var lastShownAt = 0;
  var startWatchdogTimer = null;

  function el(id) {
    return document.getElementById(id);
  }

  function safeStorageGet(key) {
    try { return window.localStorage.getItem(key); } catch (_) { return null; }
  }

  function safeStorageSet(key, val) {
    try { window.localStorage.setItem(key, val); } catch (_) {}
  }

  function isMobileDevice() {
    var ua = (navigator && navigator.userAgent) || "";
    return /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  }

  function currentAccountName() {
    if (window.MaxTV && typeof window.MaxTV.getAccount === "function") {
      try { return window.MaxTV.getAccount(); } catch (_) {}
    }
    if (window.MaxTVAuth && typeof window.MaxTVAuth.getAccountLabel === "function") {
      try { return window.MaxTVAuth.getAccountLabel(); } catch (_) {}
    }
    return "Гость";
  }

  function favStorageKey() {
    if (window.MaxTV && typeof window.MaxTV.userKey === "function") {
      try { return window.MaxTV.userKey("fav_v1"); } catch (_) {}
    }
    return "maxtv_" + encodeURIComponent(currentAccountName()) + "_fav_v1";
  }

  function makeKey(item) {
    return [
      String((item && item.tvgId) || "").trim(),
      String((item && item.name) || "").trim(),
      String((item && item.url) || "").trim()
    ].join("|||");
  }

  function readFavorites() {
    try {
      var list = JSON.parse(safeStorageGet(favStorageKey()) || "[]");
      return Array.isArray(list) ? list : [];
    } catch (_) {
      return [];
    }
  }

  function writeFavorites(list) {
    safeStorageSet(favStorageKey(), JSON.stringify(list));
    if (window.TVApp && typeof window.TVApp.syncFavoritesToCloud === "function") {
      try { window.TVApp.syncFavoritesToCloud(list); } catch (_) {}
    }
    if (window.MaxTV && typeof window.MaxTV.reloadUserState === "function") {
      try { window.MaxTV.reloadUserState(); } catch (_) {}
    }
  }

  function isLogoutElement(node) {
    if (!node || node.nodeType !== 1) return false;
    var id = String(node.id || "").toLowerCase();
    var cls = String(node.className || "").toLowerCase();
    var txt = String(node.textContent || "").trim().toLowerCase();
    if (id.indexOf("logout") !== -1 || id.indexOf("exit") !== -1) return true;
    if (cls.indexOf("logout") !== -1 || cls.indexOf("exit") !== -1) return true;
    if ((node.tagName === "BUTTON" || node.tagName === "A") &&
        (txt === "выход" || txt === "выйти" || txt.indexOf("выход") === 0 || txt.indexOf("logout") === 0 || txt.indexOf("exit") === 0)) {
      return true;
    }
    return false;
  }

  function hideBadgeNode(node) {
    if (!node || node.nodeType !== 1 || node.id === "testFileBadge") return;
    node.style.setProperty("display", "none", "important");
    node.setAttribute("aria-hidden", "true");
  }

  function hideLogoutTestBadge() {
    if (!document.body) return;

    var directSelectors = [
      "#build-badge",
      "#logoutTestBadge",
      "#exitTestBadge",
      "#btnLogoutTestBadge",
      "#logoutBadge",
      "#exitBadge",
      "[data-test-badge]",
      "[data-role='test-count-badge']"
    ];
    for (var i = 0; i < directSelectors.length; i++) {
      var nodes = document.querySelectorAll(directSelectors[i]);
      for (var j = 0; j < nodes.length; j++) {
        hideBadgeNode(nodes[j]);
      }
    }

    var all = document.querySelectorAll("button, a, div, span, label");
    for (var idx = 0; idx < all.length; idx++) {
      var target = all[idx];
      if (!isLogoutElement(target)) continue;

      if (target.hasAttribute("data-badge")) target.removeAttribute("data-badge");
      if (target.hasAttribute("data-count")) target.removeAttribute("data-count");

      var childBadges = target.querySelectorAll(".badge, .count, .counter, .pill, .chip, [class*='badge'], [class*='count']");
      for (var c = 0; c < childBadges.length; c++) {
        hideBadgeNode(childBadges[c]);
      }

      var sib = target.nextElementSibling;
      var steps = 0;
      while (sib && steps < 3) {
        var sibCls = String(sib.className || "").toLowerCase();
        var sibTxt = String(sib.textContent || "").trim();
        if (sib.id !== "testFileBadge" &&
            (sibCls.indexOf("badge") !== -1 || sibCls.indexOf("count") !== -1 || sibCls.indexOf("pill") !== -1 || /^\d+$/.test(sibTxt))) {
          hideBadgeNode(sib);
        }
        sib = sib.nextElementSibling;
        steps += 1;
      }
    }
  }

  function ensureLogoutBadgeObserver() {
    if (badgeObserverBound || !document.body || typeof MutationObserver === "undefined") return;
    badgeObserverBound = true;
    var obs = new MutationObserver(function () {
      hideLogoutTestBadge();
    });
    obs.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  function updateTestFileBadge(totalItems) {
    hideLogoutTestBadge();
    var badge = el("testFileBadge");
    if (!badge) return;
    var count = uploadedChannels.length > 0 ? uploadedChannels.length : totalItems;
    badge.textContent = uploadedSourceName
      ? ("Файл: " + uploadedSourceName + " • " + count)
      : ("Тестов: " + count);
  }

  function formatClockMs(date) {
    var d = date || new Date();
    var hh = String(d.getHours()).padStart(2, "0");
    var mm = String(d.getMinutes()).padStart(2, "0");
    var ss = String(d.getSeconds()).padStart(2, "0");
    var ms = String(d.getMilliseconds()).padStart(3, "0");
    return hh + ":" + mm + ":" + ss + "." + ms;
  }

  function formatElapsed(ms) {
    if (ms < 1000) return "+" + ms + "мс";
    return "+" + (ms / 1000).toFixed(2) + "с";
  }

  function syncLogVisibility() {
    var wrap = el("testLogWrap");
    var btn = el("testToggleLogBtn");
    if (wrap) {
      wrap.classList.toggle("hidden", !logVisible);
      wrap.style.display = logVisible ? "" : "none";
    }
    if (btn) {
      btn.textContent = logVisible ? "Скрыть логи" : "Открыть логи";
      btn.classList.toggle("active", logVisible);
    }
  }

  function logLine(msg, level) {
    var log = el("testLog");
    if (!log) return;
    var now = new Date();
    var nowMs = now.getTime();
    var tag = "ИНФО";
    if (level === "start") tag = "СТАРТ";
    else if (level === "ok") tag = "OK";
    else if (level === "err") tag = "ОШИБКА";
    else if (level === "warn") tag = "ПРЕД";

    var parts = [formatClockMs(now)];
    if (streamStartedAt > 0) {
      parts.push(formatElapsed(Math.max(0, nowMs - streamStartedAt)));
    }
    if (lastLogAt > 0) {
      var delta = nowMs - lastLogAt;
      if (delta >= 50) parts.push("Δ" + formatElapsed(delta).slice(1));
    }
    lastLogAt = nowMs;

    var prefix = streamRunId > 0 ? " #" + streamRunId : "";
    log.textContent += "[" + parts.join(" | ") + "]" + prefix + " [" + tag + "] " + msg + "\n";
    log.scrollTop = log.scrollHeight;
  }

  function describeVideoError(err) {
    if (!err) return "неизвестная ошибка видео";
    var code = err.code;
    var map = {
      1: "MEDIA_ERR_ABORTED (загрузка прервана)",
      2: "MEDIA_ERR_NETWORK (сетевой сбой при загрузке потока)",
      3: "MEDIA_ERR_DECODE (ошибка декодирования видео/аудио на устройстве)",
      4: "MEDIA_ERR_SRC_NOT_SUPPORTED (формат не поддерживается, CORS или поток недоступен)"
    };
    var base = map[code] || ("код " + code);
    return err.message ? (base + ": " + err.message) : base;
  }

  function setStatus(msg, kind) {
    if (window.TVApp && typeof window.TVApp.setStatus === "function") {
      try { window.TVApp.setStatus(msg, kind || "info", 5000); } catch (_) {}
    }
  }

  function clearStartWatchdog() {
    if (startWatchdogTimer) {
      clearTimeout(startWatchdogTimer);
      startWatchdogTimer = null;
    }
  }

  function parseM3UFallback(text) {
    var lines = String(text || "").split(/\r?\n/);
    var list = [];
    var current = null;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;
      if (line.indexOf("#EXTINF:") === 0) {
        var grpMatch = line.match(/group-title="([^"]*)"/i);
        var logoMatch = line.match(/tvg-logo="([^"]*)"/i);
        var idMatch = line.match(/tvg-id="([^"]*)"/i);
        var commaIdx = line.indexOf(",");
        var title = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : "Канал";
        current = {
          tvgId: idMatch ? idMatch[1].trim() : "",
          name: title || "Канал",
          group: (grpMatch && grpMatch[1].trim()) || "Файл M3U",
          logo: logoMatch ? logoMatch[1].trim() : "",
          url: ""
        };
      } else if (line.charAt(0) !== "#") {
        if (current) {
          current.url = line;
          list.push(current);
          current = null;
        } else {
          list.push({
            tvgId: "",
            name: line.split("/").pop() || "Канал",
            group: "Файл M3U",
            logo: "",
            url: line
          });
        }
      }
    }
    return list;
  }

  function parseM3U(text) {
    if (window.TVApp && window.TVApp.shared && typeof window.TVApp.shared.parseM3U === "function") {
      try {
        var parsed = window.TVApp.shared.parseM3U(text, "Файл M3U", "");
        if (Array.isArray(parsed) && parsed.length) return parsed;
      } catch (_) {}
    }
    return parseM3UFallback(text);
  }

  function getSavedPlaylistChannels() {
    var acc = currentAccountName();
    var prefix = "maxtv_" + encodeURIComponent(acc) + "_playlists_v1";
    var out = [];
    try {
      var raw = safeStorageGet(prefix) || "[]";
      var pls = JSON.parse(raw);
      if (Array.isArray(pls)) {
        pls.forEach(function (pl) {
          if (pl && Array.isArray(pl.channels)) {
            pl.channels.slice(0, 200).forEach(function (ch) {
              if (ch && ch.url) {
                out.push({
                  tvgId: ch.tvgId || "",
                  name: ch.name || ch.url,
                  group: ch.group || "Плейлист",
                  url: ch.url,
                  logo: ch.logo || ""
                });
              }
            });
          }
        });
      }
    } catch (_) {}
    return out;
  }

  function getAllTestItems() {
    var favs = readFavorites().map(function (f) {
      return {
        tvgId: f.tvgId || "",
        name: f.name || f.url,
        group: f.group || "Избранное",
        url: f.url,
        logo: f.logo || ""
      };
    });
    var plChannels = getSavedPlaylistChannels();
    var merged = [];
    var seen = Object.create(null);

    function addItem(it) {
      if (!it || !it.url) return;
      var k = makeKey(it);
      if (seen[k]) return;
      seen[k] = true;
      merged.push(it);
    }

    uploadedChannels.forEach(addItem);
    DEFAULT_TEST_STREAMS.forEach(addItem);
    favs.forEach(addItem);
    plChannels.forEach(addItem);
    return merged;
  }

  function ensureTestLayout() {
    var host = el("viewTest");
    if (!host) return;

    if (!el("testShell")) {
      var shell = document.createElement("div");
      shell.id = "testShell";
      shell.className = "iptv-shell";

      var topBar = document.createElement("div");
      topBar.className = "search-cluster";

      var fileInput = document.createElement("input");
      fileInput.type = "file";
      fileInput.id = "testFileInput";
      fileInput.accept = ".m3u,.m3u8,application/x-mpegurl,audio/x-mpegurl,text/plain";
      fileInput.className = "hidden";

      var pickFileBtn = document.createElement("button");
      pickFileBtn.type = "button";
      pickFileBtn.id = "testPickFileBtn";
      pickFileBtn.className = "btn";
      pickFileBtn.textContent = "Файл M3U";

      var fileBadge = document.createElement("span");
      fileBadge.id = "testFileBadge";
      fileBadge.className = "account-chip";
      fileBadge.textContent = "Тестов: 0";

      var urlInput = document.createElement("input");
      urlInput.type = "text";
      urlInput.id = "testUrlInput";
      urlInput.className = "auth-input";
      urlInput.placeholder = "Ссылка на поток (.m3u8 / .mp4) или поиск...";
      urlInput.style.flex = "1 1 260px";

      var playBtn = document.createElement("button");
      playBtn.type = "button";
      playBtn.id = "testPlayBtn";
      playBtn.className = "primary";
      playBtn.textContent = "Запустить";

      var stopBtn = document.createElement("button");
      stopBtn.type = "button";
      stopBtn.id = "testStopBtn";
      stopBtn.className = "btn";
      stopBtn.textContent = "Стоп";

      var favBtn = document.createElement("button");
      favBtn.type = "button";
      favBtn.id = "testAddFavBtn";
      favBtn.className = "btn";
      favBtn.textContent = "☆ В избранное";

      var toggleLogBtn = document.createElement("button");
      toggleLogBtn.type = "button";
      toggleLogBtn.id = "testToggleLogBtn";
      toggleLogBtn.className = "btn active";
      toggleLogBtn.textContent = "Скрыть логи";

      var proxyWrap = document.createElement("label");
      proxyWrap.className = "account-chip";
      proxyWrap.style.display = "inline-flex";
      proxyWrap.style.alignItems = "center";
      proxyWrap.style.gap = "6px";
      var proxyCb = document.createElement("input");
      proxyCb.type = "checkbox";
      proxyCb.id = "testProxyCheckbox";
      proxyWrap.append(proxyCb, document.createTextNode("Прокси"));

      var fallbackWrap = document.createElement("label");
      fallbackWrap.className = "account-chip";
      fallbackWrap.style.display = "inline-flex";
      fallbackWrap.style.alignItems = "center";
      fallbackWrap.style.gap = "6px";
      var fallbackCb = document.createElement("input");
      fallbackCb.type = "checkbox";
      fallbackCb.id = "testFallbackDirectCheckbox";
      fallbackCb.checked = true;
      fallbackWrap.append(fallbackCb, document.createTextNode("Фолбэк без прокси"));

      var proxyInput = document.createElement("input");
      proxyInput.type = "text";
      proxyInput.id = "testProxyInput";
      proxyInput.className = "auth-input";
      proxyInput.placeholder = DEFAULT_WORKER_PROXY;
      proxyInput.style.maxWidth = "240px";

      topBar.append(
        fileInput, pickFileBtn, fileBadge, urlInput, playBtn, stopBtn,
        favBtn, toggleLogBtn, proxyWrap, fallbackWrap, proxyInput
      );

      var logWrap = document.createElement("div");
      logWrap.id = "testLogWrap";
      logWrap.style.marginBottom = "14px";

      var logHead = document.createElement("div");
      logHead.style.display = "flex";
      logHead.style.justifyContent = "space-between";
      logHead.style.alignItems = "center";
      logHead.style.marginBottom = "6px";

      var logTitle = document.createElement("strong");
      logTitle.id = "testLogTitle";
      logTitle.textContent = "Лог теста";

      var clearLogBtn = document.createElement("button");
      clearLogBtn.type = "button";
      clearLogBtn.id = "testClearLogBtn";
      clearLogBtn.className = "btn";
      clearLogBtn.textContent = "Очистить лог";
      logHead.append(logTitle, clearLogBtn);

      var log = document.createElement("pre");
      log.id = "testLog";
      log.className = "iptv-error-stack is-visible test-log";
      log.style.marginTop = "0";
      logWrap.append(logHead, log);

      var playerBox = document.createElement("div");
      playerBox.id = "testPlayerBox";
      playerBox.className = "iptv-player-compact";
      playerBox.style.marginBottom = "14px";

      var video = document.createElement("video");
      video.id = "testVideo";
      video.className = "test-video";
      video.controls = true;
      video.playsInline = true;
      video.setAttribute("webkit-playsinline", "true");
      playerBox.appendChild(video);

      var layout = document.createElement("div");
      layout.className = "iptv-layout";

      var foldersCol = document.createElement("div");
      foldersCol.className = "iptv-folders-col";
      var foldersTitle = document.createElement("h3");
      foldersTitle.textContent = "Папки";
      var folderList = document.createElement("div");
      folderList.id = "testFolderList";
      foldersCol.append(foldersTitle, folderList);

      var channelsCol = document.createElement("div");
      channelsCol.className = "iptv-channels-col";

      var head = document.createElement("div");
      head.className = "iptv-channels-header";

      var left = document.createElement("div");
      left.className = "iptv-header-left";

      var btnList = document.createElement("button");
      btnList.type = "button";
      btnList.id = "testViewList";
      btnList.className = "view-mode-btn active";
      btnList.title = "Список";
      btnList.textContent = "☰";

      var btnGrid = document.createElement("button");
      btnGrid.type = "button";
      btnGrid.id = "testViewGrid";
      btnGrid.className = "view-mode-btn";
      btnGrid.title = "Плитка";
      btnGrid.textContent = "⊞";

      var colTitle = document.createElement("h3");
      colTitle.id = "testColTitle";
      colTitle.textContent = "Потоки";

      left.append(btnList, btnGrid, colTitle);
      head.appendChild(left);

      var searchWrap = document.createElement("div");
      searchWrap.className = "iptv-search-wrap";
      var searchInp = document.createElement("input");
      searchInp.type = "search";
      searchInp.id = "testSearchInput";
      searchInp.className = "iptv-search-input";
      searchInp.placeholder = "Фильтр по названию или папке...";
      searchWrap.appendChild(searchInp);

      var list = document.createElement("div");
      list.id = "testChannelList";
      list.className = "channels-list";

      channelsCol.append(head, searchWrap, list);
      layout.append(foldersCol, channelsCol);

      shell.append(topBar, logWrap, playerBox, layout);
      host.innerHTML = "";
      host.appendChild(shell);
    }

    ensureLogoutBadgeObserver();
    hideLogoutTestBadge();
    syncLogVisibility();
    bindVideoEvents();
  }

  function bindVideoEvents() {
    var video = el("testVideo");
    if (!video || videoListenersBound) return;
    videoListenersBound = true;

    video.addEventListener("loadstart", function () {
      logLine("Видео: старт загрузки ресурса", "info");
    });
    video.addEventListener("loadedmetadata", function () {
      clearStartWatchdog();
      logLine("Видео: метаданные загружены (" + video.videoWidth + "x" + video.videoHeight + ")", "ok");
    });
    video.addEventListener("waiting", function () {
      logLine("Видео: буферизация / ожидание данных (readyState=" + video.readyState + ")", "warn");
    });
    video.addEventListener("playing", function () {
      clearStartWatchdog();
      logLine("Видео: воспроизведение активно", "ok");
    });
    video.addEventListener("stalled", function () {
      logLine("Видео: загрузка потока зависла (stalled)", "warn");
    });
    video.addEventListener("ended", function () {
      clearStartWatchdog();
      logLine("Видео: воспроизведение завершено", "info");
    });
    video.addEventListener("error", function () {
      logLine("Видео: " + describeVideoError(video.error), "err");
    });
  }

  function getProxyPrefix() {
    var prefixInp = el("testProxyInput");
    return (prefixInp && String(prefixInp.value || "").trim()) ||
      safeStorageGet(STORAGE_CUSTOM_PROXY) ||
      DEFAULT_WORKER_PROXY;
  }

  function isWorkerHost(url) {
    return /workers\.dev/i.test(String(url || ""));
  }

  function applyProxy(url, forceProxy) {
    var cb = el("testProxyCheckbox");
    var enabled = Boolean(forceProxy) || Boolean(cb && cb.checked);
    if (!enabled) return { url: url, usedProxy: false, prefix: "" };
    var prefix = getProxyPrefix();
    var proxied = (window.TVApp && window.TVApp.shared && typeof window.TVApp.shared.applyProxy === "function")
      ? window.TVApp.shared.applyProxy(prefix, url)
      : (prefix.indexOf("{url}") !== -1
          ? prefix.replace("{url}", encodeURIComponent(url))
          : prefix + encodeURIComponent(url));
    return { url: proxied, usedProxy: proxied !== url, prefix: prefix };
  }

  function probeUrlFast(url, timeoutMs) {
    if (typeof fetch !== "function" || typeof AbortController === "undefined") {
      return Promise.resolve({ ok: true, skipped: true, ms: 0 });
    }
    var ac = new AbortController();
    var t0 = Date.now();
    var timer = setTimeout(function () {
      try { ac.abort(new Error("PROBE_TIMEOUT")); } catch (_) { ac.abort(); }
    }, timeoutMs || PROBE_TIMEOUT_MS);

    return fetch(url, {
      method: "GET",
      mode: "cors",
      cache: "no-store",
      credentials: "omit",
      signal: ac.signal
    }).then(function (resp) {
      clearTimeout(timer);
      return { ok: true, status: resp.status, ms: Date.now() - t0 };
    }).catch(function (err) {
      clearTimeout(timer);
      var isAbort = err && (err.name === "AbortError" || /abort|timeout/i.test(String(err.message || "")));
      return {
        ok: false,
        aborted: isAbort,
        ms: Date.now() - t0,
        reason: (err && (err.name + ": " + err.message)) || String(err || "fetch error")
      };
    });
  }

  function destroyHlsOnly() {
    if (hls) {
      try { hls.destroy(); } catch (_) {}
      hls = null;
    }
  }

  function stopTestStream(reason) {
    clearStartWatchdog();
    streamRunId += 1;
    var hadActive = Boolean(hls) || Boolean(el("testVideo") && el("testVideo").getAttribute("src"));
    destroyHlsOnly();
    var video = el("testVideo");
    if (video) {
      try { video.pause(); } catch (_) {}
      video.removeAttribute("src");
      try { video.load(); } catch (_) {}
    }
    if (hadActive) {
      logLine("Остановка потока" + (reason ? " (" + reason + ")" : ""), "info");
    }
  }

  function tryPlayVideo(video, contextLabel) {
    if (!video || typeof video.play !== "function") return;
    video.play().catch(function (err) {
      var name = (err && err.name) || "Error";
      var msg = (err && err.message) || String(err || "");
      if (name === "NotAllowedError" && isMobileDevice() && !video.muted) {
        logLine(contextLabel + ": автозапуск со звуком заблокирован на мобильном — пробую muted play()", "warn");
        video.muted = true;
        video.play().catch(function (err2) {
          logLine(contextLabel + " muted play() отклонён: " + ((err2 && err2.message) || err2), "err");
        });
        return;
      }
      var lvl = name === "AbortError" ? "warn" : "err";
      logLine(contextLabel + " play() отклонён: " + name + (msg ? " — " + msg : ""), lvl);
    });
  }

  function canFallbackDirect(rawUrl, isMixed) {
    var fbCb = el("testFallbackDirectCheckbox");
    var enabled = fbCb ? Boolean(fbCb.checked) : true;
    return enabled && !isMixed && /^https?:\/\//i.test(rawUrl);
  }

  function runPlayerAttempt(rawUrl, targetUrl, label, usedProxy, allowFallback, runId, attemptStage) {
    var video = el("testVideo");
    if (!video || runId !== streamRunId) return;

    var isHls = /\.m3u8($|\?)/i.test(rawUrl) || /m3u8/i.test(targetUrl);
    var isMixed = typeof location !== "undefined" && location.protocol === "https:" && /^http:\/\//i.test(rawUrl);
    var fallbackTriggered = false;

    function triggerDirectFallback(reason) {
      if (fallbackTriggered || runId !== streamRunId) return false;
      if (!usedProxy || !canFallbackDirect(rawUrl, isMixed)) return false;
      fallbackTriggered = true;
      clearStartWatchdog();
      destroyHlsOnly();
      logLine("Фолбэк без прокси (" + reason + ") -> прямой URL: " + rawUrl, "warn");
      runPlayerAttempt(rawUrl, rawUrl, label, false, false, runId, "direct-fallback");
      return true;
    }

    clearStartWatchdog();
    startWatchdogTimer = setTimeout(function () {
      if (runId !== streamRunId) return;
      if (video.readyState >= 1) return;
      logLine("Сторожевой таймер (" + START_WATCHDOG_MS + " мс): нет метаданных/манифеста", "warn");
      if (usedProxy && triggerDirectFallback("watchdog-timeout")) return;
      if (isHls && hls) {
        logLine("Повторная загрузка манифеста HLS после таймаута...", "warn");
        try { hls.startLoad(); } catch (_) {}
      }
    }, START_WATCHDOG_MS);

    logLine(
      "Попытка [" + attemptStage + "] «" + (label || "Поток") + "» | режим: " + (isHls ? "HLS" : "нативный") +
      (usedProxy ? " | прокси: ВКЛ" : " | прокси: ВЫКЛ") +
      (isMixed && !usedProxy ? " | HTTP на HTTPS" : "") +
      (isMobileDevice() ? " | мобильный" : "") +
      " | URL: " + targetUrl,
      "start"
    );

    if (isHls && window.Hls && window.Hls.isSupported()) {
      var proxyFallbackTried = !allowFallback;
      var mediaRecoveries = 0;
      hls = new window.Hls({
        lowLatencyMode: false,
        backBufferLength: 30,
        manifestLoadPolicy: {
          default: {
            maxTimeToFirstByteMs: 3500,
            maxLoadTimeMs: 6000,
            timeoutRetry: { maxNumRetry: 1, retryDelayMs: 400, maxRetryDelayMs: 1000 },
            errorRetry: { maxNumRetry: 1, retryDelayMs: 400, maxRetryDelayMs: 1000 }
          }
        }
      });
      hls.loadSource(targetUrl);
      hls.attachMedia(video);
      hls.on(window.Hls.Events.MANIFEST_PARSED, function (_, data) {
        if (runId !== streamRunId) return;
        clearStartWatchdog();
        var levels = (data && Array.isArray(data.levels)) ? data.levels.length : 0;
        logLine("HLS: манифест разобран (уровней качества: " + levels + ")", "ok");
        tryPlayVideo(video, "HLS");
      });
      hls.on(window.Hls.Events.ERROR, function (_, data) {
        if (runId !== streamRunId || !data) return;
        var code = data.response && data.response.code ? " HTTP " + data.response.code : "";
        var detail = (data.details || "error") + code;
        if (data.fatal) {
          var extraHint = (data.details === "manifestLoadError" && isMixed && !usedProxy)
            ? " (возможен блок mixed content / CORS на http://)"
            : "";
          logLine("HLS фатальная ошибка (" + (data.type || "UNKNOWN") + "): " + detail + extraHint, "err");

          if (data.details === "manifestLoadError" && usedProxy && !proxyFallbackTried) {
            proxyFallbackTried = true;
            if (triggerDirectFallback("manifestLoadError")) return;
          }
          if (data.details === "manifestLoadError" && !usedProxy && !proxyFallbackTried && getProxyPrefix()) {
            proxyFallbackTried = true;
            var pInfo = applyProxy(rawUrl, true);
            if (pInfo.usedProxy) {
              clearStartWatchdog();
              destroyHlsOnly();
              logLine("Автоповтор манифеста через прокси...", "warn");
              runPlayerAttempt(rawUrl, pInfo.url, label, true, false, runId, "proxy-retry");
              return;
            }
          }
          if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 2 && hls) {
            mediaRecoveries += 1;
            logLine("HLS: пробую восстановить декодирование (попытка " + mediaRecoveries + "/2)", "warn");
            try { hls.recoverMediaError(); } catch (_) {}
            return;
          }
          if (video.canPlayType("application/vnd.apple.mpegurl")) {
            logLine("HLS.js не справился — пробую нативный плеер устройства", "warn");
            destroyHlsOnly();
            video.src = targetUrl;
            tryPlayVideo(video, "Нативный HLS");
            return;
          }
          clearStartWatchdog();
          setStatus("Ошибка HLS: " + detail, "error");
        } else {
          logLine("HLS предупреждение: " + detail, "warn");
        }
      });
      syncFavButton();
      return;
    }

    if (isHls && !window.Hls) {
      logLine("HLS.js не загружен — пробую нативное воспроизведение браузера", "warn");
    }

    video.src = targetUrl;
    tryPlayVideo(video, "Видео");
    syncFavButton();
  }

  function startTestStream(overrideUrl, label, forceProxy) {
    var urlInp = el("testUrlInput");
    var rawUrl = String(overrideUrl || (urlInp && urlInp.value) || "").trim();
    var video = el("testVideo");
    if (!rawUrl || !video) {
      logLine("Не задан URL потока для запуска", "err");
      setStatus("Введите ссылку потока для теста.", "error");
      return;
    }
    if (urlInp && overrideUrl) urlInp.value = overrideUrl;

    stopTestStream("перезапуск");
    var runId = streamRunId;
    streamStartedAt = Date.now();
    lastLogAt = streamStartedAt;

    var proxyInfo = applyProxy(rawUrl, forceProxy);
    var isMixed = typeof location !== "undefined" && location.protocol === "https:" && /^http:\/\//i.test(rawUrl);

    if (!proxyInfo.usedProxy) {
      runPlayerAttempt(rawUrl, rawUrl, label, false, true, runId, "direct");
      return;
    }

    var proxiedUrl = proxyInfo.url;
    if (!isWorkerHost(proxiedUrl) && !isWorkerHost(proxyInfo.prefix)) {
      runPlayerAttempt(rawUrl, proxiedUrl, label, true, true, runId, "proxy");
      return;
    }

    logLine("Предпроверка workers.dev (таймаут " + PROBE_TIMEOUT_MS + " мс, защита от зависания IPv6)...", "info");
    probeUrlFast(proxiedUrl, PROBE_TIMEOUT_MS).then(function (probe) {
      if (runId !== streamRunId) return;
      if (probe.ok) {
        logLine("Предпроверка workers.dev прошла за " + probe.ms + " мс (HTTP " + probe.status + ")", "ok");
        runPlayerAttempt(rawUrl, proxiedUrl, label, true, true, runId, "proxy-ok");
        return;
      }
      logLine(
        "Предпроверка workers.dev не прошла за " + probe.ms + " мс (" + probe.reason + ")",
        "warn"
      );
      if (canFallbackDirect(rawUrl, isMixed)) {
        logLine("Переключаюсь на прямой URL без workers.dev...", "warn");
        runPlayerAttempt(rawUrl, rawUrl, label, false, false, runId, "direct-after-probe");
        return;
      }
      runPlayerAttempt(rawUrl, proxiedUrl, label, true, false, runId, "proxy-forced");
    });
  }

  function toggleFavoriteItem(item) {
    if (!item || !item.url) return;
    var key = makeKey(item);
    var list = readFavorites();
    var idx = list.findIndex(function (f) {
      return f && (f.key === key || f.url === item.url);
    });
    if (idx >= 0) {
      list.splice(idx, 1);
      writeFavorites(list);
      logLine("Избранное: удалён «" + item.name + "»", "info");
    } else {
      list.unshift({
        key: key,
        tvgId: item.tvgId || "",
        name: item.name || item.url,
        group: item.group || "Избранное",
        url: item.url,
        logo: item.logo || ""
      });
      writeFavorites(list);
      logLine("Избранное: добавлен «" + item.name + "»", "ok");
    }
    renderTree();
  }

  function syncFavButton() {
    var btn = el("testAddFavBtn");
    var urlInp = el("testUrlInput");
    if (!btn) return;
    var url = urlInp ? String(urlInp.value || "").trim() : "";
    var list = readFavorites();
    var exists = Boolean(url) && list.some(function (f) { return f && f.url === url; });
    btn.textContent = exists ? "★ В избранном" : "☆ В избранное";
    btn.classList.toggle("active", exists);
  }

  function renderTree() {
    ensureTestLayout();
    var all = getAllTestItems();
    var favs = readFavorites();
    var folderList = el("testFolderList");
    var channelList = el("testChannelList");
    var colTitle = el("testColTitle");
    var logTitle = el("testLogTitle");
    updateTestFileBadge(all.length);
    if (!folderList || !channelList) return;

    if (logTitle) {
      logTitle.textContent = uploadedSourceName
        ? ("Лог теста • файл: " + uploadedSourceName)
        : "Лог теста";
    }

    var counts = Object.create(null);
    all.forEach(function (c) {
      var g = c.group || "Без папки";
      counts[g] = (counts[g] || 0) + 1;
    });

    folderList.innerHTML = "";

    function addFolderRow(id, label, count, extraClass) {
      var div = document.createElement("div");
      div.className = "folder-row " + (extraClass || "") + (activeFolder === id ? " active" : "");
      div.innerHTML = "<span>" + label + "</span><strong>" + count + "</strong>";
      div.addEventListener("click", function () {
        activeFolder = id;
        renderTree();
      });
      folderList.appendChild(div);
    }

    if (favs.length > 0) addFolderRow("__FAV__", "★ Избранное", favs.length, "fav-folder");
    addFolderRow("__ALL__", "Все потоки", all.length, "");
    Object.keys(counts).sort().forEach(function (g) {
      addFolderRow(g, g, counts[g], "");
    });

    var base = activeFolder === "__FAV__"
      ? favs
      : (activeFolder === "__ALL__" ? all : all.filter(function (c) { return (c.group || "Без папки") === activeFolder; }));

    var q = searchQuery.toLowerCase();
    var visible = q
      ? base.filter(function (c) {
          return String(c.name || "").toLowerCase().indexOf(q) !== -1 ||
            String(c.group || "").toLowerCase().indexOf(q) !== -1 ||
            String(c.url || "").toLowerCase().indexOf(q) !== -1;
        })
      : base;

    if (colTitle) colTitle.textContent = "Потоки (" + visible.length + ")";

    channelList.className = viewMode === "grid" ? "channels-grid" : "channels-list";
    channelList.innerHTML = "";

    if (!visible.length) {
      channelList.innerHTML = '<div style="color:var(--muted)">Ничего не найдено. Загрузите файл M3U или введите ссылку сверху.</div>';
      syncFavButton();
      return;
    }

    visible.forEach(function (item) {
      var k = makeKey(item);
      var isFav = favs.some(function (f) { return f && (f.key === k || f.url === item.url); });

      var favBtn = document.createElement("button");
      favBtn.type = "button";
      favBtn.className = "fav-btn" + (isFav ? " active" : "");
      favBtn.textContent = isFav ? "★" : "☆";
      favBtn.title = isFav ? "Убрать из избранного" : "Добавить в избранное";
      favBtn.addEventListener("click", function () { toggleFavoriteItem(item); });

      var watchBtn = document.createElement("button");
      watchBtn.type = "button";
      watchBtn.className = "primary";
      watchBtn.textContent = "Смотреть";
      watchBtn.addEventListener("click", function () {
        activeStreamKey = k;
        startTestStream(item.url, item.name, false);
        renderTree();
      });

      var info = document.createElement("div");
      info.style.flex = "1";
      var title = document.createElement("div");
      title.className = "channel-name";
      title.textContent = item.name;
      var meta = document.createElement("div");
      meta.className = "channel-meta";
      meta.textContent = (item.group || "Без папки") + " • " + item.url;
      info.append(title, meta);

      if (viewMode === "grid") {
        var card = document.createElement("div");
        card.className = "channel-card" + (activeStreamKey === k ? " focused" : "");
        var top = document.createElement("div");
        top.className = "card-top";
        top.append(favBtn, info);
        card.append(top, watchBtn);
        channelList.appendChild(card);
      } else {
        var row = document.createElement("div");
        row.className = "channel-row" + (activeStreamKey === k ? " focused" : "");
        row.append(favBtn, info, watchBtn);
        channelList.appendChild(row);
      }
    });

    syncFavButton();
  }

  function init() {
    ensureTestLayout();
    if (!initialized) {
      initialized = true;

      var fileInput = el("testFileInput");
      var pickFileBtn = el("testPickFileBtn");
      var playBtn = el("testPlayBtn");
      var stopBtn = el("testStopBtn");
      var favBtn = el("testAddFavBtn");
      var toggleLogBtn = el("testToggleLogBtn");
      var urlInp = el("testUrlInput");
      var searchInp = el("testSearchInput");
      var btnList = el("testViewList");
      var btnGrid = el("testViewGrid");
      var clearLogBtn = el("testClearLogBtn");

      if (pickFileBtn && fileInput) {
        pickFileBtn.addEventListener("click", function () { fileInput.click(); });
        fileInput.addEventListener("change", function (e) {
          var f = e.target && e.target.files && e.target.files[0];
          if (!f) return;
          var reader = new FileReader();
          reader.onload = function () {
            var text = String(reader.result || "");
            var parsed = parseM3U(text);
            uploadedSourceName = f.name;
            uploadedChannels = parsed;
            activeFolder = "__ALL__";
            logVisible = true;
            syncLogVisibility();
            updateTestFileBadge(getAllTestItems().length);
            logLine("Загружен файл «" + f.name + "» (каналов: " + parsed.length + ")", "ok");
            setStatus("Загружено каналов из файла: " + parsed.length, "ok");
            renderTree();
          };
          reader.onerror = function () {
            logLine("Ошибка чтения файла «" + f.name + "»", "err");
            setStatus("Ошибка чтения M3U-файла.", "error");
          };
          reader.readAsText(f);
          e.target.value = "";
        });
      }

      if (playBtn) playBtn.addEventListener("click", function () { startTestStream(null, "Ручной ввод", false); });
      if (stopBtn) stopBtn.addEventListener("click", function () { stopTestStream("кнопка Стоп"); });
      if (toggleLogBtn) {
        toggleLogBtn.addEventListener("click", function () {
          logVisible = !logVisible;
          syncLogVisibility();
          logLine(logVisible ? "Окно логов открыто" : "Окно логов скрыто", "info");
        });
      }
      if (favBtn) {
        favBtn.addEventListener("click", function () {
          var u = urlInp ? String(urlInp.value || "").trim() : "";
          if (!u) return;
          toggleFavoriteItem({
            name: u.split("/").pop() || "Тест",
            group: "Избранное",
            url: u
          });
        });
      }
      if (urlInp) {
        urlInp.addEventListener("input", function () {
          searchQuery = String(urlInp.value || "").trim();
          syncFavButton();
          renderTree();
        });
        urlInp.addEventListener("keydown", function (e) {
          if (e.key === "Enter") startTestStream(null, "Enter", false);
        });
      }
      if (searchInp) {
        searchInp.addEventListener("input", function () {
          searchQuery = String(searchInp.value || "").trim();
          renderTree();
        });
      }
      if (btnList) {
        btnList.addEventListener("click", function () {
          viewMode = "list";
          btnList.classList.add("active");
          if (btnGrid) btnGrid.classList.remove("active");
          renderTree();
        });
      }
      if (btnGrid) {
        btnGrid.addEventListener("click", function () {
          viewMode = "grid";
          btnGrid.classList.add("active");
          if (btnList) btnList.classList.remove("active");
          renderTree();
        });
      }
      if (clearLogBtn) {
        clearLogBtn.addEventListener("click", function () {
          var log = el("testLog");
          if (log) log.textContent = "";
          lastLogAt = 0;
        });
      }

      if (window.TVApp && typeof window.TVApp.registerTab === "function") {
        try {
          window.TVApp.registerTab("test", {
            onShow: function () {
              var now = Date.now();
              if (now - lastShownAt > 1500) {
                lastShownAt = now;
                logLine("Вкладка «Тест» открыта", "info");
              }
              renderTree();
            },
            onHide: function () {
              stopTestStream("уход со вкладки Тест");
            }
          });
        } catch (_) {}
      }
    }
    renderTree();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();