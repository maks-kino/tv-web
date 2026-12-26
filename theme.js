(function () {
  "use strict";

  var DEFAULT_HEX = "#10b981";
  var CLOUD_SYNC_COOLDOWN_MS = 10000;
  var currentHex = DEFAULT_HEX;
  var draftHex = DEFAULT_HEX;
  var pickerBackdrop = null;
  var wheelCanvas = null;
  var wheelCtx = null;
  var wheelDrawn = false;
  var isSaving = false;
  var lastCloudSyncAt = 0;
  var cloudSyncInFlight = null;

  var EYEDROPPER_CURSOR =
    "url(\"data:image/svg+xml;utf8," +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m2 22 1-1h3l9-9"/><path d="M3 21v-3l9-9"/><path d="m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z"/></svg>'
    ) +
    '") 2 26, crosshair';

  function normalizeHex(val) {
    if (!val) return DEFAULT_HEX;
    var s = String(val).trim();
    if (s.charAt(0) !== "#") s = "#" + s;
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
    return DEFAULT_HEX;
  }

  function hexToRgb(hex) {
    var clean = normalizeHex(hex).slice(1);
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16)
    };
  }

  function rgbToHex(r, g, b) {
    function clamp(n) { return Math.max(0, Math.min(255, Math.round(n))); }
    return "#" + [clamp(r), clamp(g), clamp(b)].map(function (v) {
      return v.toString(16).padStart(2, "0");
    }).join("");
  }

  function mixRgb(a, b, t) {
    return {
      r: a.r + (b.r - a.r) * t,
      g: a.g + (b.g - a.g) * t,
      b: a.b + (b.b - a.b) * t
    };
  }

  function rgbaStr(rgb, alpha) {
    return "rgba(" + Math.round(rgb.r) + ", " + Math.round(rgb.g) + ", " + Math.round(rgb.b) + ", " + alpha + ")";
  }

  function hslToRgb(h, s, l) {
    var c = (1 - Math.abs(2 * l - 1)) * s;
    var x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    var m = l - c / 2;
    var r1 = 0, g1 = 0, b1 = 0;

    if (h >= 0 && h < 60) { r1 = c; g1 = x; }
    else if (h >= 60 && h < 120) { r1 = x; g1 = c; }
    else if (h >= 120 && h < 180) { g1 = c; b1 = x; }
    else if (h >= 180 && h < 240) { g1 = x; b1 = c; }
    else if (h >= 240 && h < 300) { r1 = x; b1 = c; }
    else { r1 = c; b1 = x; }

    return {
      r: (r1 + m) * 255,
      g: (g1 + m) * 255,
      b: (b1 + m) * 255
    };
  }

  function drawColorWheel() {
    if (!wheelCanvas || !wheelCtx) return;
    var size = wheelCanvas.width;
    var cx = size / 2;
    var cy = size / 2;
    var outerR = size * 0.47;
    var innerR = size * 0.14;
    var sectors = 48;
    var rings = 10;

    wheelCtx.clearRect(0, 0, size, size);

    for (var r = 0; r < rings; r++) {
      var r0 = innerR + ((outerR - innerR) * r) / rings;
      var r1 = innerR + ((outerR - innerR) * (r + 1)) / rings;
      var t = r / (rings - 1);

      for (var s = 0; s < sectors; s++) {
        var a0 = (s / sectors) * Math.PI * 2 - Math.PI / 2;
        var a1 = ((s + 1) / sectors) * Math.PI * 2 - Math.PI / 2;
        var hue = (s / sectors) * 360;

        var sat = 0.92;
        var light;
        if (t < 0.55) {
          light = 0.16 + (t / 0.55) * 0.34;
        } else {
          light = 0.50 + ((t - 0.55) / 0.45) * 0.38;
        }

        var rgb = hslToRgb(hue, sat, light);

        wheelCtx.beginPath();
        wheelCtx.moveTo(cx + Math.cos(a0) * r0, cy + Math.sin(a0) * r0);
        wheelCtx.arc(cx, cy, r1, a0, a1, false);
        wheelCtx.arc(cx, cy, r0, a1, a0, true);
        wheelCtx.closePath();
        wheelCtx.fillStyle = rgbToHex(rgb.r, rgb.g, rgb.b);
        wheelCtx.fill();

        wheelCtx.strokeStyle = "rgba(255, 255, 255, 0.18)";
        wheelCtx.lineWidth = 0.7;
        wheelCtx.stroke();
      }
    }

    for (var i = 0; i < sectors; i++) {
      var ia0 = (i / sectors) * Math.PI * 2 - Math.PI / 2;
      var ia1 = ((i + 1) / sectors) * Math.PI * 2 - Math.PI / 2;
      var irgb = hslToRgb((i / sectors) * 360, 0.95, 0.56);
      wheelCtx.beginPath();
      wheelCtx.arc(cx, cy, innerR - 4, ia0, ia1, false);
      wheelCtx.strokeStyle = rgbToHex(irgb.r, irgb.g, irgb.b);
      wheelCtx.lineWidth = 7;
      wheelCtx.stroke();
    }

    wheelCtx.beginPath();
    wheelCtx.arc(cx, cy, innerR - 10, 0, Math.PI * 2);
    wheelCtx.fillStyle = "#050a07";
    wheelCtx.fill();

    wheelDrawn = true;
  }

  function applyAccentColor(hex, opts) {
    var normalized = normalizeHex(hex);
    currentHex = normalized;

    var base = hexToRgb(normalized);
    var black = { r: 5, g: 10, b: 7 };
    var white = { r: 248, g: 250, b: 252 };

    var elevated = mixRgb(black, base, 0.14);
    var surface = mixRgb(black, base, 0.24);
    var hover = mixRgb(black, base, 0.34);
    var accentStart = mixRgb(base, white, 0.12);
    var accentEnd = mixRgb(base, black, 0.58);
    var accentBright = mixRgb(base, white, 0.38);
    var textPrimary = mixRgb(base, white, 0.88);
    var textSecondary = mixRgb(base, white, 0.72);
    var muted = mixRgb(base, white, 0.46);
    var borderStrong = mixRgb(base, white, 0.35);

    var root = document.documentElement;
    root.style.setProperty("--bg-base", "#050a07");
    root.style.setProperty("--bg-elevated", rgbToHex(elevated.r, elevated.g, elevated.b));
    root.style.setProperty("--bg-surface", rgbToHex(surface.r, surface.g, surface.b));
    root.style.setProperty("--bg-hover", rgbToHex(hover.r, hover.g, hover.b));
    root.style.setProperty("--text-primary", rgbToHex(textPrimary.r, textPrimary.g, textPrimary.b));
    root.style.setProperty("--text-secondary", rgbToHex(textSecondary.r, textSecondary.g, textSecondary.b));
    root.style.setProperty("--muted", rgbToHex(muted.r, muted.g, muted.b));
    root.style.setProperty("--accent-start", rgbToHex(accentStart.r, accentStart.g, accentStart.b));
    root.style.setProperty("--accent-end", rgbToHex(accentEnd.r, accentEnd.g, accentEnd.b));
    root.style.setProperty("--accent-bright", rgbToHex(accentBright.r, accentBright.g, accentBright.b));
    root.style.setProperty("--accent-soft", rgbaStr(base, 0.18));
    root.style.setProperty("--accent-glow", rgbaStr(base, 0.48));
    root.style.setProperty("--border-subtle", rgbaStr(base, 0.28));
    root.style.setProperty("--border-hover", rgbaStr(base, 0.82));
    root.style.setProperty("--border-strong", rgbaStr(borderStrong, 0.96));
    root.style.setProperty(
      "--glow-hover",
      "0 0 20px " + rgbaStr(base, 0.45) + ", 0 0 6px " + rgbaStr(borderStrong, 0.38)
    );
    root.style.setProperty("--row-hover-shadow", rgbaStr(base, 0.36));
    root.style.setProperty("--bg-radial-1", rgbaStr(base, 0.24));
    root.style.setProperty("--bg-radial-2", rgbaStr(accentEnd, 0.30));
    root.style.setProperty("--bg-radial-3", rgbaStr(base, 0.12));

    var dot = document.getElementById("theme-color-dot");
    if (dot) dot.style.background = normalized;

    var previewDot = document.getElementById("wheel-preview-dot");
    if (previewDot) previewDot.style.background = normalized;

    var hexLabel = document.getElementById("wheel-current-hex");
    if (hexLabel) hexLabel.textContent = normalized.toUpperCase();

    if (!opts || !opts.skipPersist) {
      return persistAccentToProfile(normalized);
    }
    return Promise.resolve(true);
  }

  function persistAccentToProfile(hex) {
    var normalized = normalizeHex(hex);
    var prof = (window.TVApp && typeof window.TVApp.getProfile === "function")
      ? window.TVApp.getProfile()
      : { collections: [], viewMode: "list", lastCollectionId: "" };

    if (window.TVApp && typeof window.TVApp.saveProfile === "function") {
      window.TVApp.saveProfile({
        collections: prof.collections,
        viewMode: prof.viewMode,
        lastCollectionId: prof.lastCollectionId,
        accentColor: normalized
      });
    }

    if (window.MaxTVAuth && typeof window.MaxTVAuth.saveCloudProfile === "function") {
      return Promise.resolve(window.MaxTVAuth.saveCloudProfile({ accentColor: normalized })).then(function (ok) {
        if (ok) lastCloudSyncAt = Date.now();
        return ok;
      });
    }
    return Promise.resolve(true);
  }

  function syncAccentFromCloud(opts) {
    var force = Boolean(opts && opts.force);
    var now = Date.now();
    if (!force && cloudSyncInFlight) return cloudSyncInFlight;
    if (!force && now - lastCloudSyncAt < CLOUD_SYNC_COOLDOWN_MS) {
      return Promise.resolve(currentHex);
    }
    if (!window.MaxTVAuth || typeof window.MaxTVAuth.loadCloudProfile !== "function") {
      return Promise.resolve(null);
    }
    if (typeof window.MaxTVAuth.isCloudReady === "function" && !window.MaxTVAuth.isCloudReady()) {
      return Promise.resolve(null);
    }

    cloudSyncInFlight = Promise.resolve(window.MaxTVAuth.loadCloudProfile()).then(function (cloud) {
      lastCloudSyncAt = Date.now();
      if (!cloud || !cloud.accentColor) return null;
      var cloudHex = normalizeHex(cloud.accentColor);
      var prof = (window.TVApp && typeof window.TVApp.getProfile === "function")
        ? window.TVApp.getProfile()
        : null;
      if (prof && prof.accentColor !== cloudHex && typeof window.TVApp.saveProfile === "function") {
        window.TVApp.saveProfile({
          collections: prof.collections,
          viewMode: prof.viewMode,
          lastCollectionId: prof.lastCollectionId,
          accentColor: cloudHex
        });
      }
      currentHex = cloudHex;
      draftHex = cloudHex;
      applyAccentColor(cloudHex, { skipPersist: true });
      return cloudHex;
    }).catch(function () {
      return null;
    }).finally(function () {
      cloudSyncInFlight = null;
    });

    return cloudSyncInFlight;
  }

  function sampleWheelPixel(clientX, clientY) {
    if (!wheelCanvas || !wheelCtx) return null;
    var rect = wheelCanvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;

    var x = Math.floor(((clientX - rect.left) / rect.width) * wheelCanvas.width);
    var y = Math.floor(((clientY - rect.top) / rect.height) * wheelCanvas.height);
    if (x < 0 || y < 0 || x >= wheelCanvas.width || y >= wheelCanvas.height) return null;

    var px = wheelCtx.getImageData(x, y, 1, 1).data;
    if (!px || px[3] < 40) return null;
    if (px[0] < 14 && px[1] < 18 && px[2] < 14) return null;

    return rgbToHex(px[0], px[1], px[2]);
  }

  function ensureModal() {
    if (pickerBackdrop) return pickerBackdrop;

    var backdrop = document.createElement("div");
    backdrop.id = "ral-modal-backdrop";
    backdrop.className = "auth-modal-backdrop";
    backdrop.innerHTML =
      '<div class="auth-modal wheel-modal">' +
        '<div class="auth-modal-head">' +
          '<h3>Палитра цветов</h3>' +
          '<button type="button" id="ral-modal-close" class="info-close-btn">&times;</button>' +
        '</div>' +
        '<div class="wheel-toolbar">' +
          '<span id="wheel-preview-dot" class="theme-color-dot"></span>' +
          '<span id="wheel-current-hex" class="account-tag">#10B981</span>' +
        '</div>' +
        '<div class="wheel-mode-hint">Наведите пипетку на сектор круга и нажмите для выбора цвета</div>' +
        '<div class="wheel-canvas-wrap">' +
          '<canvas id="color-wheel-canvas" width="420" height="420"></canvas>' +
        '</div>' +
        '<div class="auth-modal-actions" style="margin-top:16px;">' +
          '<button type="button" id="ral-reset-btn" class="auth-btn">По умолчанию</button>' +
          '<button type="button" id="ral-apply-btn" class="auth-btn primary">Сохранить</button>' +
        '</div>' +
      '</div>';

    document.body.appendChild(backdrop);
    pickerBackdrop = backdrop;

    wheelCanvas = backdrop.querySelector("#color-wheel-canvas");
    wheelCtx = wheelCanvas.getContext("2d", { willReadFrequently: true });
    wheelCanvas.style.cursor = EYEDROPPER_CURSOR;
    drawColorWheel();

    wheelCanvas.addEventListener("mousemove", function (ev) {
      var picked = sampleWheelPixel(ev.clientX, ev.clientY);
      if (!picked) return;
      var hoverHex = document.getElementById("wheel-current-hex");
      var hoverDot = document.getElementById("wheel-preview-dot");
      if (hoverHex) hoverHex.textContent = picked.toUpperCase();
      if (hoverDot) hoverDot.style.background = picked;
    });

    wheelCanvas.addEventListener("mouseleave", function () {
      var hoverHex = document.getElementById("wheel-current-hex");
      var hoverDot = document.getElementById("wheel-preview-dot");
      if (hoverHex) hoverHex.textContent = draftHex.toUpperCase();
      if (hoverDot) hoverDot.style.background = draftHex;
    });

    wheelCanvas.addEventListener("click", function (ev) {
      var picked = sampleWheelPixel(ev.clientX, ev.clientY);
      if (!picked) return;
      draftHex = picked;
      applyAccentColor(draftHex, { skipPersist: true });
    });

    backdrop.querySelector("#ral-reset-btn").addEventListener("click", function () {
      draftHex = DEFAULT_HEX;
      applyAccentColor(draftHex, { skipPersist: true });
    });

    backdrop.querySelector("#ral-apply-btn").addEventListener("click", function () {
      if (isSaving) return;
      isSaving = true;
      var applyBtn = backdrop.querySelector("#ral-apply-btn");
      if (applyBtn) applyBtn.disabled = true;

      var chosen = normalizeHex(draftHex);
      applyAccentColor(chosen, { skipPersist: false }).then(function (ok) {
        isSaving = false;
        if (applyBtn) applyBtn.disabled = false;
        closeModal();
        if (window.TVApp && typeof window.TVApp.setStatus === "function") {
          if (window.MaxTVAuth && window.MaxTVAuth.isCloudReady && window.MaxTVAuth.isCloudReady()) {
            if (ok) {
              window.TVApp.setStatus("Цвет сохранён в облако: " + chosen.toUpperCase(), "ok", 2500);
            } else {
              window.TVApp.setStatus("Не удалось отправить цвет в Firestore — проверьте вход/правила", "error", 3500);
            }
          } else {
            window.TVApp.setStatus("Цвет сохранён локально (войдите в аккаунт для облака): " + chosen.toUpperCase(), "ok", 3000);
          }
        }
      });
    });

    backdrop.querySelector("#ral-modal-close").addEventListener("click", function () {
      applyAccentColor(currentHex, { skipPersist: true });
      closeModal();
    });

    backdrop.addEventListener("click", function (ev) {
      if (ev.target === backdrop) {
        applyAccentColor(currentHex, { skipPersist: true });
        closeModal();
      }
    });

    return backdrop;
  }

  function openModal() {
    var modal = ensureModal();
    if (!wheelDrawn) drawColorWheel();
    draftHex = currentHex;
    applyAccentColor(draftHex, { skipPersist: true });
    modal.classList.add("open");
  }

  function closeModal() {
    if (pickerBackdrop) pickerBackdrop.classList.remove("open");
  }

  function mountColorButton() {
    if (document.getElementById("theme-color-btn")) return;
    var authBar = document.querySelector(".auth-bar");
    if (!authBar) return;

    var btn = document.createElement("button");
    btn.type = "button";
    btn.id = "theme-color-btn";
    btn.className = "auth-btn theme-color-btn";
    btn.innerHTML = '<span id="theme-color-dot" class="theme-color-dot"></span><span>Цвет</span>';
    btn.addEventListener("click", openModal);

    authBar.insertBefore(btn, authBar.firstChild);
    var dot = document.getElementById("theme-color-dot");
    if (dot) dot.style.background = currentHex;
  }

  document.addEventListener("DOMContentLoaded", function () {
    mountColorButton();

    if (window.TVApp && typeof window.TVApp.getProfile === "function") {
      var prof = window.TVApp.getProfile();
      currentHex = normalizeHex(prof.accentColor || DEFAULT_HEX);
      draftHex = currentHex;
      applyAccentColor(currentHex, { skipPersist: true });
    } else {
      applyAccentColor(DEFAULT_HEX, { skipPersist: true });
    }

    if (window.TVApp && typeof window.TVApp.onProfileChange === "function") {
      window.TVApp.onProfileChange(function (prof) {
        mountColorButton();
        currentHex = normalizeHex((prof && prof.accentColor) || DEFAULT_HEX);
        draftHex = currentHex;
        applyAccentColor(currentHex, { skipPersist: true });
      });
    }

    function handleAuthState(state) {
      var user = state && Object.prototype.hasOwnProperty.call(state, "user") ? state.user : state;
      if (user) {
        syncAccentFromCloud({ force: true });
      }
    }

    if (window.MaxTVAuth && typeof window.MaxTVAuth.onAuthChange === "function") {
      window.MaxTVAuth.onAuthChange(handleAuthState);
    } else if (window.TVApp && typeof window.TVApp.onAuthChange === "function") {
      window.TVApp.onAuthChange(handleAuthState);
    }

    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) {
        syncAccentFromCloud();
      }
    });

    window.addEventListener("focus", function () {
      syncAccentFromCloud();
    });

    window.addEventListener("storage", function (ev) {
      if (!ev || !ev.key || ev.key.indexOf("maxtv_") !== 0 || ev.key.indexOf("_profile_") === -1) return;
      if (!ev.newValue) return;
      try {
        var parsed = JSON.parse(ev.newValue);
        if (parsed && parsed.accentColor) {
          var nextHex = normalizeHex(parsed.accentColor);
          if (nextHex !== currentHex) {
            currentHex = nextHex;
            draftHex = nextHex;
            applyAccentColor(nextHex, { skipPersist: true });
          }
        }
      } catch (e) {}
    });

    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") {
        applyAccentColor(currentHex, { skipPersist: true });
        closeModal();
      }
    });
  });

  window.TVTheme = {
    applyAccentColor: applyAccentColor,
    syncFromCloud: syncAccentFromCloud,
    openModal: openModal,
    closeModal: closeModal
  };
})();