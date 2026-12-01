import fs from 'node:fs/promises';
import { TMDB_API_KEY } from '../src/config.js';
for(const file of ['movies','series']) {
 const path=new URL(`../src/data/${file}.json`,import.meta.url), items=JSON.parse(await fs.readFile(path));
 const pending=[...items];let failures=[];
 await Promise.all(Array.from({length:4},async()=>{while(pending.length){const item=pending.shift();try {
  const type=item.type==='tv'?'tv':'movie';
  const r=await fetch(`https://api.themoviedb.org/3/${type}/${item.tmdbId}?api_key=${TMDB_API_KEY}&language=en-US`,{signal:AbortSignal.timeout(12000)});
  if(!r.ok)throw Error(r.status);const d=await r.json();
  if(!d.overview)throw Error('No English description');
  item.titleEn=d.title || d.name;item.description=d.overview;
  if(d.seasons) item.seasons=d.seasons.filter(s=>s.season_number>0&&s.episode_count>0).map(({season_number,name,episode_count,air_date})=>({season_number,name,episode_count,air_date}));
 }catch(e){failures.push(`${item.tmdbId}: ${e.message}`)}}}));
 await fs.writeFile(path,JSON.stringify(items,null,2)+'\n');console.log(file,items.length,'English; failures:',failures);
 if(failures.length)process.exitCode=1;
}
