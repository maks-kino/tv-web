window.TV_CONFIG = {
  build: 42,
  assetVersion: "42",
  tabs: [
    {
      id: "movies",
      label: "Фильмы и сериалы",
      tabId: "tab-movies",
      viewId: "viewMovies",
      enabled: true
    },
    {
      id: "iptv",
      label: "IPTV",
      tabId: "tab-iptv",
      viewId: "viewIptv",
      enabled: true
    },
    {
      id: "test",
      label: "Тест",
      tabId: "tab-test",
      viewId: "viewTest",
      enabled: true
    }
  ],
  apiKeys: [
    "695eb655-d2a2-4d97-9d16-8f2e1b07dd99",
    "5144d590-c85e-4fc3-84c4-1ec65ebb22d8",
    "7400ffc4-7e33-4de2-8bc2-50b9826d39b4",
    "8e690a95-d431-4d1c-b5cb-577eb2d494a9"
  ],
  hlsProxy: "https://black-union-8272.sidorenko-maks.workers.dev/?url=",
  hlsProxies: [
    "https://black-union-8272.sidorenko-maks.workers.dev/?url="
  ],
  testRoutes: [
    { id: "https-upgrade", mode: "https-upgrade" },
    { id: "worker-last", template: "https://black-union-8272.sidorenko-maks.workers.dev/?url={url}" }
  ],
  endpoints: {
    search: "https://kinopoiskapiunofficial.tech/api/v2.1/films/search-by-keyword",
    premieres: "https://kinopoiskapiunofficial.tech/api/v2.2/films/premieres",
    collections: "https://kinopoiskapiunofficial.tech/api/v2.2/films/collections",
    filmDetail: "https://kinopoiskapiunofficial.tech/api/v2.2/films/"
  },
  watchUrls: {
    filmCx: "https://www.kinopoisk.cx/film/",
    seriesCx: "https://www.kinopoisk.cx/series/",
    queryCx: "https://www.kinopoisk.cx/index.php?kp_query="
  },
  storage: {
    account: "maxtv_account_v1",
    customProxy: "maxtv_hls_proxy_v1",
    testPlaylists: "maxtv_test_playlists_v1",
    keysList: "kp_unofficial_api_keys_v1",
    keyIndex: "kp_unofficial_api_key_idx_v1",
    detailsCache: "kp_tv_cache_details_v1",
    seasonsCache: "kp_tv_cache_seasons_v1",
    guestProfile: "kp_tv_guest_profile_v1",
    detailsTtlMs: 48 * 60 * 60 * 1000,
    seasonsTtlMs: 24 * 60 * 60 * 1000,
    auth: {
      localUsers: "maxtv_local_users_v1",
      localLogin: "maxtv_local_login_v1"
    }
  },
  firebase: {
    apiKey: "AIzaSyAOQMDfsJm__BVXjEz97GHcflWPkL_fj6M",
    authDomain: "kinopoisk-tv-sync.firebaseapp.com",
    projectId: "kinopoisk-tv-sync",
    storageBucket: "kinopoisk-tv-sync.firebasestorage.app",
    messagingSenderId: "1046451525274",
    appId: "1:1046451525274:web:f4cd1336adfde74cc13123",
    measurementId: "G-6M7C4895XL"
  }
};