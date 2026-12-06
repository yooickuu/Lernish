// Lernish: статическое приложение. Публичные ключи видны посетителям.
// Для секретного хранения Wyzie: задайте WYZIE_API_KEY в Worker и очистите его здесь.
// Укажите URL СВОЕГО развёрнутого cloudflare-worker.js. Чужой прокси не подставляется.
export const PROXY_WORKER_URL = "https://lernish-media.vercel.app";
export const MEDIA_PROXY_URL = globalThis.LERNISH_PREVIEW_PROXY || PROXY_WORKER_URL || "";
// Проверенные прямые ссылки можно добавить в src/data/streams.json.

export const TMDB_API_KEY = "b19784d9ddcb5c3115a1541bd3f4ab80";
export const TMDB_BASE_URL = "https://api.themoviedb.org/3";
export const TMDB_IMAGE_BASE = "https://image.tmdb.org/t/p/w500";
export const TMDB_IMAGE_HIGH = "https://image.tmdb.org/t/p/w780";

export const WYZIE_SUBS_URL = "https://sub.wyzie.io/search";
export const WYZIE_API_KEY = "";
export const MYMEMORY_API_URL = "https://api.mymemory.translated.net/get";

export const LEVELS = [
  { id: "beginner", title: "Beginner", cefr: "A1" },
  { id: "elementary", title: "Elementary", cefr: "A2" },
  { id: "pre-intermediate", title: "Pre-Intermediate", cefr: "B1" },
  { id: "intermediate", title: "Intermediate", cefr: "B2" },
  { id: "upper-intermediate", title: "Upper-Intermediate", cefr: "C1" },
  { id: "advanced", title: "Advanced", cefr: "C2" }
];
