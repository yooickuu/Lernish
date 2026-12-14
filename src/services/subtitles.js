import { loadBakedSubtitles } from './baked-subtitles.js';
import { account, authHeaders } from './account.js';
import { readCache, writeCache, fetchTimed } from "./cache.js";
import { resolveImdb } from "./tmdb.js";
import { MEDIA_PROXY_URL as PROXY_WORKER_URL, MYMEMORY_API_URL } from "../config.js";

const sentenceCache = new Map();
const pendingSentences = new Map();

/**
 * Точно переводит таймкоды WebVTT и SRT (HH:MM:SS.mmm, HH:MM:SS,mmm, MM:SS.mmm) в секунды.
 */
export function parseTimestamp(ts, fps) {
  if (!ts || typeof ts !== "string") return NaN;
  const clean = ts.trim().replace(",", ".");
  const parts = clean.split(":");
  if(parts.some(x=>!/^\d+(?:\.\d+)?$/.test(x)))return NaN;
  if(parts.length===4){
    const frame=Number(parts.pop());
    const rate=Number(String(fps).replace(',','.'));
    if(!(rate>=1&&rate<=120)||!Number.isInteger(frame)||frame<0||frame>=Math.ceil(rate))return NaN;
    return parseTimestamp(parts.join(':'))+frame/rate;
  }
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
export function parseSubtitleText(rawText,fps) {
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
    const start = parseTimestamp(startRaw,fps);
    const end = parseTimestamp(endRaw,fps);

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
export function pairDualSubtitles(enCues) {
  // Translation never changes the selected English track's cue boundaries.
  return enCues.map(en=>({start:en.start,end:en.end,en:en.text,ru:''}));
}

/**
 * Rank external English releases for this movie or episode.
 */
export function rankReleases(list) {
  const score = s => {
    const name = [s.release,s.releaseName,s.fileName,s.subtitleFileName,...(s.releases||[])].join(' ');
    const flags = [...(s.match?.reasons||[]),...(s.quality?.flags||[])];
    if(flags.some(f=>['wrong_episode','wrong_season','wrong_language','bad_timing','edition_mismatch'].includes(f)))return -1000;
    return Number(s.match?.score||0)*3 + Number(s.rank?.score||0) + Number(s.quality?.score||0)
      + (/web[ ._ -]?(dl|rip)/i.test(name)?35:0) - (/blu[ ._ -]?ray|bdrip|dvdrip|hdtv|cam|ts\b/i.test(name)?25:0)
      - (s.ai||s.machine?100:0) - (s.isHearingImpaired?20:0) - (/25[ ._-]?fps/i.test(name)||Number(s.fps)===25?30:0);
  };
  return [...list].filter(s=>score(s)>-1000).sort((a,b)=>score(b)-score(a));
}
const subtitleKey=m=>`${m.type||'movie'}:${m.tmdbId}:${m.season||0}:${m.episode||0}`;
const pendingTracks=new Map();
let database;
function openTracks(){
  if(database)return database;
  database=new Promise(resolve=>{
    const request=indexedDB.open('lernish-english-subtitles',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('tracks');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=request.onblocked=()=>resolve(null);
  }).catch(()=>null);
  return database;
}

async function cachedTrack(key,cues){
  const db=await openTracks();
  const fallbackKey='subs:en:'+key;
  try{
    if(!db)throw Error('IndexedDB unavailable');
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('tracks',cues?'readwrite':'readonly');
      const store=tx.objectStore('tracks');
      const request=cues?store.put(cues,key):store.get(key);
      tx.oncomplete=()=>resolve(request.result);
      tx.onabort=tx.onerror=reject;
    });
  }catch{
    return cues?writeCache(fallbackKey,cues,30*86400000):readCache(fallbackKey);
  }
}

async function loadSubtitlesNow(movie,{signal,tracks}){
  const key=subtitleKey(movie);
  const runtime=Math.round(Number(movie.runtimeMinutes)*60)||0;
  let cues=await cachedTrack(key);
  if(cues?.length&&fitsRuntime(cues,runtime))return {cues,source:'Subtitles'};
  signal?.throwIfAborted();
  cues=await loadStreamSubtitles(tracks,{signal,runtime});
  if(!cues.length){
    signal?.throwIfAborted();
    const baked=await loadBakedSubtitles(movie,{signal});
    if(baked)return baked;
    signal?.throwIfAborted();
    const imdbId=await resolveImdb(movie,{signal});
    const oldKey=`subs:english:v7:${runtime}:${imdbId}:${movie.season||0}:${movie.episode||0}:${movie.videoFileName||''}:stream`;
    let data=readCache(oldKey);
    if(!data?.en?.length){
      const q=new URLSearchParams({tmdbId:movie.tmdbId,id:imdbId,type:movie.type||'movie',sync:'1',externalOnly:'1'});
      if(movie.type==='tv'){q.set('season',movie.season);q.set('episode',movie.episode);}
      if(runtime>0)q.set('runtimeSec',runtime);
      if(movie.videoFileName)q.set('video',movie.videoFileName);
      const base=PROXY_WORKER_URL.replace(/\/$/,'');
      const r=await fetchTimed(`${base}/api/subs?${q}`,{signal,headers:await authHeaders()},23000);
      data=JSON.parse(r.body);
    }
    cues=pairDualSubtitles(data.en||[]);
  }
  if(!cues.length)return {cues:[],source:'Subtitles unavailable'};
  await cachedTrack(key,cues);
  return {cues,source:'Subtitles'};
}

/**
 * Allow for credits and rounding of TMDB runtimes. Do not stretch dialogue to the final frame.
 */
export function fitsRuntime(track,seconds){
  if(!track.length)return false;
  if(!Number.isFinite(seconds)||seconds<60)return true;
  const end=track.at(-1).end;
  return end<=seconds+Math.max(35,seconds*.02)&&end>=seconds-Math.max(180,seconds*.22);
}
export async function loadStreamSubtitles(tracks,{signal,runtime=0}={}) {
  for(const track of (tracks||[]).filter(t=>/^(en|eng|english)([- (]|$)/i.test(t.language||t.lang||t.label)).slice(0,1)){
    try{const r=await fetchTimed(track.url,{signal},6000);const cues=parseSubtitleText(r.body,track.fps);if(fitsRuntime(cues,runtime))return pairDualSubtitles(cues,[]);}catch{if(signal?.aborted)break;}
  }
  return [];
}
export function cleanTranslationInput(sentence) {
  const text=cleanSubtitleLine(sentence);
  return text
    .replace(/\[[^\]]*\]/g,' ')
    .replace(/\((?:sighs?|music|laughs?|laughing|gasps?|panting|screaming|whispers?|chuckles?|inaudible|sobbing|crying)[^)]*\)/gi,' ')
    .replace(/(?:^|\s)[A-Z][A-Z .'-]{1,30}:\s*/g,' ')
    .replace(/[“”]/g,'"').replace(/[‘’]/g,"'").replace(/\s+/g,' ').trim() || text;
}
export function cachedSentence(sentence) {
  const key=cleanTranslationInput(sentence);
  const cached=sentenceCache.get(key)||readCache(`sentence:v4:${key}`)||'';
  if(cached)sentenceCache.set(key,cached);
  return cached;
}
const translationQueue=[];
let activeTranslations=0;
function drainTranslations(){
  while(activeTranslations<2 && translationQueue.length){
    const job=translationQueue.shift();activeTranslations++;
    Promise.resolve().then(()=>job.signal?.aborted?'':translateSentenceOnce(job.key,job.signal)).catch(()=>'').then(job.resolve).finally(()=>{
      if(pendingSentences.get(job.key)===job)pendingSentences.delete(job.key);
      activeTranslations--;drainTranslations();
    });
  }
}
export function translateSentence(sentence,{background=false,signal}={}) {
  const key=cleanTranslationInput(sentence),cached=cachedSentence(key);
  if(!key||cached)return Promise.resolve(cached);
  const existing=pendingSentences.get(key);
  if(existing&&!existing.signal?.aborted){
    if(!background){existing.background=false;const i=translationQueue.indexOf(existing);if(i>=0){translationQueue.splice(i,1);translationQueue.unshift(existing);}}
    return existing.promise;
  }
  const job={key,background,signal};job.promise=new Promise(resolve=>job.resolve=resolve);
  pendingSentences.set(key,job);
  if(background)translationQueue.push(job);else translationQueue.unshift(job);
  drainTranslations();return job.promise;
}
export function preTranslateCues(cues,index,signal){
  const ahead=cues.slice(Math.max(0,index),Math.max(0,index)+11);
  const wanted=new Set(ahead.map(c=>cleanTranslationInput(c.en)));
  for(let i=translationQueue.length-1;i>=0;i--){
    const job=translationQueue[i];
    if(job.background && (!wanted.has(job.key)||job.signal?.aborted)){
      translationQueue.splice(i,1);pendingSentences.delete(job.key);job.resolve('');
    }
  }
  for(const cue of ahead){
    if(cue.ru)continue;
    const cached=cachedSentence(cue.en);
    if(cached){cue.ru=cached;continue;}
    translateSentence(cue.en,{background:true,signal}).then(text=>{if(text&&!signal?.aborted)cue.ru=text;});
  }
}
const serverPending=new Map();
export async function serverTranslation(text,signal){
  if(!account.user||!PROXY_WORKER_URL||signal?.aborted)return '';
  if(serverPending.has(text))return serverPending.get(text);
  const task=(async()=>{
    const headers=await authHeaders();
    if(!headers.Authorization||signal?.aborted)return '';
    const res=await fetchTimed(PROXY_WORKER_URL.replace(/\/$/,'')+'/api/translations',{
      method:'POST',headers:{...headers,'Content-Type':'application/json'},
      body:JSON.stringify({lines:[text],priority:'urgent'})
    },5500);
    const row=JSON.parse(res.body)?.lines?.[0];
    const ru=row?.ru||row?.t;
    return row?.en===text&&/[а-яё]/i.test(ru)?ru:'';
  })().catch(()=>'').finally(()=>serverPending.delete(text));
  serverPending.set(text,task);
  return task;
}

function rememberSentence(key,ru){
  sentenceCache.set(key,ru);
  writeCache('sentence:v4:'+key,ru,30*86400000);
  return ru;
}

// Number every line. If the translator merges, skips or reorders them, discard
// the batch instead of pairing a sentence with its neighbour.
export async function prefetchSentences(lines,signal){
  const keys=[...new Set(lines.map(cleanTranslationInput))].filter(k=>k&&!pendingSentences.has(k)&&!cachedSentence(k));
  if(keys.length<3||signal?.aborted)return;
  const query=keys.map((key,i)=>'['+(i+1)+'] '+key).join('\n');
  try{
    const res=await fetchTimed('https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=ru&dt=t&q='+encodeURIComponent(query),{signal},3200);
    const text=JSON.parse(res.body)[0].map(x=>x?.[0]||'').join('').trim();
    const rows=text.split(/\r?\n/).map(line=>line.trim().match(/^\[(\d+)\]\s*(.+)$/));
    if(rows.length!==keys.length||rows.some((m,i)=>!m||Number(m[1])!==i+1))return;
    rows.forEach((m,i)=>{
      if(/[а-яё]/i.test(m[2])&&!sentenceCache.has(keys[i]))rememberSentence(keys[i],m[2]);
    });
  }catch{/* Individual requests still handle each missing line. */}
}

async function translateSentenceOnce(sentence,signal) {
  const clean = (sentence || "").trim();
  if (!clean) return "";
  if (/^(?:this is )?a stick[- ]?up[!.]*$/i.test(clean))return rememberSentence(clean,'Это ограбление!');
  if (sentenceCache.has(clean)) return sentenceCache.get(clean);
  const stored = readCache(`sentence:v4:${clean}`);
  if(stored) return stored;

  try {
    const gUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=ru&dt=t&dt=bd&q=${encodeURIComponent(clean)}`;
    const gRes = await fetchTimed(gUrl, {signal}, 2500);
    const gData = JSON.parse(gRes.body);
    const gText = Array.isArray(gData?.[0]) ? gData[0].map(x => x?.[0] || "").join("").trim() : "";
    if (gText && /[а-яё]/i.test(gText) && gText.toLowerCase() !== clean.toLowerCase()) {
      sentenceCache.set(clean, gText);
      writeCache(`sentence:v4:${clean}`, gText, 30 * 86400000);
      return gText;
    }
  } catch {}
  if(signal?.aborted)return "";
  try {
    const url = `${MYMEMORY_API_URL}?q=${encodeURIComponent(clean)}&langpair=en|ru`;
    const res = await fetchTimed(url, {signal}, 3500);
    const data = JSON.parse(res.body);
    const text = data?.responseData?.translatedText?.trim() || "";
    if (data.responseStatus===200 && text && /[а-яё]/i.test(text) && !/MYMEMORY|QUOTA|LIMIT EXCEEDED/i.test(text) && text.toLowerCase()!==clean.toLowerCase()) { sentenceCache.set(clean, text); writeCache(`sentence:v4:${clean}`,text,30*86400000); }
    if(sentenceCache.has(clean))return sentenceCache.get(clean);
  } catch {}
  if(signal?.aborted)return '';
  const fallback=await serverTranslation(clean,signal);
  return fallback?rememberSentence(clean,fallback):'';
}

export async function loadSubtitlesForMovie(movie,options={}){
  const key=subtitleKey(movie);
  if(options.signal?.aborted)return {cues:[]};
  let job=pendingTracks.get(key);
  if(!job||job.signal?.aborted){
    job={signal:options.signal};
    job.promise=loadSubtitlesNow(movie,options)
      .catch(()=>({cues:[],source:'Subtitles unavailable'}))
      .finally(()=>{if(pendingTracks.get(key)===job)pendingTracks.delete(key);});
    pendingTracks.set(key,job);
  }
  const result=await job.promise;
  if(options.signal?.aborted)return {cues:[]};
  if(result.cues.length)options.onEnglish?.(result.cues);
  return result;
}
