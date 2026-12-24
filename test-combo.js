(function () {
  "use strict";

  const ENGINE_ID = "combo";
  const STORAGE_PROXY = "maxtv_hls_proxy_v1";
  const DEFAULT_PROXY = "https://black-union-8272.sidorenko-maks.workers.dev/?url=";

  let channels = [];
  let savedPlaylists = [];
  let activePlaylistId = null;
  let activeFolder = "__ALL__";
  let searchQuery = "";
  let hlsInstance = null;
  let mpegtsInstance = null;
  let shakaInstance = null;
  let runToken = 0;

  function accountName() {
    if (window.MaxTVAuth && typeof window.MaxTVAuth.getAccountLabel === "function") {
      return window.MaxTVAuth.getAccountLabel();
    }
    try { return localStorage.getItem("maxtv_account_v1") || "Гость"; } catch (_) { return "Гость"; }
  }

  function storageKey(suffix) {
    return "maxtv_" + encodeURIComponent(accountName()) + "_test_" + ENGINE_ID + "_" + suffix;
  }

  function setHidden(el, hidden) {
    if (el) el.classList.toggle("hidden", Boolean(hidden));
  }

  function logLine(msg, kind) {
    const logEl = document.getElementById("testComboLog");
    if (!logEl) return;
    const ts = new Date().toTimeString().slice(0, 8);
    const row = document.createElement("div");
    row.textContent = `[${ts}] [${kind || "INF"}] ${msg}`;
    if (kind === "ok") row.style.color = "#86efac";
    else if (kind === "err") row.style.color = "#fca5a5";
    logEl.appendChild(row);
    logEl.scrollTop = logEl.scrollHeight;
  }

  function isProxiedUrl(url) {
    return /workers\.dev\/\?url=/i.test(url || "") || /[?&]url=/i.test(url || "");
  }

  function getProxyUrl(url) {
    let prefix = DEFAULT_PROXY;
    try {
      const saved = (localStorage.getItem(STORAGE_PROXY) || "").trim();
      if (saved) prefix = saved;
    } catch (_) {}
    if (!url || isProxiedUrl(url)) return url;
    return prefix.includes("{url}") ? prefix.replace("{url}", encodeURIComponent(url)) : prefix + encodeURIComponent(url);
  }

  function extractAttr(line, name) {
    const m = line.match(new RegExp(name + '="([^"]*)"', "i"));
    return m ? m[1].trim() : "";
  }

  function parseM3U(text, baseUrl) {
    const lines = text.split(/\r?\n/);
    const out = [];
    let cur = null;
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith("#EXTM3U")) continue;
      if (line.startsWith("#EXTINF:")) {
        const group = extractAttr(line, "group-title") || "Без папки";
        const nameIdx = line.lastIndexOf(",");
        const name = nameIdx >= 0 ? line.slice(nameIdx + 1).trim() : "Канал";
        cur = { name, group, url: "" };
      } else if (!line.startsWith("#") && cur) {
        try { cur.url = baseUrl ? new URL(line, baseUrl).href : line; } catch (_) { cur.url = line; }
        out.push(cur);
        cur = null;
      }
    }
    return out;
  }

  async function destroyAllEngines() {
    if (hlsInstance) { try { hlsInstance.destroy(); } catch (_) {} hlsInstance = null; }
    if (mpegtsInstance) {
      try { mpegtsInstance.pause(); mpegtsInstance.unload(); mpegtsInstance.detachMediaElement(); mpegtsInstance.destroy(); } catch (_) {}
      mpegtsInstance = null;
    }
    if (shakaInstance) { try { await shakaInstance.destroy(); } catch (_) {} shakaInstance = null; }
    const video = document.getElementById("testComboVideo");
    if (video) { video.pause(); video.removeAttribute("src"); video.load(); }
  }

  function tryNative(video, url, token, startedAt, onFail) {
    logLine("Комбо -> Native <video>: " + url, "info");
    video.src = url;
    let settled = false;
    const onOk = () => {
      if (settled) return;
      settled = true;
      cleanup();
      if (token === runToken) logLine(`Комбо: пошло на Native (${Date.now() - startedAt} мс)`, "ok");
    };
    const onErr = () => {
      if (settled) return;
      settled = true;
      cleanup();
      if (token === runToken) onFail();
    };
    function cleanup() {
      video.removeEventListener("playing", onOk);
      video.removeEventListener("error", onErr);
    }
    video.addEventListener("playing", onOk, { once: true });
    video.addEventListener("error", onErr, { once: true });
    const p = video.play();
    if (p && typeof p.catch === "function") p.catch(() => {});
  }

  function tryHls(video, url, token, startedAt, onFail) {
    if (!window.Hls || !window.Hls.isSupported()) return onFail();
    logLine("Комбо -> HLS.js: " + url, "info");
    let settled = false;
    const onOk = () => {
      if (settled) return;
      settled = true;
      video.removeEventListener("playing", onOk);
      if (token === runToken) logLine(`Комбо: пошло на HLS.js (${Date.now() - startedAt} мс)`, "ok");
    };
    video.addEventListener("playing", onOk, { once: true });

    hlsInstance = new window.Hls({ enableWorker: false, lowLatencyMode: false });
    hlsInstance.loadSource(url);
    hlsInstance.attachMedia(video);
    hlsInstance.on(window.Hls.Events.MANIFEST_PARSED, () => {
      if (token === runToken) video.play().catch(() => {});
    });
    hlsInstance.on(window.Hls.Events.ERROR, (_, data) => {
      if (token !== runToken || !data || !data.fatal || settled) return;
      settled = true;
      video.removeEventListener("playing", onOk);
      try { hlsInstance.destroy(); } catch (_) {}
      hlsInstance = null;
      onFail();
    });
  }

  function tryMpegts(video, url, token, startedAt, onFail) {
    if (!window.mpegts || !window.mpegts.isSupported()) return onFail();
    logLine("Комбо -> mpegts.js: " + url, "info");
    let settled = false;
    const onOk = () => {
      if (settled) return;
      settled = true;
      video.removeEventListener("playing", onOk);
      if (token === runToken) logLine(`Комбо: пошло на mpegts.js (${Date.now() - startedAt} мс)`, "ok");
    };
    video.addEventListener("playing", onOk, { once: true });

    mpegtsInstance = window.mpegts.createPlayer(
      { type: /\.flv($|\?)/i.test(url) ? "flv" : "mpegts", isLive: true, url: url, cors: true },
      { enableWorker: false }
    );
    mpegtsInstance.attachMediaElement(video);
    mpegtsInstance.load();
    mpegtsInstance.on(window.mpegts.Events.ERROR, () => {
      if (token !== runToken || settled) return;
      settled = true;
      video.removeEventListener("playing", onOk);
      try { mpegtsInstance.destroy(); } catch (_) {}
      mpegtsInstance = null;
      onFail();
    });
    const p = mpegtsInstance.play();
    if (p && typeof p.catch === "function") p.catch(() => {});
  }

  async function tryShaka(video, url, token, startedAt, onFail) {
    const shaka = window.shaka;
    if (!shaka || !shaka.Player || !shaka.Player.isBrowserSupported()) return onFail();
    logLine("Комбо -> Shaka Player: " + url, "info");
    let timer = null;
    let failed = false;
    const failOnce = () => {
      if (failed) return;
      failed = true;
      if (timer) { clearTimeout(timer); timer = null; }
      if (token === runToken) onFail();
    };
    try {
      shakaInstance = new shaka.Player();
      shakaInstance.configure({ streaming: { retryParameters: { maxAttempts: 2, timeout: 12000 } } });
      await shakaInstance.attach(video);
      timer = setTimeout(() => {
        logLine("Комбо: Shaka таймаут 18 с, переключаю движок", "err");
        failOnce();
      }, 18000);
      await shakaInstance.load(url);
      if (timer) { clearTimeout(timer); timer = null; }
      if (token !== runToken || failed) return;
      await video.play();
      if (token === runToken && !failed) logLine(`Комбо: пошло на Shaka Player (${Date.now() - startedAt} мс)`, "ok");
    } catch (_) {
      if (shakaInstance) { try { await shakaInstance.destroy(); } catch (_) {} shakaInstance = null; }
      failOnce();
    }
  }

  function runCascade(video, url, token, onExhausted) {
    const startedAt = Date.now();
    tryShaka(video, url, token, startedAt, () => {
      if (token !== runToken) return;
      tryHls(video, url, token, startedAt, () => {
        if (token !== runToken) return;
        tryMpegts(video, url, token, startedAt, () => {
          if (token !== runToken) return;
          tryNative(video, url, token, startedAt, () => {
            if (token === runToken) onExhausted();
          });
        });
      });
    });
  }

  async function playUrl(url, title, useProxy) {
    const video = document.getElementById("testComboVideo");
    if (!video || !url) return;
    const token = ++runToken;
    await destroyAllEngines();
    const proxiedUrl = getProxyUrl(url);
    const firstUrl = useProxy ? proxiedUrl : url;
    logLine(`Комбо старт «${title || "Поток"}»`, "info");

    runCascade(video, firstUrl, token, async () => {
      if (token !== runToken) return;
      if (!useProxy && proxiedUrl !== url) {
        logLine("Комбо: прямой запуск не удался, пробую через прокси", "info");
        await destroyAllEngines();
        if (token !== runToken) return;
        runCascade(video, proxiedUrl, token, () => {
          logLine("Комбо: все 4 движка не смогли открыть поток даже через прокси", "err");
        });
        return;
      }
      logLine("Комбо: все 4 движка не смогли открыть поток", "err");
    });
  }

  function savePlaylists() {
    try { localStorage.setItem(storageKey("playlists"), JSON.stringify(savedPlaylists)); } catch (_) {}
  }

  function loadPlaylists() {
    try {
      const raw = JSON.parse(localStorage.getItem(storageKey("playlists")) || "[]");
      savedPlaylists = Array.isArray(raw) ? raw : [];
    } catch (_) { savedPlaylists = []; }
    const lastId = localStorage.getItem(storageKey("active"));
    const pl = savedPlaylists.find((x) => x.id === lastId) || savedPlaylists[0];
    if (pl) activatePlaylist(pl.id);
    else {
      activePlaylistId = null;
      channels = [];
      renderAll();
    }
  }

  function registerPlaylist(name, list, url) {
    const id = name + "|" + (url || "");
    const record = { id, name, url: url || "", channels: list };
    const idx = savedPlaylists.findIndex((x) => x.id === id);
    if (idx >= 0) savedPlaylists[idx] = record;
    else savedPlaylists.unshift(record);
    savePlaylists();
    activatePlaylist(id);
  }

  function activatePlaylist(id) {
    const pl = savedPlaylists.find((x) => x.id === id);
    if (!pl) return;
    activePlaylistId = pl.id;
    channels = pl.channels || [];
    activeFolder = "__ALL__";
    try { localStorage.setItem(storageKey("active"), pl.id); } catch (_) {}
    setHidden(document.getElementById("testComboUploadBox"), true);
    setHidden(document.getElementById("testComboSourceBox"), false);
    const lbl = document.getElementById("testComboSourceText");
    if (lbl) lbl.textContent = "Источник: " + pl.name;
    renderAll();
  }

  function renderAll() {
    const bar = document.getElementById("testComboSavedBar");
    if (bar) {
      bar.innerHTML = "";
      savedPlaylists.forEach((pl) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "bar-action-btn" + (pl.id === activePlaylistId ? " active" : "");
        btn.textContent = `${pl.name} (${(pl.channels || []).length})`;
        btn.onclick = () => activatePlaylist(pl.id);
        bar.appendChild(btn);
      });
    }

    const foldersEl = document.getElementById("testComboFolders");
    const counts = new Map();
    channels.forEach((c) => {
      const g = c.group || "Без папки";
      counts.set(g, (counts.get(g) || 0) + 1);
    });
    if (foldersEl) {
      foldersEl.innerHTML = "";
      const allRow = document.createElement("div");
      allRow.className = "folder-row" + (activeFolder === "__ALL__" ? " active" : "");
      allRow.innerHTML = `<span>Все каналы</span><strong>${channels.length}</strong>`;
      allRow.onclick = () => { activeFolder = "__ALL__"; renderAll(); };
      foldersEl.appendChild(allRow);
      Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).forEach(([grp, cnt]) => {
        const row = document.createElement("div");
        row.className = "folder-row" + (activeFolder === grp ? " active" : "");
        row.innerHTML = `<span>${grp}</span><strong>${cnt}</strong>`;
        row.onclick = () => { activeFolder = grp; renderAll(); };
        foldersEl.appendChild(row);
      });
    }

    const q = searchQuery.toLowerCase();
    const list = channels.filter((c) => {
      const okFolder = activeFolder === "__ALL__" || (c.group || "Без папки") === activeFolder;
      const okQuery = !q || String(c.name || "").toLowerCase().includes(q);
      return okFolder && okQuery;
    });

    const listEl = document.getElementById("testComboChannels");
    if (listEl) {
      listEl.innerHTML = "";
      if (!list.length) {
        listEl.innerHTML = '<div style="color:var(--muted)">Выберите файл/ссылку M3U или вставьте прямой поток выше.</div>';
        return;
      }
      list.forEach((ch) => {
        const row = document.createElement("div");
        row.className = "channel-row";
        const info = document.createElement("div");
        info.innerHTML = `<div class="channel-name">${ch.name}</div><div class="channel-meta">${ch.group || "Без папки"}</div>`;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "primary";
        btn.textContent = "Смотреть";
        btn.onclick = () => {
          const inp = document.getElementById("testComboDirectUrl");
          if (inp) inp.value = ch.url;
          const useProxy = Boolean(document.getElementById("testComboProxy")?.checked);
          playUrl(ch.url, ch.name, useProxy);
        };
        row.append(info, btn);
        listEl.appendChild(row);
      });
    }
  }

  function mount() {
    const root = document.getElementById("viewTestCombo");
    if (!root) return;
    root.innerHTML = `
      <div id="testComboUploadBox" class="col-bar">
        <input type="file" id="testComboFile" accept=".m3u,.m3u8" style="display:none">
        <button type="button" id="testComboPickFile" class="bar-action-btn">Загрузить M3U с устройства</button>
        <input type="text" id="testComboUrl" class="auth-input" style="width:280px" placeholder="Ссылка на M3U / M3U8">
        <button type="button" id="testComboLoadUrl" class="bar-action-btn">Загрузить плейлист</button>
      </div>
      <div id="testComboSourceBox" class="col-bar hidden">
        <span id="testComboSourceText" class="account-tag"></span>
        <button type="button" id="testComboChangeSource" class="bar-action-btn">Сменить источник</button>
      </div>
      <div id="testComboSavedBar" class="col-bar"></div>
      <div class="col-bar">
        <input type="text" id="testComboDirectUrl" class="auth-input" style="flex:1;min-width:260px" placeholder="Прямой поток (.mpd / .m3u8 / .ts / .mp4)">
        <label style="display:inline-flex;align-items:center;gap:6px;"><input type="checkbox" id="testComboProxy"> Через прокси</label>
        <button type="button" id="testComboPlayDirect" class="bar-action-btn">Запустить поток</button>
        <button type="button" id="testComboStop" class="bar-action-btn">Стоп</button>
      </div>
      <video id="testComboVideo" controls playsinline style="width:100%;max-height:420px;background:#000;border-radius:10px;"></video>
      <div id="testComboLog" class="iptv-error-stack open" style="display:block;max-height:150px;margin-top:8px;"></div>
      <div class="iptv-layout" style="margin-top:12px;">
        <aside><h3>Папки</h3><div id="testComboFolders"></div></aside>
        <main>
          <input type="search" id="testComboSearch" class="iptv-search-input" placeholder="Поиск по каналам..." style="margin-bottom:8px;">
          <div id="testComboChannels" class="channels-list"></div>
        </main>
      </div>
    `;

    document.getElementById("testComboPickFile").onclick = () => document.getElementById("testComboFile").click();
    document.getElementById("testComboFile").onchange = async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      registerPlaylist(f.name, parseM3U(await f.text(), ""), "");
      e.target.value = "";
    };
    document.getElementById("testComboLoadUrl").onclick = async () => {
      const url = document.getElementById("testComboUrl").value.trim();
      if (!url) return;
      try {
        const resp = await fetch(url);
        registerPlaylist(url, parseM3U(await resp.text(), url), url);
      } catch (err) {
        logLine("Ошибка загрузки M3U: " + (err && err.message ? err.message : err), "err");
      }
    };
    document.getElementById("testComboChangeSource").onclick = () => {
      activePlaylistId = null;
      channels = [];
      setHidden(document.getElementById("testComboUploadBox"), false);
      setHidden(document.getElementById("testComboSourceBox"), true);
      renderAll();
    };
    document.getElementById("testComboPlayDirect").onclick = () => {
      const url = document.getElementById("testComboDirectUrl").value.trim();
      const useProxy = Boolean(document.getElementById("testComboProxy").checked);
      playUrl(url, "Комбо поток", useProxy);
    };
    document.getElementById("testComboStop").onclick = destroyAllEngines;
    document.getElementById("testComboSearch").oninput = (e) => {
      searchQuery = e.target.value.trim();
      renderAll();
    };

    loadPlaylists();
  }

  window.MaxTVTestCombo = { stop: destroyAllEngines, reload: loadPlaylists };
  document.addEventListener("DOMContentLoaded", mount);
})();