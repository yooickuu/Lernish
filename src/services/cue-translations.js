import {readCache,writeCache,fetchTimed} from './cache.js';
import {authHeaders} from './account.js';
import {MEDIA_PROXY_URL} from '../config.js';
const memory=new Map();
export function storeCueTranslation(row){
 const previous=memory.get(row.en);
 const merged={en:row.en,ru:row.ru||previous?.ru||'',words:{...previous?.words,...row.words}};
 memory.set(row.en,merged);if(merged.ru)writeCache(key(row.en),merged,30*86400000);return merged;
}
const key=text=>'cue:context:v1:'+text;
export const cueTranslation=text=>memory.get(text)||null;
export function hydrateCueTranslations(cues){for(const cue of cues){if(memory.has(cue.en))continue;const hit=readCache(key(cue.en));if(hit?.en===cue.en&&hit.ru&&hit.words)memory.set(cue.en,hit);}}
export async function prepareCueTranslations(cues,{signal,type='movie',onUpdate=()=>{},getCurrentTime=()=>0}={}){
 hydrateCueTranslations(cues);onUpdate();
 if(!MEDIA_PROXY_URL)return;
 const attempted=new Set();
 while(!signal?.aborted){
  const time=getCurrentTime();
  const index=cues.findIndex(c=>c.end>=time);
  if(index<0)return;
  const batch=[...new Set(cues.slice(index,index+30).map(c=>c.en).filter(Boolean))]
   .filter(en=>!attempted.has(en)&&!memory.get(en)?.complete);
  if(!batch.length)return;
  batch.forEach(en=>attempted.add(en));

  try{
   const response=await fetchTimed(`${MEDIA_PROXY_URL.replace(/\/$/,'')}/translations?type=${encodeURIComponent(type)}`,{method:'POST',signal,headers:{...await authHeaders(),'Content-Type':'application/json'},body:JSON.stringify({lines:batch})},12000);
   if(signal?.aborted)return;
   const data=JSON.parse(response.body);
   if(!Array.isArray(data.lines)||data.lines.length!==batch.length)throw Error('Incomplete batch');
   for(const row of data.lines){if(!batch.includes(row.en)||!row.ru||!row.words)continue;row.complete=true;memory.set(row.en,row);writeCache(key(row.en),row,30*86400000);}
   onUpdate();
  }catch{return;} // No retry storm on quota/configuration errors. Playback stays independent.
  await new Promise(resolve=>{const done=()=>{clearTimeout(timer);signal?.removeEventListener('abort',done);resolve();};const timer=setTimeout(done,5500);signal?.addEventListener('abort',done,{once:true});if(signal?.aborted)done();});
 }
}
