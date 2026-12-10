import {translateSentence} from './subtitles.js';
import {fetchTimed} from './cache.js';
// One active track in memory; durable packs are isolated by media ID and cue hash.
const memory=new Map(),hashes=new WeakMap();
let activeKey='',database,persistTimer;
const googleCache=new Map();
const googleEndpoint='https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=ru&dt=t';
async function googleTranslate(text,signal){
 if(googleCache.has(text))return googleCache.get(text);
 const response=await fetchTimed(`${googleEndpoint}&q=${encodeURIComponent(text)}`,{signal},6000);
 const data=JSON.parse(response.body),ru=(data?.[0]||[]).map(p=>typeof p?.[0]==='string'?p[0]:'').join('').trim();
 if(!ru)throw Error('Empty translation');
 googleCache.set(text,ru);if(googleCache.size>12000)googleCache.delete(googleCache.keys().next().value);return ru;
}
function openDatabase(){
 if(database)return database;
 database=new Promise(resolve=>{
  if(!globalThis.indexedDB){resolve(null);return;}
  let done=false;const finish=db=>{if(done){db?.close();return;}done=true;clearTimeout(timer);resolve(db);};
  const timer=setTimeout(()=>finish(null),1500);
  try{
   const request=indexedDB.open('lernish-cue-translations',1);
   request.onupgradeneeded=()=>request.result.createObjectStore('tracks',{keyPath:'key'});
   request.onsuccess=()=>finish(request.result);
   request.onerror=()=>finish(null);request.onblocked=()=>finish(null);
  }catch{finish(null);}
 });return database;
}
async function readTrack(key){
 const db=await openDatabase();if(!db)return null;
 return new Promise(resolve=>{
  try{const r=db.transaction('tracks').objectStore('tracks').get(key);r.onsuccess=()=>resolve(r.result?.until>Date.now()?r.result:null);r.onerror=()=>resolve(null);}catch{resolve(null);}
 });
}
async function writeTrack(key,rows){
 const db=await openDatabase();if(!db)return;
 await new Promise(resolve=>{
  try{
   const tx=db.transaction('tracks','readwrite');tx.oncomplete=resolve;tx.onerror=resolve;tx.onabort=resolve;
   const store=tx.objectStore('tracks');store.put({key,rows,until:Date.now()+30*86400000,updated:Date.now()});
   const all=store.getAll();all.onsuccess=()=>{
    const records=all.result.sort((a,b)=>b.updated-a.updated);
    for(let i=0;i<records.length;i++)if(i>=12||records[i].until<Date.now())store.delete(records[i].key);
   };
  }catch{resolve();}
 });
}
async function trackIdentity(cues,mediaKey){
 let hash=hashes.get(cues);
 if(!hash){hash=crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(cues.map(c=>[c.start,c.end,c.en])))).then(buffer=>[...new Uint8Array(buffer)].map(b=>b.toString(16).padStart(2,'0')).join(''));hashes.set(cues,hash);}
 return `ai-v2:${mediaKey}:${await hash}`;
}
export const cueTranslation=text=>memory.get(text)||null;
// Retained API: IndexedDB hydration happens once per complete track below.
export function hydrateCueTranslations(){}
export function storeCueTranslation(row){
 const previous=memory.get(row.en);
 const value={...previous,complete:row.complete??previous?.complete??false,en:row.en,ru:row.t||row.ru||previous?.ru||'',words:{...previous?.words,...(row.w||row.words)}};
 memory.set(row.en,value);
 if(activeKey&&!activeKey.startsWith('baked:')){
  clearTimeout(persistTimer);const key=activeKey,rows=[...memory.values()];
  persistTimer=setTimeout(()=>{writeTrack(key,rows).catch(()=>{});},500);
 }
 return value;
}
export async function prepareCueTranslations(cues,{signal,type='movie',mediaKey='unknown',onUpdate=()=>{},getCurrentTime=()=>0}={}){
 if(cues.length&&cues.every(c=>c.baked)){
  memory.clear();activeKey=`baked:${mediaKey}`;
  for(const cue of cues)storeCueTranslation({en:cue.en,ru:cue.ru,words:Object.fromEntries(Object.entries(cue.words).map(([w,v])=>[w,v.ru])),complete:true});
  onUpdate();return;
 }
 const key=await trackIdentity(cues,mediaKey);if(signal?.aborted)return;
 if(activeKey!==key){memory.clear();activeKey=key;}
 const saved=await readTrack(key);if(signal?.aborted||activeKey!==key)return;
 for(const row of saved?.rows||[])storeCueTranslation(row);
 onUpdate();
 const start=cues.findIndex(c=>c.end>=getCurrentTime());if(start<0)return;
 const urgent=[...new Set(cues.slice(Math.max(0,start-2),start+26).map(c=>c.en).filter(Boolean))];
 const remaining=[...new Set(cues.map(c=>c.en).filter(en=>en&&!urgent.includes(en)))];
 const missing=lines=>lines.filter(en=>!memory.get(en)?.complete);
 let unavailable=false,persist=Promise.resolve();
 const save=()=>{const rows=[...memory.values()];persist=persist.then(()=>writeTrack(key,rows));};
 async function fallback(lines){
  // Only the visible window uses network fallback, not thousands of background words.
  for(const en of lines.slice(0,28)){
   if(signal?.aborted||activeKey!==key)return;
   const ru=await translateSentence(en,{signal,background:true});
   if(signal?.aborted)return;
   if(ru){storeCueTranslation({en,ru,words:{}});onUpdate();}
  }
 }
 async function batch(lines,priority){
  const wanted=missing(lines);if(!wanted.length||signal?.aborted||activeKey!==key)return;
  if(unavailable){if(priority==='urgent')await fallback(wanted);return;}
  try{
   for(const en of wanted){
    if(signal?.aborted||activeKey!==key)return;
    const current=memory.get(en),ru=current?.ru||await googleTranslate(en,signal);
    if(signal?.aborted||activeKey!==key)return;
    storeCueTranslation({en,ru,words:{}});onUpdate();
    const words={...current?.words};
    for(const word of [...new Set((en.toLowerCase().replace(/[’‘]/g,"'").match(/[a-z]+(?:'[a-z]+)*/g)||[]))]){
     if(signal?.aborted||activeKey!==key)return;
     if(!words[word])words[word]=await googleTranslate(word,signal);
     if(signal?.aborted||activeKey!==key)return;
     storeCueTranslation({en,ru,words:{[word]:words[word]}});onUpdate();
    }
    storeCueTranslation({en,ru,words,complete:true});
   }
   onUpdate();save();
  }catch{
   if(signal?.aborted)return;
   unavailable=true;
   if(priority==='urgent'){await fallback(wanted);if(!signal?.aborted)save();}
  }
 }
 let next=0;
 const chunks=[];for(let i=0;i<remaining.length;i+=50)chunks.push(remaining.slice(i,i+50));
 const background=async()=>{while(next<chunks.length&&!signal?.aborted&&!unavailable)await batch(chunks[next++],'background');};
 await Promise.allSettled([batch(urgent,'urgent'),...Array.from({length:3},background)]);
 await persist;
}
