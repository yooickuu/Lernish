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
export async function prepareCueTranslations(cues,{signal,type='movie',onUpdate=()=>{},getCurrentTime=()=>0}={}){
 const index=cues.findIndex(c=>c.end>=getCurrentTime());if(index<0||signal?.aborted)return;
 const window=cues.slice(index,index+41);
 hydrateCueTranslations(window);onUpdate();
 if(!MEDIA_PROXY_URL)return;
 const urgent=[...new Set(window.slice(0,6).map(c=>c.en).filter(Boolean))];
 const background=[...new Set(window.slice(6).map(c=>c.en).filter(en=>en&&!urgent.includes(en)))];
 async function load(lines){
  const batch=lines.filter(en=>!memory.get(en)?.complete);if(!batch.length||signal?.aborted)return;
  try{
   const headers={...await authHeaders(),'Content-Type':'application/json'};
   if(signal?.aborted)return;
   const response=await fetchTimed(`${MEDIA_PROXY_URL.replace(/\/$/,'')}/translations?type=${encodeURIComponent(type)}`,{method:'POST',signal,headers,body:JSON.stringify({lines:batch})},25000);
   if(signal?.aborted)return;
   const data=JSON.parse(response.body);
   if(!Array.isArray(data.lines)||data.lines.length!==batch.length||new Set(data.lines.map(r=>r.en)).size!==batch.length||data.lines.some(r=>!batch.includes(r.en)||!r.ru||!r.words))throw Error('Incomplete batch');
   for(const row of data.lines){row.complete=true;remember(row);writeCache(key(row.en),row,30*86400000);}
   trimStorage();onUpdate();
  }catch{} // Hover fallback remains available; do not retry failed batches in a loop.
 }
 await Promise.allSettled([load(urgent),load(background)]);
}
