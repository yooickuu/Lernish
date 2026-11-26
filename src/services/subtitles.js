import { fetchApi } from "./api.js";
import { MYMEMORY_API_URL } from "../config.js";

const subtitleCache = new Map();
const sentenceCache = new Map();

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
      if (ruCue.end < enCue.start) continue;
      if (ruCue.start > enCue.end) break;

      const overlap = Math.min(enCue.end, ruCue.end) - Math.max(enCue.start, ruCue.start);
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        bestRu = ruCue;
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
 * Загружает очищенные и закэшированные EN+RU субтитры строго по imdbId через /api/subtitles.
 */
export async function loadSubtitlesForMovie(movie, options = {}) {
  if (!movie || !movie.tmdbId) return { cues: [], source: "" };

  const cacheKey = String(movie.tmdbId);
  if (subtitleCache.has(cacheKey)) {
    return subtitleCache.get(cacheKey);
  }

  const params = new URLSearchParams({
    tmdbId: String(movie.tmdbId)
  });

  try {
    const data = await fetchApi(`/api/subtitles?${params.toString()}`, options);
    let cues = [];

    if (Array.isArray(data.cues) && data.cues.length) {
      cues = data.cues.filter(c => Number.isFinite(c.start) && Number.isFinite(c.end) && c.end > c.start)
        .map(c => ({ ...c, en: cleanSubtitleLine(c.en), ru: cleanSubtitleLine(c.ru) }));
    } else {
      const enCues = parseSubtitleText(data.enText || "");
      const ruCues = parseSubtitleText(data.ruText || "");
      cues = pairDualSubtitles(enCues, ruCues);
    }

    const result = {
      cues,
      source: data.source || (cues.length ? "EN+RU" : "Субтитры не найдены")
    };
    if (cues.length && data.complete) subtitleCache.set(cacheKey, result);
    return result;
  } catch (error) {
    return { cues: [], source: error.message };
  }
}

/**
 * Резервный перевод целого предложения, если русская дорожка отсутствует.
 */
export async function translateSentence(sentence) {
  const clean = (sentence || "").trim();
  if (!clean) return "";
  if (sentenceCache.has(clean)) return sentenceCache.get(clean);

  try {
    const url = `${MYMEMORY_API_URL}?q=${encodeURIComponent(clean)}&langpair=en|ru`;
    const res = await fetch(url);
    if (!res.ok) return "";
    const data = await res.json();
    const text = data?.responseData?.translatedText?.trim() || "";
    if (text) sentenceCache.set(clean, text);
    return text;
  } catch {
    return "";
  }
}
