(function () {
  "use strict";

  var API_KEY = "5144d590-c85e-4fc3-84c4-1ec65ebb22d8";
  var OLD_KEY = "24113479-083d-4292-a370-264e3e33d827";
  var API_SEARCH_URL = "https://kinopoiskapiunofficial.tech/api/v2.1/films/search-by-keyword";
  var API_PREMIERES_URL = "https://kinopoiskapiunofficial.tech/api/v2.2/films/premieres";
  var API_COLLECTIONS_URL = "https://kinopoiskapiunofficial.tech/api/v2.2/films/collections";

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

  function isItemInAnyCollection(item) {
    if (!item) {
      return false;
    }
    var cols = loadCollections();
    for (var c = 0; c < cols.length; c++) {
      var items = cols[c] && Array.isArray(cols[c].items) ? cols[c].items : [];
      for (var i = 0; i < items.length; i++) {
        var ex = items[i];
        if (!ex) {
          continue;
        }
        var sameId = hasText(item.filmId) && hasText(ex.filmId) && String(item.filmId) === String(ex.filmId);
        var sameTitleYear =
          hasText(item.title) &&
          ex.title === item.title &&
          String(ex.year || "") === String(item.year || "");
        if (sameId || sameTitleYear) {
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

  function closePicker() {
    if (openPickerHost && openPickerHost.parentNode) {
      openPickerHost.parentNode.removeChild(openPickerHost);
    }
    openPickerHost = null;
  }

  function markAddedButtonsForItem(item) {
    if (!item) {
      return;
    }
    var btns = document.querySelectorAll(".col-btn");
    for (var i = 0; i < btns.length; i++) {
      var b = btns[i];
      var bId = b.getAttribute("data-film-id") || "";
      var bTitle = b.getAttribute("data-title") || "";
      var bYear = b.getAttribute("data-year") || "";
      var matchId = hasText(item.filmId) && hasText(bId) && bId === String(item.filmId);
      var matchTitleYear = hasText(item.title) && bTitle === item.title && bYear === String(item.year || "");
      if (matchId || matchTitleYear) {
        b.disabled = true;
        b.classList.add("in-col");
        b.textContent = "✓ Уже в коллекции";
      }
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
      var ex = col.items[i];
      if (ex && ((hasText(item.filmId) && ex.filmId === item.filmId) || (ex.title === item.title && ex.year === item.year))) {
        exists = true;
        break;
      }
    }
    if (!exists) {
      col.items.push(item);
      saveCollections(cols);
      syncCollectionControls();
    }
    markAddedButtonsForItem(item);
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

  function buildActionsNode(item, idx, isCollectionMode) {
    var actWrap = document.createElement("div");
    actWrap.className = "row-actions";

    var watchA = document.createElement("a");
    watchA.className = "watch-btn";
    watchA.href = buildWatchUrl(item);
    watchA.target = "_blank";
    watchA.rel = "noopener noreferrer";
    watchA.textContent = "Смотреть";
    actWrap.appendChild(watchA);

    if (!isCollectionMode) {
      var alreadySaved = isItemInAnyCollection(item);
      var colBtn = document.createElement("button");
      colBtn.type = "button";
      colBtn.className = alreadySaved ? "col-btn in-col" : "col-btn";
      colBtn.disabled = alreadySaved;
      colBtn.textContent = alreadySaved ? "✓ Уже в коллекции" : "+ В коллекцию";
      colBtn.setAttribute("data-film-id", item.filmId || "");
      colBtn.setAttribute("data-title", item.title || "");
      colBtn.setAttribute("data-year", item.year || "");
      colBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        if (colBtn.disabled) {
          return;
        }
        openCollectionPicker(colBtn, item);
      });
      actWrap.appendChild(colBtn);
    } else {
      var rmBtn = document.createElement("button");
      rmBtn.type = "button";
      rmBtn.className = "rm-btn";
      rmBtn.textContent = "Убрать";
      rmBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        removeItemFromCollection(activeView, idx);
      });
      actWrap.appendChild(rmBtn);
    }

    return actWrap;
  }

  function buildTableRowElement(item, idx, isCollectionMode) {
    var tr = document.createElement("tr");

    var tdPoster = document.createElement("td");
    var posterWrap = document.createElement("div");
    posterWrap.className = "poster-cell-wrap";

    var numSpan = document.createElement("span");
    numSpan.className = "index-num";
    numSpan.textContent = String(idx + 1) + ".";
    posterWrap.appendChild(numSpan);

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
    if (hasText(item.subtitle)) {
      var sDiv = document.createElement("div");
      sDiv.className = "sub-title";
      sDiv.textContent = item.subtitle;
      tdTitle.appendChild(sDiv);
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
    tdAct.appendChild(buildActionsNode(item, idx, isCollectionMode));
    tr.appendChild(tdAct);

    return tr;
  }

  function buildCardElement(item, idx, isCollectionMode) {
    var card = document.createElement("div");
    card.className = "kp-card";

    var top = document.createElement("div");
    top.className = "kp-card-top";

    var numSpan = document.createElement("span");
    numSpan.className = "index-num";
    numSpan.textContent = "#" + String(idx + 1);
    top.appendChild(numSpan);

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

    if (hasText(item.subtitle)) {
      var sDiv = document.createElement("div");
      sDiv.className = "kp-card-sub";
      sDiv.textContent = item.subtitle;
      titleBlock.appendChild(sDiv);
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

    var actions = buildActionsNode(item, idx, isCollectionMode);
    actions.className = "kp-card-actions";
    card.appendChild(actions);

    return card;
  }

  function appendRowsToView(newRows, startIdx, isCollectionMode) {
    var out = el("out");
    if (!out || !newRows || !newRows.length) {
      return;
    }
    if (viewMode === "cards") {
      var grid = out.querySelector(".kp-cards-grid");
      if (!grid) {
        renderView(lastSearchRows, isCollectionMode, lastSearchTotalCount);
        return;
      }
      for (var i = 0; i < newRows.length; i++) {
        grid.appendChild(buildCardElement(newRows[i], startIdx + i, isCollectionMode));
      }
      return;
    }

    var tbody = out.querySelector("tbody");
    if (!tbody) {
      renderView(lastSearchRows, isCollectionMode, lastSearchTotalCount);
      return;
    }
    for (var j = 0; j < newRows.length; j++) {
      tbody.appendChild(buildTableRowElement(newRows[j], startIdx + j, isCollectionMode));
    }
  }

  function renderView(rows, isCollectionMode, displayTotal) {
    var out = el("out");
    if (!out) {
      return;
    }
    closePicker();
    out.innerHTML = "";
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
        grid.appendChild(buildCardElement(rows[c], c, isCollectionMode));
      }
      out.appendChild(grid);
      return;
    }

    var table = document.createElement("table");
    table.className = "kp-table";

    var thead = document.createElement("thead");
    var headRow = document.createElement("tr");
    var headers = ["№ / Постер", "Название", "Год", "Категория", "Рейтинг / Длительность", "Действия"];
    for (var h = 0; h < headers.length; h++) {
      var th = document.createElement("th");
      th.textContent = headers[h];
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    var tbody = document.createElement("tbody");
    for (var i = 0; i < rows.length; i++) {
      tbody.appendChild(buildTableRowElement(rows[i], i, isCollectionMode));
    }

    table.appendChild(tbody);
    out.appendChild(table);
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

    var qInp = el("q");
    if (qInp) {
      qInp.addEventListener("keydown", function (e) {
        var code = e.keyCode || e.which;
        if (code === 13 || e.key === "Enter") {
          e.preventDefault();
          startSearch();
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