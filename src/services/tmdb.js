import { TMDB_API_KEY, TMDB_BASE_URL, TMDB_IMAGE_BASE, TMDB_IMAGE_HIGH } from "../config.js";

const tmdbCache = new Map();

/**
 * Создаёт SVG-заглушку постера на случай, если изображение недоступно.
 */
export function createPosterPlaceholder(title) {
  const safeTitle = String(title || "CineLevel")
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

/**
 * Подтягивает актуальные метаданные и постер с TMDB API по tmdbId.
 * При отсутствии сети или ошибке возвращает локальные данные фильма.
 */
export async function fetchMovieDetails(movie) {
  if (!movie || !movie.tmdbId) return movie;

  if (tmdbCache.has(movie.tmdbId)) {
    return { ...movie, ...tmdbCache.get(movie.tmdbId) };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3500);

  try {
    const url = `${TMDB_BASE_URL}/movie/${movie.tmdbId}?api_key=${TMDB_API_KEY}&language=ru-RU`;
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) {
      throw new Error(`TMDB HTTP ${response.status}`);
    }

    const data = await response.json();
    const enriched = {
      poster: data.poster_path ? `${TMDB_IMAGE_BASE}${data.poster_path}` : movie.poster,
      posterHigh: data.poster_path ? `${TMDB_IMAGE_HIGH}${data.poster_path}` : movie.poster,
      description: data.overview && data.overview.trim().length > 20 ? data.overview : movie.description,
      rating: typeof data.vote_average === "number" && data.vote_average > 0
        ? Number(data.vote_average.toFixed(1))
        : movie.rating,
      duration: data.runtime ? `${data.runtime} мин` : movie.duration,
      imdbId: data.imdb_id || movie.imdbId || null
    };

    tmdbCache.set(movie.tmdbId, enriched);
    return { ...movie, ...enriched };
  } catch {
    return {
      ...movie,
      posterHigh: movie.poster
    };
  } finally {
    clearTimeout(timeout);
  }
}
