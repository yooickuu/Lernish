import { authHeaders } from './account.js';
import { REQUIRE_ACCESS } from '../firebase-config.js';
import { MEDIA_PROXY_URL as PROXY_WORKER_URL } from '../config.js';
export function prepareVideoStreams() {
  if (!PROXY_WORKER_URL) return;
  const origin = new URL(PROXY_WORKER_URL, location.href).origin;
  if (origin === location.origin || [...document.querySelectorAll('link[rel="preconnect"]')].some(link => link.href === origin + '/')) return;
  const link = document.createElement('link');
  link.rel = 'preconnect';
  link.crossOrigin = 'anonymous';
  link.href = origin;
  document.head.append(link);
}
export const streamKey = m => `${m.type || 'movie'}:${m.tmdbId}:${m.season || 0}:${m.episode || 0}`;
export function proxyUrl(url, headers = {}) {
  if (!PROXY_WORKER_URL) return url;
  const params = new URLSearchParams({ url, headers: JSON.stringify(headers) });
  return `${PROXY_WORKER_URL.replace(/\/$/, '')}/proxy?${params}`;
}
export function normalizeStream(stream) {
  const headers = { ...stream.preferredHeaders, ...stream.headers };
  if (stream.type === 'hls' && stream.playlist) return { type:'hls', url:proxyUrl(stream.playlist,headers) };
  if (stream.type === 'file') {
    for (const q of ['1080','720','480','360','unknown']) {
      if(stream.qualities?.[q]?.type==='mp4') return {type:'mp4',url:proxyUrl(stream.qualities[q].url,headers)};
    }
  }
  return null;
}
export const providers = REQUIRE_ACCESS ? ['hexa','vidlink'] : ['direct','hexa','vidlink'];

export async function resolveVideoStreams(movie, { signal, provider = 'hexa', refresh = false } = {}) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, 18000);
  signal?.addEventListener('abort', abort, {once:true});
  try {
    signal?.throwIfAborted();
    const options = {signal:controller.signal, cache:'no-store'};
    if (provider === 'direct' && !REQUIRE_ACCESS) {
      const response = await fetch(new URL('../data/streams.json', import.meta.url), options);
      const links = response.ok ? (await response.json())[streamKey(movie)] || [] : [];
      return links.filter(s => /^https:\/\//.test(s.url) && ['mp4','hls'].includes(s.type))
        .map(s => ({...s,url:proxyUrl(s.url,s.headers || {})}));
    }
    if (!PROXY_WORKER_URL) return [];
    const params = new URLSearchParams({tmdbId:movie.tmdbId,type:movie.type || 'movie',provider});
    if (refresh) params.set('refresh','1');
    if (movie.type === 'tv') {params.set('season',movie.season);params.set('episode',movie.episode);}
    // Token refresh can outlive the request budget too.
    options.headers = await Promise.race([authHeaders(), new Promise((_,reject) =>
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason), {once:true}))]);
    const response = await fetch(PROXY_WORKER_URL.replace(/\/$/,'') + '/resolve?' + params, options);
    if (!response.ok) return [];
    const data = await response.json();
    return (data.sources || []).filter(s => /^https?:\/\//.test(s.url) && ['mp4','hls'].includes(s.type));
  } catch { return []; }
  finally {clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}
