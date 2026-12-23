(function () {
  "use strict";

  var cfg = window.TV_CONFIG || {};
  var FIREBASE_CONFIG = cfg.firebase || null;

  var STORAGE_LOCAL_USERS = "maxtv_local_users_v1";
  var STORAGE_LOCAL_LOGIN = "maxtv_local_login_v1";

  var fbAuth = null;
  var fbDb = null;
  var currentUser = null;
  var localLogin = "";
  var listeners = [];
  var modalMode = "login";
  var lastTriggerEl = null;

  try {
    localLogin = String(localStorage.getItem(STORAGE_LOCAL_LOGIN) || "").trim();
  } catch (e) {}

  function el(id) {
    return document.getElementById(id);
  }

  function hasText(v) {
    return v !== undefined && v !== null && String(v).trim() !== "";
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function normalizeLoginKey(login) {
    var raw = String(login || "").trim().toLowerCase();
    if (!raw || raw === "гость") return "";
    var bytes = new TextEncoder().encode(raw);
    var hex = "";
    for (var i = 0; i < bytes.length; i++) {
      hex += bytes[i].toString(16).padStart(2, "0");
    }
    return "acc_" + hex.slice(0, 64);
  }

  function toAuthEmail(login) {
    var trimmed = String(login || "").trim().toLowerCase();
    if (trimmed.indexOf("@") > 0) return trimmed;
    return normalizeLoginKey(trimmed) + "@maxtv.local";
  }

  function toAuthPassword(pass) {
    var p = String(pass || "");
    if (p.length >= 6) return p;
    return (p + "maxtv_").slice(0, 6).padEnd(6, "_");
  }

  function readLocalUsers() {
    try {
      var raw = JSON.parse(localStorage.getItem(STORAGE_LOCAL_USERS) || "{}");
      return raw && typeof raw === "object" ? raw : {};
    } catch (e) {
      return {};
    }
  }

  function writeLocalUsers(users) {
    try {
      localStorage.setItem(STORAGE_LOCAL_USERS, JSON.stringify(users));
    } catch (e) {}
  }

  function notifyListeners() {
    for (var i = 0; i < listeners.length; i++) {
      try {
        listeners[i](currentUser);
      } catch (e) {}
    }
  }

  function getAccountLabel() {
    if (hasText(localLogin)) {
      return localLogin.trim();
    }
    if (currentUser && hasText(currentUser.email)) {
      return String(currentUser.email).trim();
    }
    if (currentUser && hasText(currentUser.uid)) {
      return String(currentUser.uid).trim();
    }
    return "Гость";
  }

  function getCloudDocId() {
    var accKey = normalizeLoginKey(getAccountLabel());
    if (accKey) return accKey;
    if (currentUser && hasText(currentUser.uid)) return String(currentUser.uid);
    return "";
  }

  function updateAuthUi() {
    var statusBox = el("auth-status");
    var guestCtrl = el("auth-guest-controls");
    var userCtrl = el("auth-user-controls");
    var label = getAccountLabel();
    var isGuest = label === "Гость";

    if (statusBox) {
      statusBox.innerHTML = isGuest
        ? "Гость"
        : '<span class="auth-login-ok">' + escapeHtml(label) + "</span>";
      statusBox.title = label;
    }
    if (guestCtrl) guestCtrl.classList.toggle("hidden", !isGuest);
    if (userCtrl) userCtrl.classList.toggle("hidden", isGuest);
  }

  function showModalError(msg) {
    var errEl = el("auth-modal-error");
    if (!errEl) return;
    if (!msg) {
      errEl.textContent = "";
      errEl.classList.add("hidden");
      return;
    }
    errEl.textContent = msg;
    errEl.classList.remove("hidden");
  }

  function openAuthModal(mode, triggerEl) {
    modalMode = mode === "register" ? "register" : "login";
    lastTriggerEl = triggerEl || document.activeElement;
    var backdrop = el("auth-modal-backdrop");
    var title = el("auth-modal-title");
    var submit = el("auth-modal-submit");
    var loginInp = el("auth-login-input");
    var passInp = el("auth-pass-input");

    if (title) title.textContent = modalMode === "register" ? "Регистрация" : "Вход";
    if (submit) submit.textContent = modalMode === "register" ? "Зарегистрироваться" : "Войти";
    if (loginInp) loginInp.value = "";
    if (passInp) passInp.value = "";
    showModalError("");

    if (backdrop) {
      backdrop.classList.add("open");
      backdrop.setAttribute("aria-hidden", "false");
    }
    setTimeout(function () {
      if (loginInp) loginInp.focus();
    }, 20);
  }

  function closeAuthModal() {
    var backdrop = el("auth-modal-backdrop");
    var active = document.activeElement;
    if (backdrop && active && backdrop.contains(active) && typeof active.blur === "function") {
      active.blur();
    }
    if (backdrop) {
      backdrop.classList.remove("open");
      backdrop.setAttribute("aria-hidden", "true");
    }
    showModalError("");
    if (lastTriggerEl && typeof lastTriggerEl.focus === "function") {
      try { lastTriggerEl.focus({ preventScroll: true }); } catch (e) {}
    }
    lastTriggerEl = null;
  }

  function syncFirebaseAuth(login, pass, isRegister) {
    if (!fbAuth) return Promise.resolve(null);
    var email = toAuthEmail(login);
    var secret = toAuthPassword(pass);

    if (isRegister) {
      return fbAuth.createUserWithEmailAndPassword(email, secret).catch(function (err) {
        if (err && err.code === "auth/email-already-in-use") {
          return fbAuth.signInWithEmailAndPassword(email, secret);
        }
        return null;
      });
    }

    return fbAuth.signInWithEmailAndPassword(email, secret).catch(function () {
      return null;
    });
  }

  function finishLocalAuth(login, isRegister) {
    localLogin = login;
    try {
      localStorage.setItem(STORAGE_LOCAL_LOGIN, login);
      localStorage.setItem("maxtv_account_v1", login);
    } catch (e) {}
    closeAuthModal();
    updateAuthUi();

    var sessionUser = currentUser || { uid: "local:" + login, email: login };
    if (window.TVApp && typeof window.TVApp.onFirebaseAuthStateChanged === "function") {
      window.TVApp.onFirebaseAuthStateChanged(sessionUser);
    }
    notifyListeners();

    if (window.TVApp && window.TVApp.setStatus) {
      window.TVApp.setStatus(
        isRegister ? ("Аккаунт «" + login + "» создан.") : ("Вход выполнен: " + login),
        "ok",
        2800
      );
    }
  }

  function submitModalForm(e) {
    if (e) e.preventDefault();
    var loginInp = el("auth-login-input");
    var passInp = el("auth-pass-input");
    var login = loginInp ? String(loginInp.value || "").trim() : "";
    var pass = passInp ? String(passInp.value || "") : "";

    if (!login || !pass) {
      showModalError("Введите логин и пароль.");
      return;
    }

    var users = readLocalUsers();
    var key = login.toLowerCase();
    var isRegister = modalMode === "register";

    if (!isRegister) {
      var existing = users[key];
      if (existing && existing.pass !== pass) {
        showModalError("Неверный пароль для этого логина.");
        return;
      }
    }

    users[key] = { login: login, pass: pass };
    writeLocalUsers(users);

    syncFirebaseAuth(login, pass, isRegister).finally(function () {
      finishLocalAuth(login, isRegister);
    });
  }

  function handleLogout() {
    localLogin = "";
    try {
      localStorage.removeItem(STORAGE_LOCAL_LOGIN);
      localStorage.setItem("maxtv_account_v1", "Гость");
    } catch (e) {}

    if (fbAuth && currentUser) {
      fbAuth.signOut().catch(function () {});
    }
    currentUser = null;
    updateAuthUi();

    if (window.TVApp && typeof window.TVApp.onFirebaseAuthStateChanged === "function") {
      window.TVApp.onFirebaseAuthStateChanged(null);
    }
    notifyListeners();

    if (window.TVApp && window.TVApp.setStatus) {
      window.TVApp.setStatus("Вы вышли из аккаунта.", "ok", 2500);
    }
  }

  function saveCloudProfile(snapshot) {
    var docId = getCloudDocId();
    if (!docId || !fbDb) {
      return Promise.resolve(false);
    }
    var payload = {
      email: (currentUser && currentUser.email) || "",
      login: getAccountLabel(),
      collections: Array.isArray(snapshot.collections) ? snapshot.collections : [],
      viewMode: snapshot.viewMode === "cards" ? "cards" : "list",
      lastCollectionId: hasText(snapshot.lastCollectionId) ? String(snapshot.lastCollectionId) : "",
      updatedAt: new Date().toISOString()
    };
    if (snapshot.lastState && typeof snapshot.lastState === "object") {
      payload.lastState = snapshot.lastState;
    }
    if (Array.isArray(snapshot.favorites)) {
      payload.favorites = snapshot.favorites;
    }
    if (Array.isArray(snapshot.playlists)) {
      payload.playlists = snapshot.playlists;
    }
    return fbDb
      .collection("users")
      .doc(docId)
      .set(payload, { merge: true })
      .then(function () { return true; })
      .catch(function () { return false; });
  }

  function loadCloudProfile() {
    var docId = getCloudDocId();
    if (!docId || !fbDb) {
      return Promise.resolve(null);
    }
    return fbDb
      .collection("users")
      .doc(docId)
      .get()
      .then(function (doc) {
        if (!doc || !doc.exists) return null;
        var d = doc.data() || {};
        return {
          collections: Array.isArray(d.collections) ? d.collections : [],
          viewMode: d.viewMode === "cards" ? "cards" : "list",
          lastCollectionId: hasText(d.lastCollectionId) ? String(d.lastCollectionId) : "",
          lastState: d.lastState && typeof d.lastState === "object" ? d.lastState : null,
          favorites: Array.isArray(d.favorites) ? d.favorites : null,
          playlists: Array.isArray(d.playlists) ? d.playlists : null
        };
      })
      .catch(function () { return null; });
  }

  function initFirebase() {
    try {
      var fbCfg = (window.TV_CONFIG && window.TV_CONFIG.firebase) || FIREBASE_CONFIG;
      if (window.firebase && fbCfg && hasText(fbCfg.apiKey)) {
        if (!window.firebase.apps || !window.firebase.apps.length) {
          window.firebase.initializeApp(fbCfg);
        }
        fbAuth = window.firebase.auth();
        fbDb = window.firebase.firestore();

        fbAuth.onAuthStateChanged(function (user) {
          currentUser = user || null;
          updateAuthUi();
          if (window.TVApp && typeof window.TVApp.onFirebaseAuthStateChanged === "function") {
            window.TVApp.onFirebaseAuthStateChanged(currentUser || (hasText(localLogin) ? { uid: "local:" + localLogin, email: localLogin } : null));
          }
          notifyListeners();
        });
      }
    } catch (e) {}
  }

  window.MaxTVAuth = {
    getCurrentUser: function () { return currentUser; },
    getAccountLabel: getAccountLabel,
    openModal: openAuthModal,
    closeModal: closeAuthModal,
    login: function () { openAuthModal("login"); },
    register: function () { openAuthModal("register"); },
    logout: handleLogout,
    saveCloudProfile: saveCloudProfile,
    loadCloudProfile: loadCloudProfile,
    onAuthStateChanged: function (fn) {
      if (typeof fn === "function") listeners.push(fn);
    }
  };

  function bindAuthEvents() {
    var loginBtn = el("auth-login-btn");
    if (loginBtn) loginBtn.addEventListener("click", function () { openAuthModal("login", loginBtn); });

    var regBtn = el("auth-register-btn");
    if (regBtn) regBtn.addEventListener("click", function () { openAuthModal("register", regBtn); });

    var logoutBtn = el("auth-logout-btn");
    if (logoutBtn) logoutBtn.addEventListener("click", handleLogout);

    var form = el("auth-modal-form");
    if (form) form.addEventListener("submit", submitModalForm);

    var cancelBtn = el("auth-modal-cancel");
    if (cancelBtn) cancelBtn.addEventListener("click", closeAuthModal);

    var closeBtn = el("auth-modal-close");
    if (closeBtn) closeBtn.addEventListener("click", closeAuthModal);

    var backdrop = el("auth-modal-backdrop");
    if (backdrop) {
      backdrop.addEventListener("click", function (e) {
        if (e.target === backdrop) closeAuthModal();
      });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      bindAuthEvents();
      updateAuthUi();
      initFirebase();
    });
  } else {
    bindAuthEvents();
    updateAuthUi();
    initFirebase();
  }
})();