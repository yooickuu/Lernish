// Offline by default. --live probes 30 titles. --apply saves a measured provider order.
import {readFile, readdir, writeFile} from 'node:fs/promises';
import worker from '../backend/lib/worker.mjs';

const root=new URL('../',import.meta.url);
const read=async file=>JSON.parse(await readFile(new URL(file,root),'utf8'));
const levels=['beginner','elementary','pre-intermediate','intermediate','upper-intermediate','advanced'];
const types={movie:'movies',tv:'series'};
const flags=new Set(process.argv.slice(2));
const cache=new Map();
const directory='data/catalog-cache/';
for(const file of await readdir(new URL(directory,root)).catch(()=>[])){
  if(!file.endsWith('.json'))continue;
  const data=await read(directory+file);
  for(const t of data.results||[data]){
    if(!t.id||(!t.title&&!t.name))continue;
    const key=(t.title?'movie':'tv')+':'+t.id;
    if(!cache.has(key))cache.set(key,new Set());
    cache.get(key).add(JSON.stringify([t.title||t.name,t.poster_path]));
  }
}
const issues=[],sample=[],ids=new Set();
let matched=0,total=0;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const text=s=>typeof s==='string'&&s.trim().length>0;
for(const [type,file] of Object.entries(types)){
  const titles=await read('src/data/'+file+'.json');
  for(const item of titles){
    total++;
    const key=type+':'+item.tmdbId;
    const check=(ok,field)=>{if(!ok)issues.push([key,item.titleEn,field]);};
    check(item.type===type&&levels.includes(item.level),'type/level');
    check(positive(item.tmdbId)&&text(item.id),'ID');
    check(/^tt\d+$/.test(item.imdbId),'IMDb ID');
    for(const id of [key,type+':slug:'+item.id,type+':imdb:'+item.imdbId]){
      check(!ids.has(id),'duplicate '+id);
      ids.add(id);
    }
    check(text(item.titleEn)&&text(item.description),'title/description');
    check(Number.isInteger(item.year)&&item.year>=1888&&item.year<=new Date().getFullYear()+3,'year');
    check(Number.isFinite(item.rating)&&item.rating>=0&&item.rating<=10,'rating');
    check(positive(item.runtimeMinutes)&&positive(item.duration),'duration');
    const poster=item.poster?.match(/^https:\/\/image\.tmdb\.org\/t\/p\/(?:w\d+|original)(\/[a-zA-Z0-9_.-]+\.(?:jpe?g|png|webp))$/);
    check(poster,'poster');
    if(cache.has(key)){
      const match=cache.get(key).has(JSON.stringify([item.titleEn,poster?.[1]]));
      check(match,'TMDB metadata mismatch');
      if(match)matched++;
    }
    if(type==='tv'){
      const seasons=item.seasons;
      check(Array.isArray(seasons)&&seasons.length>0&&seasons.every(s=>positive(s.season_number)&&positive(s.episode_count))
        &&new Set(seasons.map(s=>s.season_number)).size===seasons.length,'seasons');
    }
  }
  for(const [i,level] of levels.entries()){
    const rows=titles.filter(t=>t.level===level);
    if(rows.length!==(type==='movie'?150:100))issues.push([type,level,rows.length]);
    const count=(i%2===0)===(type==='movie')?3:2;
    for(let j=0;j<count;j++)sample.push(rows[Math.floor(j*rows.length/count)]);
  }
}
console.log({total,matchedWithTMDB:matched,issues:issues.length});
if(issues.length){console.error(issues.slice(0,20));process.exit(1);}
if(!flags.has('--live'))process.exit(0);

// No HTTP listener or real account. Only the in-process test adapter omits Firebase.
const base='https://lernish-media.vercel.app',origin='https://yooickuu.github.io';
async function request(url,signal){
  if(new URL(url).origin!==base)throw Error('Unexpected proxy origin');
  const response=await worker.fetch(new Request(url,{signal,headers:{origin}}),{REQUIRE_ACCESS:'false',ALLOWED_ORIGIN:origin});
  if(response.status!==200||!['*',origin].includes(response.headers.get('access-control-allow-origin'))){
    await response.body?.cancel();
    throw Error('HTTP '+response.status);
  }
  return response;
}
async function media(url,signal){
  for(let i=0;i<4;i++){
    const res=await request(url,signal);
    const mime=res.headers.get('content-type')||'';
    if(/mpegurl/i.test(mime)){
      const playlist=await res.text();
      if(!playlist.trimStart().startsWith('#EXTM3U'))throw Error('Invalid playlist');
      url=playlist.split(/\r?\n/).map(x=>x.trim()).find(x=>x&&!x.startsWith('#'));
      continue;
    }
    const reader=res.body.getReader();
    try{
      const {value}=await reader.read();
      if(!value?.length||/html|json/i.test(mime)||value[0]===60)throw Error('Not media');
      if(!/^video\//i.test(mime)&&value[0]!==71&&!/ftyp|styp|moof|moov|sidx/.test(Buffer.from(value.slice(0,32)).toString()))throw Error('Unknown media');
      return;
    }finally{await reader.cancel();}
  }
  throw Error('Playlist depth');
}
async function probe(item,provider){
  const started=performance.now(),signal=AbortSignal.timeout(22000);
  const query=new URLSearchParams({provider,type:item.type,tmdbId:item.tmdbId,refresh:1});
  if(item.type==='tv'){query.set('season',item.seasons[0].season_number);query.set('episode',1);}
  try{
    const {sources}=await (await request(base+'/api/resolve?'+query,signal)).json();
    let error='No sources';
    for(const source of sources.slice(0,3)){
      try{await media(source.url,signal);return Math.round(performance.now()-started);}
      catch(e){error=e.message;if(signal.aborted)break;}
    }
    return error;
  }catch(e){return e.name==='TimeoutError'?'Timeout':e.message;}
}
const names=['hexa','vidlink'],results=[];
let cursor=0;
async function run(){
  while(cursor<sample.length){
    const index=cursor++,item=sample[index];
    const row=await Promise.all(names.map(name=>probe(item,name)));
    results.push(row);
    console.log(index+1,item.type,item.tmdbId,...row.map(x=>typeof x==='number'?x+'ms':/^HTTP \d{3}$|^Timeout$/.test(x)?x:'failed'));
    await new Promise(resolve=>setTimeout(resolve,300));
  }
}
await Promise.all([run(),run()]);
const ranking=names.map((name,i)=>{
  const times=results.map(row=>row[i]).filter(Number.isFinite).sort((a,b)=>a-b);
  return {name,ok:times.length,medianMs:times[Math.floor(times.length/2)]??Infinity};
}).sort((a,b)=>b.ok-a.ok||a.medianMs-b.medianMs);
console.log({ranking,playable:results.filter(row=>row.some(Number.isFinite)).length,total:results.length});
if(flags.has('--apply')){
  if(ranking[0].ok<sample.length/2)throw Error('Insufficient successful probes to change order');
  const path=new URL('src/services/streams.js',root);
  const source=await readFile(path,'utf8');
  const order=ranking.map(x=>"'"+x.name+"'").join(',');
  const line='export const providers = REQUIRE_ACCESS ? ['+order+"] : ['direct',"+order+'];';
  const pattern=/^export const providers = REQUIRE_ACCESS .*;$/m;
  if(!pattern.test(source))throw Error('Provider declaration changed');
  const updated=source.replace(pattern,line);
  if(updated!==source)await writeFile(path,updated);
  console.log('Priority:',order);
}
