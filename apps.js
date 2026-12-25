(function () {
  "use strict";

  var profileListeners = [];
  var lastStateListeners = [];
  var authListeners = [];
  var statusTimer = null;
  var DEFAULT_ACCENT = "#10b981";

  function currentAccount() {
    if (window.MaxTVAuth && typeof window.MaxTVAuth.getAccountLabel === "function") {
      return window.MaxTVAuth.getAccountLabel();
    }
    return localStorage.getItem("maxtv_account_v1") || "Гость";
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

  function normalizeAccent(val) {
    if (!val) return DEFAULT_ACCENT;
    var s = String(val).trim();
    if (s.charAt(0) !== "#") s = "#" + s;
    return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toLowerCase() : DEFAULT_ACCENT;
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
        parsed.accentColor = normalizeAccent(parsed.accentColor);
        return parsed;
      }
    } catch (e) {}
    return { collections: [], viewMode: "list", lastCollectionId: st.collectionId || "", accentColor: DEFAULT_ACCENT };
  }

  function saveProfile(nextProfile) {
    var curProf = getProfile();
    var snapshot = {
      collections: Array.isArray(nextProfile && nextProfile.collections) ? nextProfile.collections : curProf.collections,
      viewMode: nextProfile && nextProfile.viewMode === "cards" ? "cards" : "list",
      lastCollectionId: nextProfile && Object.prototype.hasOwnProperty.call(nextProfile, "lastCollectionId")
        ? String(nextProfile.lastCollectionId || "")
        : curProf.lastCollectionId,
      accentColor: nextProfile && Object.prototype.hasOwnProperty.call(nextProfile, "accentColor")
        ? normalizeAccent(nextProfile.accentColor)
        : curProf.accentColor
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

    var favs = [];
    try {
      favs = JSON.parse(localStorage.getItem(favKey()) || "[]");
      if (!Array.isArray(favs)) favs = [];
    } catch (e) { favs = []; }

    if (window.MaxTVAuth && typeof window.MaxTVAuth.saveCloudProfile === "function") {
      window.MaxTVAuth.saveCloudProfile({
        collections: snapshot.collections,
        viewMode: snapshot.viewMode,
        lastCollectionId: snapshot.lastCollectionId,
        accentColor: snapshot.accentColor,
        lastState: getLastState(),
        favorites: favs
      });
    }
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
    if (window.MaxTVAuth && typeof window.MaxTVAuth.saveCloudProfile === "function") {
      window.MaxTVAuth.saveCloudProfile({
        collections: prof.collections,
        viewMode: prof.viewMode,
        lastCollectionId: next.collectionId || prof.lastCollectionId,
        accentColor: prof.accentColor,
        lastState: next
      });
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
      window.MaxTVAuth.saveCloudProfile({
        collections: prof.collections,
        viewMode: prof.viewMode,
        lastCollectionId: prof.lastCollectionId,
        accentColor: prof.accentColor,
        lastState: getLastState(),
        favorites: list
      });
    }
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
      if (cloudProfile) {
        var curProf = getProfile();
        var mergedProf = {
          collections: Array.isArray(cloudProfile.collections) && cloudProfile.collections.length
            ? cloudProfile.collections
            : curProf.collections,
          viewMode: cloudProfile.viewMode === "cards" ? "cards" : "list",
          lastCollectionId: cloudProfile.lastCollectionId || curProf.lastCollectionId || "",
          accentColor: cloudProfile.accentColor ? normalizeAccent(cloudProfile.accentColor) : curProf.accentColor
        };
        try { localStorage.setItem(profileKey(), JSON.stringify(mergedProf)); } catch (e) {}

        if (cloudProfile.lastState && typeof cloudProfile.lastState === "object") {
          try { localStorage.setItem(lastStateKey(), JSON.stringify(cloudProfile.lastState)); } catch (e) {}
        }
        if (Array.isArray(cloudProfile.favorites) && cloudProfile.favorites.length > 0) {
          try { localStorage.setItem(favKey(), JSON.stringify(cloudProfile.favorites)); } catch (e) {}
        }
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

    if (user && user.uid && String(user.uid).indexOf("local:") !== 0 && window.MaxTVAuth && typeof window.MaxTVAuth.loadCloudProfile === "function") {
      window.MaxTVAuth.loadCloudProfile().then(finishSync);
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
    var tabMovies = document.getElementById("tab-movies");
    var tabIptv = document.getElementById("tab-iptv");
    if (tabMovies) tabMovies.addEventListener("click", function () { switchMainTab("viewMovies"); });
    if (tabIptv) tabIptv.addEventListener("click", function () { switchMainTab("viewIptv"); });

    var st = getLastState();
    switchMainTab(st.tab === "iptv" ? "viewIptv" : "viewMovies", { skipSave: true });
  });
})();