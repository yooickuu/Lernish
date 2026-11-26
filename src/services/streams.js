import { apiUrl, fetchApi } from './api.js';

export async function resolveVideoStreams(movie, options = {}) {
  if (!movie?.tmdbId) return { sources: [], error: 'Не указан tmdbId фильма' };
  try {
    const data = await fetchApi(`/api/stream?tmdbId=${encodeURIComponent(movie.tmdbId)}`, options);
    return {
      sources: (Array.isArray(data.sources) ? data.sources : []).map(source => ({
        ...source,
        url: source.url.startsWith('/api/') ? apiUrl(source.url) : source.url
      })),
      error: data.error || ''
    };
  } catch (error) {
    return { sources: [], error: error.message };
  }
}
