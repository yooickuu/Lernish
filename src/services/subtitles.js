import { authHeaders } from './account.js';
import { readCache, writeCache, fetchTimed } from "./cache.js";
import { resolveImdb } from "./tmdb.js";
import { WYZIE_SUBS_URL, WYZIE_API_KEY, MEDIA_PROXY_URL as PROXY_WORKER_URL } from "../config.js";
import { MYMEMORY_API_URL } from "../config.js";

const sentenceCache = new Map();
const pendingSentences = new Map();

/**
 * Точно переводит таймкоды WebVTT и SRT (HH:MM:SS.mmm, HH:MM:SS,mmm, MM:SS.mmm) в секунды.
 */
export function parseTimestamp(ts) {
  if (!ts || typeof ts !== "string") return NaN;
  const clean = ts.trim().replace(",", ".");
  const parts = clean.split(":");
  if (parts.length === 3) {
    const hours = Number(parts[0]);
    const minutes = Number(parts[1]);
    const seconds = Number(parts[2]);
    if (![hours, minutes, seconds].every(Number.isFinite) || hours < 0 || minutes < 0 || minutes >= 60 || seconds < 0 || seconds >= 60) return NaN;
    return hours * 3600 + minutes * 60 + seconds;
  }
  if (parts.length === 2) {
    const minutes = Number(parts[0]);
    const seconds = Number(parts[1]);
    if (![minutes, seconds].every(Number.isFinite) || minutes < 0 || seconds < 0 || seconds >= 60) return NaN;
    return minutes * 60 + seconds;
  }
  return NaN;
}

/**
 * Очищает текст реплики от HTML-тегов (<i>, <b>, <font>) и ASS-кодов ({\an8}).
 */
export function cleanSubtitleLine(raw) {
  if (!raw || typeof raw !== "string") return "";
  return raw
        .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/<[^>]+>/g, "")
    .replace(/\{\\[^}]+\}/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Парсит WebVTT или SRT в массив реплик { start, end, text }.
 */
export function parseSubtitleText(rawText) {
  if (!rawText || typeof rawText !== "string") return [];

  const normalized = rawText.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const blocks = normalized.split(/\n\s*\n/);
  const cues = [];

  for (const block of blocks) {
    const lines = block.trim().split("\n").filter(Boolean);
    if (!lines.length) continue;

    const timeLineIdx = lines.findIndex((line) => line.includes("-->"));
    if (timeLineIdx === -1) continue;

    const timeLine = lines[timeLineIdx];
    const [leftPart, rightPart] = timeLine.split("-->");
    if (!leftPart || !rightPart) continue;

    const startRaw = leftPart.trim().split(/\s+/)[0];
    const endRaw = rightPart.trim().split(/\s+/)[0];
    const start = parseTimestamp(startRaw);
    const end = parseTimestamp(endRaw);

    const text = cleanSubtitleLine(lines.slice(timeLineIdx + 1).join(" "));

    if (text && Number.isFinite(start) && Number.isFinite(end) && end > start) {
      cues.push({ start, end, text });
    }
  }

  return cues.sort((a, b) => a.start - b.start);
}

/**
 * Сопоставляет английскую и русскую дорожки по пересечению временных интервалов.
 */
export function pairDualSubtitles(enCues, ruCues) {
  if (!ruCues.length) {
    return enCues.map((enCue) => ({
      start: enCue.start,
      end: enCue.end,
      en: enCue.text,
      ru: ""
    }));
  }

  return enCues.map((enCue) => {
    let bestRu = null;
    let bestOverlap = 0;

    for (const ruCue of ruCues) {
      if (ruCue.end < enCue.start - 1.2) continue;
      if (ruCue.start > enCue.end + 1.2) break;

      const overlap = Math.min(enCue.end, ruCue.end) - Math.max(enCue.start, ruCue.start);
      if (overlap >= Math.min(enCue.end - enCue.start, ruCue.end - ruCue.start) * 0.25 && overlap > bestOverlap) {
        bestOverlap = overlap;
        bestRu = ruCue;
      }
    }

    if (!bestRu) {
      const enMid = (enCue.start + enCue.end) / 2;
      let minDist = 1.0;
      for (const ruCue of ruCues) {
        if (ruCue.end < enCue.start - 1.2) continue;
        if (ruCue.start > enCue.end + 1.2) break;
        const ruMid = (ruCue.start + ruCue.end) / 2;
        const dist = Math.abs(enMid - ruMid);
        if (dist < minDist) {
          minDist = dist;
          bestRu = ruCue;
        }
      }
    }

    return {
      start: enCue.start,
      end: enCue.end,
      en: enCue.text,
      ru: bestRu ? bestRu.text : ""
    };
  });
}

/**
 * Загружает очищенные и закэшированные EN+RU субтитры напрямую из Wyzie по IMDb ID и номеру эпизода.
 */
export function rankReleases(list) {
  const score = s => {
    const name = [s.release,s.releaseName,s.fileName,s.subtitleFileName,...(s.releases||[])].join(' ');
    const flags = [...(s.match?.reasons||[]),...(s.quality?.flags||[])];
    if(flags.some(f=>['wrong_episode','wrong_season','wrong_language','bad_timing','edition_mismatch'].includes(f)))return -1000;
    return Number(s.match?.score||0)*3 + Number(s.rank?.score||0) + Number(s.quality?.score||0)
      + (/web[ ._-]?dl|blu[ ._-]?ray/i.test(name)?20:0)
      - (s.ai||s.machine?100:0) - (s.isHearingImpaired?5:0);
  };
  return [...list].filter(s=>score(s)>-1000).sort((a,b)=>score(b)-score(a));
}
export async function loadSubtitlesForMovie(movie, { signal, onEnglish } = {}) {
  try {
    const imdbId = await resolveImdb(movie, { signal });
    const key = `subs:v2:${imdbId}:${movie.season || 0}:${movie.episode || 0}`;
    const cached = readCache(key);
    if (cached) { onEnglish?.(cached.cues); return cached; }
    const params = new URLSearchParams({ type:movie.type||"movie", id: imdbId, format: "srt,vtt", encoding: "utf-8", language: "en,ru", machine: "exclude" });
    if(movie.videoFileName)params.set("video",movie.videoFileName);
    if (movie.type === "tv") { params.set("season", movie.season); params.set("episode", movie.episode); }
    if (!PROXY_WORKER_URL) params.set("key", WYZIE_API_KEY);
    const base = PROXY_WORKER_URL ? `${PROXY_WORKER_URL.replace(/\/$/, "")}/subs` : WYZIE_SUBS_URL;
    const response = await fetchTimed(`${base}?${params}`, { signal, headers:PROXY_WORKER_URL?await authHeaders():{} });
    const data = JSON.parse(response.body);
    const list = Array.isArray(data) ? data : data.subtitles || data.results || [];
    const load = async languages => {
      const candidates = rankReleases(list.filter(s=>languages.includes(String(s.language||s.lang||"").toLowerCase().split("-")[0]) && s.url));
      for (const candidate of candidates.slice(0,2)) {
        if(signal?.aborted) return [];
        try {
          const url = candidate.url.includes("/proxy?") && PROXY_WORKER_URL && new URL(candidate.url).origin===new URL(PROXY_WORKER_URL).origin ? candidate.url : PROXY_WORKER_URL ? `${PROXY_WORKER_URL.replace(/\/$/, "")}/proxy?url=${encodeURIComponent(candidate.url)}` : candidate.url;
          const r = await fetchTimed(url, { signal }, 6000);
          const cues = parseSubtitleText(r.body);
          if(cues.length) return cues;
        } catch { /* Следующий релиз того же языка. */ }
      }
      return [];
    };
    let englishCues = [];
    const [en,ru] = await Promise.all([
      load(["en","eng"]).then(cues=>{
        englishCues=pairDualSubtitles(cues,[]);
        if(cues.length&&!signal?.aborted){
          writeCache(key,{cues:englishCues,source:"Субтитры"},30*60000);
          onEnglish?.(englishCues);
        }
        return cues;
      }),
      load(["ru","rus"])
    ]);
    // Keep cue identities: a late Russian download must not close the word popover.
    const paired=pairDualSubtitles(en,ru);
    englishCues.forEach((cue,i)=>{cue.ru=paired[i].ru});
    const result = { cues:englishCues,source:en.length ? "Субтитры" : "Субтитры недоступны" };
    if(result.cues.length&&!signal?.aborted) writeCache(key,result,ru.length ? 7*86400000 : 30*60000);
    return result;
  } catch { return { cues:[],source:"Субтитры недоступны" }; }
}

/**
 * Резервный перевод целого предложения, если русская дорожка отсутствует.
 */
export function translateSentence(sentence) {
  const key = (sentence || '').trim();
  if (pendingSentences.has(key)) return pendingSentences.get(key);
  const pending = translateSentenceOnce(key).finally(() => pendingSentences.delete(key));
  pendingSentences.set(key, pending);
  return pending;
}
async function translateSentenceOnce(sentence) {
  const clean = (sentence || "").trim();
  if (!clean) return "";
  if (sentenceCache.has(clean)) return sentenceCache.get(clean);
  const stored = readCache(`sentence:v2:${clean}`);
  if(stored) return stored;

  try {
    const url = `${MYMEMORY_API_URL}?q=${encodeURIComponent(clean)}&langpair=en|ru`;
    const res = await fetchTimed(url, {}, 5000);
    const data = JSON.parse(res.body);
    const text = data?.responseData?.translatedText?.trim() || "";
    if (text && /[а-яё]/i.test(text) && text.toLowerCase()!==clean.toLowerCase()) { sentenceCache.set(clean, text); writeCache(`sentence:v2:${clean}`,text,30*86400000); }
    return /[а-яё]/i.test(text)?text:"";
  } catch {
    return "";
  }
}
