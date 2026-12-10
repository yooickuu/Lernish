// Static, release-prepared tracks. A missing file falls back to the live pipeline.
const pending=new Map();
export function bakedFilename(movie){return movie.type==='tv'?`tv-${movie.tmdbId}-s${movie.season||1}e${movie.episode||1}.json`:`movie-${movie.tmdbId}.json`;}
export function loadBakedSubtitles(movie,{signal}={}){
 const name=bakedFilename(movie);
 if(!pending.has(name))pending.set(name,(async()=>{
  try{
   const response=await fetch(new URL(`../../data/baked/${name}`,import.meta.url),{signal:AbortSignal.timeout(8000)});
   if(!response.ok)return null;
   const data=await response.json();
   if(!Number.isFinite(data.offsetSec)||!Array.isArray(data.cues)||!data.cues.length)return null;
   const cues=data.cues.map(c=>{
    if(!Number.isFinite(c.start)||!Number.isFinite(c.end)||c.start<0||c.end<=c.start||typeof c.en!=='string'||!c.en.trim()||typeof c.ru!=='string'||!c.ru.trim()||!c.words)throw Error('Invalid baked cue');
    const tokens=c.en.toLowerCase().replace(/[’‘]/g,"'").match(/[a-z]+(?:'[a-z]+)*/g)||[];
    for(const token of tokens)if(typeof c.words[token]?.ru!=='string'||!c.words[token].ru.trim()||typeof c.words[token].lemma!=='string')throw Error('Incomplete baked dictionary');
    return {...c,start:c.start+data.offsetSec,end:c.end+data.offsetSec,baked:true};
   });
   if(cues.some((c,i)=>c.start<0||(i&&c.start<cues[i-1].start)))return null;
   return {cues,candidates:[cues],source:'Prepared subtitles',baked:true};
  }catch{return null;}
 })());
 return pending.get(name).then(value=>signal?.aborted?null:value);
}
