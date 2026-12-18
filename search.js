(function () {
  "use strict";

  var API_KEY = "5144d590-c85e-4fc3-84c4-1ec65ebb22d8";
  var OLD_KEY = "24113479-083d-4292-a370-264e3e33d827";
  var API_SEARCH_URL = "https://kinopoiskapiunofficial.tech/api/v2.1/films/search-by-keyword";
  var API_PREMIERES_URL = "https://kinopoiskapiunofficial.tech/api/v2.2/films/premieres";
  var API_COLLECTIONS_URL = "https://kinopoiskapiunofficial.tech/api/v2.2/films/collections";
  var API_FILM_DETAIL_URL = "https://kinopoiskapiunofficial.tech/api/v2.2/films/";

  var FILM_CX = "https://www.kinopoisk.cx/film/";
  var SERIES_CX = "https://www.kinopoisk.cx/series/";
  var QUERY_CX = "https://www.kinopoisk.cx/index.php?kp_query=";

  var STORAGE_KEY = "kp_unofficial_api_key";
  var GUEST_PROFILE_KEY = "kp_tv_guest_profile_v1";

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

  var RELATION_LABELS = {
    SEQUEL: "Сиквел",
    PREQUEL: "Приквел",
    REMAKE: "Ремейк",
    UNKNOWN: "Связанное"
  };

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
  var currentPage = 1;
  var totalPages = 1;
  var lastRawCount = 0;
  var isLoadingMore = false;
  var activeView = "search"; // "search" или id коллекции
  var viewMode = "list"; // "list" | "cards"
  var openPickerHost = null;
  var scrollObserver = null;
  var nextPageTimer = null;
  var filmDetailsCache = {};
  var seasonsCache = {};
  var relationsCache = {};
  var seasonsQueue = [];
  var activeSeasonRequests = 0;
  var pointerDragState = null;

  function el(id) {
    return document.getElementById(id);
  }

  function hasText(v) {
    return v !== undefined && v !== null && String(v).trim() !== "";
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

  function setAuthMessage(text, isOk) {
    var box = el("auth-msg");
    if (!box) {
      return;
    }
    box.textContent = text || "";
    box.title = text || "";
    if (isOk) {
      box.classList.add("ok");
    } else {
      box.classList.remove("ok");
    }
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
        statusBox.innerHTML = "<strong>" + escapeHtml(label) + "</strong>";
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
    try {
      if (window.localStorage) {
        var raw = window.localStorage.getItem(GUEST_PROFILE_KEY);
        if (hasText(raw)) {
          var p = JSON.parse(raw);
          if (p && typeof p === "object") {
            return {
              collections: Array.isArray(p.collections) ? p.collections : [],
              viewMode: p.viewMode === "cards" ? "cards" : "list",
              lastCollectionId: hasText(p.lastCollectionId) ? String(p.lastCollectionId) : ""
            };
          }
        }
      }
    } catch (e) {}
    return { collections: [], viewMode: "list", lastCollectionId: "" };
  }

  function saveGuestProfile(prof) {
    try {
      if (window.localStorage) {
        window.localStorage.setItem(GUEST_PROFILE_KEY, JSON.stringify(prof));
      }
    } catch (e) {}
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
        .catch(function () {
          setAuthMessage("Ошибка облака", false);
        });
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
    viewMode = profileState.viewMode;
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
        setAuthMessage("Ошибка загрузки", false);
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
            setAuthMessage("Онлайн", true);
            loadUserCloudProfile(currentUser);
          } else {
            setAuthMessage("", false);
            applyProfileAndRender(loadGuestProfile());
          }
        });
      }
    } catch (err) {
      setAuthMessage("Ошибка Firebase", false);
    }
  }

  function handleLogin() {
    var emailInp = el("auth-email");
    var passInp = el("auth-pass");
    var email = emailInp ? String(emailInp.value || "").trim() : "";
    var pass = passInp ? String(passInp.value || "") : "";
    if (!hasText(email) || !hasText(pass)) {
      setAuthMessage("Нужны email и пароль", false);
      return;
    }
    if (!fbAuth) {
      setAuthMessage("Auth недоступен", false);
      return;
    }
    setAuthMessage("Вход...", true);
    fbAuth.signInWithEmailAndPassword(email, pass).catch(function (err) {
      setAuthMessage(err && err.code ? err.code : "Ошибка входа", false);
    });
  }

  function handleRegister() {
    var emailInp = el("auth-email");
    var passInp = el("auth-pass");
    var email = emailInp ? String(emailInp.value || "").trim() : "";
    var pass = passInp ? String(passInp.value || "") : "";
    if (!hasText(email) || !hasText(pass)) {
      setAuthMessage("Нужны email и пароль", false);
      return;
    }
    if (!fbAuth) {
      setAuthMessage("Auth недоступен", false);
      return;
    }
    setAuthMessage("Регистрация...", true);
    fbAuth.createUserWithEmailAndPassword(email, pass).catch(function (err) {
      setAuthMessage(err && err.code ? err.code : "Ошибка регистрации", false);
    });
  }

  function handleLogout() {
    if (!fbAuth) {
      return;
    }
    setAuthMessage("Выход...", true);
    fbAuth.signOut().catch(function (err) {
      setAuthMessage(err && err.code ? err.code : "Ошибка выхода", false);
    });
  }

  function getApiKey() {
    try {
      if (window.localStorage) {
        var saved = window.localStorage.getItem(STORAGE_KEY);
        if (!hasText(saved) || String(saved).trim() === OLD_KEY) {
          window.localStorage.setItem(STORAGE_KEY, API_KEY);
          return API_KEY;
        }
        return String(saved).trim();
      }
    } catch (e) {}
    return API_KEY;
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
      if (activeView === "search" && feedMode === "premieres") {
        relBtn.classList.add("active-feed");
      } else {
        relBtn.classList.remove("active-feed");
      }
    }
    if (popBtn) {
      if (activeView === "search" && feedMode === "popular") {
        popBtn.classList.add("active-feed");
      } else {
        popBtn.classList.remove("active-feed");
      }
    }
  }

  function syncViewModeButtons() {
    var listBtn = el("view-list-btn");
    var cardsBtn = el("view-cards-btn");
    if (listBtn) {
      if (viewMode === "list") {
        listBtn.classList.add("active");
      } else {
        listBtn.classList.remove("active");
      }
    }
    if (cardsBtn) {
      if (viewMode === "cards") {
        cardsBtn.classList.add("active");
      } else {
        cardsBtn.classList.remove("active");
      }
    }
  }

  function updateResultsToolbar(displayTotal, hasItems) {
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
    var title = hasText(f.nameRu)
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

    var rating =
      hasText(f.ratingKinopoisk) && String(f.ratingKinopoisk).trim() !== "null"
        ? String(f.ratingKinopoisk).trim()
        : hasText(f.rating) && String(f.rating).trim() !== "null"
        ? String(f.rating).trim()
        : "";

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

    var item = {
      filmId: filmId,
      title: title,
      subtitle: sub.join(" • "),
      year: rawYear || "—",
      category: category,
      duration: formatDuration(f.filmLength || f.duration),
      rating: rating,
      genres: genresText,
      countries: countriesText,
      description: hasText(f.description) ? String(f.description).trim() : "",
      slogan: hasText(f.slogan) ? String(f.slogan).trim() : "",
      poster: hasText(f.posterUrlPreview)
        ? String(f.posterUrlPreview).trim()
        : hasText(f.posterUrl)
        ? String(f.posterUrl).trim()
        : "",
      isSeries: isSer,
      url: ""
    };
    item.url = buildWatchUrl(item);
    return item;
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

  function updateSeasonsBadgesDom(filmId, text) {
    var nodes = document.querySelectorAll('[data-seasons-id="' + filmId + '"]');
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].textContent = text;
    }
  }

  function pumpSeasonsQueue() {
    while (activeSeasonRequests < 3 && seasonsQueue.length > 0) {
      var job = seasonsQueue.shift();
      var filmId = job.filmId;
      if (seasonsCache[filmId]) {
        updateSeasonsBadgesDom(filmId, seasonsCache[filmId]);
        continue;
      }
      activeSeasonRequests++;
      (function (id) {
        var xhr = new XMLHttpRequest();
        xhr.open("GET", API_FILM_DETAIL_URL + encodeURIComponent(id) + "/seasons", true);
        xhr.setRequestHeader("X-API-KEY", getApiKey());
        xhr.setRequestHeader("Content-Type", "application/json");
        xhr.timeout = 10000;
        xhr.onreadystatechange = function () {
          if (xhr.readyState !== 4) {
            return;
          }
          activeSeasonRequests--;
          if (xhr.status >= 200 && xhr.status < 300) {
            try {
              var d = JSON.parse(xhr.responseText) || {};
              var total =
                typeof d.total === "number" && d.total > 0
                  ? d.total
                  : Array.isArray(d.items)
                  ? d.items.length
                  : 0;
              var label = total > 0 ? "Сезонов: " + pluralSeasons(total) : "";
              seasonsCache[id] = label;
              updateSeasonsBadgesDom(id, label);
            } catch (e) {}
          }
          pumpSeasonsQueue();
        };
        xhr.ontimeout = function () {
          activeSeasonRequests--;
          pumpSeasonsQueue();
        };
        xhr.onerror = function () {
          activeSeasonRequests--;
          pumpSeasonsQueue();
        };
        xhr.send();
      })(filmId);
    }
  }

  function createSeasonsLine(item) {
    if (!item || !item.isSeries) {
      return null;
    }
    var div = document.createElement("div");
    div.className = "seasons-line";
    var id = hasText(item.filmId) && /^\d+$/.test(String(item.filmId).trim()) ? String(item.filmId).trim() : "";
    if (id) {
      div.setAttribute("data-seasons-id", id);
      if (seasonsCache[id]) {
        div.textContent = seasonsCache[id];
      } else {
        div.textContent = "Сезоны: загрузка...";
        seasonsQueue.push({ filmId: id });
        pumpSeasonsQueue();
      }
    }
    return div;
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
    var alreadySaved = isItemInAnyCollection(item);
    if (alreadySaved) {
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

  function moveCollectionItem(colId, fromIdx, toIdx) {
    var cols = loadCollections();
    var col = findCollection(cols, colId);
    if (!col || !Array.isArray(col.items)) {
      return;
    }
    var len = col.items.length;
    if (fromIdx < 0 || fromIdx >= len || toIdx < 0 || toIdx >= len || fromIdx === toIdx) {
      return;
    }
    var moved = col.items.splice(fromIdx, 1)[0];
    col.items.splice(toIdx, 0, moved);
    saveCollections(cols);
    syncCollectionControls();
    renderView(col.items, true, col.items.length);
  }

  function getGridColumnsCount() {
    var grid = document.querySelector(".kp-cards-grid");
    if (!grid) {
      return 1;
    }
    var style = window.getComputedStyle ? window.getComputedStyle(grid) : null;
    if (style && style.gridTemplateColumns) {
      var cols = style.gridTemplateColumns.split(" ").filter(hasText);
      if (cols.length > 0) {
        return cols.length;
      }
    }
    return 4;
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

  function renderFranchiseList(items) {
    var block = el("info-franchise-block");
    var list = el("info-franchise-list");
    if (!block || !list) {
      return;
    }
    list.innerHTML = "";
    if (!Array.isArray(items) || !items.length) {
      block.classList.remove("visible");
      return;
    }
    for (var i = 0; i < items.length; i++) {
      (function (rel) {
        var name = hasText(rel.nameRu)
          ? String(rel.nameRu).trim()
          : hasText(rel.nameEn)
          ? String(rel.nameEn).trim()
          : String(rel.nameOriginal || "Часть франшизы").trim();
        var relId = rel.filmId ? String(rel.filmId).trim() : "";
        var relType = RELATION_LABELS[rel.relationType] || "Франшиза";
        var poster = hasText(rel.posterUrlPreview)
          ? String(rel.posterUrlPreview).trim()
          : hasText(rel.posterUrl)
          ? String(rel.posterUrl).trim()
          : "";

        var row = document.createElement("div");
        row.className = "franchise-item";

        if (hasText(poster)) {
          var img = document.createElement("img");
          img.className = "franchise-thumb";
          img.src = poster;
          img.alt = name;
          img.loading = "lazy";
          row.appendChild(img);
        }

        var meta = document.createElement("div");
        meta.className = "franchise-meta";

        var titleEl = document.createElement("div");
        titleEl.className = "franchise-name";
        titleEl.textContent = name;
        titleEl.title = name;
        meta.appendChild(titleEl);

        var roleEl = document.createElement("div");
        roleEl.className = "franchise-role";
        roleEl.textContent = relType;
        meta.appendChild(roleEl);

        var links = document.createElement("div");
        links.className = "franchise-links";

        var watchA = document.createElement("a");
        watchA.className = "franchise-link-btn";
        watchA.target = "_blank";
        watchA.rel = "noopener noreferrer";
        watchA.textContent = "Смотреть";
        watchA.href = relId
          ? toCx(FILM_CX + encodeURIComponent(relId) + "/")
          : toCx(QUERY_CX + encodeURIComponent(name));
        links.appendChild(watchA);

        if (relId) {
          var infoB = document.createElement("button");
          infoB.type = "button";
          infoB.className = "franchise-info-btn";
          infoB.textContent = "i";
          infoB.addEventListener("click", function () {
            openInfoModal({
              filmId: relId,
              title: name,
              subtitle: relType,
              poster: poster,
              category: "Фильм",
              isSeries: false
            });
          });
          links.appendChild(infoB);
        }

        meta.appendChild(links);
        row.appendChild(meta);
        list.appendChild(row);
      })(items[i]);
    }
    block.classList.add("visible");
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
    var franchiseBlock = el("info-franchise-block");
    if (!backdrop) {
      return;
    }

    if (franchiseBlock) {
      franchiseBlock.classList.remove("visible");
    }

    if (titleEl) {
      titleEl.textContent = item.title || "Без названия";
    }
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

    function renderDetails(detail) {
      var tags = [];
      if (hasText(item.year) && item.year !== "—") {
        tags.push(item.year);
      }
      if (hasText(item.category)) {
        tags.push(item.category);
      }
      var rating = detail && hasText(detail.rating) ? detail.rating : item.rating;
      if (hasText(rating)) {
        tags.push("★ " + rating);
      }
      var duration = detail && hasText(detail.duration) ? detail.duration : item.duration;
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
        } else if (hasText(item.filmId)) {
          renderParagraphs(descEl, "Загрузка подробного описания...");
        } else {
          renderParagraphs(descEl, "Подробное описание для этого элемента недоступно.");
        }
      }
    }

    renderDetails(null);
    backdrop.classList.add("open");

    if (hasText(item.filmId) && /^\d+$/.test(String(item.filmId).trim())) {
      var id = String(item.filmId).trim();
      if (filmDetailsCache[id]) {
        renderDetails(filmDetailsCache[id]);
      } else {
        var xhr = new XMLHttpRequest();
        xhr.open("GET", API_FILM_DETAIL_URL + encodeURIComponent(id), true);
        xhr.setRequestHeader("X-API-KEY", getApiKey());
        xhr.setRequestHeader("Content-Type", "application/json");
        xhr.timeout = 10000;
        xhr.onreadystatechange = function () {
          if (xhr.readyState !== 4) {
            return;
          }
          if (xhr.status >= 200 && xhr.status < 300) {
            try {
              var d = JSON.parse(xhr.responseText) || {};
              var detail = {
                slogan: hasText(d.slogan) ? String(d.slogan).trim() : "",
                description: hasText(d.description)
                  ? String(d.description).trim()
                  : hasText(d.shortDescription)
                  ? String(d.shortDescription).trim()
                  : "",
                rating:
                  d.ratingKinopoisk !== undefined && d.ratingKinopoisk !== null
                    ? String(d.ratingKinopoisk)
                    : "",
                duration: formatDuration(d.editorAnnotation || d.filmLength),
                genres: Array.isArray(d.genres)
                  ? d.genres
                      .map(function (g) {
                        return g && g.genre ? String(g.genre).trim() : "";
                      })
                      .filter(hasText)
                      .join(", ")
                  : "",
                countries: Array.isArray(d.countries)
                  ? d.countries
                      .map(function (c) {
                        return c && c.country ? String(c.country).trim() : "";
                      })
                      .filter(hasText)
                      .join(", ")
                  : ""
              };
              filmDetailsCache[id] = detail;
              if (backdrop.classList.contains("open")) {
                renderDetails(detail);
              }
            } catch (e) {}
          }
        };
        xhr.send();
      }

      if (!item.isSeries) {
        if (relationsCache[id]) {
          renderFranchiseList(relationsCache[id]);
        } else {
          var relXhr = new XMLHttpRequest();
          relXhr.open("GET", API_FILM_DETAIL_URL + encodeURIComponent(id) + "/sequels_and_relations", true);
          relXhr.setRequestHeader("X-API-KEY", getApiKey());
          relXhr.setRequestHeader("Content-Type", "application/json");
          relXhr.timeout = 10000;
          relXhr.onreadystatechange = function () {
            if (relXhr.readyState !== 4) {
              return;
            }
            if (relXhr.status >= 200 && relXhr.status < 300) {
              try {
                var relList = JSON.parse(relXhr.responseText);
                var arr = Array.isArray(relList) ? relList : [];
                relationsCache[id] = arr;
                if (backdrop.classList.contains("open")) {
                  renderFranchiseList(arr);
                }
              } catch (e) {}
            }
          };
          relXhr.send();
        }
      }
    }
  }

  function closeInfoModal() {
    var backdrop = el("info-modal-backdrop");
    if (backdrop) {
      backdrop.classList.remove("open");
    }
  }

  function formatMetaLine(item) {
    var parts = [];
    if (hasText(item.year) && item.year !== "—") {
      parts.push(item.year);
    }
    if (hasText(item.rating)) {
      parts.push("★ " + item.rating);
    }
    if (hasText(item.duration)) {
      parts.push(item.duration);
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

    function makeMoveBtn(label, title, targetIdx) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "move-btn";
      b.textContent = label;
      b.title = title;
      b.disabled = targetIdx < 0 || targetIdx >= totalCount;
      b.addEventListener("click", function (ev) {
        ev.stopPropagation();
        moveCollectionItem(activeView, idx, targetIdx);
      });
      return b;
    }

    if (isCards) {
      var colsCount = getGridColumnsCount();
      bar.appendChild(makeMoveBtn("←", "Влево", idx - 1));
      bar.appendChild(makeMoveBtn("→", "Вправо", idx + 1));
      bar.appendChild(makeMoveBtn("↑", "Вверх", idx - colsCount));
      bar.appendChild(makeMoveBtn("↓", "Вниз", idx + colsCount));
    } else {
      bar.appendChild(makeMoveBtn("↑", "Выше", idx - 1));
      bar.appendChild(makeMoveBtn("↓", "Ниже", idx + 1));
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
        startX: startX,
        startY: startY,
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
          pointerDragState = state;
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
        pointerDragState = null;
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
    var seasonsEl = createSeasonsLine(item);
    if (seasonsEl) {
      tdTitle.appendChild(seasonsEl);
    }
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
    var infoParts = [];
    if (hasText(item.rating)) {
      infoParts.push("★ " + item.rating);
    }
    if (hasText(item.duration)) {
      infoParts.push(item.duration);
    }
    tdInfo.textContent = infoParts.length ? infoParts.join(" • ") : "—";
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
    var seasonsEl = createSeasonsLine(item);
    if (seasonsEl) {
      titleBlock.appendChild(seasonsEl);
    }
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
    var totalCount = startIdx + newRows.length;
    if (viewMode === "cards") {
      var grid = out.querySelector(".kp-cards-grid");
      if (!grid) {
        renderView(lastSearchRows, isCollectionMode, lastSearchTotalCount);
        return;
      }
      for (var i = 0; i < newRows.length; i++) {
        grid.appendChild(buildCardElement(newRows[i], startIdx + i, isCollectionMode, totalCount));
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
    closePicker();
    out.innerHTML = "";
    seasonsQueue = [];
    var hasItems = Boolean(rows && rows.length > 0);
    var totalToShow =
      typeof displayTotal === "number" ? displayTotal : hasItems ? rows.length : 0;
    updateResultsToolbar(totalToShow, hasItems);
    if (!hasItems) {
      return;
    }

    if (viewMode === "cards") {
      var grid = document.createElement("div");
      grid.className = "kp-cards-grid";
      for (var c = 0; c < rows.length; c++) {
        grid.appendChild(buildCardElement(rows[c], c, isCollectionMode, rows.length));
      }
      out.appendChild(grid);
      pumpSeasonsQueue();
      return;
    }

    var table = document.createElement("table");
    table.className = "kp-table";

    var thead = document.createElement("thead");
    var headRow = document.createElement("tr");
    var columns = [
      { label: "Постер", cls: "col-poster" },
      { label: "Название", cls: "col-title" },
      { label: "Год", cls: "col-year" },
      { label: "Категория", cls: "col-cat" },
      { label: "Рейтинг / Длительность", cls: "col-info" },
      { label: "Действия", cls: "col-act" }
    ];
    for (var h = 0; h < columns.length; h++) {
      var th = document.createElement("th");
      th.className = columns[h].cls;
      th.textContent = columns[h].label;
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    var tbody = document.createElement("tbody");
    for (var i = 0; i < rows.length; i++) {
      tbody.appendChild(buildTableRowElement(rows[i], i, isCollectionMode, rows.length));
    }

    table.appendChild(tbody);
    out.appendChild(table);
    pumpSeasonsQueue();
  }

  function switchViewMode(nextMode) {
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
      var year = now.getFullYear();
      var monthName = MONTHS_RU[now.getMonth()] || "DECEMBER";
      return (
        API_PREMIERES_URL +
        "?year=" +
        encodeURIComponent(String(year)) +
        "&month=" +
        encodeURIComponent(monthName)
      );
    }
    if (feedMode === "popular") {
      return (
        API_COLLECTIONS_URL +
        "?type=TOP_POPULAR_ALL&page=" +
        encodeURIComponent(String(page))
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

    var url = buildEndpointUrl(page);
    var xhr = new XMLHttpRequest();
    xhr.open("GET", url, true);
    xhr.setRequestHeader("X-API-KEY", getApiKey());
    xhr.setRequestHeader("Content-Type", "application/json");
    xhr.timeout = 15000;

    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) {
        return;
      }
      isLoadingMore = false;
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          var data = JSON.parse(xhr.responseText);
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
            totalPages = pCount;
          }

          var prevLen = lastSearchRows.length;
          var apiTotal =
            data && typeof data.searchFilmsCountResult === "number" && data.searchFilmsCountResult >= 0
              ? data.searchFilmsCountResult
              : data && typeof data.total === "number" && data.total >= 0
              ? data.total
              : 0;

          if (apiTotal > 0) {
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
            pumpSeasonsQueue();
          }

          scheduleNextPageCheck(150);
        } catch (parseErr) {}
      }
    };

    xhr.ontimeout = function () {
      isLoadingMore = false;
    };

    xhr.onerror = function () {
      isLoadingMore = false;
    };

    xhr.send();
  }

  function startSearch() {
    if (nextPageTimer) {
      clearTimeout(nextPageTimer);
      nextPageTimer = null;
    }
    var inp = el("q");
    var q = inp ? String(inp.value || "").trim() : "";
    feedMode = "search";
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
    feedMode = "premieres";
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
    feedMode = "popular";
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
      var sRect = sentinel.getBoundingClientRect();
      nearSentinel = sRect.top <= window.innerHeight + 500;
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
    if (loginBtn) {
      loginBtn.addEventListener("click", handleLogin);
    }

    var regBtn = el("auth-register-btn");
    if (regBtn) {
      regBtn.addEventListener("click", handleRegister);
    }

    var logoutBtn = el("auth-logout-btn");
    if (logoutBtn) {
      logoutBtn.addEventListener("click", handleLogout);
    }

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
    if (goBtn) {
      goBtn.addEventListener("click", startSearch);
    }

    var clearQBtn = el("clear-q");
    if (clearQBtn) {
      clearQBtn.addEventListener("click", clearSearchInput);
    }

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
    if (infoCloseBtn) {
      infoCloseBtn.addEventListener("click", closeInfoModal);
    }
    var infoBackdrop = el("info-modal-backdrop");
    if (infoBackdrop) {
      infoBackdrop.addEventListener("click", function (ev) {
        if (ev.target === infoBackdrop) {
          closeInfoModal();
        }
      });
    }

    var relBtn = el("new-releases-btn");
    if (relBtn) {
      relBtn.addEventListener("click", startPremieresFeed);
    }

    var popBtn = el("popular-btn");
    if (popBtn) {
      popBtn.addEventListener("click", startPopularFeed);
    }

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
        if (!list) {
          return;
        }
        syncCollectionControls();
        var isOpen = list.classList.toggle("open");
        trigger.setAttribute("aria-expanded", isOpen ? "true" : "false");
      });
    }

    var newColBtn = el("new-col-btn");
    if (newColBtn) {
      newColBtn.addEventListener("click", toggleNewColInput);
    }

    var confirmColBtn = el("create-col-confirm");
    if (confirmColBtn) {
      confirmColBtn.addEventListener("click", createNewCollection);
    }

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
    if (delColBtn) {
      delColBtn.addEventListener("click", deleteSelectedCollection);
    }

    var backSearchBtn = el("back-search-btn");
    if (backSearchBtn) {
      backSearchBtn.addEventListener("click", backToSearchResults);
    }

    window.addEventListener("scroll", loadNextSearchPageIfNeeded, { passive: true });
    window.addEventListener("resize", loadNextSearchPageIfNeeded, { passive: true });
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