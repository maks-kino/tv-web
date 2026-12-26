(function () {
  "use strict";

  var cfg = window.TV_CONFIG || {};
  var firebaseCfg = cfg.firebase || null;
  var storageCfg = cfg.storage || {};
  var authStorage = storageCfg.auth || {};

  var STORAGE_LOCAL_USERS = authStorage.localUsers || "maxtv_local_users_v1";
  var STORAGE_LOCAL_LOGIN = authStorage.localLogin || "maxtv_local_login_v1";

  var firebaseApp = null;
  var firebaseAuth = null;
  var firestoreDb = null;
  var firebaseReady = false;
  var currentUser = null;
  var localLogin = "";
  var modalMode = "login";
  var authListeners = [];

  function el(id) {
    return document.getElementById(id);
  }

  function escapeHtml(v) {
    return String(v || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function normalizeLogin(login) {
    return String(login || "").trim().toLowerCase();
  }

  function loadLocalLogin() {
    try {
      localLogin = String(localStorage.getItem(STORAGE_LOCAL_LOGIN) || "").trim();
    } catch (e) {
      localLogin = "";
    }
    return localLogin;
  }

  function saveLocalLogin(login) {
    localLogin = String(login || "").trim();
    try {
      if (localLogin) {
        localStorage.setItem(STORAGE_LOCAL_LOGIN, localLogin);
        localStorage.setItem("maxtv_account_v1", localLogin);
      } else {
        localStorage.removeItem(STORAGE_LOCAL_LOGIN);
        localStorage.setItem("maxtv_account_v1", "Гость");
      }
    } catch (e) {}
  }

  function toAuthEmail(login) {
    var clean = normalizeLogin(login);
    var bytes = new TextEncoder().encode(clean);
    var hex = "";
    for (var i = 0; i < bytes.length; i++) {
      hex += bytes[i].toString(16).padStart(2, "0");
    }
    if (!hex) hex = "user";
    return "u_" + hex.slice(0, 48) + "@maxtv.local";
  }

  function toAuthPassword(pass) {
    var p = String(pass || "");
    var h1 = 0x811c9dc5;
    var h2 = 0x01000193;
    for (var i = 0; i < p.length; i++) {
      var code = p.charCodeAt(i);
      h1 ^= code;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= (code + i * 31);
      h2 = Math.imul(h2, 0x85ebca6b);
    }
    return "Mx!" + (h1 >>> 0).toString(16) + "_" + (h2 >>> 0).toString(16) + "#9";
  }

  function loadLocalUsers() {
    try {
      var raw = JSON.parse(localStorage.getItem(STORAGE_LOCAL_USERS) || "{}");
      return raw && typeof raw === "object" ? raw : {};
    } catch (e) {
      return {};
    }
  }

  function saveLocalUsers(users) {
    try {
      localStorage.setItem(STORAGE_LOCAL_USERS, JSON.stringify(users || {}));
    } catch (e) {}
  }

  function setStatus(msg, type, timeoutMs) {
    if (window.TVApp && typeof window.TVApp.setStatus === "function") {
      window.TVApp.setStatus(msg, type || "", timeoutMs || 0);
    }
  }

  function getActiveAccountName() {
    if (currentUser && currentUser.displayName) return currentUser.displayName;
    if (localLogin) return localLogin;
    return "Гость";
  }

  function notifyListeners() {
    var snapshot = {
      user: currentUser,
      account: getActiveAccountName(),
      isGuest: getActiveAccountName() === "Гость",
      firebaseReady: firebaseReady
    };
    authListeners.forEach(function (fn) {
      try {
        fn(snapshot);
      } catch (e) {}
    });
  }

  function renderAuthBar() {
    var statusEl = el("auth-status");
    var guestCtrls = el("auth-guest-controls");
    var userCtrls = el("auth-user-controls");
    var account = getActiveAccountName();
    var isGuest = account === "Гость";

    if (statusEl) {
      if (isGuest) {
        statusEl.textContent = "Гость";
      } else {
        statusEl.innerHTML = '<span class="auth-login-ok">' + escapeHtml(account) + "</span>";
      }
    }
    if (guestCtrls) guestCtrls.classList.toggle("hidden", !isGuest);
    if (userCtrls) userCtrls.classList.toggle("hidden", isGuest);
  }

  function openModal(mode) {
    modalMode = mode === "register" ? "register" : "login";
    var backdrop = el("auth-modal-backdrop");
    var title = el("auth-modal-title");
    var submit = el("auth-modal-submit");
    var loginInp = el("auth-login-input");
    var passInp = el("auth-pass-input");
    var errEl = el("auth-modal-error");

    if (title) title.textContent = modalMode === "register" ? "Регистрация" : "Вход";
    if (submit) submit.textContent = modalMode === "register" ? "Создать аккаунт" : "Войти";
    if (passInp) passInp.value = "";
    if (loginInp && !loginInp.value && localLogin) loginInp.value = localLogin;
    if (errEl) {
      errEl.textContent = "";
      errEl.classList.add("hidden");
    }
    if (backdrop) {
      backdrop.classList.add("open");
      backdrop.setAttribute("aria-hidden", "false");
    }
    if (loginInp) {
      setTimeout(function () { loginInp.focus(); }, 20);
    }
  }

  function closeModal() {
    var backdrop = el("auth-modal-backdrop");
    if (backdrop) {
      backdrop.classList.remove("open");
      backdrop.setAttribute("aria-hidden", "true");
    }
  }

  function showModalError(msg) {
    var errEl = el("auth-modal-error");
    if (!errEl) return;
    errEl.textContent = msg;
    errEl.classList.remove("hidden");
  }

  function syncFirebaseAuth(login, pass, isRegister) {
    if (!firebaseReady || !firebaseAuth) return Promise.resolve(null);
    var email = toAuthEmail(login);
    var secret = toAuthPassword(pass);

    var op = isRegister
      ? firebaseAuth.createUserWithEmailAndPassword(email, secret).catch(function (err) {
          if (err && err.code === "auth/email-already-in-use") {
            return firebaseAuth.signInWithEmailAndPassword(email, secret);
          }
          throw err;
        })
      : firebaseAuth.signInWithEmailAndPassword(email, secret);

    return op.then(function (cred) {
      var user = cred && cred.user ? cred.user : firebaseAuth.currentUser;
      if (user && user.displayName !== login) {
        return user.updateProfile({ displayName: login }).then(function () { return user; }).catch(function () { return user; });
      }
      return user;
    });
  }

  function submitModalForm(ev) {
    if (ev) ev.preventDefault();
    var loginInp = el("auth-login-input");
    var passInp = el("auth-pass-input");
    var login = loginInp ? String(loginInp.value || "").trim() : "";
    var pass = passInp ? String(passInp.value || "") : "";

    if (!login || !pass) {
      showModalError("Введите логин и пароль.");
      return;
    }

    var key = normalizeLogin(login);
    var users = loadLocalUsers();
    var existing = users[key];
    var secretHash = toAuthPassword(pass);
    var isRegister = modalMode === "register";

    if (isRegister && existing) {
      showModalError("Такой логин уже существует. Нажмите «Войти».");
      return;
    }
    if (!isRegister && existing && existing.secretHash && existing.secretHash !== secretHash) {
      showModalError("Неверный пароль для этого аккаунта.");
      return;
    }

    users[key] = { login: login, secretHash: secretHash };
    saveLocalUsers(users);
    saveLocalLogin(login);
    renderAuthBar();
    closeModal();
    notifyListeners();

    if (window.TVApp && typeof window.TVApp.onFirebaseAuthStateChanged === "function") {
      window.TVApp.onFirebaseAuthStateChanged(currentUser || { uid: "local:" + key, displayName: login });
    }

    syncFirebaseAuth(login, pass, isRegister).then(function () {
      setStatus("Вход выполнен: " + login, "ok", 2500);
    }).catch(function () {
      setStatus("Вход выполнен локально: " + login, "ok", 2500);
    });
  }

  function logout() {
    saveLocalLogin("");
    renderAuthBar();
    notifyListeners();
    if (window.TVApp && typeof window.TVApp.onFirebaseAuthStateChanged === "function") {
      window.TVApp.onFirebaseAuthStateChanged(null);
    }
    if (firebaseReady && firebaseAuth && firebaseAuth.currentUser) {
      firebaseAuth.signOut().catch(function () {});
    }
    setStatus("Вы вышли из аккаунта.", "ok", 2200);
  }

  function userDocRef() {
    if (!firebaseReady || !firestoreDb || !currentUser) return null;
    return firestoreDb.collection("users").doc(currentUser.uid);
  }

  function saveCloudProfile(snapshot) {
    var ref = userDocRef();
    if (!ref || !snapshot || typeof snapshot !== "object") return Promise.resolve(false);
    var payload = {
      login: getActiveAccountName(),
      updatedAt: Date.now()
    };
    if (snapshot.profile !== undefined) payload.profile = snapshot.profile;
    if (snapshot.collections !== undefined) payload.collections = snapshot.collections;
    if (snapshot.viewMode !== undefined) payload.viewMode = snapshot.viewMode;
    if (snapshot.lastCollectionId !== undefined) payload.lastCollectionId = snapshot.lastCollectionId;
    if (snapshot.accentColor !== undefined) payload.accentColor = snapshot.accentColor;
    if (snapshot.lastState !== undefined) payload.lastState = snapshot.lastState;
    if (snapshot.favorites !== undefined) payload.favorites = snapshot.favorites;
    if (snapshot.playlists !== undefined) payload.playlists = snapshot.playlists;

    return ref.set(payload, { merge: true }).then(function () {
      return true;
    }).catch(function () {
      return false;
    });
  }

  function loadCloudProfile() {
    var ref = userDocRef();
    if (!ref) return Promise.resolve(null);
    return ref.get().then(function (doc) {
      if (!doc || !doc.exists) return null;
      return doc.data() || null;
    }).catch(function () {
      return null;
    });
  }

  function initFirebase() {
    if (!window.firebase || !firebaseCfg || !firebaseCfg.apiKey || firebaseCfg.apiKey.indexOf("YOUR_") === 0) {
      return;
    }
    try {
      firebaseApp = firebase.apps.length ? firebase.app() : firebase.initializeApp(firebaseCfg);
      firebaseAuth = firebase.auth();
      firestoreDb = firebase.firestore();
      firebaseReady = true;

      firebaseAuth.onAuthStateChanged(function (user) {
        currentUser = user || null;
        if (currentUser && currentUser.displayName) {
          saveLocalLogin(currentUser.displayName);
        }
        renderAuthBar();
        notifyListeners();
        if (window.TVApp && typeof window.TVApp.onFirebaseAuthStateChanged === "function") {
          window.TVApp.onFirebaseAuthStateChanged(currentUser);
        }
      });
    } catch (e) {
      firebaseReady = false;
    }
  }

  document.addEventListener("DOMContentLoaded", function () {
    loadLocalLogin();
    renderAuthBar();
    initFirebase();

    var loginBtn = el("auth-login-btn");
    var regBtn = el("auth-register-btn");
    var logoutBtn = el("auth-logout-btn");
    var closeBtn = el("auth-modal-close");
    var cancelBtn = el("auth-modal-cancel");
    var form = el("auth-modal-form");
    var backdrop = el("auth-modal-backdrop");

    if (loginBtn) loginBtn.addEventListener("click", function () { openModal("login"); });
    if (regBtn) regBtn.addEventListener("click", function () { openModal("register"); });
    if (logoutBtn) logoutBtn.addEventListener("click", logout);
    if (closeBtn) closeBtn.addEventListener("click", closeModal);
    if (cancelBtn) cancelBtn.addEventListener("click", closeModal);
    if (form) form.addEventListener("submit", submitModalForm);
    if (backdrop) {
      backdrop.addEventListener("click", function (ev) {
        if (ev.target === backdrop) closeModal();
      });
    }

    notifyListeners();
  });

  window.MaxTVAuth = {
    openModal: openModal,
    closeModal: closeModal,
    login: function () { openModal("login"); },
    register: function () { openModal("register"); },
    logout: logout,
    getAccount: getActiveAccountName,
    getAccountLabel: getActiveAccountName,
    getCurrentUser: function () { return currentUser; },
    isGuest: function () { return getActiveAccountName() === "Гость"; },
    isCloudReady: function () { return Boolean(firebaseReady && currentUser); },
    saveCloudProfile: saveCloudProfile,
    loadCloudProfile: loadCloudProfile,
    onAuthChange: function (fn) {
      if (typeof fn === "function") authListeners.push(fn);
    },
    onAuthStateChanged: function (fn) {
      if (typeof fn === "function") authListeners.push(fn);
    }
  };
})();