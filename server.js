import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { parseSubtitleText, pairDualSubtitles } from "./src/services/subtitles.js";
import { fileURLToPath } from "node:url";
import WebTorrent from "webtorrent";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Локальные секреты; переменные окружения имеют приоритет. Без dotenv.
try {
  for (const line of fs.readFileSync(path.join(__dirname, ".env"), "utf8").split(/\r?\n/)) {
    const match = /^(WYZIE_API_KEY|TMDB_API_KEY|PORT)=(.*)$/.exec(line.trim());
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].trim().replace(/^(["'])(.*)\1$/, "$2");
  }
} catch (error) { if (error.code !== "ENOENT") throw error; }

const PORT = Number(process.env.PORT) || 8080;
const TMDB_API_KEY = process.env.TMDB_API_KEY || "b19784d9ddcb5c3115a1541bd3f4ab80";
const WYZIE_API_KEY = process.env.WYZIE_API_KEY || "";

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const SUBS_CACHE_DIR = path.join(DATA_DIR, "subs-cache");
const IMDB_CACHE_FILE = path.join(DATA_DIR, "imdb-cache.json");

fs.mkdirSync(SUBS_CACHE_DIR, { recursive: true });

const DEFAULT_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".vtt": "text/vtt; charset=utf-8",
  ".srt": "text/plain; charset=utf-8"
};

const TRACKERS = [
  "udp://tracker.opentrackr.org:1337/announce",
  "udp://open.stealth.si:80/announce",
  "udp://tracker.torrent.eu.org:451/announce",
  "udp://tracker.bittorrent.pw:1337/announce",
  "udp://public.popcorn-tracker.org:6969/announce",
  "udp://tracker.dler.org:6969/announce",
  "wss://tracker.openwebtorrent.com",
  "wss://tracker.btorrent.xyz"
];

const YTS_MIRRORS = [
  "https://movies-api.accel.li/api/v2/list_movies.json",
  "https://yts.mx/api/v2/list_movies.json",
  "https://yts.lt/api/v2/list_movies.json"
];

// WebTorrent строго с utp: false (во избежание нативных ошибок на macOS)
export const wtClient = new WebTorrent({ utp: false });
wtClient.on("error", (err) => console.error("WebTorrent:", err.message));
let activeTorrent = null;
let activeTorrentMagnet = "";

// Используем реально установленный пакет; зависимости не переустанавливаем.
const providers = await import("@p-stream/providers").catch((error) => {
  if (error.code !== "ERR_MODULE_NOT_FOUND" || !error.message.includes("@p-stream/providers")) throw error;
  return import("@movie-web/providers");
});

// Кэш соответствия tmdbId -> { imdbId, title, year }
let imdbCache = {};
try {
  if (fs.existsSync(IMDB_CACHE_FILE)) {
    imdbCache = JSON.parse(fs.readFileSync(IMDB_CACHE_FILE, "utf-8"));
  }
} catch {
  imdbCache = {};
}

function saveImdbCache() {
  try {
    fs.writeFileSync(IMDB_CACHE_FILE, JSON.stringify(imdbCache, null, 2), "utf-8");
  } catch {
    // ignore
  }
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
  });
  res.end(JSON.stringify(data));
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 6000) {
  // Сигнал остаётся активным до окончания чтения тела ответа.
  return fetch(url, {
    ...options,
    signal: options.signal || AbortSignal.timeout(timeoutMs),
    headers: { "User-Agent": DEFAULT_UA, ...options.headers }
  });
}

export function buildProxyUrl(targetUrl, referer = "", headers = {}) {
  const params = new URLSearchParams({ url: targetUrl });
  if (referer) params.set("referer", referer);
  if (Object.keys(headers).length) params.set("headers", JSON.stringify(headers));
  return `/api/proxy?${params.toString()}`;
}

export function rewriteM3u8(playlistText, baseUrl, referer = "", headers = {}) {
  const lines = playlistText.split(/\r?\n/);
  return lines
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith("#")) {
        return line.replace(/URI="([^"]+)"/g, (_, uri) => {
          try {
            const abs = new URL(uri, baseUrl).toString();
            return `URI="${buildProxyUrl(abs, referer, headers)}"`;
          } catch {
            return `URI="${uri}"`;
          }
        });
      }
      try {
        const abs = new URL(trimmed, baseUrl).toString();
        return buildProxyUrl(abs, referer, headers);
      } catch {
        return line;
      }
    })
    .join("\n");
}

/**
 * 1. Получение точного imdb_id через TMDB /movie/{tmdbId}/external_ids + детали фильма.
 */
const metadataPending = new Map();
async function resolveExactMovieIds(tmdbId) {
  const key = String(tmdbId);
  if (!/^[1-9]\d*$/.test(key)) throw new Error("Некорректный tmdbId");
  if (/^tt\d+$/.test(imdbCache[key]?.imdbId) && imdbCache[key].year && imdbCache[key].title) return imdbCache[key];
  if (metadataPending.has(key)) return metadataPending.get(key);
  const pending = (async () => {
    const base = `https://api.themoviedb.org/3/movie/${key}`;
    const [extRes, detRes] = await Promise.all([
      fetchWithTimeout(`${base}/external_ids?api_key=${TMDB_API_KEY}`),
      fetchWithTimeout(`${base}?api_key=${TMDB_API_KEY}&language=en-US`)
    ]);
    if (!extRes.ok || !detRes.ok) throw new Error(`TMDB недоступен (${extRes.status}/${detRes.status})`);
    const [ext, details] = await Promise.all([extRes.json(), detRes.json()]);
    if (!/^tt\d+$/.test(ext.imdb_id)) throw new Error("TMDB не вернул IMDb ID фильма");
    const record = {
      imdbId: ext.imdb_id,
      title: details.title || details.original_title,
      year: Number(details.release_date?.slice(0, 4))
    };
    imdbCache[key] = record;
    saveImdbCache();
    return record;
  })();
  metadataPending.set(key, pending);
  try { return await pending; } finally { metadataPending.delete(key); }
}

/**
 * Поиск прямых HTTP-потоков через @movie-web/providers.
 */
async function findDirectProviderStreams(tmdbId, imdbId, title, year) {
  if (!title || !year) return [];
  const controller = new AbortController();
  let timer;
  try {
    const fetcher = providers.makeStandardFetcher((url, options) => fetchWithTimeout(url, {
      ...options, signal: controller.signal
    }));
    const streamProviders = providers.makeProviders({
      fetcher, proxiedFetcher: fetcher, target: providers.targets.ANY
    });
    const output = await Promise.race([
      streamProviders.runAll({ media: { type: "movie", title, releaseYear: year, tmdbId: String(tmdbId), imdbId } }),
      new Promise((_, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new Error("Providers timeout")); }, 12000);
      })
    ]);
    const stream = output?.stream;
    if (!stream) return [];
    const headers = Object.fromEntries(Object.entries({ ...stream.preferredHeaders, ...stream.headers })
      .map(([key, value]) => [key.toLowerCase(), value]));
    const referer = headers.referer || "";
    if (stream.type === "hls" && stream.playlist) {
      return [{ label: "Источник 1 (HLS)", url: buildProxyUrl(stream.playlist, referer, headers), type: "hls", quality: "Auto" }];
    }
    for (const quality of ["1080", "720", "480", "360", "unknown"]) {
      const file = stream.qualities?.[quality];
      if (file?.url && file.type === "mp4") {
        return [{ label: `Источник 1 (${quality === "unknown" ? "MP4" : quality + "p"})`,
          url: buildProxyUrl(file.url, referer, headers), type: "mp4", quality }];
      }
    }
    return [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

/**
 * Поиск гарантированной раздачи 720p/1080p через YTS API по imdbId.
 */
async function findYtsTorrentStream(imdbId) {
  if (!imdbId) return null;

  for (const mirror of YTS_MIRRORS) {
    try {
      const url = `${mirror}?query_term=${encodeURIComponent(imdbId)}`;
      const res = await fetchWithTimeout(url, {}, 5000);
      if (!res.ok) continue;

      const data = await res.json();
      const movie = data?.data?.movies?.find((m) => m.imdb_code === imdbId);
      const torrents = Array.isArray(movie?.torrents) ? movie.torrents : [];
      if (!torrents.length) continue;

      // Выбираем 720p или 1080p с максимальным числом сидов (720p быстрее буферизуется)
      const candidates = torrents.filter((t) => (t.quality === "720p" || t.quality === "1080p") && !/265|hevc|av1/i.test(t.video_codec || t.codec || ""));
      const pool = candidates.filter((t) => /^[a-f0-9]{40}$/i.test(t.hash));
      pool.sort((a, b) => (b.seeds || 0) - (a.seeds || 0));

      const best = pool.find((t) => t.quality === "720p" && (t.seeds || 0) > 0) || pool[0];
      if (!best?.hash) continue;

      const trackerParams = TRACKERS.map((tr) => `&tr=${encodeURIComponent(tr)}`).join("");
      const magnet = `magnet:?xt=urn:btih:${best.hash}&dn=${encodeURIComponent(movie.title || imdbId)}${trackerParams}`;

      return {
        label: `Источник 2 (${best.quality} P2P)`,
        url: `/api/torrent-stream?magnet=${encodeURIComponent(magnet)}`,
        type: "mp4",
        quality: best.quality,
        seeds: best.seeds || 0
      };
    } catch {
      // Переходим к следующему зеркалу YTS
    }
  }
  return null;
}

/**
 * GET /api/stream?tmdbId=...
 */
async function handleApiStream(reqUrl, res) {
  const tmdbId = reqUrl.searchParams.get("tmdbId");
  if (!/^[1-9]\d*$/.test(tmdbId || "")) {
    return sendJson(res, 400, { sources: [], error: "Не указан tmdbId" });
  }

  if (currentMovieId !== tmdbId) {
    currentMovieId = tmdbId;
    stopActiveTorrent();
  }
  const meta = await resolveExactMovieIds(tmdbId);
  const imdbId = meta.imdbId;

  const [directSources, ytsSource] = await Promise.all([
    findDirectProviderStreams(tmdbId, imdbId, meta.title, meta.year),
    findYtsTorrentStream(imdbId)
  ]);

  const sources = [...directSources];
  if (ytsSource) {
    sources.push(ytsSource);
  }

  if (!sources.length) {
    return sendJson(res, 200, {
      sources: [],
      imdbId,
      error: "Потоки для этого фильма временно недоступны."
    });
  }

  return sendJson(res, 200, { sources, imdbId });
}

/**
 * Получает или запускает единственный активный торрент (уничтожая предыдущий).
 */
let currentMovieId = "";
let torrentReady = null;
export function stopActiveTorrent() {
  const previous = activeTorrent;
  activeTorrent = null;
  activeTorrentMagnet = "";
  torrentReady = null;
  if (previous && !previous.destroyed) previous.destroy({ destroyStore: true });
}

// WebTorrent 3.0.21: отложенные события ut_metadata приходят после destroy(),
// когда torrent.client уже null. Локальная защита без правки node_modules.
export function protectTorrentLifecycle(torrent) {
  const debug = torrent._debug;
  torrent._debug = function (...args) {
    if (this.client) return debug.apply(this, args);
  };
  torrent.on("wire", (wire) => {
    for (const [extension, events] of [[wire.ut_metadata, ["metadata", "warning"]], [wire.ut_pex, ["peer", "dropped"]]]) {
      if (!extension) continue;
      for (const event of events) {
        for (const listener of extension.listeners(event)) {
          extension.off(event, listener);
          extension.on(event, (...args) => {
            if (!torrent.destroyed) listener.apply(extension, args);
          });
        }
      }
    }
  });
}

export function getOrStartTorrent(magnet) {
  if (activeTorrent && activeTorrentMagnet === magnet && !activeTorrent.destroyed) return torrentReady;
  stopActiveTorrent();
  const torrent = wtClient.add(magnet, { destroyStoreOnDestroy: true, deselect: true, addUID: true });
  protectTorrentLifecycle(torrent);
  activeTorrent = torrent;
  activeTorrentMagnet = magnet;
  // Обработчик остаётся и после ready: ошибки пиров не должны обрушать HTTP-сервер.
  torrent.on("error", (err) => console.error("Torrent:", err.message));
  torrentReady = new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      torrent.off("ready", ready);
      torrent.off("error", fail);
      torrent.off("close", closed);
    };
    const ready = () => { cleanup(); resolve(torrent); };
    const fail = (err) => { cleanup(); reject(err); };
    const closed = () => fail(new Error("Торрент остановлен при смене фильма"));
    const timer = setTimeout(() => {
      fail(new Error("Таймаут подключения к пирам торрента"));
      if (activeTorrent === torrent) stopActiveTorrent();
    }, 20000);
    torrent.once("ready", ready);
    torrent.once("error", fail);
    torrent.once("close", closed);
    if (torrent.ready) ready();
  });
  return torrentReady;
}

export function parseByteRange(range, size) {
  if (!range) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!match || (!match[1] && !match[2]) || size <= 0) return false;
  const first = match[1] ? Number(match[1]) : null;
  const last = match[2] ? Number(match[2]) : null;
  if ((first !== null && !Number.isSafeInteger(first)) || (last !== null && !Number.isSafeInteger(last))) return false;
  const start = first === null ? Math.max(0, size - last) : first;
  const end = first === null || last === null ? size - 1 : Math.min(last, size - 1);
  if (start >= size || end < start) return false;
  return { start, end };
}

async function handleTorrentStream(req, reqUrl, res) {
  const magnet = reqUrl.searchParams.get("magnet");
  if (!magnet?.startsWith("magnet:?") || !/^urn:btih:(?:[a-f0-9]{40}|[a-z2-7]{32})$/i.test(new URL(magnet).searchParams.get("xt") || "")) {
    return sendJson(res, 400, { error: "Invalid magnet" });
  }
  const torrent = await getOrStartTorrent(magnet);
  if (res.destroyed) return;
  // Самый большой MP4: не принимаем трейлер/sample и не выдаём MKV за MP4.
  const file = torrent.files.filter((f) => /\.mp4$/i.test(f.name)).sort((a, b) => b.length - a.length)[0];
  if (!file) {
    stopActiveTorrent();
    return sendJson(res, 404, { error: "MP4-файл не найден в раздаче" });
  }
  const range = parseByteRange(req.headers.range, file.length);
  if (range === false) {
    res.writeHead(416, { "Content-Range": `bytes */${file.length}` });
    return res.end();
  }
  const { start, end } = range || { start: 0, end: file.length - 1 };
  const headers = { "Content-Type": "video/mp4", "Content-Length": end - start + 1, "Accept-Ranges": "bytes" };
  if (range) headers["Content-Range"] = `bytes ${start}-${end}/${file.length}`;
  res.writeHead(range ? 206 : 200, headers);
  if (req.method === "HEAD") return res.end();
  const stream = file.createReadStream({ start, end });
  // req.close означает завершение запроса, res.close — отключение зрителя.
  res.once("close", () => stream.destroy());
  const closed = () => stream.destroy(new Error("Торрент остановлен"));
  torrent.once("close", closed);
  try { await pipeline(stream, res); } finally { torrent.off("close", closed); }
}

const subtitlePending = new Map();
const SUBS_CACHE_VERSION = 2;
export function rankReleases(list) {
  const score = (item) => /web[ ._-]?dl|blu[ ._-]?ray/i.test(
    [item.display, item.release, item.releaseName, item.fileName, item.subtitleFileName]
      .map((value) => typeof value === "object" ? JSON.stringify(value) : value || "").join(" ")
  ) ? 1 : 0;
  return [...list].sort((a, b) => score(b) - score(a));
}

async function downloadSubtitles(imdbId) {
  const cacheFile = path.join(SUBS_CACHE_DIR, `${imdbId}.json`);
  try {
    const cached = JSON.parse(await fs.promises.readFile(cacheFile, "utf8"));
    if (cached.version === SUBS_CACHE_VERSION && cached.imdbId === imdbId && cached.cues?.length &&
        Date.now() - cached.cachedAt < (cached.complete ? 30 * 86400000 : 3600000)) return cached;
  } catch { /* Нет кэша либо он повреждён. */ }
  const keyParam = WYZIE_API_KEY ? `&key=${encodeURIComponent(WYZIE_API_KEY)}` : "";
  const response = await fetchWithTimeout(`https://sub.wyzie.ru/search?id=${imdbId}${keyParam}`, {}, 8000);
  if (!response.ok) throw new Error(response.status === 401 ? "Wyzie Subs: нужен действующий WYZIE_API_KEY (HTTP 401)" : `Wyzie Subs: HTTP ${response.status}`);
  const data = await response.json();
  const list = Array.isArray(data) ? data : data.subtitles || data.results || [];
  const load = async (languages) => {
    const candidates = rankReleases(list.filter((item) => languages.includes(String(item.language || item.lang || "").toLowerCase()) && item.url));
    for (const candidate of candidates.slice(0, 3)) {
      try {
        const result = await fetchWithTimeout(candidate.url, {}, 6000);
        if (!result.ok) continue;
        const bytes = await result.arrayBuffer();
        const charset = /charset=([^;\s]+)/i.exec(result.headers.get("content-type") || "")?.[1] || candidate.encoding || "utf-8";
        const cues = parseSubtitleText(new TextDecoder(charset).decode(bytes));
        if (cues.length) return cues;
      } catch { /* Пробуем следующий релиз того же языка. */ }
    }
    return [];
  };
  const [en, ru] = await Promise.all([load(["en", "eng", "english"]), load(["ru", "rus", "russian"])]);
  const payload = { version: SUBS_CACHE_VERSION, cachedAt: Date.now(), imdbId,
    source: "Wyzie Subs", complete: Boolean(en.length && ru.length),
    tracks: { en, ru }, cues: pairDualSubtitles(en, ru) };
  if (payload.cues.length) {
    const temp = `${cacheFile}.tmp`;
    await fs.promises.writeFile(temp, JSON.stringify(payload));
    await fs.promises.rename(temp, cacheFile);
  }
  return payload;
}

async function handleApiSubtitles(reqUrl, res) {
  const tmdbId = reqUrl.searchParams.get("tmdbId");
  if (tmdbId && !/^[1-9]\d*$/.test(tmdbId)) return sendJson(res, 400, { error: "Invalid tmdbId", cues: [] });
  // При наличии TMDB ID каталог/клиент не может подменить точное соответствие.
  const imdbId = tmdbId ? (await resolveExactMovieIds(tmdbId)).imdbId : reqUrl.searchParams.get("imdbId");
  if (!/^tt\d+$/.test(imdbId || "")) return sendJson(res, 400, { error: "Invalid imdbId", cues: [] });
  if (!subtitlePending.has(imdbId)) subtitlePending.set(imdbId, downloadSubtitles(imdbId));
  try { return sendJson(res, 200, await subtitlePending.get(imdbId)); }
  finally { subtitlePending.delete(imdbId); }
}

/**
 * GET /api/proxy?url=...&referer=...
 */
async function handleApiProxy(req, reqUrl, res) {
  const targetUrl = reqUrl.searchParams.get("url");
  const referer = reqUrl.searchParams.get("referer") || "";
  if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) return sendJson(res, 400, { error: "Invalid proxy url" });
  let supplied;
  try { supplied = JSON.parse(reqUrl.searchParams.get("headers") || "{}"); }
  catch { return sendJson(res, 400, { error: "Invalid proxy headers" }); }
  const headers = { "User-Agent": DEFAULT_UA };
  // Передаём только заголовки воспроизведения, не hop-by-hop HTTP-заголовки.
  for (const [key, value] of Object.entries(supplied || {})) {
    if (/^(referer|origin|user-agent|cookie|authorization|accept|x-[a-z0-9-]+)$/i.test(key) && typeof value === "string") headers[key.toLowerCase()] = value;
  }
  if (referer) {
    headers.referer = referer;
    try { headers.origin ||= new URL(referer).origin; } catch { /* Referer без Origin. */ }
  }
  if (req.headers.range) headers.Range = req.headers.range;
  if (req.headers["if-range"]) headers["If-Range"] = req.headers["if-range"];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  res.once("close", () => controller.abort());
  try {
    const upstream = await fetchWithTimeout(targetUrl, { headers, signal: controller.signal, method: req.method });
    const contentType = upstream.headers.get("content-type") || "application/octet-stream";
    const isM3u8 = /\.m3u8(?:$|\?)/i.test(upstream.url || targetUrl) || /mpegurl/i.test(contentType);
    if (isM3u8 && upstream.ok && req.method !== "HEAD") {
      const text = await upstream.text();
      res.writeHead(upstream.status, { "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8", "Cache-Control": "no-cache" });
      return res.end(rewriteM3u8(text, upstream.url || targetUrl, referer, supplied));
    }
    clearTimeout(timer); // MP4 передаётся потоком и может идти несколько часов.
    const outgoing = { "Content-Type": contentType };
    for (const key of ["content-range", "accept-ranges", "etag", "last-modified"]) {
      if (upstream.headers.has(key)) outgoing[key] = upstream.headers.get(key);
    }
    if (!upstream.headers.has("content-encoding") && upstream.headers.has("content-length")) outgoing["Content-Length"] = upstream.headers.get("content-length");
    res.writeHead(upstream.status, outgoing);
    if (!upstream.body || req.method === "HEAD") return res.end();
    await pipeline(Readable.fromWeb(upstream.body), res);
  } finally { clearTimeout(timer); }
}

function serveStatic(reqUrl, res) {
  let reqPath = decodeURIComponent(reqUrl.pathname);
  if (reqPath === "/") reqPath = "/index.html";

  const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, "");
  const fullPath = path.join(__dirname, safePath);

  if (!(fullPath === path.join(__dirname, "index.html") || fullPath.startsWith(path.join(__dirname, "src") + path.sep))) {
    res.writeHead(403);
    return res.end("Forbidden");
  }

  fs.readFile(fullPath, (err, content) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Not Found");
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
    return res.end(content);
  });
}

function getLanIp() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === "IPv4" && !net.internal) {
        return net.address;
      }
    }
  }
  return "localhost";
}

export const server = http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Expose-Headers", "Content-Range, Accept-Ranges, Content-Length");
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Range, If-Range"
    });
    return res.end();
  }
  if (!["GET", "HEAD"].includes(req.method)) return sendJson(res, 405, { error: "Method not allowed" });
  try {
    const reqUrl = new URL(req.url || "/", "http://localhost");
    if (reqUrl.pathname === "/api/health") return sendJson(res, 200, { ok: true });
    if (reqUrl.pathname === "/api/stream") return await handleApiStream(reqUrl, res);
    if (reqUrl.pathname === "/api/torrent-stream") return await handleTorrentStream(req, reqUrl, res);
    if (reqUrl.pathname === "/api/subtitles") return await handleApiSubtitles(reqUrl, res);
    if (reqUrl.pathname === "/api/proxy") return await handleApiProxy(req, reqUrl, res);
    return serveStatic(reqUrl, res);
  } catch (error) {
    if (res.destroyed) return;
    if (res.headersSent) return res.destroy(error);
    return sendJson(res, 502, { error: error.message, sources: [], cues: [] });
  }
});

export async function shutdown() {
  stopActiveTorrent();
  server.closeAllConnections();
  await Promise.all([
    new Promise((resolve) => server.close(resolve)),
    new Promise((resolve) => wtClient.destroy(resolve))
  ]);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  server.on("error", (err) => { console.error("HTTP server:", err.message); shutdown().finally(() => { process.exitCode = 1; }); });
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`CineLevel server running:`);
    console.log(`  Local:   http://localhost:${PORT}`);
    console.log(`  Network: http://${getLanIp()}:${PORT}`);
  });
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => shutdown().finally(() => process.exit(0)));
}
