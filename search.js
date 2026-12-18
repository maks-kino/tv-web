(function () {
  "use strict";

  var API_KEYS = [
    "695eb655-d2a2-4d97-9d16-8f2e1b07dd99",
    "5144d590-c85e-4fc3-84c4-1ec65ebb22d8",
    "7400ffc4-7e33-4de2-8bc2-50b9826d39b4",
    "8e690a95-d431-4d1c-b5cb-577eb2d494a9"
  ];
  var API_SEARCH_URL = "https://kinopoiskapiunofficial.tech/api/v2.1/films/search-by-keyword";
  var API_PREMIERES_URL = "https://kinopoiskapiunofficial.tech/api/v2.2/films/premieres";
  var API_COLLECTIONS_URL = "https://kinopoiskapiunofficial.tech/api/v2.2/films/collections";
  var API_FILM_DETAIL_URL = "https://kinopoiskapiunofficial.tech/api/v2.2/films/";

  var FILM_CX = "https://www.kinopoisk.cx/film/";
  var SERIES_CX = "https://www.kinopoisk.cx/series/";
  var QUERY_CX = "https://www.kinopoisk.cx/index.php?kp_query=";

  var STORAGE_KEYS_LIST = "kp_unofficial_api_keys_v1";
  var STORAGE_KEY_INDEX = "kp_unofficial_api_key_idx_v1";
  var CACHE_DETAILS_KEY = "kp_tv_cache_details_v1";
  var CACHE_SEASONS_KEY = "kp_tv_cache_seasons_v1";
  var GUEST_PROFILE_KEY = "kp_tv_guest_profile_v1";

  var DETAILS_TTL_MS = 48 * 60 * 60 * 1000;
  var SEASONS_TTL_MS = 24 * 60 * 60 * 1000;

  var FIREBASE_CONFIG = {
    apiKey: "AIzaSyAOQMDfsJm__BVXjEz97GHcflWPkL_fj6M",
    authDomain: "kinopoisk-tv-sync.firebaseapp.com",
    projectId: "kinopoisk-tv-sync",
    storageBucket: "kinopoisk-tv-sync.firebasestorage.app",
    messagingSenderId: "1046451525274",
    appId: "1:1046451525274:web:f4cd1336adfde74cc13123",
    measurementId: "G-6M7C4895XL"
  };

  var MONTHS_RU = [
    "JANUARY",
    "FEBRUARY",
    "MARCH",
    "APRIL",
    "MAY",
    "JUNE",
    "JULY",
    "AUGUST",
    "SEPTEMBER",
    "OCTOBER",
    "NOVEMBER",
    "DECEMBER"
  ];

  var fbAuth = null;
  var fbDb = null;
  var currentUser = null;

  var profileState = {
    collections: [],
    viewMode: "list",
    lastCollectionId: ""
  };

  var lastSearchRows = [];
  var lastSearchTotalCount = 0;
  var lastSearchQuery = "";
  var feedMode = "search"; // "search" | "premieres" | "popular"
  var sortField = "default"; // "default" | "year" | "category" | "rating"
  var sortDir = "desc"; // "desc" | "asc"
  var categoryCycleIndex = 0;
  var currentDisplayedRows = [];
  var popularStartPage = 1;
  var premieresMonthOffset = 0;
  var currentPage = 1;
  var totalPages = 1;
  var lastRawCount = 0;
  var isLoadingMore = false;
  var activeView = "search";
  var viewMode = "list";
  var openPickerHost = null;
  var scrollObserver = null;
  var nextPageTimer = null;
  var filmDetailsCache = {};
  var seasonsCache = {};
  var detailHydrateInFlight = {};
  var activeKeyIndex = 0;

  function el(id) {
    return document.getElementById(id);
  }

  function hasText(v) {
    return v !== undefined && v !== null && String(v).trim() !== "";
  }

  function injectSortStyles() {
    if (el("kp-sort-arrows-style")) {
      return;
    }
    var style = document.createElement("style");
    style.id = "kp-sort-arrows-style";
    style.textContent =
      "#auth-form-controls{min-width:420px;gap:8px;}" +
      "#auth-email,#auth-pass{min-width:155px;width:165px;}" +
      "#auth-status .auth-login-ok{color:#22c55e;font-weight:700;}" +
      "#auth-msg{display:none !important;}" +
      ".kp-search-inline-row{display:inline-flex;align-items:center;gap:8px;max-width:520px;width:100%;}" +
      ".kp-search-input-box{position:relative;display:inline-flex;align-items:center;flex:1 1 auto;min-width:200px;}" +
      ".kp-search-input-box #q{width:100%;max-width:none;padding-right:34px !important;}" +
      ".kp-search-input-box #clear-q{position:absolute;right:8px;top:50%;transform:translateY(-50%);" +
      "width:22px;height:22px;line-height:20px;padding:0;border-radius:50%;z-index:2;}" +
      ".kp-feed-after-back{display:inline-flex;align-items:center;gap:8px;margin-left:8px;flex-wrap:wrap;}" +
      ".kp-table th.col-title,th.col-title{text-align:left !important;}" +
      ".th-header-stack{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;}" +
      ".th-header-stack.align-left{align-items:flex-start;justify-content:flex-start;}" +
      ".th-header-row{display:inline-flex;align-items:center;justify-content:center;gap:4px;flex-wrap:wrap;}" +
      ".th-sort-btn{display:inline-flex;align-items:center;justify-content:center;min-width:26px;height:20px;padding:0 6px;" +
      "border-radius:6px;border:1px solid rgba(255,255,255,0.16);background:rgba(255,255,255,0.06);" +
      "color:#e6edf3;font-size:11px;line-height:1;cursor:pointer;transition:background .15s,border-color .15s;}" +
      ".th-sort-btn:hover{background:rgba(255,255,255,0.14);border-color:rgba(255,255,255,0.3);}" +
      ".th-sort-btn.active{background:rgba(56,189,248,0.22);border-color:#38bdf8;color:#fff;font-weight:700;}" +
      ".th-cat-active-label{font-size:10px;line-height:1.1;color:#38bdf8;white-space:nowrap;}" +
      "@media (max-width:680px){" +
      ".kp-card-actions:not(.col-mode){display:flex !important;flex-direction:row !important;align-items:stretch !important;gap:8px !important;width:100%;}" +
      ".kp-card-actions:not(.col-mode) .watch-btn,.kp-card-actions:not(.col-mode) .col-action-slot{flex:1 1 0 !important;width:auto !important;min-width:0 !important;display:flex !important;}" +
      ".kp-card-actions:not(.col-mode) .col-btn,.kp-card-actions:not(.col-mode) .saved-group{width:100% !important;flex:1 1 auto !important;justify-content:center;}" +
      ".kp-card-actions:not(.col-mode) .watch-btn,.kp-card-actions:not(.col-mode) .col-btn{min-height:38px;padding:8px 10px;white-space:nowrap;}" +
      ".reorder-bar.card-dirs .move-btn[data-dir='left'],.reorder-bar.card-dirs .move-btn[data-dir='right']{display:none !important;}" +
      "}" +
      "@media (max-width:760px){#auth-form-controls{min-width:0;width:100%;}#auth-email,#auth-pass{width:100%;min-width:0;}.kp-search-inline-row{max-width:100%;}}";
    document.head.appendChild(style);
  }

  function layoutSearchAndFeedControls() {
    var qInp = el("q");
    var clearBtn = el("clear-q");
    var goBtn = el("go");

    if (qInp && goBtn) {
      var host = el("kp-search-inline-row");
      if (!host) {
        host = document.createElement("div");
        host.id = "kp-search-inline-row";
        host.className = "kp-search-inline-row";
        qInp.parentNode.insertBefore(host, qInp);
      }
      var inputBox = el("kp-search-input-box");
      if (!inputBox) {
        inputBox = document.createElement("div");
        inputBox.id = "kp-search-input-box";
        inputBox.className = "kp-search-input-box";
        host.appendChild(inputBox);
      }
      if (qInp.parentNode !== inputBox) {
        inputBox.appendChild(qInp);
      }
      if (clearBtn && clearBtn.parentNode !== inputBox) {
        inputBox.appendChild(clearBtn);
      }
      if (goBtn.parentNode !== host) {
        host.appendChild(goBtn);
      }
    }

    var backBtn = el("back-search-btn");
    var relBtn = el("new-releases-btn");
    var popBtn = el("popular-btn");
    var toolbar = el("results-toolbar");

    if (relBtn && popBtn) {
      var feedHost = el("kp-feed-after-back");
      if (!feedHost) {
        feedHost = document.createElement("span");
        feedHost.id = "kp-feed-after-back";
        feedHost.className = "kp-feed-after-back";
      }
      if (backBtn && backBtn.parentNode) {
        if (backBtn.nextSibling !== feedHost) {
          backBtn.parentNode.insertBefore(feedHost, backBtn.nextSibling);
        }
      } else if (toolbar && feedHost.parentNode !== toolbar) {
        toolbar.appendChild(feedHost);
      }
      if (relBtn.parentNode !== feedHost) {
        feedHost.appendChild(relBtn);
      }
      if (popBtn.parentNode !== feedHost) {
        feedHost.appendChild(popBtn);
      }
    }
  }

  function loadJsonStorage(key, fallback) {
    try {
      if (window.localStorage) {
        var raw = window.localStorage.getItem(key);
        if (hasText(raw)) {
          return JSON.parse(raw);
        }
      }
    } catch (e) {}
    return fallback;
  }

  function saveJsonStorage(key, value) {
    try {
      if (window.localStorage) {
        window.localStorage.setItem(key, JSON.stringify(value));
      }
    } catch (e) {}
  }

  function initPersistentCaches() {
    var now = new Date().getTime();
    var rawDetails = loadJsonStorage(CACHE_DETAILS_KEY, {});
    if (rawDetails && typeof rawDetails === "object") {
      Object.keys(rawDetails).forEach(function (id) {
        var entry = rawDetails[id];
        if (entry && entry.ts && now - entry.ts < DETAILS_TTL_MS && entry.data) {
          filmDetailsCache[id] = entry.data;
        }
      });
    }
    var rawSeasons = loadJsonStorage(CACHE_SEASONS_KEY, {});
    if (rawSeasons && typeof rawSeasons === "object") {
      Object.keys(rawSeasons).forEach(function (id) {
        var entry = rawSeasons[id];
        if (entry && entry.ts && now - entry.ts < SEASONS_TTL_MS && hasText(entry.label)) {
          seasonsCache[id] = entry.label;
        }
      });
    }
  }

  function persistDetailCache(id, detail) {
    filmDetailsCache[id] = detail;
    var store = loadJsonStorage(CACHE_DETAILS_KEY, {});
    if (!store || typeof store !== "object") {
      store = {};
    }
    store[id] = { ts: new Date().getTime(), data: detail };
    var keys = Object.keys(store);
    if (keys.length > 250) {
      keys.sort(function (a, b) {
        return (store[a].ts || 0) - (store[b].ts || 0);
      });
      for (var i = 0; i < keys.length - 250; i++) {
        delete store[keys[i]];
      }
    }
    saveJsonStorage(CACHE_DETAILS_KEY, store);
  }

  function persistSeasonCache(id, label) {
    seasonsCache[id] = label;
    var store = loadJsonStorage(CACHE_SEASONS_KEY, {});
    if (!store || typeof store !== "object") {
      store = {};
    }
    store[id] = { ts: new Date().getTime(), label: label };
    var keys = Object.keys(store);
    if (keys.length > 300) {
      keys.sort(function (a, b) {
        return (store[a].ts || 0) - (store[b].ts || 0);
      });
      for (var i = 0; i < keys.length - 300; i++) {
        delete store[keys[i]];
      }
    }
    saveJsonStorage(CACHE_SEASONS_KEY, store);
  }

  function getApiKeysPool() {
    var stored = loadJsonStorage(STORAGE_KEYS_LIST, null);
    var pool = [];
    if (Array.isArray(stored) && stored.length >= API_KEYS.length) {
      for (var i = 0; i < stored.length; i++) {
        if (hasText(stored[i])) {
          pool.push(String(stored[i]).trim());
        }
      }
    }
    if (!pool.length) {
      pool = API_KEYS.slice();
    }
    return pool;
  }

  function getCurrentApiKey() {
    var pool = getApiKeysPool();
    var savedIdx = parseInt(loadJsonStorage(STORAGE_KEY_INDEX, "0"), 10);
    if (!isNaN(savedIdx) && savedIdx >= 0 && savedIdx < pool.length) {
      activeKeyIndex = savedIdx;
    } else {
      activeKeyIndex = 0;
    }
    return pool[activeKeyIndex] || API_KEYS[0];
  }

  function rotateApiKey() {
    var pool = getApiKeysPool();
    if (pool.length <= 1) {
      return false;
    }
    activeKeyIndex = (activeKeyIndex + 1) % pool.length;
    saveJsonStorage(STORAGE_KEY_INDEX, String(activeKeyIndex));
    return true;
  }

  function apiRequestJson(url, timeoutMs, onSuccess, onFail, attempt) {
    var tryNum = attempt || 0;
    var pool = getApiKeysPool();
    var key = pool[activeKeyIndex % pool.length] || API_KEYS[0];

    var xhr = new XMLHttpRequest();
    xhr.open("GET", url, true);
    xhr.setRequestHeader("X-API-KEY", key);
    xhr.setRequestHeader("Content-Type", "application/json");
    xhr.timeout = timeoutMs || 12000;

    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) {
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          var parsed = JSON.parse(xhr.responseText);
          if (onSuccess) {
            onSuccess(parsed);
          }
        } catch (e) {
          if (onFail) {
            onFail(e);
          }
        }
        return;
      }
      if ((xhr.status === 402 || xhr.status === 429) && tryNum + 1 < pool.length) {
        rotateApiKey();
        apiRequestJson(url, timeoutMs, onSuccess, onFail, tryNum + 1);
        return;
      }
      if (onFail) {
        onFail(new Error("HTTP " + xhr.status));
      }
    };

    xhr.ontimeout = function () {
      if (onFail) {
        onFail(new Error("timeout"));
      }
    };
    xhr.onerror = function () {
      if (onFail) {
        onFail(new Error("network"));
      }
    };
    xhr.send();
  }

  function detectMobileDevice() {
    var ua = (navigator && navigator.userAgent) || "";
    var uaMobile = /Android|iPhone|iPad|iPod|Mobile|Opera Mini|IEMobile/i.test(ua);
    var coarse = false;
    try {
      coarse = Boolean(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
    } catch (e) {}
    var narrow = window.innerWidth <= 680;
    return Boolean(uaMobile || (coarse && narrow));
  }

  function getEffectiveViewMode(requestedMode) {
    if (detectMobileDevice()) {
      return "cards";
    }
    return requestedMode === "cards" ? "cards" : "list";
  }

  function toCx(url) {
    if (!hasText(url)) {
      return "";
    }
    return String(url).trim().replace(/(\.ru)(?=([/?#]|$))/gi, ".cx");
  }

  function pluralSeasons(count) {
    var n = Math.abs(parseInt(count, 10) || 0);
    var mod100 = n % 100;
    if (mod100 >= 11 && mod100 <= 14) {
      return n + " сезонов";
    }
    var mod10 = n % 10;
    if (mod10 === 1) {
      return n + " сезон";
    }
    if (mod10 >= 2 && mod10 <= 4) {
      return n + " сезона";
    }
    return n + " сезонов";
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function syncClearQueryButton() {
    var inp = el("q");
    var btn = el("clear-q");
    if (!inp || !btn) {
      return;
    }
    if (String(inp.value || "").length > 0) {
      btn.classList.add("visible");
    } else {
      btn.classList.remove("visible");
    }
  }

  function clearSearchInput() {
    var inp = el("q");
    if (inp) {
      inp.value = "";
      inp.focus();
    }
    syncClearQueryButton();
  }

  function updateAuthUi() {
    var statusBox = el("auth-status");
    var formCtrl = el("auth-form-controls");
    var userCtrl = el("auth-user-controls");
    if (currentUser && hasText(currentUser.uid)) {
      var label = hasText(currentUser.email) ? currentUser.email : currentUser.uid;
      if (statusBox) {
        statusBox.innerHTML = '<span class="auth-login-ok">' + escapeHtml(label) + "</span>";
        statusBox.title = label;
      }
      if (formCtrl) {
        formCtrl.style.display = "none";
      }
      if (userCtrl) {
        userCtrl.style.display = "flex";
      }
    } else {
      if (statusBox) {
        statusBox.innerHTML = "Гость";
        statusBox.title = "Гость";
      }
      if (formCtrl) {
        formCtrl.style.display = "flex";
      }
      if (userCtrl) {
        userCtrl.style.display = "none";
      }
    }
  }

  function loadGuestProfile() {
    var p = loadJsonStorage(GUEST_PROFILE_KEY, null);
    if (p && typeof p === "object") {
      return {
        collections: Array.isArray(p.collections) ? p.collections : [],
        viewMode: p.viewMode === "cards" ? "cards" : "list",
        lastCollectionId: hasText(p.lastCollectionId) ? String(p.lastCollectionId) : ""
      };
    }
    return {
      collections: [],
      viewMode: "list",
      lastCollectionId: ""
    };
  }

  function saveGuestProfile(prof) {
    saveJsonStorage(GUEST_PROFILE_KEY, prof);
  }

  function persistProfileState() {
    var snapshot = {
      collections: Array.isArray(profileState.collections) ? profileState.collections : [],
      viewMode: profileState.viewMode === "cards" ? "cards" : "list",
      lastCollectionId: hasText(profileState.lastCollectionId) ? String(profileState.lastCollectionId) : ""
    };
    if (currentUser && hasText(currentUser.uid) && fbDb) {
      fbDb
        .collection("users")
        .doc(currentUser.uid)
        .set(
          {
            email: currentUser.email || "",
            collections: snapshot.collections,
            viewMode: snapshot.viewMode,
            lastCollectionId: snapshot.lastCollectionId,
            updatedAt: new Date().toISOString()
          },
          { merge: true }
        )
        .catch(function () {});
    } else {
      saveGuestProfile(snapshot);
    }
  }

  function applyProfileAndRender(prof) {
    profileState = {
      collections: Array.isArray(prof.collections) ? prof.collections : [],
      viewMode: prof.viewMode === "cards" ? "cards" : "list",
      lastCollectionId: hasText(prof.lastCollectionId) ? String(prof.lastCollectionId) : ""
    };
    viewMode = getEffectiveViewMode(profileState.viewMode);
    syncViewModeButtons();

    var savedCol = profileState.lastCollectionId
      ? findCollection(profileState.collections, profileState.lastCollectionId)
      : null;

    if (savedCol) {
      activeView = savedCol.id;
      syncCollectionControls();
      var items = Array.isArray(savedCol.items) ? savedCol.items : [];
      renderView(items, true, items.length);
    } else {
      activeView = "search";
      syncCollectionControls();
      renderView(lastSearchRows, false, lastSearchTotalCount);
      scheduleNextPageCheck(100);
    }
  }

  function loadUserCloudProfile(user) {
    if (!user || !hasText(user.uid) || !fbDb) {
      applyProfileAndRender(loadGuestProfile());
      return;
    }
    fbDb
      .collection("users")
      .doc(user.uid)
      .get()
      .then(function (doc) {
        if (doc && doc.exists) {
          var d = doc.data() || {};
          applyProfileAndRender({
            collections: Array.isArray(d.collections) ? d.collections : [],
            viewMode: d.viewMode === "cards" ? "cards" : "list",
            lastCollectionId: hasText(d.lastCollectionId) ? String(d.lastCollectionId) : ""
          });
        } else {
          var initData = {
            collections: [],
            viewMode: "list",
            lastCollectionId: ""
          };
          applyProfileAndRender(initData);
          persistProfileState();
        }
      })
      .catch(function () {
        applyProfileAndRender(loadGuestProfile());
      });
  }

  function initFirebase() {
    try {
      if (window.firebase && FIREBASE_CONFIG && hasText(FIREBASE_CONFIG.apiKey)) {
        if (!window.firebase.apps || !window.firebase.apps.length) {
          window.firebase.initializeApp(FIREBASE_CONFIG);
        }
        fbAuth = window.firebase.auth();
        fbDb = window.firebase.firestore();

        fbAuth.onAuthStateChanged(function (user) {
          currentUser = user || null;
          updateAuthUi();
          if (currentUser) {
            loadUserCloudProfile(currentUser);
          } else {
            applyProfileAndRender(loadGuestProfile());
          }
        });
      }
    } catch (err) {}
  }

  function handleLogin() {
    var emailInp = el("auth-email");
    var passInp = el("auth-pass");
    var email = emailInp ? String(emailInp.value || "").trim() : "";
    var pass = passInp ? String(passInp.value || "") : "";
    if (!hasText(email) || !hasText(pass) || !fbAuth) {
      return;
    }
    fbAuth.signInWithEmailAndPassword(email, pass).catch(function () {});
  }

  function handleRegister() {
    var emailInp = el("auth-email");
    var passInp = el("auth-pass");
    var email = emailInp ? String(emailInp.value || "").trim() : "";
    var pass = passInp ? String(passInp.value || "") : "";
    if (!hasText(email) || !hasText(pass) || !fbAuth) {
      return;
    }
    fbAuth.createUserWithEmailAndPassword(email, pass).catch(function () {});
  }

  function handleLogout() {
    if (!fbAuth) {
      return;
    }
    fbAuth.signOut().catch(function () {});
  }

  function loadCollections() {
    return Array.isArray(profileState.collections) ? profileState.collections : [];
  }

  function saveCollections(cols) {
    profileState.collections = Array.isArray(cols) ? cols : [];
    persistProfileState();
  }

  function findCollection(cols, colId) {
    for (var i = 0; i < cols.length; i++) {
      if (cols[i] && cols[i].id === colId) {
        return cols[i];
      }
    }
    return null;
  }

  function isSameMediaItem(a, b) {
    if (!a || !b) {
      return false;
    }
    var sameId = hasText(a.filmId) && hasText(b.filmId) && String(a.filmId) === String(b.filmId);
    var sameTitleYear =
      hasText(a.title) &&
      b.title === a.title &&
      String(b.year || "") === String(a.year || "");
    return sameId || sameTitleYear;
  }

  function isItemInAnyCollection(item) {
    if (!item) {
      return false;
    }
    var cols = loadCollections();
    for (var c = 0; c < cols.length; c++) {
      var items = cols[c] && Array.isArray(cols[c].items) ? cols[c].items : [];
      for (var i = 0; i < items.length; i++) {
        if (isSameMediaItem(item, items[i])) {
          return true;
        }
      }
    }
    return false;
  }

  function closeCollectionDropdown() {
    var list = el("col-list");
    var trigger = el("col-trigger");
    if (list) {
      list.classList.remove("open");
    }
    if (trigger) {
      trigger.setAttribute("aria-expanded", "false");
    }
  }

  function formatCollectionLabel(name, count) {
    return name + " (" + (count || 0) + ")";
  }

  function syncCollectionControls() {
    var list = el("col-list");
    var label = el("col-trigger-label");
    var delBtn = el("del-col-btn");
    var cols = loadCollections();

    var selectedCol =
      activeView !== "search" && hasText(activeView)
        ? findCollection(cols, activeView)
        : null;

    if (!selectedCol) {
      activeView = "search";
    }

    if (label) {
      if (selectedCol) {
        var cnt = Array.isArray(selectedCol.items) ? selectedCol.items.length : 0;
        label.textContent = formatCollectionLabel(selectedCol.name, cnt);
      } else {
        label.textContent = "Выберите коллекцию";
      }
    }

    if (delBtn) {
      delBtn.disabled = !selectedCol;
    }

    if (!list) {
      return;
    }
    list.innerHTML = "";

    if (!cols.length) {
      var dash = document.createElement("button");
      dash.type = "button";
      dash.className = "col-option empty-dash";
      dash.disabled = true;
      dash.tabIndex = -1;
      dash.textContent = "—";
      list.appendChild(dash);
      return;
    }

    for (var i = 0; i < cols.length; i++) {
      (function (c) {
        if (!c) {
          return;
        }
        var opt = document.createElement("button");
        opt.type = "button";
        opt.className = "col-option";
        if (selectedCol && selectedCol.id === c.id) {
          opt.className += " active";
        }
        var count = Array.isArray(c.items) ? c.items.length : 0;
        opt.textContent = formatCollectionLabel(c.name, count);
        opt.addEventListener("click", function () {
          closeCollectionDropdown();
          openCollectionView(c.id);
        });
        list.appendChild(opt);
      })(cols[i]);
    }
  }

  function syncFeedButtons() {
    var relBtn = el("new-releases-btn");
    var popBtn = el("popular-btn");
    if (relBtn) {
      relBtn.classList.toggle("active-feed", activeView === "search" && feedMode === "premieres");
    }
    if (popBtn) {
      popBtn.classList.toggle("active-feed", activeView === "search" && feedMode === "popular");
    }
  }

  function syncViewModeButtons() {
    var listBtn = el("view-list-btn");
    var cardsBtn = el("view-cards-btn");
    if (listBtn) {
      listBtn.classList.toggle("active", viewMode === "list");
    }
    if (cardsBtn) {
      cardsBtn.classList.toggle("active", viewMode === "cards");
    }
  }

  function getUniqueCategoriesSorted(rows) {
    var map = {};
    var list = [];
    for (var i = 0; i < (rows || []).length; i++) {
      var cat = rows[i] && hasText(rows[i].category) ? String(rows[i].category).trim() : "";
      if (cat && !map[cat]) {
        map[cat] = true;
        list.push(cat);
      }
    }
    list.sort(function (a, b) {
      return a.localeCompare(b, "ru");
    });
    return list;
  }

  function rerenderActiveContext() {
    if (activeView === "search") {
      renderView(lastSearchRows, false, lastSearchTotalCount);
      scheduleNextPageCheck(80);
    } else {
      var cols = loadCollections();
      var col = findCollection(cols, activeView);
      var items = col && Array.isArray(col.items) ? col.items : [];
      renderView(items, true, items.length);
    }
  }

  function toggleYearSort() {
    if (sortField !== "year") {
      sortField = "year";
      sortDir = "desc";
    } else if (sortDir === "desc") {
      sortDir = "asc";
    } else {
      sortField = "default";
      sortDir = "desc";
    }
    categoryCycleIndex = 0;
    rerenderActiveContext();
  }

  function toggleRatingSort() {
    if (sortField !== "rating") {
      sortField = "rating";
      sortDir = "desc";
    } else if (sortDir === "desc") {
      sortDir = "asc";
    } else {
      sortField = "default";
      sortDir = "desc";
    }
    categoryCycleIndex = 0;
    rerenderActiveContext();
  }

  function toggleCategorySort() {
    var cats = getUniqueCategoriesSorted(currentDisplayedRows);
    if (!cats.length) {
      return;
    }
    if (sortField !== "category") {
      sortField = "category";
      categoryCycleIndex = 1;
    } else {
      categoryCycleIndex++;
      if (categoryCycleIndex > cats.length) {
        categoryCycleIndex = 0;
        sortField = "default";
      }
    }
    rerenderActiveContext();
  }

  function buildColumnHeaderNode(col) {
    var stack = document.createElement("div");
    stack.className = "th-header-stack" + (col.align === "left" ? " align-left" : "");

    var topRow = document.createElement("div");
    topRow.className = "th-header-row";

    if (col.sortField === "rating") {
      var rSpan = document.createElement("span");
      rSpan.textContent = "Рейтинг";
      topRow.appendChild(rSpan);

      var rBtn = document.createElement("button");
      rBtn.type = "button";
      var rActive = sortField === "rating";
      rBtn.className = "th-sort-btn" + (rActive ? " active" : "");
      rBtn.textContent = rActive ? (sortDir === "desc" ? "↓" : "↑") : "↕";
      rBtn.title = "Сортировать по рейтингу";
      rBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        toggleRatingSort();
      });
      topRow.appendChild(rBtn);

      var slashSpan = document.createElement("span");
      slashSpan.textContent = "/ Длительность";
      topRow.appendChild(slashSpan);

      stack.appendChild(topRow);
      return stack;
    }

    var lblSpan = document.createElement("span");
    lblSpan.textContent = col.label;
    stack.appendChild(lblSpan);

    if (col.sortField === "year") {
      var yBtn = document.createElement("button");
      yBtn.type = "button";
      var yActive = sortField === "year";
      yBtn.className = "th-sort-btn" + (yActive ? " active" : "");
      yBtn.textContent = yActive ? (sortDir === "desc" ? "↓" : "↑") : "↕";
      yBtn.title = "Сортировать по году";
      yBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        toggleYearSort();
      });
      stack.appendChild(yBtn);
      return stack;
    }

    if (col.sortField === "category") {
      var cats = getUniqueCategoriesSorted(currentDisplayedRows);
      var cActive = sortField === "category";
      var activeCat =
        cActive && categoryCycleIndex > 0 && categoryCycleIndex <= cats.length
          ? cats[categoryCycleIndex - 1]
          : "";

      var cBtn = document.createElement("button");
      cBtn.type = "button";
      cBtn.className = "th-sort-btn" + (cActive ? " active" : "");
      cBtn.textContent = cActive ? "↻" : "↕";
      cBtn.title = cats.length
        ? "По категории (алфавит): " + cats.join(" → ")
        : "Сортировать по категории";
      cBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        toggleCategorySort();
      });
      stack.appendChild(cBtn);

      if (activeCat) {
        var cLbl = document.createElement("span");
        cLbl.className = "th-cat-active-label";
        cLbl.textContent = activeCat;
        stack.appendChild(cLbl);
      }
      return stack;
    }

    return stack;
  }

  function getEffectiveRating(item) {
    if (item && hasText(item.rating)) {
      return String(item.rating).trim();
    }
    var id = item && hasText(item.filmId) ? String(item.filmId).trim() : "";
    if (id && filmDetailsCache[id] && hasText(filmDetailsCache[id].rating)) {
      return String(filmDetailsCache[id].rating).trim();
    }
    return "";
  }

  function getEffectiveDuration(item) {
    if (item && hasText(item.duration)) {
      return String(item.duration).trim();
    }
    var id = item && hasText(item.filmId) ? String(item.filmId).trim() : "";
    if (id && filmDetailsCache[id] && hasText(filmDetailsCache[id].duration)) {
      return String(filmDetailsCache[id].duration).trim();
    }
    return "";
  }

  function parseYearNum(item) {
    var y = item && hasText(item.year) ? parseInt(String(item.year).replace(/\D/g, ""), 10) : NaN;
    return isNaN(y) ? -1 : y;
  }

  function parseRatingNum(item) {
    var r = getEffectiveRating(item);
    if (!hasText(r)) {
      return -1;
    }
    var n = parseFloat(String(r).replace("%", "").replace(",", ".").trim());
    return isNaN(n) ? -1 : n;
  }

  function getSortedRows(rows) {
    var list = Array.isArray(rows) ? rows.slice() : [];
    if (sortField === "default") {
      return list;
    }
    if (sortField === "year") {
      list.sort(function (a, b) {
        var ya = parseYearNum(a);
        var yb = parseYearNum(b);
        if (ya === -1 && yb === -1) return 0;
        if (ya === -1) return 1;
        if (yb === -1) return -1;
        return sortDir === "desc" ? yb - ya : ya - yb;
      });
      return list;
    }
    if (sortField === "rating") {
      list.sort(function (a, b) {
        var ra = parseRatingNum(a);
        var rb = parseRatingNum(b);
        if (ra === -1 && rb === -1) return 0;
        if (ra === -1) return 1;
        if (rb === -1) return -1;
        return sortDir === "desc" ? rb - ra : ra - rb;
      });
      return list;
    }
    if (sortField === "category") {
      var cats = getUniqueCategoriesSorted(list);
      var targetCat =
        categoryCycleIndex > 0 && categoryCycleIndex <= cats.length
          ? cats[categoryCycleIndex - 1]
          : "";
      if (!targetCat) {
        return list;
      }
      var matched = [];
      var rest = [];
      for (var i = 0; i < list.length; i++) {
        if (list[i] && list[i].category === targetCat) {
          matched.push(list[i]);
        } else {
          rest.push(list[i]);
        }
      }
      return matched.concat(rest);
    }
    return list;
  }

  function updateResultsToolbar(displayTotal, hasItems) {
    layoutSearchAndFeedControls();
    var toolbar = el("results-toolbar");
    var box = el("results-count");
    if (!toolbar || !box) {
      return;
    }
    var total = typeof displayTotal === "number" && displayTotal >= 0 ? displayTotal : 0;
    if (hasItems && total > 0) {
      box.textContent = "Результатов: " + total;
      toolbar.classList.add("visible");
    } else {
      box.textContent = "";
      toolbar.classList.remove("visible");
    }
    syncViewModeButtons();
    syncFeedButtons();
  }

  function toggleNewColInput() {
    var wrap = el("new-col-wrap");
    var inp = el("new-col-name");
    if (!wrap) {
      return;
    }
    var isOpen = wrap.classList.toggle("open");
    if (isOpen && inp) {
      inp.focus();
    }
  }

  function createNewCollection() {
    var wrap = el("new-col-wrap");
    var inp = el("new-col-name");
    var name = inp ? String(inp.value || "").trim() : "";
    if (!name) {
      if (wrap) {
        wrap.classList.add("open");
      }
      if (inp) {
        inp.focus();
      }
      return;
    }
    var cols = loadCollections().slice();
    var id = "col_" + new Date().getTime() + "_" + Math.floor(Math.random() * 1000);
    cols.push({ id: id, name: name, items: [] });
    saveCollections(cols);
    if (inp) {
      inp.value = "";
    }
    if (wrap) {
      wrap.classList.remove("open");
    }
    openCollectionView(id);
  }

  function deleteSelectedCollection() {
    if (activeView === "search" || !hasText(activeView)) {
      syncCollectionControls();
      return;
    }
    var cols = loadCollections();
    var target = findCollection(cols, activeView);
    if (!target) {
      activeView = "search";
      syncCollectionControls();
      return;
    }
    var next = [];
    for (var i = 0; i < cols.length; i++) {
      if (cols[i] && cols[i].id !== target.id) {
        next.push(cols[i]);
      }
    }
    profileState.collections = next;
    if (profileState.lastCollectionId === target.id) {
      profileState.lastCollectionId = "";
    }
    persistProfileState();
    activeView = "search";
    backToSearchResults();
  }

  function isSeries(rawType, genresText) {
    var s = (String(rawType || "") + " " + String(genresText || "")).toLowerCase();
    return (
      s.indexOf("tv_series") !== -1 ||
      s.indexOf("series") !== -1 ||
      s.indexOf("mini_series") !== -1 ||
      s.indexOf("сериал") !== -1
    );
  }

  function detectCategory(rawType, genresText) {
    var s = (String(rawType || "") + " " + String(genresText || "")).toLowerCase();
    if (
      s.indexOf("мульт") !== -1 ||
      s.indexOf("аниме") !== -1 ||
      s.indexOf("animation") !== -1 ||
      s.indexOf("anime") !== -1
    ) {
      return "Мультфильм";
    }
    if (isSeries(rawType, genresText)) {
      return "Сериал";
    }
    return "Фильм";
  }

  function formatDuration(rawLen) {
    if (!hasText(rawLen) || String(rawLen).trim() === "null") {
      return "";
    }
    var s = String(rawLen).trim();
    if (/^\d+$/.test(s)) {
      var mins = parseInt(s, 10);
      if (mins <= 0) {
        return "";
      }
      if (mins >= 60) {
        var h = Math.floor(mins / 60);
        var m = mins % 60;
        return m > 0 ? h + " ч " + m + " мин" : h + " ч";
      }
      return mins + " мин";
    }
    return s;
  }

  function extractRating(f) {
    var candidates = [f.ratingKinopoisk, f.rating, f.kp_rating, f.ratingImdb, f.ratingAwait];
    for (var i = 0; i < candidates.length; i++) {
      var v = candidates[i];
      if (v !== undefined && v !== null) {
        var s = String(v).trim();
        if (s && s !== "null" && s !== "undefined" && s !== "0") {
          return s;
        }
      }
    }
    return "";
  }

  function buildWatchUrl(item) {
    if (item && hasText(item.url)) {
      return toCx(item.url);
    }
    var filmId = item ? item.filmId : "";
    var title = item ? item.title : "";
    var year = item ? item.year : "";
    var isSer = item ? Boolean(item.isSeries) : false;
    if (hasText(filmId) && /^\d+$/.test(String(filmId).trim())) {
      return toCx((isSer ? SERIES_CX : FILM_CX) + String(filmId).trim() + "/");
    }
    var q = String(title || "").trim();
    if (hasText(year) && String(year).trim() !== "—") {
      q += " " + String(year).trim();
    }
    return toCx(QUERY_CX + encodeURIComponent(q));
  }

  function mapRawRecord(f) {
    f = f || {};
    var hasRuTitle = hasText(f.nameRu);
    var title = hasRuTitle
      ? String(f.nameRu).trim()
      : hasText(f.nameEn)
      ? String(f.nameEn).trim()
      : hasText(f.nameOriginal)
      ? String(f.nameOriginal).trim()
      : "";

    var genresText = Array.isArray(f.genres)
      ? f.genres
          .map(function (g) {
            return g && g.genre ? String(g.genre).trim() : "";
          })
          .filter(hasText)
          .join(", ")
      : "";

    var countriesText = Array.isArray(f.countries)
      ? f.countries
          .map(function (c) {
            return c && c.country ? String(c.country).trim() : "";
          })
          .filter(hasText)
          .join(", ")
      : "";

    var low = (String(f.type || "") + " " + genresText).toLowerCase();
    if (!title || low.indexOf("music") !== -1 || low.indexOf("game") !== -1 || low.indexOf("book") !== -1) {
      return null;
    }

    var sub = [];
    if (hasText(f.nameEn) && title !== String(f.nameEn).trim()) {
      sub.push(String(f.nameEn).trim());
    } else if (hasText(f.nameOriginal) && title !== String(f.nameOriginal).trim()) {
      sub.push(String(f.nameOriginal).trim());
    }

    var rating = extractRating(f);

    var rawYear = hasText(f.year) && String(f.year) !== "null" ? String(f.year).trim() : "";
    if (!rawYear && hasText(f.premiereRu)) {
      var m = String(f.premiereRu).match(/(\d{4})/);
      if (m) {
        rawYear = m[1];
      }
    }

    var category = detectCategory(f.type, genresText);
    var isSer = category === "Сериал";
    var rawId = hasText(f.filmId) ? f.filmId : hasText(f.kinopoiskId) ? f.kinopoiskId : "";
    var filmId = hasText(rawId) ? String(rawId).trim() : "";

    var poster = hasText(f.posterUrlPreview)
      ? String(f.posterUrlPreview).trim()
      : hasText(f.posterUrl)
      ? String(f.posterUrl).trim()
      : "";

    if (feedMode === "popular" && (!poster || !hasRuTitle || !rating)) {
      return null;
    }

    if (feedMode === "premieres") {
      if (!poster || !hasRuTitle) {
        return null;
      }
      if (rawYear) {
        var yNum = parseInt(rawYear, 10);
        if (!isNaN(yNum) && yNum < 2023) {
          return null;
        }
      }
    }

    var cachedDetail = filmId && filmDetailsCache[filmId] ? filmDetailsCache[filmId] : null;
    var duration = formatDuration(f.filmLength || f.duration);
    if (!rating && cachedDetail && hasText(cachedDetail.rating)) {
      rating = cachedDetail.rating;
    }
    if (!duration && cachedDetail && hasText(cachedDetail.duration)) {
      duration = cachedDetail.duration;
    }

    var item = {
      filmId: filmId,
      title: title,
      subtitle: sub.join(" • "),
      year: rawYear || "—",
      category: category,
      duration: duration,
      rating: rating,
      genres: genresText,
      countries: countriesText,
      description: hasText(f.description) ? String(f.description).trim() : "",
      slogan: hasText(f.slogan) ? String(f.slogan).trim() : "",
      poster: poster,
      isSeries: isSer,
      url: ""
    };
    item.url = buildWatchUrl(item);
    return item;
  }

  function hydrateMissingMetaForFeed(rows) {
    if (!Array.isArray(rows) || !rows.length) {
      return;
    }
    var needRating = feedMode === "premieres";
    var needDuration = feedMode === "popular";
    if (!needRating && !needDuration) {
      return;
    }
    var candidates = [];
    for (var i = 0; i < rows.length && candidates.length < 6; i++) {
      var it = rows[i];
      var id = it && hasText(it.filmId) && /^\d+$/.test(String(it.filmId).trim())
        ? String(it.filmId).trim()
        : "";
      if (!id || detailHydrateInFlight[id] || filmDetailsCache[id]) {
        continue;
      }
      if ((needRating && !hasText(it.rating)) || (needDuration && !hasText(it.duration))) {
        candidates.push({ id: id, item: it });
      }
    }
    if (!candidates.length) {
      return;
    }

    var pending = candidates.length;
    var updated = false;
    for (var c = 0; c < candidates.length; c++) {
      (function (entry) {
        detailHydrateInFlight[entry.id] = true;
        apiRequestJson(
          API_FILM_DETAIL_URL + encodeURIComponent(entry.id),
          9000,
          function (d) {
            delete detailHydrateInFlight[entry.id];
            var data = d || {};
            var detail = {
              slogan: hasText(data.slogan) ? String(data.slogan).trim() : "",
              description: hasText(data.description)
                ? String(data.description).trim()
                : hasText(data.shortDescription)
                ? String(data.shortDescription).trim()
                : "",
              rating: extractRating(data),
              duration: formatDuration(data.editorAnnotation || data.filmLength),
              genres: Array.isArray(data.genres)
                ? data.genres
                    .map(function (g) {
                      return g && g.genre ? String(g.genre).trim() : "";
                    })
                    .filter(hasText)
                    .join(", ")
                : "",
              countries: Array.isArray(data.countries)
                ? data.countries
                    .map(function (c) {
                      return c && c.country ? String(c.country).trim() : "";
                    })
                    .filter(hasText)
                    .join(", ")
                : ""
            };
            persistDetailCache(entry.id, detail);
            if (hasText(detail.rating) && !hasText(entry.item.rating)) {
              entry.item.rating = detail.rating;
              updated = true;
            }
            if (hasText(detail.duration) && !hasText(entry.item.duration)) {
              entry.item.duration = detail.duration;
              updated = true;
            }
            pending--;
            if (pending === 0 && updated && activeView === "search") {
              renderView(lastSearchRows, false, lastSearchTotalCount);
            }
          },
          function () {
            delete detailHydrateInFlight[entry.id];
            pending--;
          },
          0
        );
      })(candidates[c]);
    }
  }

  function mapSearchPayload(payload) {
    var films = payload && Array.isArray(payload.films) ? payload.films : [];
    var rows = [];
    for (var i = 0; i < films.length; i++) {
      var m = mapRawRecord(films[i]);
      if (m) {
        rows.push(m);
      }
    }
    return rows;
  }

  function mapFeedPayload(payload) {
    var list =
      payload && Array.isArray(payload.items)
        ? payload.items
        : payload && Array.isArray(payload.films)
        ? payload.films
        : [];
    var rows = [];
    for (var i = 0; i < list.length; i++) {
      var m = mapRawRecord(list[i]);
      if (m) {
        rows.push(m);
      }
    }
    return rows;
  }

  function closePicker() {
    if (openPickerHost && openPickerHost.parentNode) {
      openPickerHost.parentNode.removeChild(openPickerHost);
    }
    openPickerHost = null;
  }

  function refreshCollectionActionSlotsForItem(item) {
    if (!item) {
      return;
    }
    var slots = document.querySelectorAll(".col-action-slot");
    for (var i = 0; i < slots.length; i++) {
      var slot = slots[i];
      var sId = slot.getAttribute("data-film-id") || "";
      var sTitle = slot.getAttribute("data-title") || "";
      var sYear = slot.getAttribute("data-year") || "";
      var probe = { filmId: sId, title: sTitle, year: sYear };
      if (isSameMediaItem(item, probe)) {
        var slotItem = JSON.parse(slot.getAttribute("data-item-json") || "null") || item;
        renderCollectionSlot(slot, slotItem);
      }
    }
  }

  function removeItemFromAllCollections(item) {
    if (!item) {
      return;
    }
    var cols = loadCollections();
    var changed = false;
    for (var c = 0; c < cols.length; c++) {
      var col = cols[c];
      if (!col || !Array.isArray(col.items)) {
        continue;
      }
      var nextItems = [];
      for (var i = 0; i < col.items.length; i++) {
        if (isSameMediaItem(item, col.items[i])) {
          changed = true;
        } else {
          nextItems.push(col.items[i]);
        }
      }
      col.items = nextItems;
    }
    if (changed) {
      saveCollections(cols);
      syncCollectionControls();
    }
    refreshCollectionActionSlotsForItem(item);
  }

  function renderCollectionSlot(slot, item) {
    slot.innerHTML = "";
    if (isItemInAnyCollection(item)) {
      var grp = document.createElement("span");
      grp.className = "saved-group";

      var chkBtn = document.createElement("button");
      chkBtn.type = "button";
      chkBtn.className = "col-btn in-col";
      chkBtn.disabled = true;
      chkBtn.textContent = "✓";
      grp.appendChild(chkBtn);

      var rmBtn = document.createElement("button");
      rmBtn.type = "button";
      rmBtn.className = "unsave-btn";
      rmBtn.textContent = "×";
      rmBtn.title = "Удалить из коллекции";
      rmBtn.setAttribute("aria-label", "Удалить из коллекции");
      rmBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        removeItemFromAllCollections(item);
      });
      grp.appendChild(rmBtn);

      slot.appendChild(grp);
    } else {
      var colBtn = document.createElement("button");
      colBtn.type = "button";
      colBtn.className = "col-btn";
      colBtn.textContent = "+ В коллекцию";
      colBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        openCollectionPicker(colBtn, item);
      });
      slot.appendChild(colBtn);
    }
  }

  function addItemToCollection(colId, item) {
    var cols = loadCollections();
    var col = findCollection(cols, colId);
    if (!col) {
      return;
    }
    if (!Array.isArray(col.items)) {
      col.items = [];
    }
    var exists = false;
    for (var i = 0; i < col.items.length; i++) {
      if (isSameMediaItem(item, col.items[i])) {
        exists = true;
        break;
      }
    }
    if (!exists) {
      col.items.push(item);
      saveCollections(cols);
      syncCollectionControls();
    }
    refreshCollectionActionSlotsForItem(item);
  }

  function removeItemFromCollection(colId, idx) {
    var cols = loadCollections();
    var col = findCollection(cols, colId);
    if (!col || !Array.isArray(col.items) || idx < 0 || idx >= col.items.length) {
      return;
    }
    col.items.splice(idx, 1);
    saveCollections(cols);
    syncCollectionControls();
    openCollectionView(colId);
  }

  function focusElementWithoutScroll(node) {
    if (!node || typeof node.focus !== "function") {
      return;
    }
    try {
      node.focus({ preventScroll: true });
    } catch (e) {
      try {
        node.focus();
      } catch (e2) {}
    }
  }

  function moveCollectionItem(colId, fromIdx, toIdx, focusHint) {
    var cols = loadCollections();
    var col = findCollection(cols, colId);
    if (!col || !Array.isArray(col.items)) {
      return;
    }
    var len = col.items.length;
    if (fromIdx < 0 || fromIdx >= len || toIdx < 0 || toIdx >= len || fromIdx === toIdx) {
      return;
    }

    var out = el("out");
    var prevNode = out ? out.querySelector('[data-col-idx="' + fromIdx + '"]') : null;
    var prevTop = prevNode && prevNode.getBoundingClientRect ? prevNode.getBoundingClientRect().top : null;
    var prevScrollY =
      typeof window.scrollY === "number"
        ? window.scrollY
        : typeof window.pageYOffset === "number"
        ? window.pageYOffset
        : 0;

    var moved = col.items.splice(fromIdx, 1)[0];
    col.items.splice(toIdx, 0, moved);
    saveCollections(cols);
    syncCollectionControls();
    renderView(col.items, true, col.items.length);

    var nextNode = out ? out.querySelector('[data-col-idx="' + toIdx + '"]') : null;
    if (prevTop !== null && nextNode && nextNode.getBoundingClientRect) {
      var nextTop = nextNode.getBoundingClientRect().top;
      var delta = nextTop - prevTop;
      if (Math.abs(delta) > 1) {
        try {
          window.scrollTo({ top: Math.max(0, prevScrollY + delta), behavior: "instant" });
        } catch (e) {
          window.scrollTo(0, Math.max(0, prevScrollY + delta));
        }
      }
    }

    if (nextNode && focusHint && focusHint.dir) {
      var targetBtn = nextNode.querySelector('.move-btn[data-dir="' + focusHint.dir + '"]');
      if (!targetBtn || targetBtn.disabled) {
        var fallbackDir = focusHint.dir === "up" ? "down" : focusHint.dir === "down" ? "up" : "";
        if (fallbackDir) {
          targetBtn = nextNode.querySelector('.move-btn[data-dir="' + fallbackDir + '"]');
        }
      }
      if (targetBtn && !targetBtn.disabled) {
        focusElementWithoutScroll(targetBtn);
      }
    }
  }

  function getGridColumnsCount() {
    if (detectMobileDevice() || window.innerWidth <= 680) {
      return 1;
    }
    var grid = document.querySelector(".kp-cards-grid");
    if (!grid) {
      return 1;
    }
    var cards = grid.querySelectorAll(".kp-card");
    if (!cards || cards.length < 2) {
      return 1;
    }
    var firstTop = cards[0].getBoundingClientRect().top;
    var colsCount = 0;
    for (var i = 0; i < cards.length; i++) {
      var top = cards[i].getBoundingClientRect().top;
      if (Math.abs(top - firstTop) <= 8) {
        colsCount++;
      } else {
        break;
      }
    }
    return colsCount > 0 ? colsCount : 1;
  }

  function syncReorderButtonsForGrid() {
    var grid = document.querySelector(".kp-cards-grid");
    if (!grid) {
      return;
    }
    var cards = grid.querySelectorAll(".kp-card");
    var total = cards.length;
    var colsCount = getGridColumnsCount();
    for (var i = 0; i < total; i++) {
      var upBtn = cards[i].querySelector('.move-btn[data-dir="up"]');
      var downBtn = cards[i].querySelector('.move-btn[data-dir="down"]');
      if (upBtn) {
        upBtn.disabled = i - colsCount < 0;
      }
      if (downBtn) {
        downBtn.disabled = i + colsCount >= total;
      }
    }
  }

  function openCollectionPicker(anchorBtn, item) {
    if (isItemInAnyCollection(item)) {
      return;
    }
    var alreadyOpen = Boolean(openPickerHost);
    closePicker();
    if (alreadyOpen) {
      return;
    }
    var cols = loadCollections();
    if (!cols.length) {
      var defaultCol = {
        id: "col_" + new Date().getTime(),
        name: "Посмотрю позже",
        items: []
      };
      cols.push(defaultCol);
      saveCollections(cols);
      syncCollectionControls();
    }

    var menu = document.createElement("div");
    menu.className = "picker-menu";
    for (var i = 0; i < cols.length; i++) {
      (function (c) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "picker-item";
        b.textContent = "+ " + c.name;
        b.addEventListener("click", function (ev) {
          ev.stopPropagation();
          closePicker();
          addItemToCollection(c.id, item);
        });
        menu.appendChild(b);
      })(cols[i]);
    }
    document.body.appendChild(menu);
    openPickerHost = menu;

    var rect = anchorBtn.getBoundingClientRect();
    var left = Math.max(12, Math.min(window.innerWidth - 250, rect.left));
    var top = Math.max(12, Math.min(window.innerHeight - 240, rect.bottom + 6));
    menu.style.left = left + "px";
    menu.style.top = top + "px";
  }

  function renderParagraphs(container, text) {
    if (!container) {
      return;
    }
    container.innerHTML = "";
    var normalized = String(text || "").replace(/\r\n/g, "\n").trim();
    if (!normalized) {
      return;
    }
    var parts = normalized.split(/\n{2,}/);
    if (parts.length === 1 && normalized.length > 260) {
      var sentences = normalized.match(/[^.!?]+[.!?]+(?:\s|$)/g);
      if (sentences && sentences.length >= 3) {
        parts = [];
        for (var i = 0; i < sentences.length; i += 2) {
          parts.push(sentences.slice(i, i + 2).join("").trim());
        }
      }
    }
    for (var p = 0; p < parts.length; p++) {
      var chunk = String(parts[p] || "").trim();
      if (!chunk) {
        continue;
      }
      var elP = document.createElement("p");
      elP.textContent = chunk;
      container.appendChild(elP);
    }
  }

  function openInfoModal(item) {
    if (!item) {
      return;
    }
    var backdrop = el("info-modal-backdrop");
    var titleEl = el("info-modal-title");
    var subEl = el("info-modal-sub");
    var posterEl = el("info-modal-poster");
    var tagsEl = el("info-modal-tags");
    var sloganEl = el("info-modal-slogan");
    var descEl = el("info-modal-desc");
    if (!backdrop) {
      return;
    }

    var id = hasText(item.filmId) && /^\d+$/.test(String(item.filmId).trim()) ? String(item.filmId).trim() : "";
    var seasonsLabel = id && seasonsCache[id] ? seasonsCache[id] : "";

    function applyModalTitle(seasonsText) {
      var baseTitle = item.title || "Без названия";
      if (titleEl) {
        titleEl.textContent =
          item.category === "Сериал" && hasText(seasonsText)
            ? baseTitle + " (" + seasonsText + ")"
            : baseTitle;
      }
    }

    applyModalTitle(seasonsLabel);

    if (subEl) {
      subEl.textContent = item.subtitle || "";
    }
    if (posterEl) {
      if (hasText(item.poster)) {
        posterEl.style.display = "block";
        posterEl.src = item.poster;
        posterEl.alt = item.title || "";
      } else {
        posterEl.style.display = "none";
      }
    }

    function renderDetails(detail, finished) {
      var tags = [];
      if (hasText(item.year) && item.year !== "—") {
        tags.push(item.year);
      }
      if (hasText(item.category)) {
        tags.push(item.category);
      }
      var rating = detail && hasText(detail.rating) ? detail.rating : getEffectiveRating(item);
      if (hasText(rating)) {
        tags.push("★ " + rating);
      }
      var duration = detail && hasText(detail.duration) ? detail.duration : getEffectiveDuration(item);
      if (hasText(duration)) {
        tags.push(duration);
      }
      var countries = detail && hasText(detail.countries) ? detail.countries : item.countries;
      if (hasText(countries)) {
        tags.push(countries);
      }
      var genres = detail && hasText(detail.genres) ? detail.genres : item.genres;
      if (hasText(genres)) {
        tags.push(genres);
      }

      if (tagsEl) {
        tagsEl.innerHTML = "";
        for (var i = 0; i < tags.length; i++) {
          var sp = document.createElement("span");
          sp.className = "info-tag";
          sp.textContent = tags[i];
          tagsEl.appendChild(sp);
        }
      }

      var slogan = detail && hasText(detail.slogan) ? detail.slogan : item.slogan;
      if (sloganEl) {
        sloganEl.textContent = hasText(slogan) ? "«" + slogan + "»" : "";
        sloganEl.style.display = hasText(slogan) ? "block" : "none";
      }

      var desc = detail && hasText(detail.description) ? detail.description : item.description;
      if (descEl) {
        if (hasText(desc)) {
          renderParagraphs(descEl, desc);
        } else if (!finished && hasText(item.filmId)) {
          renderParagraphs(descEl, "Загрузка подробного описания...");
        } else {
          renderParagraphs(descEl, "Подробное описание для этого элемента недоступно.");
        }
      }
    }

    renderDetails(null, false);
    backdrop.classList.add("open");

    if (id) {
      if (filmDetailsCache[id]) {
        renderDetails(filmDetailsCache[id], true);
      } else {
        apiRequestJson(
          API_FILM_DETAIL_URL + encodeURIComponent(id),
          10000,
          function (d) {
            var data = d || {};
            var detail = {
              slogan: hasText(data.slogan) ? String(data.slogan).trim() : "",
              description: hasText(data.description)
                ? String(data.description).trim()
                : hasText(data.shortDescription)
                ? String(data.shortDescription).trim()
                : "",
              rating: extractRating(data),
              duration: formatDuration(data.editorAnnotation || data.filmLength),
              genres: Array.isArray(data.genres)
                ? data.genres
                    .map(function (g) {
                      return g && g.genre ? String(g.genre).trim() : "";
                    })
                    .filter(hasText)
                    .join(", ")
                : "",
              countries: Array.isArray(data.countries)
                ? data.countries
                    .map(function (c) {
                      return c && c.country ? String(c.country).trim() : "";
                    })
                    .filter(hasText)
                    .join(", ")
                : ""
            };
            persistDetailCache(id, detail);
            if (backdrop.classList.contains("open")) {
              renderDetails(detail, true);
            }
          },
          function () {
            if (backdrop.classList.contains("open")) {
              renderDetails(null, true);
            }
          },
          0
        );
      }

      if (item.category === "Сериал" && !seasonsCache[id]) {
        apiRequestJson(
          API_FILM_DETAIL_URL + encodeURIComponent(id) + "/seasons",
          10000,
          function (d) {
            var data = d || {};
            var total =
              typeof data.total === "number" && data.total > 0
                ? data.total
                : Array.isArray(data.items)
                ? data.items.length
                : 0;
            if (total > 0) {
              var label = pluralSeasons(total);
              persistSeasonCache(id, label);
              if (backdrop.classList.contains("open")) {
                applyModalTitle(label);
              }
            }
          },
          function () {},
          0
        );
      }
    }
  }

  function closeInfoModal() {
    var backdrop = el("info-modal-backdrop");
    if (backdrop) {
      backdrop.classList.remove("open");
    }
  }

  function formatRatingAndDuration(item) {
    var r = getEffectiveRating(item);
    var d = getEffectiveDuration(item);
    var rText = hasText(r) ? "★ " + r : "";
    var dText = hasText(d) ? d : "";
    if (rText && dText) {
      return rText + " / " + dText;
    }
    return rText || dText || "—";
  }

  function formatMetaLine(item) {
    var parts = [];
    if (hasText(item.year) && item.year !== "—") {
      parts.push(item.year);
    }
    var rd = formatRatingAndDuration(item);
    if (rd !== "—") {
      parts.push(rd);
    }
    return parts.join(" • ");
  }

  function createInfoButton(item) {
    var infoBtn = document.createElement("button");
    infoBtn.type = "button";
    infoBtn.className = "info-btn";
    infoBtn.textContent = "i";
    infoBtn.title = "Информация";
    infoBtn.setAttribute("aria-label", "Информация");
    infoBtn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      openInfoModal(item);
    });
    return infoBtn;
  }

  function createIndexStack(labelText, item) {
    var stack = document.createElement("div");
    stack.className = "index-stack";

    var numSpan = document.createElement("span");
    numSpan.className = "index-num";
    numSpan.textContent = labelText;
    stack.appendChild(numSpan);

    stack.appendChild(createInfoButton(item));
    return stack;
  }

  function createReorderBar(idx, totalCount, isCards) {
    var bar = document.createElement("div");
    bar.className = isCards ? "reorder-bar card-dirs" : "reorder-bar";
    var isMobileCards = isCards && (detectMobileDevice() || window.innerWidth <= 680);

    function makeMoveBtn(label, title, dir) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "move-btn";
      b.setAttribute("data-dir", dir);
      b.textContent = label;
      b.title = title;

      if (dir === "left") {
        b.disabled = idx - 1 < 0;
      } else if (dir === "right") {
        b.disabled = idx + 1 >= totalCount;
      } else if (!isCards && dir === "up") {
        b.disabled = idx - 1 < 0;
      } else if (!isCards && dir === "down") {
        b.disabled = idx + 1 >= totalCount;
      }

      b.addEventListener("click", function (ev) {
        ev.stopPropagation();
        var targetIdx = idx;
        if (isCards) {
          var colsCount = getGridColumnsCount();
          if (dir === "left") targetIdx = idx - 1;
          else if (dir === "right") targetIdx = idx + 1;
          else if (dir === "up") targetIdx = idx - colsCount;
          else if (dir === "down") targetIdx = idx + colsCount;
        } else {
          targetIdx = dir === "up" ? idx - 1 : idx + 1;
        }
        if (targetIdx >= 0 && targetIdx < totalCount && targetIdx !== idx) {
          moveCollectionItem(activeView, idx, targetIdx, { dir: dir, isCards: isCards });
        }
      });
      return b;
    }

    if (isCards) {
      if (!isMobileCards) {
        bar.appendChild(makeMoveBtn("←", "Влево", "left"));
        bar.appendChild(makeMoveBtn("→", "Вправо", "right"));
      }
      bar.appendChild(makeMoveBtn("↑", "Вверх", "up"));
      bar.appendChild(makeMoveBtn("↓", "Вниз", "down"));
    } else {
      bar.appendChild(makeMoveBtn("↑", "Выше", "up"));
      bar.appendChild(makeMoveBtn("↓", "Ниже", "down"));
    }
    return bar;
  }

  function attachPointerAndHtmlDrag(container, idx, item, isCollectionMode) {
    if (!isCollectionMode) {
      return;
    }
    container.setAttribute("data-col-idx", String(idx));
    container.setAttribute("draggable", "true");

    container.addEventListener("dragstart", function (ev) {
      container.classList.add("dragging");
      if (ev.dataTransfer) {
        ev.dataTransfer.effectAllowed = "move";
        ev.dataTransfer.setData("text/plain", String(idx));
      }
    });
    container.addEventListener("dragend", function () {
      container.classList.remove("dragging");
      var overs = document.querySelectorAll(".drag-over");
      for (var i = 0; i < overs.length; i++) {
        overs[i].classList.remove("drag-over");
      }
    });
    container.addEventListener("dragover", function (ev) {
      ev.preventDefault();
      container.classList.add("drag-over");
    });
    container.addEventListener("dragleave", function () {
      container.classList.remove("drag-over");
    });
    container.addEventListener("drop", function (ev) {
      ev.preventDefault();
      container.classList.remove("drag-over");
      var fromRaw = ev.dataTransfer ? ev.dataTransfer.getData("text/plain") : "";
      var fromIdx = parseInt(fromRaw, 10);
      if (!isNaN(fromIdx) && fromIdx !== idx) {
        moveCollectionItem(activeView, fromIdx, idx);
      }
    });

    container.addEventListener("pointerdown", function (ev) {
      if (ev.button !== undefined && ev.button !== 0 && ev.pointerType === "mouse") {
        return;
      }
      var target = ev.target;
      if (target && target.closest && target.closest("button, a, input, select")) {
        return;
      }
      var startX = ev.clientX;
      var startY = ev.clientY;
      var moved = false;
      var state = {
        fromIdx: idx,
        targetIdx: idx,
        ghost: null,
        colId: activeView,
        active: false
      };

      function onMove(moveEv) {
        var dx = moveEv.clientX - startX;
        var dy = moveEv.clientY - startY;
        if (!state.active && Math.sqrt(dx * dx + dy * dy) > 8) {
          state.active = true;
          moved = true;
          var ghost = document.createElement("div");
          ghost.className = "drag-ghost";
          ghost.textContent = item.title || "Элемент";
          document.body.appendChild(ghost);
          state.ghost = ghost;
        }
        if (state.active && state.ghost) {
          state.ghost.style.left = moveEv.clientX + 12 + "px";
          state.ghost.style.top = moveEv.clientY + 12 + "px";
          var overs = document.querySelectorAll(".drag-over");
          for (var i = 0; i < overs.length; i++) {
            overs[i].classList.remove("drag-over");
          }
          var hit = document.elementFromPoint(moveEv.clientX, moveEv.clientY);
          var row = hit && hit.closest ? hit.closest("[data-col-idx]") : null;
          if (row) {
            row.classList.add("drag-over");
            state.targetIdx = parseInt(row.getAttribute("data-col-idx"), 10);
          }
        }
      }

      function onUp() {
        document.removeEventListener("pointermove", onMove);
        document.removeEventListener("pointerup", onUp);
        document.removeEventListener("pointercancel", onUp);
        if (state.ghost && state.ghost.parentNode) {
          state.ghost.parentNode.removeChild(state.ghost);
        }
        var overs = document.querySelectorAll(".drag-over");
        for (var i = 0; i < overs.length; i++) {
          overs[i].classList.remove("drag-over");
        }
        if (moved && !isNaN(state.targetIdx) && state.fromIdx !== state.targetIdx) {
          moveCollectionItem(state.colId, state.fromIdx, state.targetIdx);
        }
      }

      document.addEventListener("pointermove", onMove);
      document.addEventListener("pointerup", onUp);
      document.addEventListener("pointercancel", onUp);
    });
  }

  function buildActionsNode(item, idx, isCollectionMode, totalCount, isCards) {
    var watchA = document.createElement("a");
    watchA.className = "watch-btn";
    watchA.href = buildWatchUrl(item);
    watchA.target = "_blank";
    watchA.rel = "noopener noreferrer";
    watchA.textContent = "Смотреть";

    if (!isCollectionMode) {
      var actWrap = document.createElement("div");
      actWrap.className = "row-actions";
      actWrap.appendChild(watchA);

      var slot = document.createElement("span");
      slot.className = "col-action-slot";
      slot.setAttribute("data-film-id", item.filmId || "");
      slot.setAttribute("data-title", item.title || "");
      slot.setAttribute("data-year", item.year || "");
      slot.setAttribute("data-item-json", JSON.stringify(item));
      renderCollectionSlot(slot, item);
      actWrap.appendChild(slot);
      return actWrap;
    }

    var rmBtn = document.createElement("button");
    rmBtn.type = "button";
    rmBtn.className = "rm-btn";
    rmBtn.textContent = "Убрать";
    rmBtn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      removeItemFromCollection(activeView, idx);
    });

    if (isCards) {
      var cardWrap = document.createElement("div");
      cardWrap.className = "kp-card-actions col-mode";

      var topRow = document.createElement("div");
      topRow.className = "card-main-row";
      topRow.appendChild(watchA);
      topRow.appendChild(rmBtn);
      cardWrap.appendChild(topRow);

      cardWrap.appendChild(createReorderBar(idx, totalCount, true));
      return cardWrap;
    }

    var listWrap = document.createElement("div");
    listWrap.className = "row-actions col-stack";
    listWrap.appendChild(createReorderBar(idx, totalCount, false));
    listWrap.appendChild(watchA);
    listWrap.appendChild(rmBtn);
    return listWrap;
  }

  function buildTableRowElement(item, idx, isCollectionMode, totalCount) {
    var tr = document.createElement("tr");

    var tdPoster = document.createElement("td");
    var posterWrap = document.createElement("div");
    posterWrap.className = "poster-cell-wrap";
    posterWrap.appendChild(createIndexStack(String(idx + 1) + ".", item));

    if (hasText(item.poster)) {
      var img = document.createElement("img");
      img.className = "poster-img";
      img.src = item.poster;
      img.alt = item.title;
      img.loading = "lazy";
      img.onerror = function () {
        this.style.display = "none";
        if (this.nextSibling) {
          this.nextSibling.style.display = "flex";
        }
      };
      var fallback = document.createElement("div");
      fallback.className = "poster-empty";
      fallback.style.display = "none";
      fallback.textContent = "—";
      posterWrap.appendChild(img);
      posterWrap.appendChild(fallback);
    } else {
      var empty = document.createElement("div");
      empty.className = "poster-empty";
      empty.textContent = "—";
      posterWrap.appendChild(empty);
    }
    tdPoster.appendChild(posterWrap);
    tr.appendChild(tdPoster);

    var tdTitle = document.createElement("td");
    var tDiv = document.createElement("div");
    tDiv.className = "title-cell";
    tDiv.textContent = item.title;
    tdTitle.appendChild(tDiv);
    tr.appendChild(tdTitle);

    var tdYear = document.createElement("td");
    tdYear.textContent = item.year || "—";
    tr.appendChild(tdYear);

    var tdCat = document.createElement("td");
    var badge = document.createElement("span");
    badge.className = "cat-badge";
    badge.textContent = item.category || "Фильм";
    tdCat.appendChild(badge);
    tr.appendChild(tdCat);

    var tdInfo = document.createElement("td");
    tdInfo.textContent = formatRatingAndDuration(item);
    tr.appendChild(tdInfo);

    var tdAct = document.createElement("td");
    tdAct.appendChild(buildActionsNode(item, idx, isCollectionMode, totalCount, false));
    tr.appendChild(tdAct);

    attachPointerAndHtmlDrag(tr, idx, item, isCollectionMode);
    return tr;
  }

  function buildCardElement(item, idx, isCollectionMode, totalCount) {
    var card = document.createElement("div");
    card.className = "kp-card";

    var top = document.createElement("div");
    top.className = "kp-card-top";

    var topLeft = document.createElement("div");
    topLeft.className = "kp-card-top-left";
    topLeft.appendChild(createIndexStack(String(idx + 1) + ".", item));
    top.appendChild(topLeft);

    var badge = document.createElement("span");
    badge.className = "cat-badge";
    badge.textContent = item.category || "Фильм";
    top.appendChild(badge);
    card.appendChild(top);

    var titleBlock = document.createElement("div");
    titleBlock.className = "kp-card-title-block";
    var tDiv = document.createElement("div");
    tDiv.className = "kp-card-title";
    tDiv.textContent = item.title;
    titleBlock.appendChild(tDiv);
    card.appendChild(titleBlock);

    var posterWrap = document.createElement("div");
    posterWrap.className = "kp-card-poster-wrap";
    if (hasText(item.poster)) {
      var img = document.createElement("img");
      img.className = "kp-card-poster";
      img.src = item.poster;
      img.alt = item.title;
      img.loading = "lazy";
      img.onerror = function () {
        this.style.display = "none";
        if (this.nextSibling) {
          this.nextSibling.style.display = "flex";
        }
      };
      var fallback = document.createElement("div");
      fallback.className = "kp-card-poster-empty";
      fallback.style.display = "none";
      fallback.textContent = "—";
      posterWrap.appendChild(img);
      posterWrap.appendChild(fallback);
    } else {
      var empty = document.createElement("div");
      empty.className = "kp-card-poster-empty";
      empty.textContent = "—";
      posterWrap.appendChild(empty);
    }
    card.appendChild(posterWrap);

    var metaLine = formatMetaLine(item);
    if (hasText(metaLine)) {
      var meta = document.createElement("div");
      meta.className = "kp-card-meta";
      meta.textContent = metaLine;
      card.appendChild(meta);
    }

    var actions = buildActionsNode(item, idx, isCollectionMode, totalCount, true);
    if (!isCollectionMode) {
      actions.className = "kp-card-actions";
    }
    card.appendChild(actions);

    attachPointerAndHtmlDrag(card, idx, item, isCollectionMode);
    return card;
  }

  function appendRowsToView(newRows, startIdx, isCollectionMode) {
    var out = el("out");
    if (!out || !newRows || !newRows.length) {
      return;
    }
    var activeMode = getEffectiveViewMode(viewMode);
    var totalCount = startIdx + newRows.length;
    if (activeMode === "cards") {
      var grid = out.querySelector(".kp-cards-grid");
      if (!grid) {
        renderView(lastSearchRows, isCollectionMode, lastSearchTotalCount);
        return;
      }
      for (var i = 0; i < newRows.length; i++) {
        grid.appendChild(buildCardElement(newRows[i], startIdx + i, isCollectionMode, totalCount));
      }
      if (isCollectionMode) {
        syncReorderButtonsForGrid();
      }
      return;
    }

    var tbody = out.querySelector("tbody");
    if (!tbody) {
      renderView(lastSearchRows, isCollectionMode, lastSearchTotalCount);
      return;
    }
    for (var j = 0; j < newRows.length; j++) {
      tbody.appendChild(buildTableRowElement(newRows[j], startIdx + j, isCollectionMode, totalCount));
    }
  }

  function renderView(rows, isCollectionMode, displayTotal) {
    var out = el("out");
    if (!out) {
      return;
    }
    viewMode = getEffectiveViewMode(viewMode);
    closePicker();
    out.innerHTML = "";
    currentDisplayedRows = Array.isArray(rows) ? rows.slice() : [];
    var sortedRows = getSortedRows(rows);
    var hasItems = Boolean(sortedRows && sortedRows.length > 0);
    var totalToShow =
      typeof displayTotal === "number" ? displayTotal : hasItems ? sortedRows.length : 0;
    updateResultsToolbar(totalToShow, hasItems);
    if (!hasItems) {
      return;
    }

    if (viewMode === "cards") {
      var grid = document.createElement("div");
      grid.className = "kp-cards-grid";
      for (var c = 0; c < sortedRows.length; c++) {
        grid.appendChild(buildCardElement(sortedRows[c], c, isCollectionMode, sortedRows.length));
      }
      out.appendChild(grid);
      if (isCollectionMode) {
        syncReorderButtonsForGrid();
      }
      return;
    }

    var table = document.createElement("table");
    table.className = "kp-table";

    var thead = document.createElement("thead");
    var headRow = document.createElement("tr");
    var columns = [
      { label: "Постер", cls: "col-poster", sortField: "", align: "center" },
      { label: "Название", cls: "col-title", sortField: "", align: "left" },
      { label: "Год", cls: "col-year", sortField: "year", align: "center" },
      { label: "Категория", cls: "col-cat", sortField: "category", align: "center" },
      {
        label: "Рейтинг / Длительность",
        cls: "col-info",
        sortField: isCollectionMode ? "" : "rating",
        align: "center"
      },
      { label: "Действия", cls: "col-act", sortField: "", align: "center" }
    ];
    for (var h = 0; h < columns.length; h++) {
      var th = document.createElement("th");
      th.className = columns[h].cls;
      if (columns[h].align === "left") {
        th.style.textAlign = "left";
      }
      th.appendChild(buildColumnHeaderNode(columns[h]));
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    var tbody = document.createElement("tbody");
    for (var i = 0; i < sortedRows.length; i++) {
      tbody.appendChild(buildTableRowElement(sortedRows[i], i, isCollectionMode, sortedRows.length));
    }

    table.appendChild(tbody);
    out.appendChild(table);
  }

  function switchViewMode(nextMode) {
    if (detectMobileDevice()) {
      viewMode = "cards";
      syncViewModeButtons();
      return;
    }
    if (nextMode !== "list" && nextMode !== "cards") {
      return;
    }
    viewMode = nextMode;
    profileState.viewMode = viewMode;
    persistProfileState();
    syncViewModeButtons();
    if (activeView === "search") {
      renderView(lastSearchRows, false, lastSearchTotalCount);
      scheduleNextPageCheck(80);
    } else {
      var cols = loadCollections();
      var col = findCollection(cols, activeView);
      var items = col && Array.isArray(col.items) ? col.items : [];
      renderView(items, true, items.length);
    }
  }

  function openCollectionView(colId) {
    if (nextPageTimer) {
      clearTimeout(nextPageTimer);
      nextPageTimer = null;
    }
    var cols = loadCollections();
    var col = findCollection(cols, colId);
    if (!col) {
      activeView = "search";
      profileState.lastCollectionId = "";
      persistProfileState();
      syncCollectionControls();
      renderView(lastSearchRows, false, lastSearchTotalCount);
      return;
    }
    activeView = col.id;
    profileState.lastCollectionId = col.id;
    persistProfileState();
    syncCollectionControls();
    var items = Array.isArray(col.items) ? col.items : [];
    renderView(items, true, items.length);
  }

  function backToSearchResults() {
    activeView = "search";
    profileState.lastCollectionId = "";
    persistProfileState();
    syncCollectionControls();
    renderView(lastSearchRows, false, lastSearchTotalCount);
    scheduleNextPageCheck(100);
  }

  function buildEndpointUrl(page) {
    if (feedMode === "premieres") {
      var now = new Date();
      var d = new Date(now.getFullYear(), now.getMonth() - premieresMonthOffset, 1);
      var year = d.getFullYear();
      var monthName = MONTHS_RU[d.getMonth()] || "DECEMBER";
      return (
        API_PREMIERES_URL +
        "?year=" +
        encodeURIComponent(String(year)) +
        "&month=" +
        encodeURIComponent(monthName)
      );
    }
    if (feedMode === "popular") {
      var apiPage = popularStartPage + (page - 1);
      return (
        API_COLLECTIONS_URL +
        "?type=TOP_POPULAR_ALL&page=" +
        encodeURIComponent(String(apiPage))
      );
    }
    return (
      API_SEARCH_URL +
      "?keyword=" +
      encodeURIComponent(lastSearchQuery) +
      "&page=" +
      encodeURIComponent(String(page))
    );
  }

  function canLoadMorePages() {
    if (activeView !== "search" || isLoadingMore) {
      return false;
    }
    if (feedMode === "search" && !hasText(lastSearchQuery)) {
      return false;
    }
    if (!lastSearchRows.length && currentPage === 1) {
      return false;
    }
    if (currentPage >= totalPages) {
      return false;
    }
    if (currentPage > 1 && lastRawCount <= 0) {
      return false;
    }
    return true;
  }

  function fetchFeedPage(page, appendMode) {
    if (feedMode === "search" && !hasText(lastSearchQuery)) {
      lastSearchRows = [];
      lastSearchTotalCount = 0;
      currentPage = 1;
      totalPages = 1;
      lastRawCount = 0;
      activeView = "search";
      syncCollectionControls();
      renderView([], false, 0);
      return;
    }
    if (isLoadingMore) {
      return;
    }
    isLoadingMore = true;

    apiRequestJson(
      buildEndpointUrl(page),
      15000,
      function (data) {
        isLoadingMore = false;
        var rawList =
          feedMode === "search"
            ? data && Array.isArray(data.films)
              ? data.films
              : []
            : data && Array.isArray(data.items)
            ? data.items
            : data && Array.isArray(data.films)
            ? data.films
            : [];

        lastRawCount = rawList.length;
        var mapped = feedMode === "search" ? mapSearchPayload(data) : mapFeedPayload(data);

        currentPage = page;
        if (feedMode === "premieres") {
          totalPages = 1;
        } else {
          var pCount =
            data && typeof data.pagesCount === "number" && data.pagesCount > 0
              ? data.pagesCount
              : data && typeof data.totalPages === "number" && data.totalPages > 0
              ? data.totalPages
              : 1;
          totalPages = Math.max(1, pCount - (popularStartPage - 1));
        }

        var prevLen = lastSearchRows.length;
        var apiTotal =
          data && typeof data.searchFilmsCountResult === "number" && data.searchFilmsCountResult >= 0
            ? data.searchFilmsCountResult
            : data && typeof data.total === "number" && data.total >= 0
            ? data.total
            : 0;

        if (feedMode === "premieres") {
          lastSearchTotalCount = mapped.length;
        } else if (apiTotal > 0) {
          lastSearchTotalCount = apiTotal;
        } else if (!appendMode) {
          lastSearchTotalCount = mapped.length;
        } else if (mapped.length > 0 && lastSearchTotalCount < lastSearchRows.length + mapped.length) {
          lastSearchTotalCount = lastSearchRows.length + mapped.length;
        }

        activeView = "search";
        profileState.lastCollectionId = "";
        persistProfileState();
        syncCollectionControls();

        if (!appendMode) {
          lastSearchRows = mapped;
          renderView(lastSearchRows, false, lastSearchTotalCount);
        } else if (mapped.length > 0) {
          lastSearchRows = lastSearchRows.concat(mapped);
          updateResultsToolbar(lastSearchTotalCount, lastSearchRows.length > 0);
          appendRowsToView(mapped, prevLen, false);
        }

        hydrateMissingMetaForFeed(lastSearchRows);
        scheduleNextPageCheck(150);
      },
      function () {
        isLoadingMore = false;
      },
      0
    );
  }

  function startSearch() {
    if (nextPageTimer) {
      clearTimeout(nextPageTimer);
      nextPageTimer = null;
    }
    var inp = el("q");
    var q = inp ? String(inp.value || "").trim() : "";
    feedMode = "search";
    sortField = "default";
    sortDir = "desc";
    categoryCycleIndex = 0;
    lastSearchQuery = q;
    currentPage = 1;
    totalPages = 1;
    lastRawCount = 0;
    fetchFeedPage(1, false);
  }

  function startPremieresFeed() {
    if (nextPageTimer) {
      clearTimeout(nextPageTimer);
      nextPageTimer = null;
    }
    if (feedMode === "premieres" && activeView === "search") {
      premieresMonthOffset = (premieresMonthOffset + 1) % 3;
    } else {
      premieresMonthOffset = 0;
    }
    feedMode = "premieres";
    sortField = "default";
    sortDir = "desc";
    categoryCycleIndex = 0;
    lastSearchQuery = "";
    currentPage = 1;
    totalPages = 1;
    lastRawCount = 0;
    fetchFeedPage(1, false);
  }

  function startPopularFeed() {
    if (nextPageTimer) {
      clearTimeout(nextPageTimer);
      nextPageTimer = null;
    }
    if (feedMode === "popular" && activeView === "search") {
      popularStartPage = (popularStartPage % 5) + 1;
    } else {
      popularStartPage = 1;
    }
    feedMode = "popular";
    sortField = "default";
    sortDir = "desc";
    categoryCycleIndex = 0;
    lastSearchQuery = "";
    currentPage = 1;
    totalPages = 1;
    lastRawCount = 0;
    fetchFeedPage(1, false);
  }

  function loadNextSearchPageIfNeeded() {
    if (!canLoadMorePages()) {
      return;
    }
    var doc = document.documentElement;
    var scrollY =
      typeof window.scrollY === "number"
        ? window.scrollY
        : typeof window.pageYOffset === "number"
        ? window.pageYOffset
        : doc.scrollTop || 0;
    var scrollBottom = scrollY + window.innerHeight;
    var docHeight = Math.max(doc.scrollHeight, document.body ? document.body.scrollHeight : 0);
    var sentinel = el("scroll-sentinel");
    var nearSentinel = false;
    if (sentinel && typeof sentinel.getBoundingClientRect === "function") {
      nearSentinel = sentinel.getBoundingClientRect().top <= window.innerHeight + 500;
    }
    if (docHeight - scrollBottom <= 500 || nearSentinel) {
      fetchFeedPage(currentPage + 1, true);
    }
  }

  function scheduleNextPageCheck(delayMs) {
    if (nextPageTimer) {
      clearTimeout(nextPageTimer);
    }
    nextPageTimer = setTimeout(function () {
      nextPageTimer = null;
      loadNextSearchPageIfNeeded();
    }, delayMs || 120);
  }

  function setupScrollObserver() {
    var sentinel = el("scroll-sentinel");
    if (!sentinel || typeof window.IntersectionObserver !== "function") {
      return;
    }
    if (scrollObserver) {
      scrollObserver.disconnect();
    }
    scrollObserver = new IntersectionObserver(
      function (entries) {
        for (var i = 0; i < entries.length; i++) {
          if (entries[i] && entries[i].isIntersecting) {
            loadNextSearchPageIfNeeded();
            break;
          }
        }
      },
      { root: null, rootMargin: "500px 0px", threshold: 0 }
    );
    scrollObserver.observe(sentinel);
  }

  function bindEvents() {
    var loginBtn = el("auth-login-btn");
    if (loginBtn) loginBtn.addEventListener("click", handleLogin);

    var regBtn = el("auth-register-btn");
    if (regBtn) regBtn.addEventListener("click", handleRegister);

    var logoutBtn = el("auth-logout-btn");
    if (logoutBtn) logoutBtn.addEventListener("click", handleLogout);

    var passInp = el("auth-pass");
    if (passInp) {
      passInp.addEventListener("keydown", function (e) {
        var code = e.keyCode || e.which;
        if (code === 13 || e.key === "Enter") {
          e.preventDefault();
          handleLogin();
        }
      });
    }

    var goBtn = el("go");
    if (goBtn) goBtn.addEventListener("click", startSearch);

    var clearQBtn = el("clear-q");
    if (clearQBtn) clearQBtn.addEventListener("click", clearSearchInput);

    var qInp = el("q");
    if (qInp) {
      qInp.addEventListener("input", syncClearQueryButton);
      qInp.addEventListener("keydown", function (e) {
        var code = e.keyCode || e.which;
        if (code === 13 || e.key === "Enter") {
          e.preventDefault();
          startSearch();
        }
      });
    }

    var infoCloseBtn = el("info-modal-close");
    if (infoCloseBtn) infoCloseBtn.addEventListener("click", closeInfoModal);

    var infoBackdrop = el("info-modal-backdrop");
    if (infoBackdrop) {
      infoBackdrop.addEventListener("click", function (ev) {
        if (ev.target === infoBackdrop) closeInfoModal();
      });
    }

    var relBtn = el("new-releases-btn");
    if (relBtn) relBtn.addEventListener("click", startPremieresFeed);

    var popBtn = el("popular-btn");
    if (popBtn) popBtn.addEventListener("click", startPopularFeed);

    var listBtn = el("view-list-btn");
    if (listBtn) {
      listBtn.addEventListener("click", function () {
        switchViewMode("list");
      });
    }

    var cardsBtn = el("view-cards-btn");
    if (cardsBtn) {
      cardsBtn.addEventListener("click", function () {
        switchViewMode("cards");
      });
    }

    var trigger = el("col-trigger");
    if (trigger) {
      trigger.addEventListener("click", function (e) {
        e.stopPropagation();
        var list = el("col-list");
        if (!list) return;
        syncCollectionControls();
        var isOpen = list.classList.toggle("open");
        trigger.setAttribute("aria-expanded", isOpen ? "true" : "false");
      });
    }

    var newColBtn = el("new-col-btn");
    if (newColBtn) newColBtn.addEventListener("click", toggleNewColInput);

    var confirmColBtn = el("create-col-confirm");
    if (confirmColBtn) confirmColBtn.addEventListener("click", createNewCollection);

    var newColInp = el("new-col-name");
    if (newColInp) {
      newColInp.addEventListener("keydown", function (e) {
        var code = e.keyCode || e.which;
        if (code === 13 || e.key === "Enter") {
          e.preventDefault();
          createNewCollection();
        }
      });
    }

    var delColBtn = el("del-col-btn");
    if (delColBtn) delColBtn.addEventListener("click", deleteSelectedCollection);

    var backSearchBtn = el("back-search-btn");
    if (backSearchBtn) backSearchBtn.addEventListener("click", backToSearchResults);

    window.addEventListener("scroll", loadNextSearchPageIfNeeded, { passive: true });
    window.addEventListener(
      "resize",
      function () {
        if (activeView !== "search" && getEffectiveViewMode(viewMode) === "cards") {
          syncReorderButtonsForGrid();
        }
        loadNextSearchPageIfNeeded();
      },
      { passive: true }
    );
    setupScrollObserver();

    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") {
        closeInfoModal();
        closeCollectionDropdown();
        closePicker();
      }
    });

    document.addEventListener("click", function (ev) {
      var dropdown = el("col-dropdown");
      if (dropdown && !dropdown.contains(ev.target)) {
        closeCollectionDropdown();
      }
      if (
        openPickerHost &&
        !openPickerHost.contains(ev.target) &&
        !(ev.target && ev.target.classList && ev.target.classList.contains("col-btn"))
      ) {
        closePicker();
      }
    });
  }

  function init() {
    var isMob = detectMobileDevice();
    if (document.body) {
      document.body.classList.toggle("is-mobile", isMob);
    }
    injectSortStyles();
    layoutSearchAndFeedControls();
    initPersistentCaches();
    getCurrentApiKey();
    syncClearQueryButton();
    applyProfileAndRender(loadGuestProfile());
    syncViewModeButtons();
    syncFeedButtons();
    bindEvents();
    initFirebase();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();