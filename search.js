(function () {
  "use strict";

  var API_KEY = "5144d590-c85e-4fc3-84c4-1ec65ebb22d8";
  var OLD_KEY = "24113479-083d-4292-a370-264e3e33d827";
  var API_URL = "https://kinopoiskapiunofficial.tech/api/v2.1/films/search-by-keyword";
  var FILM_CX = "https://www.kinopoisk.cx/film/";
  var SERIES_CX = "https://www.kinopoisk.cx/series/";
  var QUERY_CX = "https://www.kinopoisk.cx/index.php?kp_query=";
  var STORAGE_KEY = "kp_unofficial_api_key";
  var COLS_KEY = "kp_tv_collections_v1";

  var lastSearchRows = [];
  var lastSearchQuery = "";
  var currentPage = 1;
  var totalPages = 1;
  var isLoadingMore = false;
  var activeView = "search";
  var pendingDeleteColId = "";
  var openPickerHost = null;
  var currentFocusEl = null;
  var activePlayerUrl = "";
  var activePlayerTitle = "";
  var playerReturnFocusEl = null;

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

  function setStatus(msg, append) {
    var st = el("st");
    if (!st) {
      return;
    }
    var line = String(msg === undefined || msg === null ? "" : msg);
    if (append && hasText(st.textContent)) {
      st.textContent = st.textContent + "\n" + line;
    } else {
      st.textContent = line;
    }
    st.scrollTop = st.scrollHeight;
  }

  function setPlayerStatus(msg) {
    var ps = el("player-status");
    if (ps) {
      ps.textContent = String(msg === undefined || msg === null ? "" : msg);
    }
  }

  function isPlayerOverlayOpen() {
    var ov = el("player-overlay");
    return Boolean(ov && ov.classList && ov.classList.contains("open"));
  }

  function scrollToElementSmooth(target) {
    if (!target) {
      return;
    }
    try {
      target.scrollIntoView({ block: "nearest", inline: "nearest" });
    } catch (e) {}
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

  function defaultCollections() {
    return [
      { id: "col_watch_later", name: "Посмотрю позже", items: [] },
      { id: "col_cartoons", name: "Мультфильмы", items: [] }
    ];
  }

  function loadCollections() {
    try {
      if (window.localStorage) {
        var raw = window.localStorage.getItem(COLS_KEY);
        if (hasText(raw)) {
          var parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            return parsed;
          }
        }
      }
    } catch (e) {}
    var initCols = defaultCollections();
    saveCollections(initCols);
    return initCols;
  }

  function saveCollections(cols) {
    try {
      if (window.localStorage) {
        window.localStorage.setItem(COLS_KEY, JSON.stringify(cols));
      }
    } catch (e) {}
  }

  function findCollection(cols, colId) {
    for (var i = 0; i < cols.length; i++) {
      if (cols[i] && cols[i].id === colId) {
        return cols[i];
      }
    }
    return null;
  }

  function getSelectedOrActiveColId() {
    if (activeView !== "search") {
      return activeView;
    }
    var sel = el("col-select");
    return sel && hasText(sel.value) ? sel.value : "";
  }

  function updateDeleteButtonState() {
    var btn = el("del-col-btn");
    if (!btn) {
      return;
    }
    var cols = loadCollections();
    var targetId = getSelectedOrActiveColId();
    btn.disabled = !hasText(targetId) || !findCollection(cols, targetId);
  }

  function hideDeleteConfirm() {
    pendingDeleteColId = "";
    var box = el("del-confirm-box");
    if (box) {
      box.classList.remove("open");
    }
  }

  function showDeleteConfirm() {
    var cols = loadCollections();
    var targetId = getSelectedOrActiveColId();
    var col = findCollection(cols, targetId);
    if (!col) {
      setStatus("Выберите коллекцию для удаления");
      return;
    }
    pendingDeleteColId = col.id;
    var txt = el("del-confirm-text");
    var box = el("del-confirm-box");
    if (txt) {
      txt.textContent = "Удалить коллекцию «" + col.name + "»?";
    }
    if (box) {
      box.classList.add("open");
    }
  }

  function confirmDeleteCollection() {
    if (!hasText(pendingDeleteColId)) {
      return;
    }
    var cols = loadCollections();
    var next = [];
    for (var i = 0; i < cols.length; i++) {
      if (cols[i] && cols[i].id !== pendingDeleteColId) {
        next.push(cols[i]);
      }
    }
    saveCollections(next);
    if (activeView === pendingDeleteColId) {
      activeView = "search";
    }
    hideDeleteConfirm();
    refreshCollectionSelect();
    if (activeView === "search") {
      renderTable(lastSearchRows, false);
      setStatus("Коллекция удалена. Найдено: " + lastSearchRows.length);
    } else {
      openCollectionView(activeView);
    }
  }

  function refreshCollectionSelect() {
    var sel = el("col-select");
    if (!sel) {
      return;
    }
    var cols = loadCollections();
    sel.innerHTML = "";
    var ph = document.createElement("option");
    ph.value = "";
    ph.textContent = "Выберите коллекцию...";
    sel.appendChild(ph);
    for (var i = 0; i < cols.length; i++) {
      var c = cols[i];
      if (!c) {
        continue;
      }
      var opt = document.createElement("option");
      opt.value = c.id;
      opt.textContent = c.name + " (" + (Array.isArray(c.items) ? c.items.length : 0) + ")";
      sel.appendChild(opt);
    }
    if (activeView !== "search" && findCollection(cols, activeView)) {
      sel.value = activeView;
    }
    updateDeleteButtonState();
  }

  function toggleNewColBox(show) {
    var box = el("new-col-box");
    if (!box) {
      return;
    }
    if (show) {
      hideDeleteConfirm();
      box.classList.add("open");
      var inp = el("new-col-name");
      if (inp) {
        setTvFocus(inp);
      }
    } else {
      box.classList.remove("open");
    }
  }

  function createNewCollection() {
    var inp = el("new-col-name");
    var name = inp ? String(inp.value || "").trim() : "";
    if (!name) {
      setStatus("Введите название коллекции");
      return;
    }
    var cols = loadCollections();
    var id = "col_" + new Date().getTime() + "_" + Math.floor(Math.random() * 1000);
    cols.push({ id: id, name: name, items: [] });
    saveCollections(cols);
    if (inp) {
      inp.value = "";
    }
    toggleNewColBox(false);
    refreshCollectionSelect();
    openCollectionView(id);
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

  function mapFilms(payload) {
    var films = payload && Array.isArray(payload.films) ? payload.films : [];
    var rows = [];
    for (var i = 0; i < films.length; i++) {
      var f = films[i] || {};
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
        continue;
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

      var category = detectCategory(f.type, genresText);
      var isSer = category === "Сериал";
      var filmId = hasText(f.filmId) ? String(f.filmId).trim() : "";

      var item = {
        filmId: filmId,
        title: title,
        subtitle: sub.join(" • "),
        year: hasText(f.year) && String(f.year) !== "null" ? String(f.year).trim() : "—",
        category: category,
        duration: formatDuration(f.filmLength),
        rating: rating,
        genres: genresText,
        countries: countriesText,
        poster: hasText(f.posterUrlPreview) ? String(f.posterUrlPreview).trim() : hasText(f.posterUrl) ? String(f.posterUrl).trim() : "",
        isSeries: isSer,
        url: ""
      };
      item.url = buildWatchUrl(item);
      rows.push(item);
    }
    return rows;
  }

  function closePicker() {
    if (openPickerHost && openPickerHost.parentNode) {
      openPickerHost.parentNode.removeChild(openPickerHost);
    }
    openPickerHost = null;
  }

  function addItemToCollection(colId, item) {
    var cols = loadCollections();
    var col = findCollection(cols, colId);
    if (!col) {
      setStatus("Коллекция не найдена");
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
      refreshCollectionSelect();
      setStatus("Добавлено в «" + col.name + "»: " + item.title + " (" + item.year + ")");
    } else {
      setStatus("Уже есть в «" + col.name + "»: " + item.title);
    }
  }

  function removeItemFromCollection(colId, idx) {
    var cols = loadCollections();
    var col = findCollection(cols, colId);
    if (!col || !Array.isArray(col.items) || idx < 0 || idx >= col.items.length) {
      return;
    }
    var removed = col.items[idx];
    col.items.splice(idx, 1);
    saveCollections(cols);
    refreshCollectionSelect();
    openCollectionView(colId);
    if (removed) {
      setStatus("Удалено из «" + col.name + "»: " + removed.title);
    }
  }

  function openCollectionPicker(anchorBtn, item) {
    var alreadyOpen = Boolean(openPickerHost);
    closePicker();
    if (alreadyOpen) {
      return;
    }
    var cols = loadCollections();
    if (!cols.length) {
      setStatus("Сначала создайте коллекцию (+ Новая коллекция)");
      return;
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
    var left = Math.max(12, Math.min(window.innerWidth - 260, rect.left));
    var top = Math.max(12, Math.min(window.innerHeight - 240, rect.bottom + 6));
    menu.style.left = left + "px";
    menu.style.top = top + "px";
    var firstItem = menu.querySelector("button.picker-item");
    if (firstItem) {
      setTvFocus(firstItem);
    }
  }

  function loadPlayerFrame(url) {
    var frame = el("player-frame");
    if (!frame || !hasText(url)) {
      return;
    }
    setPlayerStatus("Загрузка во встроенном окне: " + url);
    frame.src = "about:blank";
    setTimeout(function () {
      var curFrame = el("player-frame");
      if (curFrame && isPlayerOverlayOpen()) {
        curFrame.src = url;
      }
    }, 50);
  }

  function openPlayerOverlay(item, anchor) {
    var targetUrl = buildWatchUrl(item);
    var titleText = item && hasText(item.title)
      ? item.title + (hasText(item.year) && item.year !== "—" ? " (" + item.year + ")" : "")
      : "Просмотр";

    activePlayerUrl = targetUrl;
    activePlayerTitle = titleText;
    playerReturnFocusEl = anchor || currentFocusEl || document.activeElement;

    var ov = el("player-overlay");
    var pt = el("player-title");
    if (pt) {
      pt.textContent = titleText;
    }
    if (ov) {
      ov.classList.add("open");
    }
    setStatus("Открыт экран просмотра: " + titleText + " -> " + targetUrl);
    loadPlayerFrame(targetUrl);

    var backBtn = el("player-back");
    if (backBtn) {
      setTimeout(function () {
        setTvFocus(backBtn);
      }, 60);
    }
  }

  function closePlayerOverlay() {
    var ov = el("player-overlay");
    var frame = el("player-frame");
    if (frame) {
      try {
        frame.src = "about:blank";
      } catch (e) {}
    }
    if (ov) {
      ov.classList.remove("open");
    }
    setStatus("Возврат из экрана просмотра в приложение");
    var ret = playerReturnFocusEl;
    playerReturnFocusEl = null;
    if (ret) {
      setTimeout(function () {
        setTvFocus(ret);
      }, 50);
    }
  }

  function reloadPlayerOverlay() {
    if (!hasText(activePlayerUrl)) {
      setPlayerStatus("Нет ссылки для обновления");
      return;
    }
    loadPlayerFrame(activePlayerUrl);
  }

  function openPlayerDirect() {
    if (!hasText(activePlayerUrl)) {
      return;
    }
    var frame = el("player-frame");
    if (frame) {
      try {
        frame.src = "about:blank";
      } catch (e) {}
    }
    setPlayerStatus("Прямой переход на страницу: " + activePlayerUrl);
    try {
      window.location.assign(activePlayerUrl);
    } catch (e) {
      window.location.href = activePlayerUrl;
    }
  }

  function scanTizenApps() {
    setStatus("Сканирование Tizen...");
    if (!window.tizen || !tizen.application) {
      setStatus("Сканирование Tizen: window.tizen.application недоступен в этом окружении.", true);
      return;
    }

    var curLine = "";
    try {
      var cur = tizen.application.getCurrentApplication();
      if (cur && cur.appInfo) {
        curLine = "Текущее приложение: id=" + cur.appInfo.id + ", name=" + cur.appInfo.name;
      }
    } catch (eCur) {
      curLine = "getCurrentApplication ошибка: " + eCur.message;
    }

    var findSection = "=== FIND APPCONTROL (VIEW https://www.kinopoisk.cx/) ===\nПроверка...";
    var appsSection = "=== УСТАНОВЛЕНО ПРИЛОЖЕНИЙ ===\nЗагрузка...";

    function renderScan() {
      var parts = ["=== TIZEN APPLICATION INFO ==="];
      if (curLine) {
        parts.push(curLine);
      }
      parts.push(findSection);
      parts.push(appsSection);
      setStatus(parts.join("\n"));
    }

    renderScan();

    if (typeof tizen.application.findAppControl === "function" && typeof tizen.ApplicationControl === "function") {
      try {
        var ac = new tizen.ApplicationControl(
          "http://tizen.org/appcontrol/operation/view",
          "https://www.kinopoisk.cx/",
          null,
          null,
          []
        );
        tizen.application.findAppControl(
          ac,
          function (appInfos, appControlId) {
            var list = Array.isArray(appInfos) ? appInfos : [];
            var lines = [
              "=== FIND APPCONTROL (VIEW https://www.kinopoisk.cx/) ===",
              "appControlId=" + (appControlId || "") + ", найдено обработчиков: " + list.length
            ];
            for (var k = 0; k < list.length; k++) {
              var ai = list[k] || {};
              lines.push("  [" + (k + 1) + "] " + (ai.name || "(без имени)") + " | id=" + (ai.id || ""));
            }
            findSection = lines.join("\n");
            renderScan();
          },
          function (errFind) {
            findSection =
              "=== FIND APPCONTROL ОШИБКА ===\n" +
              (errFind && errFind.message ? errFind.message : JSON.stringify(errFind));
            renderScan();
          }
        );
      } catch (eFind) {
        findSection = "=== FIND APPCONTROL ИСКЛЮЧЕНИЕ ===\n" + eFind.message;
        renderScan();
      }
    } else {
      findSection = "=== FIND APPCONTROL ===\nНе поддерживается";
      renderScan();
    }

    if (typeof tizen.application.getAppsInfo === "function") {
      try {
        tizen.application.getAppsInfo(
          function (list) {
            var arr = Array.isArray(list) ? list : [];
            var lines = ["=== УСТАНОВЛЕНО ПРИЛОЖЕНИЙ: " + arr.length + " ==="];
            for (var i = 0; i < arr.length; i++) {
              var app = arr[i] || {};
              lines.push((i + 1) + ". " + (app.name || "(без имени)") + " | id=" + (app.id || ""));
            }
            appsSection = lines.join("\n");
            renderScan();
          },
          function (err) {
            appsSection = "getAppsInfo ошибка: " + (err && err.message ? err.message : JSON.stringify(err));
            renderScan();
          }
        );
      } catch (eInfo) {
        appsSection = "getAppsInfo исключение: " + eInfo.message;
        renderScan();
      }
    } else {
      appsSection = "getAppsInfo не поддерживается (нужна привилегия application.info)";
      renderScan();
    }
  }

  function renderTable(rows, isCollectionMode) {
    var out = el("out");
    if (!out) {
      return;
    }
    closePicker();
    out.innerHTML = "";
    if (!rows || !rows.length) {
      return;
    }

    var table = document.createElement("table");
    table.className = "kp-table";

    var thead = document.createElement("thead");
    var headRow = document.createElement("tr");
    var headers = ["Постер", "Название", "Год", "Категория", "Рейтинг / Длительность", "Действия"];
    for (var h = 0; h < headers.length; h++) {
      var th = document.createElement("th");
      th.textContent = headers[h];
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    var tbody = document.createElement("tbody");
    for (var i = 0; i < rows.length; i++) {
      (function (item, idx) {
        var tr = document.createElement("tr");

        var tdPoster = document.createElement("td");
        if (hasText(item.poster)) {
          var img = document.createElement("img");
          img.className = "poster-img";
          img.src = item.poster;
          img.alt = item.title;
          img.loading = "lazy";
          tdPoster.appendChild(img);
        } else {
          tdPoster.textContent = "—";
        }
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
        var watchA = document.createElement("a");
        watchA.className = "watch-btn";
        watchA.href = buildWatchUrl(item);
        watchA.textContent = "Смотреть";
        watchA.addEventListener("click", function (ev) {
          ev.preventDefault();
          openPlayerOverlay(item, watchA);
        });
        tdAct.appendChild(watchA);

        if (!isCollectionMode) {
          var colBtn = document.createElement("button");
          colBtn.type = "button";
          colBtn.className = "col-btn";
          colBtn.textContent = "+ В коллекцию";
          colBtn.addEventListener("click", function (ev) {
            ev.stopPropagation();
            openCollectionPicker(colBtn, item);
          });
          tdAct.appendChild(colBtn);
        } else {
          var rmBtn = document.createElement("button");
          rmBtn.type = "button";
          rmBtn.className = "rm-btn";
          rmBtn.textContent = "Убрать";
          rmBtn.addEventListener("click", function (ev) {
            ev.stopPropagation();
            removeItemFromCollection(activeView, idx);
          });
          tdAct.appendChild(rmBtn);
        }

        tr.appendChild(tdAct);
        tbody.appendChild(tr);
      })(rows[i], i);
    }

    table.appendChild(tbody);
    out.appendChild(table);
  }

  function renderLoadMoreButton() {
    var wrap = el("load-more-wrap");
    if (!wrap) {
      return;
    }
    wrap.innerHTML = "";
    if (activeView === "search" && currentPage < totalPages && lastSearchRows.length > 0) {
      var btn = document.createElement("button");
      btn.id = "load-more-btn";
      btn.type = "button";
      btn.textContent = "Загрузить ещё (стр. " + (currentPage + 1) + " из " + totalPages + ")";
      btn.addEventListener("click", function () {
        loadNextSearchPage();
      });
      wrap.appendChild(btn);
    }
  }

  function openCollectionView(colId) {
    var cols = loadCollections();
    var col = findCollection(cols, colId);
    if (!col) {
      activeView = "search";
      updateDeleteButtonState();
      renderTable(lastSearchRows, false);
      renderLoadMoreButton();
      return;
    }
    activeView = col.id;
    var sel = el("col-select");
    if (sel) {
      sel.value = col.id;
    }
    updateDeleteButtonState();
    var items = Array.isArray(col.items) ? col.items : [];
    renderTable(items, true);
    var wrap = el("load-more-wrap");
    if (wrap) {
      wrap.innerHTML = "";
    }
    setStatus("Коллекция «" + col.name + "» — элементов: " + items.length);
  }

  function backToSearchResults() {
    activeView = "search";
    hideDeleteConfirm();
    updateDeleteButtonState();
    renderTable(lastSearchRows, false);
    renderLoadMoreButton();
    if (hasText(lastSearchQuery)) {
      setStatus("Поиск «" + lastSearchQuery + "» — показано записей: " + lastSearchRows.length + " (стр. " + currentPage + "/" + totalPages + ")");
    } else {
      setStatus("Введите запрос");
    }
  }

  function fetchSearchPage(query, page, appendMode) {
    if (!hasText(query)) {
      setStatus("Введите запрос");
      return;
    }
    if (isLoadingMore) {
      return;
    }
    isLoadingMore = true;
    setStatus(appendMode ? "Загрузка страницы " + page + "..." : "Поиск «" + query + "»...");

    var url = API_URL + "?keyword=" + encodeURIComponent(query) + "&page=" + encodeURIComponent(String(page));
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
          var mapped = mapFilms(data);
          currentPage = page;
          totalPages = data && typeof data.pagesCount === "number" && data.pagesCount > 0 ? data.pagesCount : 1;
          if (appendMode) {
            lastSearchRows = lastSearchRows.concat(mapped);
          } else {
            lastSearchRows = mapped;
          }
          activeView = "search";
          updateDeleteButtonState();
          renderTable(lastSearchRows, false);
          renderLoadMoreButton();
          setStatus(
            "Найдено записей: " +
              lastSearchRows.length +
              " (стр. " +
              currentPage +
              " из " +
              totalPages +
              ") по запросу «" +
              query +
              "»"
          );
        } catch (parseErr) {
          setStatus("Ошибка разбора ответа: " + parseErr.message);
        }
      } else {
        setStatus("Ошибка запроса: HTTP " + xhr.status + (xhr.responseText ? "\n" + xhr.responseText.slice(0, 400) : ""));
      }
    };

    xhr.ontimeout = function () {
      isLoadingMore = false;
      setStatus("Таймаут при запросе к поиску");
    };

    xhr.onerror = function () {
      isLoadingMore = false;
      setStatus("Сетевая ошибка при запросе к поиску");
    };

    xhr.send();
  }

  function startSearch() {
    var inp = el("q");
    var q = inp ? String(inp.value || "").trim() : "";
    lastSearchQuery = q;
    currentPage = 1;
    totalPages = 1;
    fetchSearchPage(q, 1, false);
  }

  function loadNextSearchPage() {
    if (!hasText(lastSearchQuery) || currentPage >= totalPages) {
      return;
    }
    fetchSearchPage(lastSearchQuery, currentPage + 1, true);
  }

  function buildKeyboard() {
    var kb = el("kb");
    if (!kb) {
      return;
    }
    kb.innerHTML = "";
    var rows = [
      "йцукенгшщзхъ",
      "фывапролджэ",
      "ячсмитьбюё"
    ];
    for (var r = 0; r < rows.length; r++) {
      var rowDiv = document.createElement("div");
      rowDiv.className = "kb-row";
      var chars = rows[r].split("");
      for (var c = 0; c < chars.length; c++) {
        (function (ch) {
          var btn = document.createElement("button");
          btn.type = "button";
          btn.className = "k";
          btn.textContent = ch;
          btn.addEventListener("click", function () {
            var inp = el("q");
            if (inp) {
              inp.value = (inp.value || "") + ch;
            }
          });
          rowDiv.appendChild(btn);
        })(chars[c]);
      }
      kb.appendChild(rowDiv);
    }

    var ctrlRow = document.createElement("div");
    ctrlRow.className = "kb-row";

    var backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "k w";
    backBtn.textContent = "<- Удалить";
    backBtn.addEventListener("click", function () {
      var inp = el("q");
      if (inp) {
        inp.value = String(inp.value || "").slice(0, -1);
      }
    });
    ctrlRow.appendChild(backBtn);

    var spaceBtn = document.createElement("button");
    spaceBtn.type = "button";
    spaceBtn.className = "k w";
    spaceBtn.textContent = "Пробел";
    spaceBtn.addEventListener("click", function () {
      var inp = el("q");
      if (inp) {
        inp.value = (inp.value || "") + " ";
      }
    });
    ctrlRow.appendChild(spaceBtn);

    var clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "k w";
    clearBtn.textContent = "Очистить";
    clearBtn.addEventListener("click", function () {
      var inp = el("q");
      if (inp) {
        inp.value = "";
      }
      lastSearchRows = [];
      lastSearchQuery = "";
      currentPage = 1;
      totalPages = 1;
      var out = el("out");
      if (out) {
        out.innerHTML = "";
      }
      var wrap = el("load-more-wrap");
      if (wrap) {
        wrap.innerHTML = "";
      }
      setStatus("Введите запрос");
    });
    ctrlRow.appendChild(clearBtn);

    kb.appendChild(ctrlRow);
  }

  function getFocusableList() {
    var selector = isPlayerOverlayOpen()
      ? "#player-overlay button, #player-overlay select, #player-overlay a"
      : "#app input, #app select, #app button, #app a.watch-btn, .picker-menu button";
    var all = document.querySelectorAll(selector);
    var res = [];
    for (var i = 0; i < all.length; i++) {
      var item = all[i];
      if (!item || item.disabled) {
        continue;
      }
      var style = window.getComputedStyle(item);
      if (style.display === "none" || style.visibility === "hidden") {
        continue;
      }
      var rect = item.getBoundingClientRect();
      if (rect.width <= 0 && rect.height <= 0) {
        continue;
      }
      res.push(item);
    }
    return res;
  }

  function setTvFocus(target) {
    if (!target) {
      return;
    }
    if (currentFocusEl && currentFocusEl.classList) {
      currentFocusEl.classList.remove("tv-focus");
    }
    currentFocusEl = target;
    if (target.classList) {
      target.classList.add("tv-focus");
    }
    try {
      target.focus();
    } catch (e) {}
    scrollToElementSmooth(target);
  }

  function moveTvFocus(direction) {
    var active = document.activeElement;
    if (!isPlayerOverlayOpen() && active && active.id === "q") {
      if (direction === "right") {
        var goBtn = el("go");
        if (goBtn) {
          setTvFocus(goBtn);
          return;
        }
      } else if (direction === "down") {
        var firstKey = document.querySelector("#kb button.k");
        if (firstKey) {
          setTvFocus(firstKey);
          return;
        }
      }
    }

    var list = getFocusableList();
    if (!list.length) {
      return;
    }
    var idx = -1;
    for (var i = 0; i < list.length; i++) {
      if (list[i] === active || list[i] === currentFocusEl) {
        idx = i;
        break;
      }
    }
    if (idx === -1) {
      setTvFocus(list[0]);
      return;
    }
    if (direction === "left") {
      setTvFocus(list[Math.max(0, idx - 1)]);
      return;
    }
    if (direction === "right") {
      setTvFocus(list[Math.min(list.length - 1, idx + 1)]);
      return;
    }

    var curRect = list[idx].getBoundingClientRect();
    var curCx = curRect.left + curRect.width / 2;
    var curCy = curRect.top + curRect.height / 2;
    var best = null;
    var bestScore = Infinity;

    for (var j = 0; j < list.length; j++) {
      if (j === idx) {
        continue;
      }
      var r = list[j].getBoundingClientRect();
      var cx = r.left + r.width / 2;
      var cy = r.top + r.height / 2;
      var dy = cy - curCy;
      if (direction === "down" && dy > 10) {
        var scoreDown = dy * 10 + Math.abs(cx - curCx);
        if (scoreDown < bestScore) {
          bestScore = scoreDown;
          best = list[j];
        }
      } else if (direction === "up" && dy < -10) {
        var scoreUp = Math.abs(dy) * 10 + Math.abs(cx - curCx);
        if (scoreUp < bestScore) {
          bestScore = scoreUp;
          best = list[j];
        }
      }
    }

    if (best) {
      setTvFocus(best);
    } else if (!isPlayerOverlayOpen()) {
      if (direction === "down") {
        window.scrollBy(0, 220);
      } else if (direction === "up") {
        window.scrollBy(0, -220);
      }
    }
  }

  function registerTizenKeys() {
    if (window.tizen && tizen.tvinputdevice) {
      var keys = ["ColorF0Red", "ColorF1Green", "ColorF2Yellow", "ColorF3Blue", "MediaPlay", "MediaPause", "MediaStop", "Return"];
      for (var i = 0; i < keys.length; i++) {
        try {
          tizen.tvinputdevice.registerKey(keys[i]);
        } catch (e) {}
      }
    }
  }

  function bindEvents() {
    var goBtn = el("go");
    if (goBtn) {
      goBtn.addEventListener("click", startSearch);
    }
    var scanBtn = el("scan-tizen");
    if (scanBtn) {
      scanBtn.addEventListener("click", scanTizenApps);
    }
    var playerBackBtn = el("player-back");
    if (playerBackBtn) {
      playerBackBtn.addEventListener("click", closePlayerOverlay);
    }
    var playerReloadBtn = el("player-reload");
    if (playerReloadBtn) {
      playerReloadBtn.addEventListener("click", reloadPlayerOverlay);
    }
    var playerDirectBtn = el("player-direct");
    if (playerDirectBtn) {
      playerDirectBtn.addEventListener("click", openPlayerDirect);
    }
    var frame = el("player-frame");
    if (frame) {
      frame.addEventListener("load", function () {
        if (!isPlayerOverlayOpen()) {
          return;
        }
        var curSrc = "";
        try {
          curSrc = frame.src || "";
        } catch (e) {}
        if (curSrc && curSrc !== "about:blank") {
          setPlayerStatus("Страница загружена в окно просмотра. Выберите плеер (например, Vibix) или нажмите «← Назад к поиску».");
        }
      });
      frame.addEventListener("error", function () {
        if (isPlayerOverlayOpen()) {
          setPlayerStatus("Ошибка загрузки фрейма. Нажмите «Обновить» или «Открыть напрямую».");
        }
      });
    }

    var qInp = el("q");
    if (qInp) {
      qInp.addEventListener("keydown", function (e) {
        var code = e.keyCode || e.which;
        if (code === 13) {
          e.preventDefault();
          startSearch();
        } else if (code === 39) {
          var goEl = el("go");
          if (goEl) {
            e.preventDefault();
            setTvFocus(goEl);
          }
        } else if (code === 40) {
          var firstKb = document.querySelector("#kb button.k");
          if (firstKb) {
            e.preventDefault();
            setTvFocus(firstKb);
          }
        }
      });
    }
    var colSel = el("col-select");
    if (colSel) {
      colSel.addEventListener("change", function () {
        updateDeleteButtonState();
        if (hasText(colSel.value)) {
          openCollectionView(colSel.value);
        }
      });
    }
    var newColBtn = el("new-col-btn");
    if (newColBtn) {
      newColBtn.addEventListener("click", function () {
        toggleNewColBox(true);
      });
    }
    var createColBtn = el("create-col-btn");
    if (createColBtn) {
      createColBtn.addEventListener("click", createNewCollection);
    }
    var cancelColBtn = el("cancel-col-btn");
    if (cancelColBtn) {
      cancelColBtn.addEventListener("click", function () {
        toggleNewColBox(false);
      });
    }
    var delColBtn = el("del-col-btn");
    if (delColBtn) {
      delColBtn.addEventListener("click", showDeleteConfirm);
    }
    var confirmDelBtn = el("confirm-del-btn");
    if (confirmDelBtn) {
      confirmDelBtn.addEventListener("click", confirmDeleteCollection);
    }
    var cancelDelBtn = el("cancel-del-btn");
    if (cancelDelBtn) {
      cancelDelBtn.addEventListener("click", hideDeleteConfirm);
    }
    var backSearchBtn = el("back-search-btn");
    if (backSearchBtn) {
      backSearchBtn.addEventListener("click", backToSearchResults);
    }

    document.addEventListener("click", function (ev) {
      if (openPickerHost && !openPickerHost.contains(ev.target) && !(ev.target && ev.target.classList && ev.target.classList.contains("col-btn"))) {
        closePicker();
      }
    });

    document.addEventListener("keydown", function (e) {
      var code = e.keyCode || e.which;
      if (code === 37) {
        if (!isPlayerOverlayOpen() && document.activeElement && document.activeElement.tagName === "INPUT") {
          return;
        }
        e.preventDefault();
        moveTvFocus("left");
      } else if (code === 39) {
        if (!isPlayerOverlayOpen() && document.activeElement && document.activeElement.tagName === "INPUT") {
          return;
        }
        e.preventDefault();
        moveTvFocus("right");
      } else if (code === 38) {
        if (!isPlayerOverlayOpen() && document.activeElement && document.activeElement.tagName === "SELECT") {
          return;
        }
        e.preventDefault();
        moveTvFocus("up");
      } else if (code === 40) {
        if (!isPlayerOverlayOpen() && document.activeElement && document.activeElement.tagName === "SELECT") {
          return;
        }
        e.preventDefault();
        moveTvFocus("down");
      } else if (code === 10009) {
        if (isPlayerOverlayOpen()) {
          e.preventDefault();
          closePlayerOverlay();
          return;
        }
        if (openPickerHost) {
          e.preventDefault();
          closePicker();
          return;
        }
        if (activeView !== "search") {
          e.preventDefault();
          backToSearchResults();
          return;
        }
        try {
          if (window.tizen && tizen.application) {
            tizen.application.getCurrentApplication().exit();
          }
        } catch (ex) {}
      }
    });
  }

  function init() {
    registerTizenKeys();
    buildKeyboard();
    refreshCollectionSelect();
    bindEvents();
    setStatus("Введите запрос");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();