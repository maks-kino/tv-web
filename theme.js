(function () {
  "use strict";

  var DEFAULT_HEX = "#10b981";
  var RAL_CLASSIC = [
    { code: "RAL 1003", name: "Сигнальный жёлтый", hex: "#f7ba0b" },
    { code: "RAL 1028", name: "Дынно-жёлтый", hex: "#ff9b00" },
    { code: "RAL 2004", name: "Чистый оранжевый", hex: "#e25303" },
    { code: "RAL 3000", name: "Огненно-красный", hex: "#a72920" },
    { code: "RAL 3020", name: "Транспортный красный", hex: "#c1121f" },
    { code: "RAL 4005", name: "Сине-сиреневый", hex: "#76689a" },
    { code: "RAL 5002", name: "Ультрамариновый", hex: "#1d3f72" },
    { code: "RAL 5012", name: "Голубой", hex: "#3b83bd" },
    { code: "RAL 5015", name: "Небесно-синий", hex: "#2271b3" },
    { code: "RAL 6001", name: "Изумрудно-зелёный", hex: "#366735" },
    { code: "RAL 6018", name: "Жёлто-зелёный", hex: "#61993b" },
    { code: "RAL 6024", name: "Транспортный зелёный", hex: "#2d7f5e" },
    { code: "RAL 6032", name: "Сигнальный зелёный", hex: "#237f52" },
    { code: "RAL 7016", name: "Антрацитово-серый", hex: "#383e42" },
    { code: "RAL 7035", name: "Светло-серый", hex: "#c5c7c4" },
    { code: "RAL 8017", name: "Шоколадно-коричневый", hex: "#442f29" },
    { code: "RAL 9005", name: "Глубокий чёрный", hex: "#0e0e10" },
    { code: "RAL 9010", name: "Чистый белый", hex: "#f1efe7" }
  ];

  var currentHex = DEFAULT_HEX;
  var pickerBackdrop = null;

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

  function applyAccentColor(hex, opts) {
    var normalized = normalizeHex(hex);
    currentHex = normalized;

    var base = hexToRgb(normalized);
    var black = { r: 5, g: 10, b: 7 };
    var white = { r: 236, g: 253, b: 245 };

    var elevated = mixRgb(black, base, 0.14);
    var surface = mixRgb(black, base, 0.24);
    var hover = mixRgb(black, base, 0.34);
    var accentStart = mixRgb(base, white, 0.14);
    var accentEnd = mixRgb(base, black, 0.56);
    var textSecondary = mixRgb(base, white, 0.72);
    var muted = mixRgb(base, white, 0.46);
    var borderStrong = mixRgb(base, white, 0.35);

    var root = document.documentElement;
    root.style.setProperty("--bg-base", "#050a07");
    root.style.setProperty("--bg-elevated", rgbToHex(elevated.r, elevated.g, elevated.b));
    root.style.setProperty("--bg-surface", rgbToHex(surface.r, surface.g, surface.b));
    root.style.setProperty("--bg-hover", rgbToHex(hover.r, hover.g, hover.b));
    root.style.setProperty("--text-secondary", rgbToHex(textSecondary.r, textSecondary.g, textSecondary.b));
    root.style.setProperty("--muted", rgbToHex(muted.r, muted.g, muted.b));
    root.style.setProperty("--accent-start", rgbToHex(accentStart.r, accentStart.g, accentStart.b));
    root.style.setProperty("--accent-end", rgbToHex(accentEnd.r, accentEnd.g, accentEnd.b));
    root.style.setProperty("--accent-glow", rgbaStr(base, 0.48));
    root.style.setProperty("--border-subtle", rgbaStr(base, 0.28));
    root.style.setProperty("--border-hover", rgbaStr(base, 0.82));
    root.style.setProperty("--border-strong", rgbaStr(borderStrong, 0.96));
    root.style.setProperty(
      "--glow-hover",
      "0 0 20px " + rgbaStr(base, 0.45) + ", 0 0 6px " + rgbaStr(borderStrong, 0.38)
    );
    root.style.setProperty("--row-hover-shadow", rgbaStr(base, 0.36));

    var dot = document.getElementById("theme-color-dot");
    if (dot) dot.style.background = normalized;

    var nativeInput = document.getElementById("ral-native-picker");
    if (nativeInput && nativeInput.value.toLowerCase() !== normalized) {
      nativeInput.value = normalized;
    }

    var hexLabel = document.getElementById("ral-current-hex");
    if (hexLabel) hexLabel.textContent = normalized.toUpperCase();

    if (!opts || !opts.skipPersist) {
      persistAccentToProfile(normalized);
    }
  }

  function persistAccentToProfile(hex) {
    if (!window.TVApp || typeof window.TVApp.getProfile !== "function" || typeof window.TVApp.saveProfile !== "function") {
      return;
    }
    var prof = window.TVApp.getProfile();
    if (prof.accentColor === hex) return;
    window.TVApp.saveProfile({
      collections: prof.collections,
      viewMode: prof.viewMode,
      lastCollectionId: prof.lastCollectionId,
      accentColor: hex
    });
  }

  function ensureModal() {
    if (pickerBackdrop) return pickerBackdrop;

    var backdrop = document.createElement("div");
    backdrop.id = "ral-modal-backdrop";
    backdrop.className = "auth-modal-backdrop";
    backdrop.innerHTML =
      '<div class="auth-modal" style="max-width:540px;">' +
        '<div class="auth-modal-head">' +
          '<h3>Палитра RAL Classic и пипетка</h3>' +
          '<button type="button" id="ral-modal-close" class="info-close-btn">&times;</button>' +
        '</div>' +
        '<div class="ral-picker-toolbar">' +
          '<label class="ral-native-wrap" for="ral-native-picker">' +
            '<span>Точный цвет:</span>' +
            '<input type="color" id="ral-native-picker" value="' + DEFAULT_HEX + '">' +
          '</label>' +
          '<button type="button" id="ral-eyedropper-btn" class="auth-btn">Пипетка экрана</button>' +
          '<span id="ral-current-hex" class="account-tag">#10B981</span>' +
        '</div>' +
        '<div id="ral-swatches-grid" class="ral-swatches-grid"></div>' +
        '<div class="auth-modal-actions" style="margin-top:16px;">' +
          '<button type="button" id="ral-reset-btn" class="auth-btn">По умолчанию</button>' +
          '<button type="button" id="ral-apply-btn" class="auth-btn primary">Сохранить</button>' +
        '</div>' +
      '</div>';

    document.body.appendChild(backdrop);
    pickerBackdrop = backdrop;

    var grid = backdrop.querySelector("#ral-swatches-grid");
    RAL_CLASSIC.forEach(function (item) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ral-swatch-btn";
      btn.title = item.code + " — " + item.name;
      btn.innerHTML =
        '<span class="ral-swatch-color" style="background:' + item.hex + '"></span>' +
        '<span class="ral-swatch-code">' + item.code + '</span>';
      btn.addEventListener("click", function () {
        applyAccentColor(item.hex, { skipPersist: true });
        highlightSwatch(item.hex);
      });
      grid.appendChild(btn);
    });

    backdrop.querySelector("#ral-native-picker").addEventListener("input", function (ev) {
      applyAccentColor(ev.target.value, { skipPersist: true });
      highlightSwatch(ev.target.value);
    });

    var eyeBtn = backdrop.querySelector("#ral-eyedropper-btn");
    if (window.EyeDropper) {
      eyeBtn.addEventListener("click", function () {
        var dropper = new window.EyeDropper();
        dropper.open().then(function (res) {
          if (res && res.sRGBHex) {
            applyAccentColor(res.sRGBHex, { skipPersist: true });
            highlightSwatch(res.sRGBHex);
          }
        }).catch(function () {});
      });
    } else {
      eyeBtn.disabled = true;
      eyeBtn.title = "EyeDropper не поддерживается этим браузером";
    }

    backdrop.querySelector("#ral-reset-btn").addEventListener("click", function () {
      applyAccentColor(DEFAULT_HEX, { skipPersist: true });
      highlightSwatch(DEFAULT_HEX);
    });

    backdrop.querySelector("#ral-apply-btn").addEventListener("click", function () {
      applyAccentColor(currentHex, { skipPersist: false });
      closeModal();
      if (window.TVApp && typeof window.TVApp.setStatus === "function") {
        window.TVApp.setStatus("Цвет темы сохранён: " + currentHex.toUpperCase(), "ok", 2500);
      }
    });

    backdrop.querySelector("#ral-modal-close").addEventListener("click", closeModal);
    backdrop.addEventListener("click", function (ev) {
      if (ev.target === backdrop) closeModal();
    });

    return backdrop;
  }

  function highlightSwatch(hex) {
    if (!pickerBackdrop) return;
    var norm = normalizeHex(hex);
    pickerBackdrop.querySelectorAll(".ral-swatch-btn").forEach(function (btn) {
      var sw = btn.querySelector(".ral-swatch-color");
      var isMatch = sw && normalizeHex(sw.style.backgroundColor || norm) === norm;
      btn.classList.toggle("active", Boolean(isMatch));
    });
  }

  function openModal() {
    var modal = ensureModal();
    highlightSwatch(currentHex);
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
      applyAccentColor(prof.accentColor || DEFAULT_HEX, { skipPersist: true });
    } else {
      applyAccentColor(DEFAULT_HEX, { skipPersist: true });
    }

    if (window.TVApp && typeof window.TVApp.onProfileChange === "function") {
      window.TVApp.onProfileChange(function (prof) {
        mountColorButton();
        applyAccentColor((prof && prof.accentColor) || DEFAULT_HEX, { skipPersist: true });
      });
    }

    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") closeModal();
    });
  });

  window.TVTheme = {
    applyAccentColor: applyAccentColor,
    openModal: openModal,
    closeModal: closeModal
  };
})();