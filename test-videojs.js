(function () {
  "use strict";

  const STORAGE_PROXY = "maxtv_hls_proxy_v1";
  const DEFAULT_PROXY = "https://black-union-8272.sidorenko-maks.workers.dev/?url=";
  const KEY_PL = "maxtv_test_videojs_playlists_v1";
  const KEY_ACT = "maxtv_test_videojs_active_v1";

  let channels = [];
  let playlists = [];
  let activeId = null;
  let activeFolder = "__ALL__";
  let searchQuery = "";
  let vjsPlayer = null;
  let probeController = null;

  function logErr(msg, kind) {
    const el = document.getElementById("testVjsLog");
    if (!el) return;
    const row = document.createElement("div");
    row.textContent = `[${new Date().toTimeString().slice(0, 8)}] [${kind || "INF"}] ${msg}`;
    if (kind === "ok") row.style.color = "#86efac";
    else if (kind === "err") row.style.color = "#fca5a5";
    el.appendChild(row);
    el.scrollTop = el.scrollHeight;
  }

  function resolveUrl(url, useProxy) {
    const mixed = typeof location !== "undefined" && location.protocol === "https:" && /^http:\/\//i.test(url);
    if (!useProxy && !mixed) return { url, proxied: false, mixed };
    let prefix = DEFAULT_PROXY;
    try {
      prefix = (localStorage.getItem(STORAGE_PROXY) || DEFAULT_PROXY).trim() || DEFAULT_PROXY;
    } catch (_) {}
    if (/workers\.dev\/\?url=/i.test(url)) return { url, proxied: true, mixed };
    const out = prefix.includes("{url}")
      ? prefix.replace("{url}", encodeURIComponent(url))
      : prefix + encodeURIComponent(url);
    return { url: out, proxied: true, mixed };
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
        cur = {
          name: i >= 0 ? line.slice(i + 1).trim() : "Канал",
          group: gm ? gm[1].trim() || "Без папки" : "Без папки",
          url: ""
        };
      } else if (!line.startsWith("#") && cur) {
        try {
          cur.url = baseUrl ? new URL(line, baseUrl).href : line;
        } catch (_) {
          cur.url = line;
        }
        out.push(cur);
        cur = null;
      }
    }
    return out;
  }

  function resetVideoSlot() {
    const wrap = document.getElementById("testVjsPlayerWrap");
    if (!wrap) return;
    wrap.innerHTML =
      '<video id="testVjsVideo" class="video-js vjs-default-skin" controls playsinline style="width:100%;height:420px;background:#000;border-radius:10px;"></video>';
  }

  function destroyEngine() {
    if (probeController) {
      try { probeController.abort(); } catch (_) {}
      probeController = null;
    }
    if (vjsPlayer) {
      try {
        vjsPlayer.dispose();
      } catch (e) {
        logErr("dispose: " + (e && e.message ? e.message : e), "err");
      }
      vjsPlayer = null;
    }
    resetVideoSlot();
  }

  function mediaErrText(err) {
    if (!err) return "нет video.error";
    const map = { 1: "ABORTED", 2: "NETWORK", 3: "DECODE", 4: "SRC_NOT_SUPPORTED" };
    return `code=${err.code} (${map[err.code] || "?"}) ${err.message || ""}`.trim();
  }

  async function probeStream(url) {
    if (probeController) {
      try { probeController.abort(); } catch (_) {}
    }
    probeController = new AbortController();
    const timer = setTimeout(() => {
      try { probeController.abort(); } catch (_) {}
    }, 8000);
    try {
      const resp = await fetch(url, { signal: probeController.signal });
      clearTimeout(timer);
      const ct = resp.headers.get("content-type") || "-";
      const bodySample = (await resp.text()).slice(0, 120).replace(/\s+/g, " ");
      logErr(`Probe HTTP ${resp.status} ct=${ct} sample="${bodySample}"`, resp.ok ? "info" : "err");
    } catch (e) {
      clearTimeout(timer);
      const reason = e && e.name === "AbortError" ? "таймаут 8с" : (e && e.message ? e.message : e);
      logErr(`Probe провален: ${reason}`, "err");
    }
  }

  function playUrl(rawUrl, title, useProxy) {
    if (!rawUrl) {
      logErr("Пустая ссылка потока", "err");
      return;
    }
    destroyEngine();
    const { url, proxied, mixed } = resolveUrl(rawUrl, useProxy);
    const t0 = Date.now();
    logErr(
      `Video.js «${title || "Поток"}» | vjs=${Boolean(window.videojs)} proxied=${proxied} mixed=${mixed} | ${url}`,
      "info"
    );
    probeStream(url);

    const videoEl = document.getElementById("testVjsVideo");
    if (!videoEl) {
      logErr("Не найден #testVjsVideo после сброса", "err");
      return;
    }

    if (!window.videojs) {
      logErr("window.videojs не загружен — запускаю нативный <video>", "err");
      videoEl.src = url;
      videoEl.addEventListener("error", () => logErr("Native error: " + mediaErrText(videoEl.error), "err"), { once: true });
      videoEl.play().catch((e) => logErr("Native play() reject: " + (e && e.message ? e.message : e), "err"));
      return;
    }

    try {
      vjsPlayer = window.videojs(videoEl, {
        controls: true,
        autoplay: true,
        liveui: false,
        html5: { vhs: { overrideNative: true } }
      });
      const isDash = /\.mpd($|\?)/i.test(rawUrl);
      vjsPlayer.src({
        src: url,
        type: isDash ? "application/dash+xml" : "application/x-mpegURL"
      });
      vjsPlayer.on("playing", () => logErr(`Video.js старт за ${Date.now() - t0} мс`, "ok"));
      vjsPlayer.on("error", () => {
        const err = vjsPlayer && vjsPlayer.error ? vjsPlayer.error() : null;
        logErr(
          `Video.js ERROR: ${err ? `code=${err.code} status=${err.statusCode || "-"} ${err.message || ""}` : "null"}`,
          "err"
        );
      });
      videoEl.addEventListener(
        "error",
        () => logErr("DOM <video> error: " + mediaErrText(videoEl.error), "err"),
        { once: true }
      );
      const p = vjsPlayer.play();
      if (p && p.catch) {
        p.catch((e) => logErr("Video.js play() reject: " + (e && e.message ? e.message : e), "err"));
      }
    } catch (e) {
      logErr("Video.js исключение: " + (e && e.message ? e.message : e), "err");
    }
  }

  function saveState() {
    try {
      localStorage.setItem(KEY_PL, JSON.stringify(playlists));
      if (activeId) localStorage.setItem(KEY_ACT, activeId);
    } catch (_) {}
  }

  function setPlaylist(name, list, url) {
    const id = name + "|" + (url || "");
    const rec = { id, name, url: url || "", channels: list };
    const i = playlists.findIndex((x) => x.id === id);
    if (i >= 0) playlists[i] = rec;
    else playlists.unshift(rec);
    activeId = id;
    channels = list;
    activeFolder = "__ALL__";
    saveState();
    document.getElementById("testVjsUploadBox")?.classList.add("hidden");
    document.getElementById("testVjsSourceBox")?.classList.remove("hidden");
    const lbl = document.getElementById("testVjsSourceText");
    if (lbl) lbl.textContent = `Источник: ${name} (${list.length})`;
    render();
  }

  async function loadUrlPlaylist(url) {
    if (!url) return;
    const { url: fetchUrl, proxied } = resolveUrl(
      url,
      typeof location !== "undefined" && location.protocol === "https:" && /^http:\/\//i.test(url)
    );
    logErr(`Загрузка M3U (proxied=${proxied}): ${fetchUrl}`, "info");
    try {
      const r = await fetch(fetchUrl);
      if (!r.ok) {
        logErr(`HTTP ${r.status} ${r.statusText} при загрузке M3U`, "err");
        return;
      }
      const list = parseM3U(await r.text(), url);
      logErr(`Разобрано каналов: ${list.length}`, list.length ? "ok" : "err");
      setPlaylist(url, list, url);
    } catch (e) {
      logErr(`Fetch M3U провален (CORS/сеть): ${e && e.message ? e.message : e}`, "err");
    }
  }

  function render() {
    const bar = document.getElementById("testVjsSavedBar");
    if (bar) {
      bar.innerHTML = "";
      playlists.forEach((pl) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "bar-action-btn" + (pl.id === activeId ? " active" : "");
        b.textContent = `${pl.name} (${pl.channels.length})`;
        b.onclick = () => {
          activeId = pl.id;
          channels = pl.channels;
          activeFolder = "__ALL__";
          saveState();
          render();
        };
        bar.appendChild(b);
      });
    }
    const folders = document.getElementById("testVjsFolders");
    if (folders) {
      const map = new Map();
      channels.forEach((c) => map.set(c.group || "Без папки", (map.get(c.group || "Без папки") || 0) + 1));
      folders.innerHTML = "";
      const addFolder = (key, label, cnt) => {
        const row = document.createElement("div");
        row.className = "folder-row" + (activeFolder === key ? " active" : "");
        row.innerHTML = `<span>${label}</span><strong>${cnt}</strong>`;
        row.onclick = () => {
          activeFolder = key;
          render();
        };
        folders.appendChild(row);
      };
      addFolder("__ALL__", "Все каналы", channels.length);
      Array.from(map.entries())
        .sort((a, b) => b[1] - a[1])
        .forEach(([g, n]) => addFolder(g, g, n));
    }
    const q = searchQuery.toLowerCase();
    const list = channels.filter(
      (c) =>
        (activeFolder === "__ALL__" || (c.group || "Без папки") === activeFolder) &&
        (!q || c.name.toLowerCase().includes(q))
    );
    const box = document.getElementById("testVjsChannels");
    if (!box) return;
    box.innerHTML = "";
    if (!list.length) {
      box.innerHTML = '<div style="color:var(--muted)">Нет каналов по фильтру или не выбран M3U.</div>';
      return;
    }
    list.forEach((ch) => {
      const row = document.createElement("div");
      row.className = "channel-row";
      row.innerHTML = `<div><div class="channel-name">${ch.name}</div><div class="channel-meta">${ch.group}</div></div>`;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "primary";
      btn.textContent = "Смотреть";
      btn.onclick = () => {
        const inp = document.getElementById("testVjsDirectUrl");
        if (inp) inp.value = ch.url;
        playUrl(ch.url, ch.name, Boolean(document.getElementById("testVjsProxy")?.checked));
      };
      row.appendChild(btn);
      box.appendChild(row);
    });
  }

  function mount() {
    const root = document.getElementById("viewTestVideojs");
    if (!root) return;
    root.classList.remove("hidden");
    root.innerHTML = `
      <div id="testVjsUploadBox" class="col-bar">
        <input type="file" id="testVjsFile" accept=".m3u,.m3u8" style="display:none">
        <button type="button" id="testVjsPickFile" class="bar-action-btn">Файл M3U</button>
        <input type="text" id="testVjsUrl" class="auth-input" style="width:280px" placeholder="Ссылка на M3U / M3U8">
        <button type="button" id="testVjsLoadUrl" class="bar-action-btn">Загрузить</button>
      </div>
      <div id="testVjsSourceBox" class="col-bar hidden">
        <span id="testVjsSourceText" class="account-tag"></span>
        <button type="button" id="testVjsChangeSource" class="bar-action-btn">Сменить источник</button>
      </div>
      <div id="testVjsSavedBar" class="col-bar"></div>
      <div class="col-bar">
        <input type="text" id="testVjsDirectUrl" class="auth-input" style="flex:1;min-width:260px" placeholder="Ссылка потока (.m3u8 / .mpd)">
        <label style="display:inline-flex;align-items:center;gap:6px;"><input type="checkbox" id="testVjsProxy" checked> Прокси</label>
        <button type="button" id="testVjsPlayDirect" class="bar-action-btn">Старт</button>
        <button type="button" id="testVjsStop" class="bar-action-btn">Стоп</button>
        <button type="button" id="testVjsClearLog" class="bar-action-btn">Очистить лог</button>
      </div>
      <div id="testVjsPlayerWrap"><video id="testVjsVideo" class="video-js vjs-default-skin" controls playsinline style="width:100%;height:420px;background:#000;border-radius:10px;"></video></div>
      <div id="testVjsLog" class="iptv-error-stack open" style="display:block;max-height:180px;margin-top:8px;"></div>
      <div class="iptv-layout" style="margin-top:12px;">
        <aside><h3>Папки</h3><div id="testVjsFolders"></div></aside>
        <main>
          <input type="search" id="testVjsSearch" class="iptv-search-input" placeholder="Поиск..." style="margin-bottom:8px;">
          <div id="testVjsChannels" class="channels-list"></div>
        </main>
      </div>
    `;
    document.getElementById("testVjsPickFile").onclick = () => document.getElementById("testVjsFile").click();
    document.getElementById("testVjsFile").onchange = async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      setPlaylist(f.name, parseM3U(await f.text(), ""), "");
      e.target.value = "";
    };
    document.getElementById("testVjsLoadUrl").onclick = () =>
      loadUrlPlaylist(document.getElementById("testVjsUrl").value.trim());
    document.getElementById("testVjsChangeSource").onclick = () => {
      activeId = null;
      channels = [];
      document.getElementById("testVjsUploadBox")?.classList.remove("hidden");
      document.getElementById("testVjsSourceBox")?.classList.add("hidden");
      render();
    };
    document.getElementById("testVjsPlayDirect").onclick = () =>
      playUrl(
        document.getElementById("testVjsDirectUrl").value.trim(),
        "Прямой поток",
        Boolean(document.getElementById("testVjsProxy").checked)
      );
    document.getElementById("testVjsStop").onclick = destroyEngine;
    document.getElementById("testVjsClearLog").onclick = () => {
      const el = document.getElementById("testVjsLog");
      if (el) el.innerHTML = "";
    };
    document.getElementById("testVjsSearch").oninput = (e) => {
      searchQuery = e.target.value.trim();
      render();
    };

    try {
      playlists = JSON.parse(localStorage.getItem(KEY_PL) || "[]") || [];
    } catch (_) {
      playlists = [];
    }
    const pl = playlists.find((x) => x.id === localStorage.getItem(KEY_ACT)) || playlists[0];
    if (pl) setPlaylist(pl.name, pl.channels || [], pl.url || "");
    else render();

    logErr(`Mount OK. videojs=${typeof window.videojs} Hls=${typeof window.Hls}`, "info");
  }

  window.MaxTVTestVideojs = { stop: destroyEngine, reload: () => render() };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mount);
  } else {
    mount();
  }
})();