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
  let blobUrl = "";
  let lastRawUrl = "";
  let lastTitle = "";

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

  function proxyUrl(url) {
    let prefix = DEFAULT_PROXY;
    try {
      prefix = (localStorage.getItem(STORAGE_PROXY) || DEFAULT_PROXY).trim() || DEFAULT_PROXY;
    } catch (_) {}
    if (/workers\.dev\/\?url=/i.test(url)) return url;
    return prefix.includes("{url}") ? prefix.replace("{url}", encodeURIComponent(url)) : prefix + encodeURIComponent(url);
  }

  function ensureHints(url) {
    try {
      const u = new URL(url);
      const origin = u.origin;
      if (!document.querySelector(`link[rel="preconnect"][href="${origin}"]`)) {
        const l = document.createElement("link");
        l.rel = "preconnect";
        l.href = origin;
        l.crossOrigin = "anonymous";
        document.head.appendChild(l);
      }
    } catch (_) {}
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

  function destroyEngine() {
    if (hls) {
      try { hls.destroy(); } catch (_) {}
      hls = null;
    }
    if (blobUrl) {
      try { URL.revokeObjectURL(blobUrl); } catch (_) {}
      blobUrl = "";
    }
    const v = document.getElementById("testIptvWebVideo");
    if (v) {
      v.pause();
      v.removeAttribute("src");
      v.load();
    }
  }

  async function buildHybridManifest(rawUrl) {
    const res = await fetch(proxyUrl(rawUrl), { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    const base = new URL(rawUrl);
    const rewritten = text
      .split(/\r?\n/)
      .map((line) => {
        const t = line.trim();
        if (!t || t.startsWith("#")) return line;
        let abs = t;
        try { abs = new URL(t, base).href; } catch (_) {}
        // Манифесты оставляем через прокси, сегменты .ts/.m4s пробуем напрямую (если не mixed content)
        const isMixed = typeof location !== "undefined" && location.protocol === "https:" && /^http:\/\//i.test(abs);
        if (/\.m3u8(\?|$)/i.test(abs) || isMixed) return proxyUrl(abs);
        return abs;
      })
      .join("\n");
    blobUrl = URL.createObjectURL(new Blob([rewritten], { type: "application/vnd.apple.mpegurl" }));
    return blobUrl;
  }

  async function playUrl(rawUrl, title, mode) {
    const v = document.getElementById("testIptvWebVideo");
    if (!v || !rawUrl) {
      logErr("Пустая ссылка потока", "err");
      return;
    }
    lastRawUrl = rawUrl;
    lastTitle = title || "Поток";
    destroyEngine();
    ensureHints(rawUrl);
    ensureHints(DEFAULT_PROXY);

    const t0 = Date.now();
    const useHybrid = mode !== "proxyOnly";
    logErr(`Hybrid старт «${lastTitle}» mode=${useHybrid ? "manifest-proxy+direct-seg" : "full-proxy"}`, "info");

    // Быстрая проверка нативного HLS (актуально для части ТВ/Safari)
    const nativeCan = v.canPlayType("application/vnd.apple.mpegurl");
    if (nativeCan && !window.Hls) {
      v.muted = true;
      v.src = useHybrid ? await buildHybridManifest(rawUrl) : proxyUrl(rawUrl);
      v.play().catch((e) => logErr("native play(): " + e.message, "err"));
      return;
    }

    if (!window.Hls || !window.Hls.isSupported()) {
      logErr("HLS.js недоступен, прямой <video>", "err");
      v.muted = true;
      v.src = rawUrl;
      v.play().catch((e) => logErr("play(): " + e.message, "err"));
      return;
    }

    let sourceUrl = proxyUrl(rawUrl);
    if (useHybrid) {
      try {
        sourceUrl = await buildHybridManifest(rawUrl);
        logErr(`Манифест собран за ${Date.now() - t0} мс (сегменты direct)`, "info");
      } catch (e) {
        logErr(`Hybrid манифест не собрался (${e.message}), fallback full-proxy`, "info");
        sourceUrl = proxyUrl(rawUrl);
      }
    }

    v.muted = true;
    let segFallbackDone = false;
    let mediaRecovered = false;

    hls = new window.Hls({
      enableWorker: true,
      lowLatencyMode: true,
      backBufferLength: 15,
      maxBufferLength: 8,
      maxMaxBufferLength: 16,
      startFragPrefetch: true
    });

    hls.loadSource(sourceUrl);
    hls.attachMedia(v);

    hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
      v.play().catch((e) => logErr("play(): " + e.message, "err"));
    });

    v.addEventListener(
      "playing",
      () => logErr(`Первый кадр за ${Date.now() - t0} мс`, "ok"),
      { once: true }
    );

    hls.on(window.Hls.Events.ERROR, (_, d) => {
      const target = (d && d.frag && d.frag.url) || (d && d.url) || sourceUrl;
      logErr(`HLS ${d.fatal ? "FATAL" : "WARN"} ${d.details} ${target}`, d.fatal ? "err" : "info");

      // Если direct-сегменты режутся CORS/сетью — мгновенно уходим в full-proxy без ожидания
      if (useHybrid && !segFallbackDone && (d.details === window.Hls.ErrorDetails.FRAG_LOAD_ERROR || d.details === window.Hls.ErrorDetails.FRAG_PARSING_ERROR)) {
        segFallbackDone = true;
        logErr("Сегменты direct не прошли -> переключаю в full-proxy", "info");
        playUrl(lastRawUrl, lastTitle, "proxyOnly");
        return;
      }

      if (!d.fatal || !hls) return;

      if (d.type === window.Hls.ErrorTypes.MEDIA_ERROR && !mediaRecovered) {
        mediaRecovered = true;
        hls.swapAudioCodec();
        hls.recoverMediaError();
        return;
      }

      try { hls.destroy(); } catch (_) {}
      hls = null;
    });
  }

  function setPlaylist(name, list, url) {
    const rec = { id: name + "|" + (url || ""), name, url: url || "", channels: list };
    const i = playlists.findIndex((x) => x.id === rec.id);
    if (i >= 0) playlists[i] = rec;
    else playlists.unshift(rec);
    try { localStorage.setItem(KEY_PL, JSON.stringify(playlists)); } catch (_) {}
    channels = list;
    activeFolder = "__ALL__";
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
        const b = document.createElement("button");
        b.type = "button";
        b.className = "bar-action-btn";
        b.textContent = `${pl.name} (${pl.channels.length})`;
        b.onclick = () => {
          channels = pl.channels;
          activeFolder = "__ALL__";
          render();
        };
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
      (c) => (activeFolder === "__ALL__" || (c.group || "Без папки") === activeFolder) && (!q || c.name.toLowerCase().includes(q))
    );
    const box = document.getElementById("testIptvWebChannels");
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
        const inp = document.getElementById("testIptvWebDirectUrl");
        if (inp) inp.value = ch.url;
        playUrl(ch.url, ch.name, "hybrid");
      };
      row.appendChild(btn);
      box.appendChild(row);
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
        <button type="button" id="testIptvWebPlayDirect" class="bar-action-btn">Старт</button>
        <button type="button" id="testIptvWebStop" class="bar-action-btn">Стоп</button>
      </div>
      <video id="testIptvWebVideo" controls playsinline muted style="width:100%;max-height:420px;background:#000;border-radius:10px;"></video>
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
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      setPlaylist(f.name, parseM3U(await f.text(), ""), "");
      e.target.value = "";
    };
    document.getElementById("testIptvWebLoadUrl").onclick = async () => {
      const url = document.getElementById("testIptvWebUrl").value.trim();
      if (!url) return;
      const fetchUrl = location.protocol === "https:" && /^http:\/\//i.test(url) ? proxyUrl(url) : url;
      try {
        const r = await fetch(fetchUrl);
        if (!r.ok) {
          logErr(`HTTP ${r.status} при загрузке M3U`, "err");
          return;
        }
        setPlaylist(url, parseM3U(await r.text(), url), url);
      } catch (e) {
        logErr(`Fetch M3U: ${e && e.message ? e.message : e}`, "err");
      }
    };
    document.getElementById("testIptvWebChangeSource").onclick = () => {
      channels = [];
      document.getElementById("testIptvWebUploadBox")?.classList.remove("hidden");
      document.getElementById("testIptvWebSourceBox")?.classList.add("hidden");
      render();
    };
    document.getElementById("testIptvWebPlayDirect").onclick = () =>
      playUrl(document.getElementById("testIptvWebDirectUrl").value.trim(), "Прямой поток", "hybrid");
    document.getElementById("testIptvWebStop").onclick = destroyEngine;
    document.getElementById("testIptvWebSearch").oninput = (e) => {
      searchQuery = e.target.value.trim();
      render();
    };

    try {
      playlists = JSON.parse(localStorage.getItem(KEY_PL) || "[]") || [];
    } catch (_) {
      playlists = [];
    }
    if (playlists[0]) setPlaylist(playlists[0].name, playlists[0].channels || [], playlists[0].url || "");
    else render();
  }

  window.MaxTVTestIptvWeb = { stop: destroyEngine, reload: () => render() };
  document.addEventListener("DOMContentLoaded", mount);
})();