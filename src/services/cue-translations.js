import {readCache,writeCache,fetchTimed} from './cache.js';
import {authHeaders} from './account.js';
import {MEDIA_PROXY_URL} from '../config.js';
const memory=new Map();
const key=text=>'cue:context:v1:'+text;
export const cueTranslation=text=>memory.get(text)||null;
export function hydrateCueTranslations(cues){for(const cue of cues){if(memory.has(cue.en))continue;const hit=readCache(key(cue.en));if(hit?.en===cue.en&&hit.ru&&hit.words)memory.set(cue.en,hit);}}
export async function prepareCueTranslations(cues,{signal,type='movie',onUpdate=()=>{}}={}){
 hydrateCueTranslations(cues);onUpdate();
 if(!MEDIA_PROXY_URL)return;
 const unique=[...new Set(cues.map(c=>c.en).filter(Boolean))];
 for(let start=0;start<unique.length;){
  if(signal?.aborted)return;
  const size=start===0?40:80,batch=unique.slice(start,start+size).filter(s=>!memory.has(s));start+=size;
  if(!batch.length)continue;
  try{
   const response=await fetchTimed(`${MEDIA_PROXY_URL.replace(/\/$/,'')}/translations?type=${encodeURIComponent(type)}`,{method:'POST',signal,headers:{...await authHeaders(),'Content-Type':'application/json'},body:JSON.stringify({lines:batch})},29000);
   if(signal?.aborted)return;
   const data=JSON.parse(response.body);
   if(!Array.isArray(data.lines)||data.lines.length!==batch.length)throw Error('Incomplete batch');
   for(const row of data.lines){if(!batch.includes(row.en)||!row.ru||!row.words)continue;memory.set(row.en,row);writeCache(key(row.en),row,30*86400000);}
   onUpdate();
  }catch{return;} // No retry storm on quota/configuration errors. Playback stays independent.
  await new Promise(resolve=>{const done=()=>{clearTimeout(timer);signal?.removeEventListener('abort',done);resolve();};const timer=setTimeout(done,5500);signal?.addEventListener('abort',done,{once:true});if(signal?.aborted)done();});
 }
}
