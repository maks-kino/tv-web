(function () {
  "use strict";

  const ENGINE_ID = "native";
  const STORAGE_PROXY = "maxtv_hls_proxy_v1";
  const DEFAULT_PROXY = "https://black-union-8272.sidorenko-maks.workers.dev/?url=";

  let channels = [];
  let savedPlaylists = [];
  let activePlaylistId = null;
  let activeFolder = "__ALL__";
  let searchQuery = "";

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
    const logEl = document.getElementById("testNativeLog");
    if (!logEl) return;
    const ts = new Date().toTimeString().slice(0, 8);
    const row = document.createElement("div");
    row.textContent = `[${ts}] [${kind || "INF"}] ${msg}`;
    if (kind === "ok") row.style.color = "#86efac";
    else if (kind === "err") row.style.color = "#fca5a5";
    logEl.appendChild(row);
    logEl.scrollTop = logEl.scrollHeight;
  }

  function getProxyUrl(url) {
    let prefix = DEFAULT_PROXY;
    try {
      const saved = (localStorage.getItem(STORAGE_PROXY) || "").trim();
      if (saved) prefix = saved;
    } catch (_) {}
    if (!url || /workers\.dev\/\?url=/i.test(url)) return url;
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

  function destroyEngine() {
    const video = document.getElementById("testNativeVideo");
    if (video) {
      video.pause();
      video.removeAttribute("src");
      video.load();
    }
  }

  function playUrl(url, title, useProxy) {
    const video = document.getElementById("testNativeVideo");
    if (!video || !url) return;
    destroyEngine();
    const targetUrl = useProxy ? getProxyUrl(url) : url;
    const t0 = Date.now();
    logLine(`Нативный запуск «${title || "Поток"}» -> ${targetUrl}`, "info");
    video.preload = "auto";
    video.src = targetUrl;
    video.addEventListener("playing", () => {
      logLine(`Нативное воспроизведение пошло за ${Date.now() - t0} мс`, "ok");
    }, { once: true });
    video.addEventListener("error", () => {
      const code = video.error ? video.error.code : 0;
      logLine(`Native VIDEO error code=${code}`, "err");
    }, { once: true });
    const p = video.play();
    if (p && typeof p.catch === "function") {
      p.catch((e) => logLine("play() reject: " + (e && e.message ? e.message : e), "err"));
    }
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
    setHidden(document.getElementById("testNativeUploadBox"), true);
    setHidden(document.getElementById("testNativeSourceBox"), false);
    const lbl = document.getElementById("testNativeSourceText");
    if (lbl) lbl.textContent = "Источник: " + pl.name;
    renderAll();
  }

  function renderAll() {
    const bar = document.getElementById("testNativeSavedBar");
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

    const foldersEl = document.getElementById("testNativeFolders");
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

    const listEl = document.getElementById("testNativeChannels");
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
          const inp = document.getElementById("testNativeDirectUrl");
          if (inp) inp.value = ch.url;
          const useProxy = Boolean(document.getElementById("testNativeProxy")?.checked);
          playUrl(ch.url, ch.name, useProxy);
        };
        row.append(info, btn);
        listEl.appendChild(row);
      });
    }
  }

  function mount() {
    const root = document.getElementById("viewTestNative");
    if (!root) return;
    root.innerHTML = `
      <div id="testNativeUploadBox" class="col-bar">
        <input type="file" id="testNativeFile" accept=".m3u,.m3u8" style="display:none">
        <button type="button" id="testNativePickFile" class="bar-action-btn">Загрузить M3U с устройства</button>
        <input type="text" id="testNativeUrl" class="auth-input" style="width:280px" placeholder="Ссылка на M3U / M3U8">
        <button type="button" id="testNativeLoadUrl" class="bar-action-btn">Загрузить плейлист</button>
      </div>
      <div id="testNativeSourceBox" class="col-bar hidden">
        <span id="testNativeSourceText" class="account-tag"></span>
        <button type="button" id="testNativeChangeSource" class="bar-action-btn">Сменить источник</button>
      </div>
      <div id="testNativeSavedBar" class="col-bar"></div>
      <div class="col-bar">
        <input type="text" id="testNativeDirectUrl" class="auth-input" style="flex:1;min-width:260px" placeholder="Прямой поток (.m3u8 / .mp4 / .ts)">
        <label style="display:inline-flex;align-items:center;gap:6px;"><input type="checkbox" id="testNativeProxy"> Через прокси</label>
        <button type="button" id="testNativePlayDirect" class="bar-action-btn">Запустить поток</button>
        <button type="button" id="testNativeStop" class="bar-action-btn">Стоп</button>
      </div>
      <video id="testNativeVideo" controls playsinline style="width:100%;max-height:420px;background:#000;border-radius:10px;"></video>
      <div id="testNativeLog" class="iptv-error-stack open" style="display:block;max-height:150px;margin-top:8px;"></div>
      <div class="iptv-layout" style="margin-top:12px;">
        <aside><h3>Папки</h3><div id="testNativeFolders"></div></aside>
        <main>
          <input type="search" id="testNativeSearch" class="iptv-search-input" placeholder="Поиск по каналам..." style="margin-bottom:8px;">
          <div id="testNativeChannels" class="channels-list"></div>
        </main>
      </div>
    `;

    document.getElementById("testNativePickFile").onclick = () => document.getElementById("testNativeFile").click();
    document.getElementById("testNativeFile").onchange = async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      registerPlaylist(f.name, parseM3U(await f.text(), ""), "");
      e.target.value = "";
    };
    document.getElementById("testNativeLoadUrl").onclick = async () => {
      const url = document.getElementById("testNativeUrl").value.trim();
      if (!url) return;
      try {
        const resp = await fetch(url);
        registerPlaylist(url, parseM3U(await resp.text(), url), url);
      } catch (err) {
        logLine("Ошибка загрузки M3U: " + (err && err.message ? err.message : err), "err");
      }
    };
    document.getElementById("testNativeChangeSource").onclick = () => {
      activePlaylistId = null;
      channels = [];
      setHidden(document.getElementById("testNativeUploadBox"), false);
      setHidden(document.getElementById("testNativeSourceBox"), true);
      renderAll();
    };
    document.getElementById("testNativePlayDirect").onclick = () => {
      const url = document.getElementById("testNativeDirectUrl").value.trim();
      const useProxy = Boolean(document.getElementById("testNativeProxy").checked);
      playUrl(url, "Нативный поток", useProxy);
    };
    document.getElementById("testNativeStop").onclick = destroyEngine;
    document.getElementById("testNativeSearch").oninput = (e) => {
      searchQuery = e.target.value.trim();
      renderAll();
    };

    loadPlaylists();
  }

  window.MaxTVTestNative = { stop: destroyEngine, reload: loadPlaylists };
  document.addEventListener("DOMContentLoaded", mount);
})();