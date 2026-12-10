import { authHeaders, account } from './account.js';
import { REQUIRE_ACCESS } from '../firebase-config.js';
import { MEDIA_PROXY_URL as PROXY_WORKER_URL } from '../config.js';
import { readCache, writeCache, dropCache, fetchTimed } from './cache.js';
let manifest;
const warming = new Map();
const cacheKey = movie => `stream:v12:${account.user?.uid||'guest'}:${PROXY_WORKER_URL}:${streamKey(movie)}`;
export function prepareVideoStreams(movie) {
  const key=cacheKey(movie);
  if(readCache(key)?.length||warming.has(key))return;
  const pending=resolveVideoStreams(movie).finally(()=>warming.delete(key));
  warming.set(key,pending);
}
export const streamKey = m => `${m.type || 'movie'}:${m.tmdbId}:${m.season || 0}:${m.episode || 0}`;
export function proxyUrl(url, headers = {}) {
  if (!PROXY_WORKER_URL) return url;
  const params = new URLSearchParams({ url, headers: JSON.stringify(headers) });
  return `${PROXY_WORKER_URL.replace(/\/$/, '')}/proxy?${params}`;
}
export function invalidateStreams(movie) { dropCache(`stream:v12:${account.user?.uid||'guest'}:${PROXY_WORKER_URL}:${streamKey(movie)}`); }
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
export async function resolveVideoStreams(movie, { signal, refresh = false } = {}) {
  const key = cacheKey(movie);
  if(!refresh && warming.has(key))return warming.get(key);
  if (!refresh) { const cached = readCache(key); if(Array.isArray(cached)&&cached.length) return {sources:cached,cached:true}; }
  try {
    manifest ||= fetchTimed(new URL('../data/streams.json', import.meta.url)).then(r=>JSON.parse(r.body)).catch(()=>({}));
    const links = (await manifest)[streamKey(movie)] || [];
    const direct = links.filter(s => /^https:\/\//.test(s.url) && ['mp4','hls'].includes(s.type))
      .map(s=>({...s,url:proxyUrl(s.url,s.headers || {})}));
    if (direct.length && !REQUIRE_ACCESS) return {sources:writeCache(key,direct,5*60000)};
    if (!PROXY_WORKER_URL) return {sources:[],error:'Просмотр ещё не подключён. Каталог доступен.'};
    const params=new URLSearchParams({tmdbId:movie.tmdbId,type:movie.type || 'movie'});
    if(movie.imdbId&&!movie.baked)params.set('id',movie.imdbId);
    if(movie.type==='tv') {params.set('season',movie.season);params.set('episode',movie.episode);}
    if(refresh)params.set('refresh','1');
    const controller=new AbortController();
    const abort=()=>controller.abort();
    if(signal?.aborted) abort();
    signal?.addEventListener('abort',abort,{once:true});
    const timer=setTimeout(abort,30000);
    try {
      const r=await fetch(`${PROXY_WORKER_URL.replace(/\/$/,'')}/resolve?${params}`,{signal:controller.signal,headers:await authHeaders()});
      const result=await r.json();
      if(r.ok && result.sources?.length) return {sources:writeCache(key,result.sources,5*60000)};
      return {sources:[],error:result.error||'Источник сейчас не отвечает. Попробуйте другой фильм.'};
    } finally {clearTimeout(timer);signal?.removeEventListener('abort',abort);}
  } catch {return {sources:[],error:signal?.aborted?'Загрузка отменена':'Не удалось подключиться к видео. Попробуйте ещё раз.'};}
}
