(function () {
  "use strict";

  var profileListeners = [];
  var lastStateListeners = [];
  var authListeners = [];
  var statusTimer = null;
  var lastCloudSyncHash = "";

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
      return localStorage.getItem("maxtv_account_v1") || "Гость";
    } catch (e) {
      return "Гость";
    }
  }

  function accountPrefix(accountName) {
    return "maxtv_" + encodeURIComponent(String(accountName || "Гость")) + "_";
  }

  function profileKey() {
    return accountPrefix(currentAccount()) + "profile_v1";
  }

  function lastStateKey() {
    return accountPrefix(currentAccount()) + "last_state_v1";
  }

  function favKey() {
    return accountPrefix(currentAccount()) + "fav_v1";
  }

  function playlistsKey() {
    return accountPrefix(currentAccount()) + "playlists_v1";
  }

  function getLastState() {
    try {
      var raw = localStorage.getItem(lastStateKey());
      var parsed = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === "object") {
        return {
          tab: parsed.tab === "iptv" ? "iptv" : "movies",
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

  function pushCloudPayload(payload) {
    if (!window.MaxTVAuth || typeof window.MaxTVAuth.saveCloudProfile !== "function") return;
    if (typeof window.MaxTVAuth.isCloudReady === "function" && !window.MaxTVAuth.isCloudReady()) return;
    var serialized = JSON.stringify(payload);
    if (serialized === lastCloudSyncHash) return;
    lastCloudSyncHash = serialized;
    window.MaxTVAuth.saveCloudProfile(payload);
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

    pushCloudPayload(
      buildCloudPayload(snapshot, getLastState(), readJsonArray(favKey()), readJsonArray(playlistsKey()))
    );
    profileListeners.forEach(function (fn) {
      try { fn(snapshot); } catch (e) {}
    });
  }

  function saveLastState(patch) {
    var cur = getLastState();
    var next = {
      tab: patch && patch.tab ? patch.tab : cur.tab,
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
    pushCloudPayload(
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
    pushCloudPayload(
      buildCloudPayload(prof, getLastState(), list, readJsonArray(playlistsKey()))
    );
  }

  function switchMainTab(viewId, opts) {
    var isIptv = viewId === "viewIptv" || viewId === "iptv";
    var moviesSection = document.getElementById("viewMovies");
    var iptvSection = document.getElementById("viewIptv");
    var tabMovies = document.getElementById("tab-movies");
    var tabIptv = document.getElementById("tab-iptv");

    if (moviesSection) moviesSection.classList.toggle("hidden", isIptv);
    if (iptvSection) iptvSection.classList.toggle("hidden", !isIptv);
    if (tabMovies) tabMovies.classList.toggle("active", !isIptv);
    if (tabIptv) tabIptv.classList.toggle("active", isIptv);

    if (!opts || !opts.skipSave) {
      saveLastState({ tab: isIptv ? "iptv" : "movies" });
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
        var cloudCols = Array.isArray(cloudProf.collections) ? cloudProf.collections : null;
        var mergedProf = {
          collections: (cloudCols && cloudCols.length) ? cloudCols : curProf.collections,
          viewMode: cloudProf.viewMode === "cards" ? "cards" : curProf.viewMode,
          lastCollectionId: cloudProf.lastCollectionId || curProf.lastCollectionId || ""
        };
        try { localStorage.setItem(profileKey(), JSON.stringify(mergedProf)); } catch (e) {}

        if (cloudProfile.lastState && typeof cloudProfile.lastState === "object") {
          try { localStorage.setItem(lastStateKey(), JSON.stringify(cloudProfile.lastState)); } catch (e) {}
        }
        if (Array.isArray(cloudProfile.favorites) && cloudProfile.favorites.length) {
          try { localStorage.setItem(favKey(), JSON.stringify(cloudProfile.favorites)); } catch (e) {}
        }
        if (Array.isArray(cloudProfile.playlists) && cloudProfile.playlists.length) {
          try { localStorage.setItem(playlistsKey(), JSON.stringify(cloudProfile.playlists)); } catch (e) {}
        }
      } else if (user && acc !== "Гость") {
        var localProf = getProfile();
        pushCloudPayload(
          buildCloudPayload(localProf, getLastState(), readJsonArray(favKey()), readJsonArray(playlistsKey()))
        );
      }

      if (window.MaxTV && typeof window.MaxTV.reloadUserState === "function") {
        window.MaxTV.reloadUserState();
      }
      var st = getLastState();
      switchMainTab(st.tab === "iptv" ? "viewIptv" : "viewMovies", { skipSave: true });

      var effectiveProfile = getProfile();
      profileListeners.forEach(function (fn) {
        try { fn(effectiveProfile); } catch (e) {}
      });
      authListeners.forEach(function (fn) {
        try { fn(user); } catch (e) {}
      });
    };

    var isRealFirebaseUser = Boolean(user && user.uid && String(user.uid).indexOf("local:") !== 0);
    if (isRealFirebaseUser && acc !== "Гость" && window.MaxTVAuth && typeof window.MaxTVAuth.loadCloudProfile === "function") {
      window.MaxTVAuth.loadCloudProfile().then(finishSync).catch(function () { finishSync(null); });
    } else {
      finishSync(null);
    }
  }

  function migrateAccountData(fromAccount, toAccount) {
    var srcPrefix = accountPrefix(fromAccount);
    var dstPrefix = accountPrefix(String(toAccount || currentAccount()).trim());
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
    var tabMovies = document.getElementById("tab-movies");
    var tabIptv = document.getElementById("tab-iptv");
    if (tabMovies) tabMovies.addEventListener("click", function () { switchMainTab("viewMovies"); });
    if (tabIptv) tabIptv.addEventListener("click", function () { switchMainTab("viewIptv"); });

    var st = getLastState();
    switchMainTab(st.tab === "iptv" ? "viewIptv" : "viewMovies", { skipSave: true });
  });
})();