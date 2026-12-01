// Curated additions. Existing records are preserved; metadata is fetched once.
import fs from 'node:fs/promises';
import { TMDB_API_KEY } from '../src/config.js';
const levels=['beginner','elementary','pre-intermediate','intermediate','upper-intermediate','advanced'];
const additions={
 movies:[[863,127380],[150540,10191],[5123,508],[329865,19185],[314365,68734],[50839,72976]],
 series:[[37472,40050],[40075,72350],[1418,18347],[8592,62649],[87739,95396],[4549,1104]]
};
for(const [file,groups] of Object.entries(additions)){
 const path=new URL(`../src/data/${file}.json`,import.meta.url);
 const items=JSON.parse(await fs.readFile(path,'utf8'));
 const type=file==='series'?'tv':'movie';
 const pending=groups.flatMap((ids,i)=>ids.map(id=>({id,level:levels[i]}))).filter(x=>!items.some(item=>item.tmdbId===x.id));
 const added=[];
 await Promise.all(Array.from({length:4},async()=>{
  while(pending.length){
   const {id,level}=pending.shift();
   const r=await fetch(`https://api.themoviedb.org/3/${type}/${id}?api_key=${TMDB_API_KEY}&language=en-US&append_to_response=external_ids`,{signal:AbortSignal.timeout(15000)});
   if(!r.ok)throw Error(`TMDB ${id}: ${r.status}`);
   const d=await r.json(),title=d.title||d.name;
   if(!d.poster_path||!d.overview)throw Error(`Incomplete metadata: ${id}`);
   const runtime=d.runtime||d.episode_run_time?.[0]||d.last_episode_to_air?.runtime||0;
   const item={id:`${type}-${id}`,type,tmdbId:id,imdbId:d.imdb_id||d.external_ids?.imdb_id||'',level,titleEn:title,titleRu:title,year:Number((d.release_date||d.first_air_date||'').slice(0,4)),duration:runtime,runtimeMinutes:runtime,rating:Math.round(d.vote_average*10)/10,poster:`https://image.tmdb.org/t/p/w500${d.poster_path}`,description:d.overview};
   if(type==='tv')item.seasons=d.seasons.filter(s=>s.season_number>0&&s.episode_count>0).map(({season_number,name,episode_count,air_date})=>({season_number,name,episode_count,air_date}));
   added.push(item);
  }
 }));
 added.sort((a,b)=>levels.indexOf(a.level)-levels.indexOf(b.level)||a.tmdbId-b.tmdbId);
 const tmp=new URL(`../src/data/${file}.json.tmp`,import.meta.url);
 await fs.writeFile(tmp,JSON.stringify([...items,...added],null,2)+'\n');await fs.rename(tmp,path);
 console.log(file,`+${added.length}`,added.map(x=>x.titleEn).join(', '));
}
