(function () {
  "use strict";

  var profileListeners = [];
  var lastStateListeners = [];
  var authListeners = [];
  var statusTimer = null;

  var TAB_MAP = {
    movies: { tab: "movies", viewId: "viewMovies", btnId: "tab-movies" },
    viewMovies: { tab: "movies", viewId: "viewMovies", btnId: "tab-movies" },
    iptv: { tab: "iptv", viewId: "viewIptv", btnId: "tab-iptv" },
    viewIptv: { tab: "iptv", viewId: "viewIptv", btnId: "tab-iptv" },
    "test-mpegts": { tab: "test-mpegts", viewId: "viewTestMpegts", btnId: "tab-test-mpegts" },
    viewTestMpegts: { tab: "test-mpegts", viewId: "viewTestMpegts", btnId: "tab-test-mpegts" },
    "test-shaka": { tab: "test-shaka", viewId: "viewTestShaka", btnId: "tab-test-shaka" },
    viewTestShaka: { tab: "test-shaka", viewId: "viewTestShaka", btnId: "tab-test-shaka" },
    "test-native": { tab: "test-native", viewId: "viewTestNative", btnId: "tab-test-native" },
    viewTestNative: { tab: "test-native", viewId: "viewTestNative", btnId: "tab-test-native" },
    "test-combo": { tab: "test-combo", viewId: "viewTestCombo", btnId: "tab-test-combo" },
    viewTestCombo: { tab: "test-combo", viewId: "viewTestCombo", btnId: "tab-test-combo" }
  };

  function currentAccount() {
    if (window.MaxTVAuth) {
      if (typeof window.MaxTVAuth.getAccountLabel === "function") return window.MaxTVAuth.getAccountLabel();
      if (typeof window.MaxTVAuth.getAccount === "function") return window.MaxTVAuth.getAccount();
    }
    try { return localStorage.getItem("maxtv_account_v1") || "Гость"; } catch (e) { return "Гость"; }
  }

  function accountPrefix(accountName) {
    return "maxtv_" + encodeURIComponent(String(accountName || "Гость")) + "_";
  }

  function profileKey() { return accountPrefix(currentAccount()) + "profile_v1"; }
  function lastStateKey() { return accountPrefix(currentAccount()) + "last_state_v1"; }
  function favKey() { return accountPrefix(currentAccount()) + "fav_v1"; }
  function playlistsKey() { return accountPrefix(currentAccount()) + "playlists_v1"; }

  function normalizeTab(rawTab) {
    var entry = TAB_MAP[rawTab];
    return entry ? entry.tab : "movies";
  }

  function getLastState() {
    try {
      var raw = localStorage.getItem(lastStateKey());
      var parsed = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === "object") {
        return {
          tab: normalizeTab(parsed.tab),
          collectionId: parsed.collectionId || "",
          folder: parsed.folder || "__ALL__"
        };
      }
    } catch (e) {}
    return { tab: "movies", collectionId: "", folder: "__ALL__" };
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
    try {
      localStorage.setItem(profileKey(), JSON.stringify(snapshot));
    } catch (e) {}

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
    profileListeners.forEach(function (fn) {
      try { fn(snapshot); } catch (e) {}
    });
  }

  function saveLastState(patch) {
    var cur = getLastState();
    var next = {
      tab: patch && patch.tab ? normalizeTab(patch.tab) : cur.tab,
      collectionId: patch && Object.prototype.hasOwnProperty.call(patch, "collectionId") ? patch.collectionId : cur.collectionId,
      folder: patch && Object.prototype.hasOwnProperty.call(patch, "folder") ? patch.folder : cur.folder
    };
    try {
      localStorage.setItem(lastStateKey(), JSON.stringify(next));
    } catch (e) {}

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
    lastStateListeners.forEach(function (fn) {
      try { fn(next); } catch (e) {}
    });
  }

  function syncFavoritesToCloud(favoritesList) {
    var list = Array.isArray(favoritesList) ? favoritesList : [];
    try {
      localStorage.setItem(favKey(), JSON.stringify(list));
    } catch (e) {}
    var prof = getProfile();
    if (window.MaxTVAuth && typeof window.MaxTVAuth.saveCloudProfile === "function") {
      window.MaxTVAuth.saveCloudProfile(
        buildCloudPayload(prof, getLastState(), list, readJsonArray(playlistsKey()))
      );
    }
  }

  function stopAllTestPlayers() {
    var players = [
      window.MaxTVTestMpegts,
      window.MaxTVTestShaka,
      window.MaxTVTestNative,
      window.MaxTVTestCombo
    ];
    players.forEach(function (p) {
      if (p && typeof p.stop === "function") {
        try { p.stop(); } catch (e) {}
      }
    });
  }

  function switchMainTab(viewId, opts) {
    var activeTab = normalizeTab(viewId);
    var activeEntry = TAB_MAP[activeTab] || TAB_MAP.movies;

    var allViews = [
      { tab: "movies", viewId: "viewMovies", btnId: "tab-movies" },
      { tab: "iptv", viewId: "viewIptv", btnId: "tab-iptv" },
      { tab: "test-mpegts", viewId: "viewTestMpegts", btnId: "tab-test-mpegts" },
      { tab: "test-shaka", viewId: "viewTestShaka", btnId: "tab-test-shaka" },
      { tab: "test-native", viewId: "viewTestNative", btnId: "tab-test-native" },
      { tab: "test-combo", viewId: "viewTestCombo", btnId: "tab-test-combo" }
    ];

    allViews.forEach(function (item) {
      var isActive = item.tab === activeEntry.tab;
      var sec = document.getElementById(item.viewId);
      var btn = document.getElementById(item.btnId);
      if (sec) sec.classList.toggle("hidden", !isActive);
      if (btn) btn.classList.toggle("active", isActive);
    });

    if (activeEntry.tab !== "iptv" && window.MaxTV && typeof window.MaxTV.closePlayer === "function") {
      try { window.MaxTV.closePlayer(false); } catch (e) {}
    }
    stopAllTestPlayers();

    if (!opts || !opts.skipSave) {
      saveLastState({ tab: activeEntry.tab });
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
      statusTimer = setTimeout(function () {
        setStatus("", "", 0);
      }, timeoutMs);
    }
  }

  function onFirebaseAuthStateChanged(user) {
    var acc = currentAccount();
    try { localStorage.setItem("maxtv_account_v1", acc); } catch (e) {}

    var finishSync = function (cloudProfile) {
      var cloudProf = cloudProfile && cloudProfile.profile && typeof cloudProfile.profile === "object"
        ? cloudProfile.profile
        : cloudProfile;

      if (cloudProf) {
        var curProf = getProfile();
        var mergedProf = {
          collections: Array.isArray(cloudProf.collections)
            ? cloudProf.collections
            : curProf.collections,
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
      [window.MaxTVTestMpegts, window.MaxTVTestShaka, window.MaxTVTestNative, window.MaxTVTestCombo].forEach(function (p) {
        if (p && typeof p.reload === "function") {
          try { p.reload(); } catch (e) {}
        }
      });

      var st = getLastState();
      switchMainTab(st.tab, { skipSave: true });

      var effectiveProfile = getProfile();
      profileListeners.forEach(function (fn) {
        try { fn(effectiveProfile); } catch (e) {}
      });
      authListeners.forEach(function (fn) {
        try { fn(user); } catch (e) {}
      });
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

  window.MaxTV = window.MaxTV || {};
  window.MaxTV.getAccount = currentAccount;

  window.TVApp = {
    getProfile: getProfile,
    saveProfile: saveProfile,
    getLastState: getLastState,
    saveLastState: saveLastState,
    syncFavoritesToCloud: syncFavoritesToCloud,
    switchMainTab: switchMainTab,
    setStatus: setStatus,
    migrateAccountData: migrateAccountData,
    onFirebaseAuthStateChanged: onFirebaseAuthStateChanged,
    onProfileChange: function (fn) { profileListeners.push(fn); },
    onLastStateChange: function (fn) { lastStateListeners.push(fn); },
    onAuthChange: function (fn) { authListeners.push(fn); }
  };

  document.addEventListener("DOMContentLoaded", function () {
    Object.keys(TAB_MAP).forEach(function (key) {
      var entry = TAB_MAP[key];
      var btn = document.getElementById(entry.btnId);
      if (btn && !btn.dataset.tvBound) {
        btn.dataset.tvBound = "1";
        btn.addEventListener("click", function () { switchMainTab(entry.tab); });
      }
    });

    var st = getLastState();
    switchMainTab(st.tab, { skipSave: true });
  });
})();