import {translateSentence} from './subtitles.js';
import {cachedWord, lookupLocalWord, translateWord} from './dictionary.js';
// One active track in memory; durable packs are isolated by media ID and cue hash.
const memory=new Map(),hashes=new WeakMap();
let activeKey='',database,persistTimer;
let lastPruned, generation=0, activeTrack, hydration;
function flush(){
 if(!persistTimer)return;
 clearTimeout(persistTimer);
 persistTimer=null;
 void writeTrack(activeKey,[...memory.values()]);
}
globalThis.addEventListener?.('pagehide',flush);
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
   if(lastPruned===key)return;
   lastPruned=key;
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
 if(activeKey&&!activeKey.startsWith('baked:')&&!persistTimer)persistTimer=setTimeout(flush,750);
 return value;
}

async function hydrate(cues,mediaKey){
 if(cues[0]?.baked){
  activeKey='baked:'+mediaKey;
  for(const cue of cues)storeCueTranslation({en:cue.en,ru:cue.ru,words:Object.fromEntries(Object.entries(cue.words).map(([w,v])=>[w,v.ru])),complete:true});
  return;
 }
 const key=await trackIdentity(cues,mediaKey);
 const saved=await readTrack(key);
 if(activeTrack!==cues)return;
 activeKey=key;
 for(const row of saved?.rows||[]){
  const current=memory.get(row.en);
  memory.set(row.en,current?{...row,ru:current.ru||row.ru,words:{...row.words,...current.words}}:row);
 }
}

export async function prepareCueTranslations(cues,{signal,mediaKey='unknown',onUpdate=()=>{},getCurrentTime=()=>0}={}){
 if(signal?.aborted||!cues.length)return;
 const ticket=++generation;
 const stale=()=>signal?.aborted||ticket!==generation;
 if(activeTrack!==cues){
  flush();
  activeTrack=cues;activeKey='';memory.clear();
  hydration=hydrate(cues,mediaKey).catch(()=>{});
 }
 await hydration;
 if(stale())return;
 onUpdate();
 if(cues[0].baked)return;
 const start=cues.findIndex(c=>c.end>=getCurrentTime());
 if(start<0)return;
 const lines=[...new Set(cues.slice(start,start+21).map(c=>c.en).filter(Boolean))];
 const targets=new Map();
 for(const {en} of cues.slice(start,start+11)){
  for(const word of en.toLowerCase().replace(/[’‘]/g,"'").match(/[a-z]+(?:'[a-z]+)*/g)||[]){
   if(memory.get(en)?.words?.[word])continue;
   const local=cachedWord(word,en)||lookupLocalWord(word);
   if(local){storeCueTranslation({en,words:{[word]:local}});continue;}
   if(!targets.has(word))targets.set(word,new Set());
   targets.get(word).add(en);
  }
 }
 onUpdate();
 // Only feed two jobs per lane. A seek replaces the window without a backlog.
 async function sentences(){
  while(!stale()&&lines.length){
   const en=lines.shift();
   if(memory.get(en)?.ru)continue;
   const ru=await translateSentence(en,{signal,background:en!==cues[start].en});
   if(!stale()&&ru){storeCueTranslation({en,ru});onUpdate();}
  }
 }
 const words=targets.entries();
 async function dictionary(){
  while(!stale()){
   const job=words.next();
   if(job.done)return;
   const [word,owners]=job.value;
   const ru=await translateWord(word,{signal,background:true});
   if(stale()||!ru)continue;
   for(const en of owners)storeCueTranslation({en,words:{[word]:ru}});
   onUpdate();
  }
 }
 await Promise.all([sentences(),sentences(),dictionary(),dictionary()]);
}
