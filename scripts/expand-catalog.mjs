// Curated English-learning catalogue. Fetches metadata only, never video sources.
import fs from 'node:fs/promises';
import { TMDB_API_KEY } from '../src/config.js';
const root=new URL('../',import.meta.url);
const levels=['beginner','elementary','pre-intermediate','intermediate','upper-intermediate','advanced'];
const seeds=JSON.parse(await fs.readFile(new URL('catalog-seeds.json',import.meta.url),'utf8'));
const targets={movies:70,series:50};
const overrides={
 movies:{
  elementary:['Despicable Me','Kung Fu Panda','Madagascar','Minions & Monsters','Zootopia 2','The Super Mario Galaxy Movie','The Super Mario Bros. Movie','Big Hero 6','Inside Out 2','Wreck-It Ralph','Turning Red','Beauty and the Beast','Frozen II','Cars 2','Toy Story 4','Ice Age: Continental Drift','Ice Age: The Meltdown','Shrek Forever After','Shrek the Third'],
  'pre-intermediate':['Coraline','The Wild Robot','The Grinch','Hoppers','Forrest Gump','Cast Away','The Pursuit of Happyness'],
  intermediate:['The Martian','The Devil Wears Prada','Love Actually','Barbie','Thor: Ragnarok','Red One','Argylle','Jumanji: The Next Level','Mickey 17','Good Luck, Have Fun, Don\'t Die','Green Book','Hidden Figures','The Boy in the Striped Pyjamas','Hacksaw Ridge','Ford v Ferrari','In the Heart of the Sea','The King\'s Speech','A Beautiful Mind','The Shawshank Redemption','Fifty Shades of Grey','Unfaithful'],
  'upper-intermediate':['Deadpool','Deadpool 2','Deadpool & Wolverine','The Suicide Squad','Saving Private Ryan','1917','Kingdom of Heaven','Braveheart','Schindler\'s List','12 Years a Slave','Good Will Hunting','Air','I Swear'],
  advanced:['The Social Network','The Wolf of Wall Street','Oppenheimer','Pulp Fiction','Inglourious Basterds','The Departed']
 },
 series:{
  elementary:['extr@ English','Rugrats','The Smurfs','Hey Arnold!','The Flintstones'],
  'pre-intermediate':['Teen Titans Go!','Ninjago: Masters of Spinjitzu','The Powerpuff Girls','Steven Universe','The Amazing World of Gumball','Phineas and Ferb','SpongeBob SquarePants','Adventure Time','We Bare Bears','Hilda','Gravity Falls','DuckTales','Sabrina, the Teenage Witch','Heartland','Bewitched','The Cosby Show','Baywatch'],
  intermediate:['Friends','How I Met Your Mother','Modern Family','Young Sheldon','New Girl','The Good Place','That \'70s Show','The Nanny','The Chosen','Bonanza','Percy Jackson and the Olympians','The Rookie','Eureka','Two and a Half Men','Supernatural','The Order','FROM','Charmed','Desperate Housewives'],
  'upper-intermediate':['The Big Bang Theory','Community','Gilmore Girls','Seinfeld','The Simpsons','What We Do in the Shadows','The Tonight Show Starring Jimmy Fallon','Game of Thrones','The Lord of the Rings: The Rings of Power','Star Trek: The Next Generation','Dexter','The Blacklist','NCIS: Los Angeles','CSI: Miami','American Horror Story'],
  advanced:['Animaniacs','Frasier','The Bear','Family Guy','It\'s Always Sunny in Philadelphia','Rick and Morty','Succession','The Newsroom','Slow Horses','MobLand']
 }
};
const norm=s=>String(s).normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/&/g,'and').replace(/[^a-z0-9]/g,'');
await fs.mkdir(new URL('data/catalog-cache/',root),{recursive:true});
async function get(route){
 const path=new URL(`data/catalog-cache/${Buffer.from(route).toString('base64url')}.json`,root);
 try{return JSON.parse(await fs.readFile(path,'utf8'));}catch{}
 const r=await fetch(`https://api.themoviedb.org/3/${route}${route.includes('?')?'&':'?'}api_key=${TMDB_API_KEY}&language=en-US`,{signal:AbortSignal.timeout(12000)});
 if(!r.ok)throw Error(`TMDB ${r.status}`);
 const data=await r.json();await fs.writeFile(path,JSON.stringify(data));return data;
}
async function parallel(items,fn){let next=0;const out=[];await Promise.all(Array.from({length:8},async()=>{while(next<items.length){const i=next++;out[i]=await fn(items[i],i);}}));return out;}
function metadata(d,type,level,old={}){
 // TMDB labels Apocalypto as English, but its dialogue is in Yucatec Maya.
 if(type==='movie'&&(d.title==='Apocalypto'||d.original_title==='Apocalypto'))return null;
 const imdbId=d.imdb_id||d.external_ids?.imdb_id;
 const date=d.release_date||d.first_air_date;
 const poster=d.images?.posters?.find(p=>p.iso_639_1==='en')?.file_path;
 const seasons=(d.seasons||[]).filter(s=>s.season_number>0&&s.episode_count>0&&s.air_date&&s.air_date<=new Date().toISOString().slice(0,10));
 if(d.original_language!=='en'||d.adult||!date||date>new Date().toISOString().slice(0,10)||!/^tt\d+$/.test(imdbId||'')||!poster||!d.overview||type==='tv'&&!seasons.length)return null;
 if(d.spoken_languages?.length&&!d.spoken_languages.some(l=>l.iso_639_1==='en'))return null;
 const runtime=d.runtime||d.episode_run_time?.[0]||d.last_episode_to_air?.runtime||old.runtimeMinutes||0;
 const item={...old,id:old.id||`${type}-${d.id}`,type,tmdbId:d.id,imdbId,level,titleEn:d.title||d.name,year:Number(date.slice(0,4)),duration:runtime,runtimeMinutes:runtime,rating:Math.round((d.vote_average||0)*10)/10,poster:`https://image.tmdb.org/t/p/w500${poster}`,description:d.overview};
 delete item.titleRu;delete item.posterHigh;
 if(type==='tv')item.seasons=seasons.map(({season_number,name,episode_count,air_date})=>({season_number,name,episode_count,air_date}));
 return item;
}
const details=(type,id)=>get(`${type}/${id}?append_to_response=external_ids,images&include_image_language=en,null`);
const reports={},output={};
for(const [file,target]of Object.entries(targets)){
 const type=file==='movies'?'movie':'tv';const existing=JSON.parse(await fs.readFile(new URL(`src/data/${file}.json`,root),'utf8'));
 const removed=[],failures=[],seen=new Set(),groups=Object.fromEntries(levels.map(l=>[l,[]]));
 const refreshed=await parallel(existing,async old=>{
  let level=old.level;for(const [l,titles]of Object.entries(overrides[file]))if(titles.includes(old.titleEn))level=l;
  try{const item=metadata(await details(type,old.tmdbId),type,level,old);if(!item)removed.push(old.titleEn);return item;}
  catch(e){throw Error(`Existing metadata unavailable: ${old.titleEn}: ${e.message}`);}
 });
 for(const item of refreshed.filter(Boolean)){if(!seen.has(item.tmdbId)){groups[item.level].push(item);seen.add(item.tmdbId);}}
 for(const level of levels){
  // Keep deterministic curation order, regardless of network completion order.
  const candidates=seeds[file][level].split(';');let cursor=0;
  while(groups[level].length<target && cursor<candidates.length){
   const chunk=candidates.slice(cursor,cursor+Math.min(8,target-groups[level].length));cursor+=chunk.length;
   const found=await parallel(chunk,async entry=>{
    const [title,year]=entry.split('|');
    try{
     const search=await get(`search/${type}?query=${encodeURIComponent(title)}&include_adult=false`);
     const hit=(search.results||[]).find(d=>[d.title,d.name,d.original_title,d.original_name].some(t=>t&&norm(t)===norm(title))&&(d.release_date||d.first_air_date||'').slice(0,4)===year);
     if(!hit||seen.has(hit.id))return null;
     const item=metadata(await details(type,hit.id),type,level);
     if(!item)failures.push(entry);return item;
    }catch(e){failures.push(`${entry}: ${e.message}`);return null;}
   });
   for(const item of found.filter(Boolean))if(!seen.has(item.tmdbId)){seen.add(item.tmdbId);groups[level].push(item);}
  }
  console.log(file,level,groups[level].length+'/'+target);
 }
 for(const level of levels)if(groups[level].length!==target)throw Error(`${file}/${level}: ${groups[level].length}; update the curated seeds. No catalogue written.`);
 output[file]=levels.flatMap(l=>groups[l]);reports[file]={total:output[file].length,removed,skipped:failures};
}
for(const [file,items]of Object.entries(output)){
 const dest=new URL(`src/data/${file}.json`,root),tmp=new URL(`src/data/${file}.json.tmp`,root);
 await fs.writeFile(tmp,JSON.stringify(items,null,2)+'\n');await fs.rename(tmp,dest);
}
await fs.writeFile(new URL('data/catalog-cache/report.json',root),JSON.stringify(reports,null,2));
console.log('Saved verified metadata:',JSON.stringify(Object.fromEntries(Object.entries(output).map(([k,v])=>[k,v.length]))));
