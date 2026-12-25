(function () {
  "use strict";

  var cfg = window.TV_CONFIG || {};
  var endpoints = cfg.endpoints || {};
  var watchUrls = cfg.watchUrls || {};
  var apiKeys = Array.isArray(cfg.apiKeys) && cfg.apiKeys.length ? cfg.apiKeys : [];
  var keyIdx = 0;

  var MONTHS_RU = [
    "JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE",
    "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"
  ];

  var lastRows = [];
  var lastTotal = 0;
  var lastQuery = "";
  var feedMode = "search";
  var activeView = "search";
  var viewMode = "list";
  var currentPage = 1;
  var totalPages = 1;
  var isLoading = false;
  var premieresOffset = 0;
  var popularPage = 1;
  var pickerEl = null;
  var fallbackRows = [];
  var dragFromIdx = -1;

  function el(id) { return document.getElementById(id); }
  function hasText(v) { return v !== undefined && v !== null && String(v).trim() !== ""; }
  function isMobile() { return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "") || window.innerWidth <= 680; }
  function effMode() { return isMobile() ? "cards" : viewMode; }

  function setCollectionScrollLock(locked) {
    var shouldLock = Boolean(locked || pickerEl);
    document.body.classList.toggle("col-lock", shouldLock);
    document.documentElement.classList.toggle("col-lock", shouldLock);
  }

  function closeColDropdown() {
    var list = el("col-list");
    var trigger = el("col-trigger");
    if (list) list.classList.remove("open");
    if (trigger) trigger.setAttribute("aria-expanded", "false");
    setCollectionScrollLock(false);
  }

  function toggleColDropdown() {
    var list = el("col-list");
    var trigger = el("col-trigger");
    if (!list) return;
    syncCollectionsUi();
    var isOpen = list.classList.toggle("open");
    if (trigger) trigger.setAttribute("aria-expanded", isOpen ? "true" : "false");
    setCollectionScrollLock(isOpen);
  }

  function apiGet(url, ok, fail, attempt) {
    var tryNum = attempt || 0;
    var key = apiKeys[keyIdx % apiKeys.length] || "";
    var xhr = new XMLHttpRequest();
    xhr.open("GET", url, true);
    xhr.setRequestHeader("X-API-KEY", key);
    xhr.timeout = 14000;
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      if (xhr.status >= 200 && xhr.status < 300) {
        try { ok(JSON.parse(xhr.responseText)); } catch (e) { fail(e); }
        return;
      }
      if ((xhr.status === 401 || xhr.status === 402 || xhr.status === 429) && tryNum + 1 < apiKeys.length) {
        keyIdx = (keyIdx + 1) % apiKeys.length;
        apiGet(url, ok, fail, tryNum + 1);
        return;
      }
      fail(new Error("HTTP " + xhr.status));
    };
    xhr.ontimeout = function () { fail(new Error("timeout")); };
    xhr.onerror = function () { fail(new Error("network")); };
    xhr.send();
  }

  function loadCatalogFallback() {
    var xhr = new XMLHttpRequest();
    xhr.open("GET", "catalog.json", true);
    xhr.onreadystatechange = function () {
      if (xhr.readyState === 4 && xhr.status >= 200 && xhr.status < 300) {
        try {
          var d = JSON.parse(xhr.responseText);
          if (d && Array.isArray(d.fallbackMovies)) fallbackRows = d.fallbackMovies;
        } catch (e) {}
      }
    };
    xhr.send();
  }

  function mapRecord(f) {
    f = f || {};
    var title = hasText(f.nameRu) ? f.nameRu.trim() : (hasText(f.nameEn) ? f.nameEn.trim() : (f.title || ""));
    if (!title) return null;
    var id = String(f.filmId || f.kinopoiskId || "").trim();
    var poster = f.posterUrlPreview || f.posterUrl || f.poster || "";
    var isSer = /series/i.test(String(f.type || "")) || Boolean(f.isSeries);
    var cat = /мульт|anim/i.test(String(f.type || "")) ? "Мультфильм" : (isSer ? "Сериал" : "Фильм");
    var rating = String(f.ratingKinopoisk || f.rating || "").trim();
    var year = String(f.year || "").trim() || "—";
    var base = isSer
      ? (watchUrls.seriesCx || "https://www.kinopoisk.cx/series/")
      : (watchUrls.filmCx || "https://www.kinopoisk.cx/film/");
    var url = id
      ? (base + id + "/")
      : ((watchUrls.queryCx || "https://www.kinopoisk.cx/index.php?kp_query=") + encodeURIComponent(title));
    return {
      filmId: id,
      title: title,
      subtitle: f.nameOriginal || f.subtitle || "",
      year: year,
      category: cat,
      rating: rating,
      duration: f.duration || "",
      genres: Array.isArray(f.genres) ? f.genres.map(function (g) { return g.genre; }).join(", ") : (f.genres || ""),
      countries: Array.isArray(f.countries) ? f.countries.map(function (c) { return c.country; }).join(", ") : (f.countries || ""),
      description: f.description || "",
      slogan: f.slogan || "",
      poster: poster,
      isSeries: isSer,
      url: url
    };
  }

  function getCollections() { return (window.TVApp.getProfile().collections || []); }
  function findCol(id) { return getCollections().find(function (c) { return c.id === id; }) || null; }

  function syncCollectionsUi() {
    var p = window.TVApp.getProfile();
    var cols = p.collections || [];
    var col = activeView !== "search" ? findCol(activeView) : null;
    if (!col) activeView = "search";
    if (el("col-trigger-label")) {
      el("col-trigger-label").textContent = col
        ? (col.name + " (" + (col.items || []).length + ")")
        : "Выберите коллекцию";
    }
    if (el("del-col-btn")) el("del-col-btn").disabled = !col;
    var list = el("col-list");
    if (!list) return;
    list.innerHTML = "";
    if (!cols.length) {
      list.innerHTML = '<div class="col-option">—</div>';
      return;
    }
    cols.forEach(function (c) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "col-option" + (col && col.id === c.id ? " active" : "");
      b.textContent = c.name + " (" + (c.items || []).length + ")";
      b.addEventListener("click", function () { closeColDropdown(); openCollection(c.id); });
      list.appendChild(b);
    });
  }

  function openCollection(id) {
    var p = window.TVApp.getProfile();
    var col = findCol(id);
    if (!col) return;
    activeView = col.id;
    window.TVApp.saveProfile({ collections: p.collections, viewMode: viewMode, lastCollectionId: col.id });
    syncCollectionsUi();
    renderRows(col.items || [], true, (col.items || []).length);
  }

  function closePicker() {
    if (pickerEl && pickerEl.parentNode) pickerEl.parentNode.removeChild(pickerEl);
    pickerEl = null;
    var list = el("col-list");
    setCollectionScrollLock(Boolean(list && list.classList.contains("open")));
  }

  function openPicker(btn, item) {
    closePicker();
    var p = window.TVApp.getProfile();
    var cols = p.collections.slice();
    if (!cols.length) {
      cols.push({ id: "col_" + Date.now(), name: "Посмотрю позже", items: [] });
      window.TVApp.saveProfile({ collections: cols, viewMode: viewMode, lastCollectionId: p.lastCollectionId });
      syncCollectionsUi();
    }
    var menu = document.createElement("div");
    menu.className = "picker-menu";
    cols.forEach(function (c) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "picker-item";
      b.textContent = "+ " + c.name;
      b.addEventListener("click", function (ev) {
        ev.stopPropagation();
        closePicker();
        c.items = c.items || [];
        if (!c.items.some(function (x) { return x.title === item.title && x.year === item.year; })) c.items.push(item);
        window.TVApp.saveProfile({ collections: cols, viewMode: viewMode, lastCollectionId: p.lastCollectionId });
        syncCollectionsUi();
        renderRows(lastRows, false, lastTotal);
        window.TVApp.setStatus("Добавлено в «" + c.name + "».", "ok", 2200);
      });
      menu.appendChild(b);
    });
    document.body.appendChild(menu);
    pickerEl = menu;
    setCollectionScrollLock(true);
    var r = btn.getBoundingClientRect();
    menu.style.left = Math.max(12, Math.min(window.innerWidth - 245, r.left)) + "px";
    menu.style.top = Math.max(12, r.bottom + 6) + "px";
  }

  function moveInCol(fromIdx, toIdx) {
    var p = window.TVApp.getProfile();
    var cols = p.collections.slice();
    var col = cols.find(function (c) { return c.id === activeView; });
    if (!col || !Array.isArray(col.items) || fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= col.items.length || toIdx >= col.items.length) return;
    var moved = col.items.splice(fromIdx, 1)[0];
    col.items.splice(toIdx, 0, moved);
    window.TVApp.saveProfile({ collections: cols, viewMode: viewMode, lastCollectionId: col.id });
    renderRows(col.items, true, col.items.length);
  }

  function attachTouchHoldReorder(node, idx, container) {
    var holdTimer = null;
    var startX = 0;
    var startY = 0;
    var activeDrag = false;
    var targetIdx = -1;
    var suppressClick = false;

    function clearDragUi() {
      if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
      activeDrag = false;
      targetIdx = -1;
      node.classList.remove("dragging");
      if (container) {
        container.querySelectorAll(".touch-drag-over").forEach(function (n) {
          n.classList.remove("touch-drag-over");
        });
      }
      setCollectionScrollLock(false);
    }

    function findTargetIndex(clientX, clientY) {
      if (!container) return -1;
      var items = Array.prototype.slice.call(container.querySelectorAll("[data-col-idx]"));
      for (var i = 0; i < items.length; i++) {
        var rect = items[i].getBoundingClientRect();
        if (clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom) {
          return Number(items[i].getAttribute("data-col-idx"));
        }
      }
      return -1;
    }

    node.addEventListener("click", function (ev) {
      if (suppressClick) {
        ev.preventDefault();
        ev.stopPropagation();
        suppressClick = false;
      }
    }, true);

    node.addEventListener("touchstart", function (ev) {
      if (!ev.touches || ev.touches.length !== 1) return;
      if (ev.target && ev.target.closest("a, button")) return;
      var t = ev.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      activeDrag = false;
      targetIdx = -1;

      holdTimer = setTimeout(function () {
        activeDrag = true;
        suppressClick = true;
        node.classList.add("dragging");
        setCollectionScrollLock(true);
      }, 350);
    }, { passive: true });

    node.addEventListener("touchmove", function (ev) {
      if (!ev.touches || ev.touches.length !== 1) return;
      var t = ev.touches[0];
      if (!activeDrag) {
        if (Math.abs(t.clientX - startX) > 10 || Math.abs(t.clientY - startY) > 10) {
          if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
        }
        return;
      }
      ev.preventDefault();
      var nextIdx = findTargetIndex(t.clientX, t.clientY);
      if (container) {
        container.querySelectorAll(".touch-drag-over").forEach(function (n) {
          n.classList.remove("touch-drag-over");
        });
      }
      if (nextIdx !== -1 && nextIdx !== idx) {
        targetIdx = nextIdx;
        var candidate = container ? container.querySelector('[data-col-idx="' + nextIdx + '"]') : null;
        if (candidate) candidate.classList.add("touch-drag-over");
      } else {
        targetIdx = -1;
      }
    }, { passive: false });

    node.addEventListener("touchend", function () {
      var from = idx;
      var to = targetIdx;
      var wasDragging = activeDrag;
      clearDragUi();
      if (wasDragging && to !== -1 && to !== from) {
        moveInCol(from, to);
      } else {
        setTimeout(function () { suppressClick = false; }, 0);
      }
    });

    node.addEventListener("touchcancel", function () {
      clearDragUi();
      suppressClick = false;
    });
  }

  function attachDragHandlers(node, idx, container) {
    node.draggable = true;
    node.classList.add("draggable-item");
    node.setAttribute("data-col-idx", String(idx));

    node.addEventListener("dragstart", function (ev) {
      dragFromIdx = idx;
      node.classList.add("dragging");
      if (ev.dataTransfer) {
        ev.dataTransfer.effectAllowed = "move";
        ev.dataTransfer.setData("text/plain", String(idx));
      }
    });
    node.addEventListener("dragover", function (ev) {
      ev.preventDefault();
      if (dragFromIdx !== -1 && dragFromIdx !== idx) node.classList.add("drag-over");
    });
    node.addEventListener("dragleave", function () { node.classList.remove("drag-over"); });
    node.addEventListener("drop", function (ev) {
      ev.preventDefault();
      node.classList.remove("drag-over");
      var from = dragFromIdx;
      dragFromIdx = -1;
      if (from !== -1 && from !== idx) moveInCol(from, idx);
    });
    node.addEventListener("dragend", function () {
      dragFromIdx = -1;
      document.querySelectorAll(".dragging, .drag-over").forEach(function (n) {
        n.classList.remove("dragging", "drag-over");
      });
    });

    attachTouchHoldReorder(node, idx, container);
  }

  function removeFromCol(idx) {
    var p = window.TVApp.getProfile();
    var cols = p.collections.slice();
    var col = cols.find(function (c) { return c.id === activeView; });
    if (!col || !Array.isArray(col.items)) return;
    col.items.splice(idx, 1);
    window.TVApp.saveProfile({ collections: cols, viewMode: viewMode, lastCollectionId: col.id });
    syncCollectionsUi();
    renderRows(col.items, true, col.items.length);
  }

  function openInfo(item) {
    el("info-modal-title").textContent = item.title;
    el("info-modal-sub").textContent = item.subtitle || "";
    var poster = el("info-modal-poster");
    poster.src = item.poster || "";
    poster.style.display = item.poster ? "block" : "none";
    el("info-modal-tags").innerHTML = [item.year, item.category, item.rating ? "★ " + item.rating : "", item.genres]
      .filter(hasText)
      .map(function (t) { return '<span class="info-tag">' + t + "</span>"; })
      .join("");
    el("info-modal-slogan").textContent = item.slogan ? "«" + item.slogan + "»" : "";
    el("info-modal-desc").textContent = item.description || "Описание отсутствует.";
    el("info-modal-backdrop").classList.add("open");
    setCollectionScrollLock(true);
  }

  function renderRows(rows, isCol, total) {
    closePicker();
    var out = el("out");
    if (!out) return;
    out.innerHTML = "";
    var mode = effMode();
    el("view-list-btn").classList.toggle("active", mode === "list");
    el("view-cards-btn").classList.toggle("active", mode === "cards");
    el("results-toolbar").classList.toggle("visible", rows.length > 0);
    el("results-count").textContent = rows.length ? ("Результатов: " + (total || rows.length)) : "";
    if (!rows.length) return;

    var container = document.createElement("div");
    container.className = mode === "cards" ? "kp-cards-grid" : "mobile-list-wrap";
    var tbody = null;
    var useTable = !isMobile() && mode === "list";

    if (useTable) {
      container.className = "";
      var table = document.createElement("table");
      table.className = "kp-table";
      table.innerHTML = "<thead><tr><th>Постер</th><th style='text-align:left'>Название</th><th>Год</th><th>Категория</th><th>Рейтинг</th><th>Действия</th></tr></thead>";
      tbody = document.createElement("tbody");
      table.appendChild(tbody);
      container.appendChild(table);
    }

    rows.forEach(function (item, idx) {
      var numText = (idx + 1) + ".";
      var watch = document.createElement("a");
      watch.className = "watch-btn";
      watch.href = item.url;
      watch.target = "_blank";
      watch.rel = "noopener noreferrer";
      watch.textContent = "Смотреть";

      var infoBtn = document.createElement("button");
      infoBtn.type = "button";
      infoBtn.className = "info-btn";
      infoBtn.textContent = "i";
      infoBtn.addEventListener("click", function () { openInfo(item); });

      var act = document.createElement("div");
      act.className = "kp-card-actions";
      act.appendChild(watch);

      if (!isCol) {
        var addBtn = document.createElement("button");
        addBtn.type = "button";
        addBtn.className = "col-btn";
        addBtn.textContent = "+ В коллекцию";
        addBtn.addEventListener("click", function (ev) { ev.stopPropagation(); openPicker(addBtn, item); });
        act.appendChild(addBtn);
      } else {
        var mainRow = document.createElement("div");
        mainRow.className = "card-main-row";
        var rm = document.createElement("button");
        rm.type = "button";
        rm.className = "rm-btn";
        rm.textContent = "Убрать";
        rm.addEventListener("click", function () { removeFromCol(idx); });
        mainRow.appendChild(watch);
        mainRow.appendChild(rm);

        var moves = document.createElement("div");
        moves.className = "reorder-bar";
        var dirs = mode === "cards"
          ? [["←", idx - 1], ["↑", idx - 4], ["↓", idx + 4], ["→", idx + 1]]
          : [["↑", idx - 1], ["↓", idx + 1]];
        dirs.forEach(function (pair) {
          var mb = document.createElement("button");
          mb.type = "button";
          mb.className = "move-btn";
          mb.textContent = pair[0];
          mb.disabled = pair[1] < 0 || pair[1] >= rows.length;
          mb.addEventListener("click", function () { moveInCol(idx, pair[1]); });
          moves.appendChild(mb);
        });
        act.innerHTML = "";
        act.appendChild(mainRow);
        act.appendChild(moves);
      }

      if (mode === "cards") {
        var card = document.createElement("div");
        card.className = "kp-card";
        card.innerHTML =
          '<div class="kp-card-top"><div class="kp-card-top-left"><span class="index-num">' + numText + '</span></div><span class="cat-badge">' + item.category + '</span></div>' +
          '<div class="kp-card-title">' + item.title + '</div>' +
          '<div class="kp-card-poster-wrap">' + (item.poster ? '<img class="kp-card-poster" src="' + item.poster + '" alt="">' : '<div class="kp-card-poster-empty">—</div>') + '</div>' +
          '<div style="color:#94a3b8;font-size:14px;">' + item.year + (item.rating ? " • ★ " + item.rating : "") + "</div>";
        card.querySelector(".kp-card-top-left").appendChild(infoBtn);
        card.appendChild(act);
        if (isCol) attachDragHandlers(card, idx, container);
        container.appendChild(card);
      } else if (!useTable) {
        var rowItem = document.createElement("div");
        rowItem.className = "mobile-list-item";
        var posterBox = document.createElement("div");
        posterBox.className = "mobile-poster-box";
        posterBox.innerHTML =
          '<span class="mobile-poster-num">' + numText + "</span>" +
          (item.poster
            ? '<img class="mobile-poster-img" src="' + item.poster + '" alt="">'
            : '<div class="mobile-poster-empty">—</div>');

        var content = document.createElement("div");
        content.className = "mobile-item-content";
        var topRow = document.createElement("div");
        topRow.style.display = "flex";
        topRow.style.alignItems = "flex-start";
        topRow.style.justifyContent = "space-between";
        topRow.style.gap = "8px";
        topRow.innerHTML =
          '<div><div class="mobile-item-title">' + item.title + '</div><div class="mobile-item-meta">' + item.year + (item.rating ? " • ★ " + item.rating : "") + " • " + item.category + "</div></div>";
        topRow.appendChild(infoBtn);
        content.appendChild(topRow);
        content.appendChild(act);

        rowItem.appendChild(posterBox);
        rowItem.appendChild(content);
        if (isCol) attachDragHandlers(rowItem, idx, container);
        container.appendChild(rowItem);
      } else {
        var tr = document.createElement("tr");
        tr.innerHTML =
          '<td><div class="poster-cell-wrap"><div class="index-stack"><span class="index-num">' + numText + '</span></div>' + (item.poster ? '<img class="poster-img" src="' + item.poster + '" alt="">' : '<div class="poster-empty">—</div>') + '</div></td>' +
          '<td class="title-cell">' + item.title + '</td>' +
          '<td style="text-align:center">' + item.year + '</td>' +
          '<td style="text-align:center"><span class="cat-badge">' + item.category + '</span></td>' +
          '<td style="text-align:center">' + (item.rating ? "★ " + item.rating : "—") + '</td>' +
          '<td></td>';
        tr.firstChild.firstChild.firstChild.appendChild(infoBtn);
        tr.lastChild.appendChild(act);
        if (isCol) attachDragHandlers(tr, idx, tbody);
        tbody.appendChild(tr);
      }
    });
    out.appendChild(container);
  }

  function fetchFeed(page, append) {
    if (isLoading) return;
    isLoading = true;
    window.TVApp.setStatus("Загрузка...", "", 0);
    var url = "";
    if (feedMode === "premieres") {
      var d = new Date();
      d.setMonth(d.getMonth() - premieresOffset);
      url = endpoints.premieres + "?year=" + d.getFullYear() + "&month=" + MONTHS_RU[d.getMonth()];
    } else if (feedMode === "popular") {
      url = endpoints.collections + "?type=TOP_POPULAR_ALL&page=" + (popularPage + page - 1);
    } else {
      url = endpoints.search + "?keyword=" + encodeURIComponent(lastQuery) + "&page=" + page;
    }
    apiGet(url, function (data) {
      isLoading = false;
      window.TVApp.setStatus("", "", 0);
      var mapped = ((data && (data.items || data.films)) || []).map(mapRecord).filter(Boolean);
      currentPage = page;
      totalPages = feedMode === "premieres" ? 1 : (data.pagesCount || data.totalPages || 1);
      lastTotal = data.searchFilmsCountResult || data.total || mapped.length;
      activeView = "search";
      lastRows = append ? lastRows.concat(mapped) : mapped;
      renderRows(lastRows, false, lastTotal);
    }, function (err) {
      isLoading = false;
      var base = fallbackRows.map(mapRecord).filter(Boolean);
      if (base.length) {
        lastRows = base;
        renderRows(lastRows, false, base.length);
      }
      window.TVApp.setStatus("API недоступен (" + err.message + "), показан локальный каталог.", "error", 4500);
    }, 0);
  }

  document.addEventListener("DOMContentLoaded", function () {
    loadCatalogFallback();
    window.TVApp.onProfileChange(function (p) {
      viewMode = p.viewMode || "list";
      syncCollectionsUi();
      if (activeView !== "search") {
        var col = findCol(activeView);
        if (col) renderRows(col.items || [], true, (col.items || []).length);
      }
    });
    el("go").addEventListener("click", function () {
      var q = (el("q").value || "").trim();
      if (!q) { window.TVApp.setStatus("Введите запрос.", "error", 2500); return; }
      feedMode = "search";
      lastQuery = q;
      fetchFeed(1, false);
    });
    el("q").addEventListener("input", function () { el("clear-q").classList.toggle("visible", Boolean(el("q").value)); });
    el("clear-q").addEventListener("click", function () { el("q").value = ""; el("clear-q").classList.remove("visible"); });
    el("new-releases-btn").addEventListener("click", function () { feedMode = "premieres"; premieresOffset = (premieresOffset + 1) % 3; fetchFeed(1, false); });
    el("popular-btn").addEventListener("click", function () { feedMode = "popular"; popularPage = (popularPage % 5) + 1; fetchFeed(1, false); });
    el("view-list-btn").addEventListener("click", function () {
      viewMode = "list";
      renderRows(activeView === "search" ? lastRows : (findCol(activeView).items || []), activeView !== "search", lastTotal);
    });
    el("view-cards-btn").addEventListener("click", function () {
      viewMode = "cards";
      renderRows(activeView === "search" ? lastRows : (findCol(activeView).items || []), activeView !== "search", lastTotal);
    });
    el("col-trigger").addEventListener("click", function (ev) { ev.stopPropagation(); toggleColDropdown(); });
    el("new-col-btn").addEventListener("click", function () { el("new-col-wrap").classList.toggle("open"); });
    el("create-col-confirm").addEventListener("click", function () {
      var name = (el("new-col-name").value || "").trim();
      if (!name) return;
      var p = window.TVApp.getProfile();
      var cols = p.collections.slice();
      var id = "col_" + Date.now();
      cols.push({ id: id, name: name, items: [] });
      el("new-col-name").value = "";
      el("new-col-wrap").classList.remove("open");
      window.TVApp.saveProfile({ collections: cols, viewMode: viewMode, lastCollectionId: id });
      openCollection(id);
    });
    el("del-col-btn").addEventListener("click", function () {
      var p = window.TVApp.getProfile();
      var cols = p.collections.filter(function (c) { return c.id !== activeView; });
      activeView = "search";
      window.TVApp.saveProfile({ collections: cols, viewMode: viewMode, lastCollectionId: "" });
      syncCollectionsUi();
      renderRows(lastRows, false, lastTotal);
    });
    el("back-search-btn").addEventListener("click", function () { activeView = "search"; syncCollectionsUi(); renderRows(lastRows, false, lastTotal); });
    el("info-modal-close").addEventListener("click", function () { el("info-modal-backdrop").classList.remove("open"); closeColDropdown(); });

    window.addEventListener("wheel", function (ev) {
      var list = el("col-list");
      var isListOpen = Boolean(list && list.classList.contains("open"));
      if (!isListOpen && !pickerEl) return;
      if (isListOpen && list.contains(ev.target)) return;
      ev.preventDefault();
    }, { passive: false });

    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") { el("info-modal-backdrop").classList.remove("open"); closeColDropdown(); closePicker(); }
    });
    document.addEventListener("click", function (ev) {
      if (!el("col-dropdown").contains(ev.target)) closeColDropdown();
      if (pickerEl && !pickerEl.contains(ev.target) && !ev.target.classList.contains("col-btn")) closePicker();
    });
  });
})();