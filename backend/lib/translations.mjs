// Google GTX translation; the API route keeps its existing access checks.
const pending=new Map(),cache=new Map(),texts=new Map(),queue=[];let active=0;
const endpoint='https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=ru&dt=t';
const normalize=s=>s.replace(/[’‘]/g,"'").toLowerCase();
export const wordsOf=s=>[...new Set((normalize(s).match(/[a-z]+(?:'[a-z]+)*/g)||[]))];
function remember(map,key,value){map.set(key,value);if(map.size>12000)map.delete(map.keys().next().value);return value;}
function drain(){while(active<4&&queue.length){const job=queue.shift();if(job.signal?.aborted){job.reject(job.signal.reason);continue;}active++;job.run().then(job.resolve,job.reject).finally(()=>{active--;drain();});}}
async function translate(text,signal,urgent){
 if(texts.has(text))return texts.get(text);
 signal?.throwIfAborted();
 if(pending.has(text))return pending.get(text);
 const task=new Promise((resolve,reject)=>{
  const job={resolve,reject,run:async()=>{
   if(texts.has(text))return texts.get(text);
   const response=await fetch(`${endpoint}&q=${encodeURIComponent(text)}`,{signal:AbortSignal.timeout(6000)});
   if(!response.ok)throw Object.assign(Error('Translation unavailable'),{status:response.status===429?429:502});
   const data=await response.json(),ru=(data?.[0]||[]).map(p=>typeof p?.[0]==='string'?p[0]:'').join('').trim();
   if(!ru)throw Error('Empty translation');return remember(texts,text,ru);
  }};
  if(urgent)queue.unshift(job);else queue.push(job);drain();
 }).finally(()=>pending.delete(text));
 pending.set(text,task);
 return task;
}
export async function translateBatch(lines,env,signal,{priority='background',trackKey=''}={}){
 if(!Array.isArray(lines)||!lines.length||lines.length>80||lines.some(x=>typeof x!=='string'||!x.trim()||x.length>1500)||lines.join('').length>40000)throw Object.assign(Error('Invalid translation batch'),{status:400});
 const result=new Map();let next=0;
 const unique=[...new Set(lines)],urgent=priority==='urgent';
 await Promise.all(Array.from({length:2},async()=>{
  while(next<unique.length){
   signal?.throwIfAborted();const en=unique[next++],key=`gtx:${trackKey}:${en}`;
   if(cache.has(key)){result.set(en,cache.get(key));continue;}
   const ru=await translate(en,signal,urgent),words=Object.create(null);
   for(const word of wordsOf(en)){signal?.throwIfAborted();words[word]=await translate(word,signal,urgent);}
   const row={en,t:ru,w:words,ru,words};remember(cache,key,row);result.set(en,row);
  }
 }));
 return lines.map(en=>result.get(en));
}
