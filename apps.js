(function () {
  "use strict";

  var cfg = window.TV_CONFIG || {};
  var storageCfg = cfg.storage || {};
  var ACCOUNT_KEY = storageCfg.account || "maxtv_account_v1";

  var profileListeners = [];
  var lastStateListeners = [];
  var authListeners = [];
  var tabControllers = Object.create(null);
  var statusTimer = null;
  var activeTabId = "movies";

  function currentAccount() {
    if (window.MaxTVAuth) {
      if (typeof window.MaxTVAuth.getAccountLabel === "function") {
        return window.MaxTVAuth.getAccountLabel();
      }
      if (typeof window.MaxTVAuth.getAccount === "function") {
        return window.MaxTVAuth.getAccount();
      }
    }
    try {
      return localStorage.getItem(ACCOUNT_KEY) || "Гость";
    } catch (e) {
      return "Гость";
    }
  }

  function accountPrefix(accountName) {
    return "maxtv_" + encodeURIComponent(String(accountName || "Гость")) + "_";
  }

  function profileKey() { return accountPrefix(currentAccount()) + "profile_v1"; }
  function lastStateKey() { return accountPrefix(currentAccount()) + "last_state_v1"; }
  function favKey() { return accountPrefix(currentAccount()) + "fav_v1"; }
  function playlistsKey() { return accountPrefix(currentAccount()) + "playlists_v1"; }

  function getTabsConfig() {
    var list = Array.isArray(cfg.tabs) && cfg.tabs.length ? cfg.tabs : [
      { id: "movies", label: "Фильмы и сериалы", tabId: "tab-movies", viewId: "viewMovies", enabled: true },
      { id: "iptv", label: "IPTV", tabId: "tab-iptv", viewId: "viewIptv", enabled: true },
      { id: "test", label: "Тест", tabId: "tab-test", viewId: "viewTest", enabled: true }
    ];
    return list.filter(function (t) { return t && t.enabled !== false; });
  }

  function findTabConfig(tabOrViewId) {
    var tabs = getTabsConfig();
    var target = String(tabOrViewId || "").replace(/^view/i, "").toLowerCase();
    for (var i = 0; i < tabs.length; i++) {
      var t = tabs[i];
      if (
        String(t.id).toLowerCase() === target ||
        String(t.viewId).toLowerCase() === String(tabOrViewId || "").toLowerCase() ||
        String(t.tabId).toLowerCase() === String(tabOrViewId || "").toLowerCase()
      ) {
        return t;
      }
    }
    return tabs[0];
  }

  function getLastState() {
    var validIds = getTabsConfig().map(function (t) { return t.id; });
    try {
      var raw = localStorage.getItem(lastStateKey());
      var parsed = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === "object") {
        var tab = validIds.indexOf(parsed.tab) >= 0 ? parsed.tab : (validIds[0] || "movies");
        return {
          tab: tab,
          collectionId: parsed.collectionId || "",
          folder: parsed.folder || "__ALL__"
        };
      }
    } catch (e) {}
    return { tab: validIds[0] || "movies", collectionId: "", folder: "__ALL__" };
  }

  function getProfile() {
    var st = getLastState();
    try {
      var raw = localStorage.getItem(profileKey());
      var parsed = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === "object") {
        parsed.collections = Array.isArray(parsed.collections) ? parsed.collections : [];
        parsed.viewMode = parsed.viewMode === "cards" ? "cards" : "list";
        parsed.lastCollectionId = parsed.lastCollectionId || st.collectionId || "";
        return parsed;
      }
    } catch (e) {}
    return { collections: [], viewMode: "list", lastCollectionId: st.collectionId || "" };
  }

  function readJsonArray(key) {
    try {
      var arr = JSON.parse(localStorage.getItem(key) || "[]");
      return Array.isArray(arr) ? arr : [];
    } catch (e) {
      return [];
    }
  }

  function buildCloudPayload(snapshot, lastState, favorites, playlists) {
    var prof = {
      collections: Array.isArray(snapshot && snapshot.collections) ? snapshot.collections : [],
      viewMode: snapshot && snapshot.viewMode === "cards" ? "cards" : "list",
      lastCollectionId: snapshot && snapshot.lastCollectionId ? String(snapshot.lastCollectionId) : ""
    };
    return {
      profile: prof,
      collections: prof.collections,
      viewMode: prof.viewMode,
      lastCollectionId: prof.lastCollectionId,
      lastState: lastState,
      favorites: Array.isArray(favorites) ? favorites : [],
      playlists: Array.isArray(playlists) ? playlists : []
    };
  }

  function saveProfile(nextProfile) {
    var curProf = getProfile();
    var snapshot = {
      collections: Array.isArray(nextProfile && nextProfile.collections) ? nextProfile.collections : curProf.collections,
      viewMode: nextProfile && nextProfile.viewMode === "cards" ? "cards" : "list",
      lastCollectionId: nextProfile && Object.prototype.hasOwnProperty.call(nextProfile, "lastCollectionId")
        ? String(nextProfile.lastCollectionId || "")
        : curProf.lastCollectionId
    };
    try { localStorage.setItem(profileKey(), JSON.stringify(snapshot)); } catch (e) {}

    var curState = getLastState();
    if (snapshot.lastCollectionId !== curState.collectionId) {
      try {
        localStorage.setItem(lastStateKey(), JSON.stringify({
          tab: curState.tab,
          collectionId: snapshot.lastCollectionId,
          folder: curState.folder
        }));
      } catch (e) {}
    }

    if (window.MaxTVAuth && typeof window.MaxTVAuth.saveCloudProfile === "function") {
      window.MaxTVAuth.saveCloudProfile(
        buildCloudPayload(snapshot, getLastState(), readJsonArray(favKey()), readJsonArray(playlistsKey()))
      );
    }
    profileListeners.forEach(function (fn) { try { fn(snapshot); } catch (e) {} });
  }

  function saveLastState(patch) {
    var cur = getLastState();
    var next = {
      tab: patch && patch.tab ? patch.tab : cur.tab,
      collectionId: patch && Object.prototype.hasOwnProperty.call(patch, "collectionId") ? patch.collectionId : cur.collectionId,
      folder: patch && Object.prototype.hasOwnProperty.call(patch, "folder") ? patch.folder : cur.folder
    };
    try { localStorage.setItem(lastStateKey(), JSON.stringify(next)); } catch (e) {}

    var prof = getProfile();
    if (next.collectionId && prof.lastCollectionId !== next.collectionId) {
      prof.lastCollectionId = next.collectionId;
      try { localStorage.setItem(profileKey(), JSON.stringify(prof)); } catch (e) {}
    }
    if (window.MaxTVAuth && typeof window.MaxTVAuth.saveCloudProfile === "function") {
      window.MaxTVAuth.saveCloudProfile(
        buildCloudPayload(
          {
            collections: prof.collections,
            viewMode: prof.viewMode,
            lastCollectionId: next.collectionId || prof.lastCollectionId
          },
          next,
          readJsonArray(favKey()),
          readJsonArray(playlistsKey())
        )
      );
    }
    lastStateListeners.forEach(function (fn) { try { fn(next); } catch (e) {} });
  }

  function syncFavoritesToCloud(favoritesList) {
    var list = Array.isArray(favoritesList) ? favoritesList : [];
    try { localStorage.setItem(favKey(), JSON.stringify(list)); } catch (e) {}
    var prof = getProfile();
    if (window.MaxTVAuth && typeof window.MaxTVAuth.saveCloudProfile === "function") {
      window.MaxTVAuth.saveCloudProfile(
        buildCloudPayload(prof, getLastState(), list, readJsonArray(playlistsKey()))
      );
    }
  }

  function registerTab(tabId, hooks) {
    tabControllers[tabId] = hooks || {};
    if (activeTabId === tabId && hooks && typeof hooks.onShow === "function") {
      try { hooks.onShow(); } catch (e) {}
    }
  }

  function switchMainTab(viewOrTabId, opts) {
    var targetCfg = findTabConfig(viewOrTabId);
    var tabs = getTabsConfig();
    var prevTabId = activeTabId;
    activeTabId = targetCfg.id;

    if (prevTabId && prevTabId !== targetCfg.id && tabControllers[prevTabId] && typeof tabControllers[prevTabId].onHide === "function") {
      try { tabControllers[prevTabId].onHide(); } catch (e) {}
    }

    tabs.forEach(function (t) {
      var sec = document.getElementById(t.viewId);
      var btn = document.getElementById(t.tabId);
      var isTarget = t.id === targetCfg.id;
      if (sec) sec.classList.toggle("hidden", !isTarget);
      if (btn) btn.classList.toggle("active", isTarget);
    });

    if (tabControllers[targetCfg.id] && typeof tabControllers[targetCfg.id].onShow === "function") {
      try { tabControllers[targetCfg.id].onShow(); } catch (e) {}
    }

    if (!opts || !opts.skipSave) {
      saveLastState({ tab: targetCfg.id });
    }
  }

  function setStatus(text, type, timeoutMs) {
    var banner = document.getElementById("statusBanner");
    if (!banner) return;
    if (statusTimer) {
      clearTimeout(statusTimer);
      statusTimer = null;
    }
    if (!text) {
      banner.textContent = "";
      banner.className = "status-banner";
      return;
    }
    banner.textContent = text;
    banner.className = "status-banner visible" + (type ? (" " + type) : "");
    if (timeoutMs && timeoutMs > 0) {
      statusTimer = setTimeout(function () { setStatus("", "", 0); }, timeoutMs);
    }
  }

  function onFirebaseAuthStateChanged(user) {
    var acc = currentAccount();
    try { localStorage.setItem(ACCOUNT_KEY, acc); } catch (e) {}

    var finishSync = function (cloudProfile) {
      var cloudProf = cloudProfile && cloudProfile.profile && typeof cloudProfile.profile === "object"
        ? cloudProfile.profile
        : cloudProfile;

      if (cloudProf) {
        var curProf = getProfile();
        var mergedProf = {
          collections: Array.isArray(cloudProf.collections) ? cloudProf.collections : curProf.collections,
          viewMode: cloudProf.viewMode === "cards" ? "cards" : "list",
          lastCollectionId: cloudProf.lastCollectionId || curProf.lastCollectionId || ""
        };
        try { localStorage.setItem(profileKey(), JSON.stringify(mergedProf)); } catch (e) {}
        if (cloudProfile.lastState && typeof cloudProfile.lastState === "object") {
          try { localStorage.setItem(lastStateKey(), JSON.stringify(cloudProfile.lastState)); } catch (e) {}
        }
        if (Array.isArray(cloudProfile.favorites)) {
          try { localStorage.setItem(favKey(), JSON.stringify(cloudProfile.favorites)); } catch (e) {}
        }
        if (Array.isArray(cloudProfile.playlists)) {
          try { localStorage.setItem(playlistsKey(), JSON.stringify(cloudProfile.playlists)); } catch (e) {}
        }
      } else if (user && acc !== "Гость") {
        var localProf = getProfile();
        if (window.MaxTVAuth && typeof window.MaxTVAuth.saveCloudProfile === "function") {
          window.MaxTVAuth.saveCloudProfile(
            buildCloudPayload(localProf, getLastState(), readJsonArray(favKey()), readJsonArray(playlistsKey()))
          );
        }
      }

      if (window.MaxTV && typeof window.MaxTV.reloadUserState === "function") {
        window.MaxTV.reloadUserState();
      }
      var st = getLastState();
      switchMainTab(st.tab, { skipSave: true });

      var effectiveProfile = getProfile();
      profileListeners.forEach(function (fn) { try { fn(effectiveProfile); } catch (e) {} });
      authListeners.forEach(function (fn) { try { fn(user); } catch (e) {} });
    };

    if (user && acc !== "Гость" && window.MaxTVAuth && typeof window.MaxTVAuth.loadCloudProfile === "function") {
      window.MaxTVAuth.loadCloudProfile().then(finishSync).catch(function () { finishSync(null); });
    } else {
      finishSync(null);
    }
  }

  function migrateAccountData(fromAccount, toAccount) {
    var srcPrefix = accountPrefix(fromAccount);
    var dstPrefix = accountPrefix(String(toAccount || currentAccount()).trim().toLowerCase());
    var suffixes = ["profile_v1", "fav_v1", "playlists_v1", "last_state_v1", "active_pl_v1", "movies_api_v1", "epg_url_v1"];
    var moved = 0;

    suffixes.forEach(function (suffix) {
      var srcVal = localStorage.getItem(srcPrefix + suffix);
      if (srcVal !== null) {
        if (localStorage.getItem(dstPrefix + suffix) === null) {
          localStorage.setItem(dstPrefix + suffix, srcVal);
        }
        moved += 1;
      }
    });

    if (window.MaxTV && typeof window.MaxTV.reloadUserState === "function") {
      window.MaxTV.reloadUserState();
    }
    setStatus("Перенесено ключей данных: " + moved, "ok", 3500);
    return moved;
  }

  var shared = {
    isMixedContent: function (url) {
      return typeof location !== "undefined" && location.protocol === "https:" && /^http:\/\//i.test(String(url || ""));
    },
    applyProxy: function (prefix, url) {
      if (!prefix || !url) return url;
      if (/workers\.dev\/\?url=/i.test(url)) return url;
      return prefix.indexOf("{url}") >= 0
        ? prefix.replace("{url}", encodeURIComponent(url))
        : prefix + encodeURIComponent(url);
    },
    parseM3U: function (text, fallbackGroup, baseUrl) {
      var lines = String(text || "").split(/\r?\n/);
      var out = [];
      var cur = null;
      for (var i = 0; i < lines.length; i++) {
        var line = lines[i].trim();
        if (!line || line.indexOf("#EXTM3U") === 0) continue;
        if (line.indexOf("#EXTINF:") === 0) {
          var gm = line.match(/group-title="([^"]*)"/i);
          var lm = line.match(/tvg-logo="([^"]*)"/i);
          var tm = line.match(/tvg-id="([^"]*)"/i);
          var comma = line.lastIndexOf(",");
          var rawLogo = lm ? lm[1].trim() : "";
          var logo = rawLogo;
          if (rawLogo && baseUrl) {
            try { logo = new URL(rawLogo, baseUrl).href; } catch (e) {}
          }
          var rawTvgId = tm ? tm[1].trim() : "";
          cur = {
            tvgId: rawTvgId === "0" ? "" : rawTvgId,
            name: comma >= 0 ? line.slice(comma + 1).trim() : "Канал",
            group: (gm && gm[1].trim()) || fallbackGroup || "Без папки",
            url: "",
            logo: logo
          };
        } else if (line.charAt(0) !== "#" && cur) {
          if (baseUrl) {
            try { cur.url = new URL(line, baseUrl).href; } catch (e) { cur.url = line; }
          } else {
            cur.url = line;
          }
          out.push(cur);
          cur = null;
        }
      }
      return out;
    },
    formatTime: function () {
      return new Date().toTimeString().slice(0, 8);
    }
  };

  window.MaxTV = window.MaxTV || {};
  window.MaxTV.getAccount = currentAccount;

  window.TVApp = {
    getProfile: getProfile,
    saveProfile: saveProfile,
    getLastState: getLastState,
    saveLastState: saveLastState,
    syncFavoritesToCloud: syncFavoritesToCloud,
    registerTab: registerTab,
    switchMainTab: switchMainTab,
    setStatus: setStatus,
    migrateAccountData: migrateAccountData,
    onFirebaseAuthStateChanged: onFirebaseAuthStateChanged,
    onProfileChange: function (fn) { profileListeners.push(fn); },
    onLastStateChange: function (fn) { lastStateListeners.push(fn); },
    onAuthChange: function (fn) { authListeners.push(fn); },
    shared: shared
  };

  document.addEventListener("DOMContentLoaded", function () {
    var badge = document.getElementById("build-badge");
    if (badge && cfg.build !== undefined) badge.textContent = String(cfg.build);

    var tabs = getTabsConfig();
    tabs.forEach(function (t) {
      var btn = document.getElementById(t.tabId);
      if (btn) {
        btn.dataset.tab = t.id;
        btn.dataset.view = t.viewId;
        btn.addEventListener("click", function () { switchMainTab(t.id); });
      }
    });

    var st = getLastState();
    switchMainTab(st.tab, { skipSave: true });
  });
})();