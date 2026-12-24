(function () {
  "use strict";

  const STORAGE_PROXY = "maxtv_hls_proxy_v1";
  const DEFAULT_PROXY = "https://black-union-8272.sidorenko-maks.workers.dev/?url=";
  const KEY_PL = "maxtv_test_iptvweb_playlists_v1";

  let channels = [];
  let playlists = [];
  let activeFolder = "__ALL__";
  let searchQuery = "";
  let hls = null;

  function logErr(msg, kind) {
    const el = document.getElementById("testIptvWebLog");
    if (!el) return;
    const row = document.createElement("div");
    row.textContent = `[${new Date().toTimeString().slice(0, 8)}] [${kind || "INF"}] ${msg}`;
    if (kind === "ok") row.style.color = "#86efac";
    else if (kind === "err") row.style.color = "#fca5a5";
    el.appendChild(row);
    el.scrollTop = el.scrollHeight;
  }

  function resolveUrl(url, useProxy) {
    const mixed = location.protocol === "https:" && /^http:\/\//i.test(url);
    if (!useProxy && !mixed) return { url, proxied: false, mixed };
    let prefix = DEFAULT_PROXY;
    try { prefix = (localStorage.getItem(STORAGE_PROXY) || DEFAULT_PROXY).trim() || DEFAULT_PROXY; } catch (_) {}
    if (/workers\.dev\/\?url=/i.test(url)) return { url, proxied: true, mixed };
    return { url: prefix.includes("{url}") ? prefix.replace("{url}", encodeURIComponent(url)) : prefix + encodeURIComponent(url), proxied: true, mixed };
  }

  function parseM3U(text, baseUrl) {
    const out = [];
    let cur = null;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith("#EXTM3U")) continue;
      if (line.startsWith("#EXTINF:")) {
        const gm = line.match(/group-title="([^"]*)"/i);
        const i = line.lastIndexOf(",");
        cur = { name: i >= 0 ? line.slice(i + 1).trim() : "Канал", group: gm ? gm[1].trim() || "Без папки" : "Без папки", url: "" };
      } else if (!line.startsWith("#") && cur) {
        try { cur.url = baseUrl ? new URL(line, baseUrl).href : line; } catch (_) { cur.url = line; }
        out.push(cur); cur = null;
      }
    }
    return out;
  }

  function destroyEngine() {
    if (hls) { try { hls.destroy(); } catch (_) {} hls = null; }
    const v = document.getElementById("testIptvWebVideo");
    if (v) { v.pause(); v.removeAttribute("src"); v.load(); }
  }

  function playUrl(rawUrl, title, useProxy) {
    const v = document.getElementById("testIptvWebVideo");
    if (!v || !rawUrl) { logErr("Пустая ссылка потока", "err"); return; }
    destroyEngine();
    const { url, proxied, mixed } = resolveUrl(rawUrl, useProxy);
    const t0 = Date.now();
    logErr(`IPTV-Web [HLS.js strict] «${title || "Поток"}» | proxied=${proxied} mixedHttps=${mixed} | ${url}`, "info");

    if (!window.Hls || !window.Hls.isSupported()) {
      logErr(`Hls.isSupported()=false (Hls=${Boolean(window.Hls)}). Пробую прямой src.`, "err");
      v.src = url;
      v.play().catch((e) => logErr("play() reject: " + e.message, "err"));
      return;
    }

    hls = new window.Hls({ enableWorker: false, lowLatencyMode: false, manifestLoadingTimeOut: 12000, fragLoadingTimeOut: 15000 });
    hls.loadSource(url);
    hls.attachMedia(v);
    hls.on(window.Hls.Events.MANIFEST_PARSED, (_, data) => {
      logErr(`Манифест OK: уровней=${data.levels ? data.levels.length : 0}`, "info");
      v.play().catch((e) => logErr("play() после манифеста: " + e.message, "err"));
    });
    v.addEventListener("playing", () => logErr(`IPTV-Web старт за ${Date.now() - t0} мс`, "ok"), { once: true });
    hls.on(window.Hls.Events.ERROR, (_, d) => {
      const code = d && d.response ? d.response.code : "-";
      const text = d && d.response ? d.response.text : "";
      const target = d && d.frag ? d.frag.url : (d && d.url ? d.url : url);
      logErr(`HLS ${d.fatal ? "FATAL" : "WARN"} type=${d.type} details=${d.details} HTTP=${code} ${text} url=${target}`, d.fatal ? "err" : "info");
      if (d.fatal && hls) {
        if (d.type === window.Hls.ErrorTypes.NETWORK_ERROR && !proxied) {
          logErr("Подсказка: сетевая ошибка без прокси — включи галочку «Прокси» или проверь CORS/доступность потока.", "err");
        }
        hls.destroy(); hls = null;
      }
    });
  }

  function setPlaylist(name, list, url) {
    const rec = { id: name + "|" + (url || ""), name, url: url || "", channels: list };
    const i = playlists.findIndex((x) => x.id === rec.id);
    if (i >= 0) playlists[i] = rec; else playlists.unshift(rec);
    try { localStorage.setItem(KEY_PL, JSON.stringify(playlists)); } catch (_) {}
    channels = list; activeFolder = "__ALL__";
    document.getElementById("testIptvWebUploadBox")?.classList.add("hidden");
    document.getElementById("testIptvWebSourceBox")?.classList.remove("hidden");
    const lbl = document.getElementById("testIptvWebSourceText");
    if (lbl) lbl.textContent = `Источник: ${name} (${list.length})`;
    render();
  }

  function render() {
    const bar = document.getElementById("testIptvWebSavedBar");
    if (bar) {
      bar.innerHTML = "";
      playlists.forEach((pl) => {
        const b = document.createElement("button"); b.type = "button"; b.className = "bar-action-btn";
        b.textContent = `${pl.name} (${pl.channels.length})`;
        b.onclick = () => { channels = pl.channels; activeFolder = "__ALL__"; render(); };
        bar.appendChild(b);
      });
    }
    const folders = document.getElementById("testIptvWebFolders");
    if (folders) {
      const map = new Map();
      channels.forEach((c) => map.set(c.group || "Без папки", (map.get(c.group || "Без папки") || 0) + 1));
      folders.innerHTML = "";
      const addFolder = (key, label, cnt) => {
        const row = document.createElement("div");
        row.className = "folder-row" + (activeFolder === key ? " active" : "");
        row.innerHTML = `<span>${label}</span><strong>${cnt}</strong>`;
        row.onclick = () => { activeFolder = key; render(); };
        folders.appendChild(row);
      };
      addFolder("__ALL__", "Все каналы", channels.length);
      Array.from(map.entries()).sort((a, b) => b[1] - a[1]).forEach(([g, n]) => addFolder(g, g, n));
    }
    const q = searchQuery.toLowerCase();
    const list = channels.filter((c) => (activeFolder === "__ALL__" || (c.group || "Без папки") === activeFolder) && (!q || c.name.toLowerCase().includes(q)));
    const box = document.getElementById("testIptvWebChannels");
    if (!box) return;
    box.innerHTML = "";
    if (!list.length) { box.innerHTML = '<div style="color:var(--muted)">Нет каналов по фильтру или не выбран M3U.</div>'; return; }
    list.forEach((ch) => {
      const row = document.createElement("div"); row.className = "channel-row";
      row.innerHTML = `<div><div class="channel-name">${ch.name}</div><div class="channel-meta">${ch.group}</div></div>`;
      const btn = document.createElement("button"); btn.type = "button"; btn.className = "primary"; btn.textContent = "Смотреть";
      btn.onclick = () => {
        const inp = document.getElementById("testIptvWebDirectUrl"); if (inp) inp.value = ch.url;
        playUrl(ch.url, ch.name, Boolean(document.getElementById("testIptvWebProxy")?.checked));
      };
      row.appendChild(btn); box.appendChild(row);
    });
  }

  function mount() {
    const root = document.getElementById("viewTestIptvWeb");
    if (!root) return;
    root.innerHTML = `
      <div id="testIptvWebUploadBox" class="col-bar">
        <input type="file" id="testIptvWebFile" accept=".m3u,.m3u8" style="display:none">
        <button type="button" id="testIptvWebPickFile" class="bar-action-btn">Файл M3U</button>
        <input type="text" id="testIptvWebUrl" class="auth-input" style="width:280px" placeholder="Ссылка на M3U / M3U8">
        <button type="button" id="testIptvWebLoadUrl" class="bar-action-btn">Загрузить</button>
      </div>
      <div id="testIptvWebSourceBox" class="col-bar hidden">
        <span id="testIptvWebSourceText" class="account-tag"></span>
        <button type="button" id="testIptvWebChangeSource" class="bar-action-btn">Сменить источник</button>
      </div>
      <div id="testIptvWebSavedBar" class="col-bar"></div>
      <div class="col-bar">
        <input type="text" id="testIptvWebDirectUrl" class="auth-input" style="flex:1;min-width:260px" placeholder="Ссылка потока (.m3u8)">
        <label style="display:inline-flex;align-items:center;gap:6px;"><input type="checkbox" id="testIptvWebProxy" checked> Прокси</label>
        <button type="button" id="testIptvWebPlayDirect" class="bar-action-btn">Старт</button>
        <button type="button" id="testIptvWebStop" class="bar-action-btn">Стоп</button>
        <button type="button" id="testIptvWebClearLog" class="bar-action-btn">Очистить лог</button>
      </div>
      <video id="testIptvWebVideo" controls playsinline style="width:100%;max-height:420px;background:#000;border-radius:10px;"></video>
      <div id="testIptvWebLog" class="iptv-error-stack open" style="display:block;max-height:180px;margin-top:8px;"></div>
      <div class="iptv-layout" style="margin-top:12px;">
        <aside><h3>Папки</h3><div id="testIptvWebFolders"></div></aside>
        <main>
          <input type="search" id="testIptvWebSearch" class="iptv-search-input" placeholder="Поиск..." style="margin-bottom:8px;">
          <div id="testIptvWebChannels" class="channels-list"></div>
        </main>
      </div>
    `;
    document.getElementById("testIptvWebPickFile").onclick = () => document.getElementById("testIptvWebFile").click();
    document.getElementById("testIptvWebFile").onchange = async (e) => {
      const f = e.target.files && e.target.files[0]; if (!f) return;
      setPlaylist(f.name, parseM3U(await f.text(), ""), ""); e.target.value = "";
    };
    document.getElementById("testIptvWebLoadUrl").onclick = async () => {
      const url = document.getElementById("testIptvWebUrl").value.trim(); if (!url) return;
      const { url: fetchUrl } = resolveUrl(url, location.protocol === "https:" && /^http:\/\//i.test(url));
      try {
        const r = await fetch(fetchUrl);
        if (!r.ok) { logErr(`HTTP ${r.status} ${r.statusText} при загрузке M3U`, "err"); return; }
        setPlaylist(url, parseM3U(await r.text(), url), url);
      } catch (e) { logErr(`Fetch M3U провален: ${e.message || e}`, "err"); }
    };
    document.getElementById("testIptvWebChangeSource").onclick = () => {
      channels = [];
      document.getElementById("testIptvWebUploadBox")?.classList.remove("hidden");
      document.getElementById("testIptvWebSourceBox")?.classList.add("hidden");
      render();
    };
    document.getElementById("testIptvWebPlayDirect").onclick = () => playUrl(document.getElementById("testIptvWebDirectUrl").value.trim(), "Прямой поток", Boolean(document.getElementById("testIptvWebProxy").checked));
    document.getElementById("testIptvWebStop").onclick = destroyEngine;
    document.getElementById("testIptvWebClearLog").onclick = () => { const el = document.getElementById("testIptvWebLog"); if (el) el.innerHTML = ""; };
    document.getElementById("testIptvWebSearch").oninput = (e) => { searchQuery = e.target.value.trim(); render(); };

    try { playlists = JSON.parse(localStorage.getItem(KEY_PL) || "[]") || []; } catch (_) { playlists = []; }
    if (playlists[0]) setPlaylist(playlists[0].name, playlists[0].channels || [], playlists[0].url || ""); else render();
  }

  window.MaxTVTestIptvWeb = { stop: destroyEngine, reload: () => render() };
  document.addEventListener("DOMContentLoaded", mount);
})();