import { TMDB_API_KEY, TMDB_BASE_URL, TMDB_IMAGE_BASE, TMDB_IMAGE_HIGH } from "../config.js";

import { readCache, writeCache, fetchTimed } from "./cache.js";

/**
 * Создаёт SVG-заглушку постера на случай, если изображение недоступно.
 */
export function createPosterPlaceholder(title) {
  const safeTitle = String(title || "Lernish")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .slice(0, 42);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="500" height="750" viewBox="0 0 500 750">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#1a2035"/>
        <stop offset="100%" stop-color="#0b0d12"/>
      </linearGradient>
    </defs>
    <rect width="500" height="750" fill="url(#g)"/>
    <circle cx="250" cy="310" r="56" fill="rgba(99,102,241,0.2)" stroke="#818cf8" stroke-width="3"/>
    <polygon points="236,286 278,310 236,334" fill="#818cf8"/>
    <text x="250" y="430" text-anchor="middle" fill="#f4f6fb" font-family="Inter, sans-serif" font-size="24" font-weight="700">${safeTitle}</text>
  </svg>`;

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export async function tmdbRequest(route, { signal } = {}) {
  const cacheKey = `tmdb:en:v2:${route}`;
  const cached = readCache(cacheKey);
  if (cached) return cached;
  const separator = route.includes("?") ? "&" : "?";
  const response = await fetchTimed(`${TMDB_BASE_URL}/${route}${separator}api_key=${TMDB_API_KEY}&language=en-US`, { signal });
  return writeCache(cacheKey, JSON.parse(response.body), 7 * 86400000);
}
export async function fetchMovieDetails(movie, options = {}) {
  if (!movie?.tmdbId) return movie;
  try {
    const type = movie.type === "tv" ? "tv" : "movie";
    const data = await tmdbRequest(`${type}/${movie.tmdbId}?append_to_response=external_ids,images,keywords&include_image_language=en,null`, options);
    const poster = data.images?.posters?.find(p=>p.iso_639_1 === "en")?.file_path;
    return { ...movie, type,
      genres:data.genres||movie.genres||[],keywords:data.keywords?.keywords||data.keywords?.results||movie.keywords||[],
      titleEn: data.title || data.name || movie.titleEn,
      poster: poster ? `${TMDB_IMAGE_BASE}${poster}` : movie.poster,
      posterHigh: poster ? `${TMDB_IMAGE_HIGH}${poster}` : movie.poster,
      description: data.overview || movie.description,
      runtimeMinutes: data.runtime || data.episode_run_time?.[0] || movie.runtimeMinutes || parseInt(movie.duration) || 0,
      imdbId: data.imdb_id || data.external_ids?.imdb_id || movie.imdbId || "",
      seasons: data.seasons?.filter(s => s.season_number > 0 && s.episode_count > 0) || movie.seasons
    };
  } catch { return movie; }
}
export async function resolveImdb(movie, options = {}) {
  if (movie.imdbId) return movie.imdbId;
  const data = await tmdbRequest(`${movie.type === "tv" ? "tv" : "movie"}/${movie.tmdbId}/external_ids`, options);
  if (!/^tt\d+$/.test(data.imdb_id || "")) throw new Error("Movie information not found");
  return data.imdb_id;
}
export async function loadSeason(movie, season, options = {}) {
  const data = await tmdbRequest(`tv/${movie.tmdbId}/season/${season}`, options);
  return (data.episodes || []).map(e=>({...e,seasonTmdbId:data.id})).filter(e => e.episode_number > 0 && (!e.air_date || e.air_date <= new Date().toISOString().slice(0,10)));
}
