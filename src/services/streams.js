import { authHeaders, account } from './account.js';
import { REQUIRE_ACCESS } from '../firebase-config.js';
import { MEDIA_PROXY_URL as PROXY_WORKER_URL } from '../config.js';
import { readCache, writeCache, dropCache, fetchTimed } from './cache.js';
let manifest;
const warming = new Map();
const cacheKey = movie => `stream:v12:${account.user?.uid||'guest'}:${PROXY_WORKER_URL}:${streamKey(movie)}`;
// Proxy manifests use no-store. Hand a fresh master playlist to hls.js once.
const masters=new Map();
async function warmManifest(source){
  if(source?.type!=='hls'||!source.url)return;
  const url=source.url,existing=masters.get(url);
  if(existing&&(!existing.response||existing.until>Date.now()))return;
  const entry={};
  masters.set(url,entry);
  if(masters.size>3)masters.delete(masters.keys().next().value);
  try{
    const response=await fetch(url,{signal:AbortSignal.timeout(5000)});
    if(!response.ok)throw Error('Manifest unavailable');
    const data=await response.text();
    if(!data.trimStart().startsWith('#EXTM3U')||!data.includes('#EXT-X-STREAM-INF'))throw Error('Not a master playlist');
    entry.response={url:response.url||url,data};
    entry.until=Date.now()+30000;
  }catch{if(masters.get(url)===entry)masters.delete(url);}
}
export function preparedPlaylistConfig(Hls,url){
  const entry=masters.get(url);
  if(!entry?.response||!Hls.DefaultConfig?.loader)return {};
  masters.delete(url);
  if(entry.until<=Date.now())return {};
  let master=entry.response;
  return {pLoader:class extends Hls.DefaultConfig.loader{
    load(context,config,callbacks){
      if(!master||context.type!=='manifest'||context.url!==url)return super.load(context,config,callbacks);
      const response=master;master=null;
      this.context=context;
      const stats=this.stats;
      stats.loading.start=performance.now();
      stats.loaded=stats.total=new TextEncoder().encode(response.data).length;
      queueMicrotask(()=>{
        if(stats.aborted||this.context!==context)return;
        stats.loading.first=stats.loading.end=performance.now();
        callbacks.onSuccess(response,stats,context,null);
      });
    }
  }};
}
export function prepareVideoStreams(movie) {
  const key=cacheKey(movie);
  if(warming.has(key))return;
  const cached=readCache(key);
  if(cached?.length){void warmManifest(cached[0]);return;}
  if(warming.size>=2)return;
  const pending=resolveVideoStreams(movie).then(result=>{
    void warmManifest(result.sources?.[0]);
    return result;
  }).finally(()=>warming.delete(key));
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
