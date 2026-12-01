import fs from 'node:fs/promises';
import { TMDB_API_KEY } from '../src/config.js';
const groups = {
 beginner: ['Peppa Pig','Bluey','Dora the Explorer','Pocoyo','Ben and Holly’s Little Kingdom','Sarah & Duck','Hey Duggee','Mickey Mouse Clubhouse'],
 elementary: ['Extra','Phineas and Ferb','Arthur','The Magic School Bus','SpongeBob SquarePants','Adventure Time','We Bare Bears','Hilda'],
 'pre-intermediate': ['Friends','How I Met Your Mother','Modern Family','Young Sheldon','Full House','The Good Place','New Girl','Gilmore Girls'],
 intermediate: ['The Office','Stranger Things','Wednesday','Brooklyn Nine-Nine','Lost','The Walking Dead','Only Murders in the Building','Ted Lasso'],
 'upper-intermediate': ['Sherlock','Breaking Bad','Suits','Better Call Saul','House','The Mentalist','Succession','The Newsroom'],
 advanced: ['The Crown','Black Mirror','House of Cards','Downton Abbey','Peaky Blinders','The West Wing','The Wire','Fleabag']
};
const exactIds = {Extra:3791,'The Office':2316,House:1408,'Peppa Pig':12225,Bluey:82728,'Dora the Explorer':79,Pocoyo:2437,'Ben and Holly’s Little Kingdom':32388,'Sarah & Duck':46866,'Hey Duggee':74280,'Mickey Mouse Clubhouse':3934,Arthur:2153,'The Magic School Bus':7248,'Friends':1668,'Breaking Bad':1396,'Sherlock':19885,'The Crown':65494,'Black Mirror':42009};
let result=[];
try { result=JSON.parse(await fs.readFile(new URL('../src/data/series.json',import.meta.url),'utf8')); } catch {}

const entries=Object.entries(groups).flatMap(([level,names])=>names.map(query=>({level,query})));
const get=async route=>{const r=await fetch(`https://api.themoviedb.org/3/${route}${route.includes('?')?'&':'?'}api_key=${TMDB_API_KEY}`,{signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error(`TMDB ${r.status}`);return r.json()};
// Не устанавливает зависимости. Загружает только метаданные, без видео.
for(let offset=0;offset<entries.length;offset+=4){
 await Promise.all(entries.slice(offset,offset+4).map(async({level,query})=>{
  if(result.some(x=>x.catalogQuery===query)) return;
  const search=exactIds[query] ? {results:[{id:exactIds[query]}]} : await get(`search/tv?query=${encodeURIComponent(query)}&language=en-US`);
  let match=search.results?.find(x=>x.id===exactIds[query]) || search.results?.find(x=>x.original_name?.toLowerCase()===query.toLowerCase()) || search.results?.[0];

  if(!match)throw Error(`Not found: ${query}`);
  const d=await get(`tv/${match.id}?language=en-US&append_to_response=external_ids`);
  if(!d.poster_path || !d.seasons?.length) throw Error(`Incomplete metadata: ${query}`);
  result.push({catalogQuery:query,id:`tv-${d.id}`,type:'tv',tmdbId:d.id,imdbId:d.external_ids?.imdb_id||'',level,titleRu:d.name,titleEn:d.name,year:Number(d.first_air_date?.slice(0,4)),runtimeMinutes:d.episode_run_time?.[0]||d.last_episode_to_air?.runtime||0,duration:d.episode_run_time?.[0]||d.last_episode_to_air?.runtime||0,rating:Number(d.vote_average.toFixed(1)),poster:`https://image.tmdb.org/t/p/w500${d.poster_path}`,description:d.overview||'Explore everyday stories and adventures in English.',seasons:d.seasons.filter(s=>s.season_number>0 && s.episode_count>0).map(s=>({season_number:s.season_number,name:s.name,episode_count:s.episode_count,air_date:s.air_date}))});
  await fs.writeFile(new URL('../src/data/series.json',import.meta.url),JSON.stringify(result,null,2)+'\n');
  console.log(query,'→',d.id,d.original_name);
 }));
}
result.sort((a,b)=>entries.findIndex(x=>x.level===a.level&&x.query===a.catalogQuery)-entries.findIndex(x=>x.level===b.level&&x.query===b.catalogQuery));
await fs.writeFile(new URL('../src/data/series.json',import.meta.url),JSON.stringify(result,null,2)+'\n');
console.log('Saved:',result.length);
