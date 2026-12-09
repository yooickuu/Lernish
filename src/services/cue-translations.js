import { translateSentence, cachedSentence } from './subtitles.js';
import { translateWord, cachedWord, lookupLocalWord } from './dictionary.js';
import {readCache,writeCache,fetchTimed} from './cache.js';
import {authHeaders} from './account.js';
import {MEDIA_PROXY_URL} from '../config.js';
const memory=new Map();
const key=text=>'cue:context:v1:'+text;
const storagePrefix='lernish:v1:cue:context:v1:';
const MAX_ENTRIES=600,MAX_BYTES=1500000;
function remember(row){
 memory.delete(row.en);memory.set(row.en,row);
 while(memory.size>MAX_ENTRIES)memory.delete(memory.keys().next().value);
}
function trimStorage(){
 try{
  const entries=[];let bytes=0;
  for(let i=0;i<localStorage.length;i++){
   const k=localStorage.key(i);if(!k?.startsWith(storagePrefix))continue;
   const value=localStorage.getItem(k)||'';let until=0;
   try{until=JSON.parse(value).until||0;}catch{}
   const size=(k.length+value.length)*2;bytes+=size;entries.push({k,until,size});
  }
  entries.sort((a,b)=>a.until-b.until);let count=entries.length;
  for(const item of entries){
   if(count<=MAX_ENTRIES&&bytes<=MAX_BYTES&&item.until>Date.now())break;
   localStorage.removeItem(item.k);bytes-=item.size;count--;
  }
 }catch{} // Storage can be unavailable in private mode.
}
trimStorage();
export function storeCueTranslation(row){
 const previous=memory.get(row.en);
 const merged={...previous,en:row.en,ru:row.ru||previous?.ru||'',words:{...previous?.words,...row.words}};
 remember(merged);if(merged.ru)writeCache(key(row.en),merged,30*86400000);trimStorage();return merged;
}
export const cueTranslation=text=>memory.get(text)||null;
export function hydrateCueTranslations(cues){
 for(const cue of cues){if(memory.has(cue.en))continue;const hit=readCache(key(cue.en));if(hit?.en===cue.en&&hit.ru&&hit.words)remember(hit);}
}
const preparing=new Map(),failedUntil=new Map();
export async function prepareCueTranslations(cues,{signal,type='movie',onUpdate=()=>{},getCurrentTime=()=>0}={}){
 const index=cues.findIndex(c=>c.end>=getCurrentTime());if(index<0||signal?.aborted)return;
 const window=cues.slice(index,index+11);
 hydrateCueTranslations(window);onUpdate();
 async function load(cue){
  const en=cue.en;if(!en||signal?.aborted)return;
  const old=preparing.get(en);
  if(old&&!old.signal?.aborted){await old.promise;if(!signal?.aborted)onUpdate();return;}
  if(failedUntil.get(en)>Date.now())return;
  const words=[...new Set((en.toLowerCase().replace(/[’‘]/g,"'").match(/[a-z]+(?:'[a-z]+)*/g)||[]))];
  const ready=cueTranslation(en),instant={};
  for(const word of words){const hit=ready?.words[word]||cachedWord(word,en)||lookupLocalWord(word);if(hit)instant[word]=hit;}
  storeCueTranslation({en,ru:ready?.ru||cachedSentence(en),words:instant});onUpdate();
  // Bound network speculation; remaining words are requested immediately on hover.
  const missing=words.filter(w=>!instant[w]).slice(0,4);
  if(ready?.ru&&!missing.length)return;
  const job={signal};
  job.promise=(async()=>{
   const sentenceTask=(async()=>{
    const ru=ready?.ru||await translateSentence(en,{signal,background:true});
    if(ru&&!signal?.aborted){storeCueTranslation({en,ru,words:{}});onUpdate();}
    return ru;
   })();
   const wordTasks=missing.map(async word=>{
    const ru=await translateWord(word,{sentence:en,signal,background:true});
    if(ru&&!signal?.aborted){storeCueTranslation({en,words:{[word]:ru}});onUpdate();}
    return ru;
   });
   const results=await Promise.allSettled([sentenceTask,...wordTasks]);
   if(signal?.aborted)return;
   if(results.every(r=>r.status==='fulfilled'&&r.value))return;
   // Gemini is a fallback only: a single failed cue, never a primary bulk request.
   failedUntil.set(en,Date.now()+60000);
   while(failedUntil.size>MAX_ENTRIES)failedUntil.delete(failedUntil.keys().next().value);
   if(!MEDIA_PROXY_URL)return;
   try{
    const response=await fetchTimed(`${MEDIA_PROXY_URL.replace(/\/$/,'')}/translations?type=${encodeURIComponent(type)}`,{method:'POST',signal,headers:{...await authHeaders(),'Content-Type':'application/json'},body:JSON.stringify({lines:[en]})},25000);
    const row=JSON.parse(response.body).lines?.find(r=>r.en===en&&r.ru&&r.words);
    if(row&&!signal?.aborted){storeCueTranslation(row);failedUntil.delete(en);onUpdate();}
   }catch{}
  })().finally(()=>{if(preparing.get(en)===job)preparing.delete(en);});
  preparing.set(en,job);await job.promise;
 }
 await Promise.allSettled(window.map(load));
}
