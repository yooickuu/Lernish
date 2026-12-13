// Shared by Node and Workers; storage is injected by the hosting adapter.
const memory=new Map(),streamReferences=new Map();
const streamKey=p=>`${p.get('type')||'movie'}:${p.get('tmdbId')}:${p.get('season')||0}:${p.get('episode')||0}`;
export function rememberStreamReference(params,sources){
 const tracks=(sources||[]).flatMap(s=>s.subtitles||[]).filter(t=>!t.language||/^(en|eng|english)([- (]|$)/i.test(t.language));
 const playlist=(sources||[]).find(s=>s.type==='hls')?.url;
 if(tracks.length||playlist){const key=streamKey(params);streamReferences.delete(key);streamReferences.set(key,{tracks,playlist,until:Date.now()+20*60000});if(streamReferences.size>60)streamReferences.delete(streamReferences.keys().next().value);}
}

const DAY=86400000;
const resources=new Map(),resourceJobs=new Map(),searches=new Map(),searchJobs=new Map();
function keep(map,key,value,limit=80){map.delete(key);map.set(key,value);while(map.size>limit)map.delete(map.keys().next().value);}
async function subtitleText(url,env,safeTarget,headers={}){
 const cacheKey=String(url)+JSON.stringify(headers),hit=resources.get(cacheKey);
 if(hit?.until>Date.now())return hit.text;
 if(resourceJobs.has(cacheKey))return resourceJobs.get(cacheKey);
 const job=(async()=>{
  let target=safeTarget(String(url));
  for(let redirects=0;redirects<4;redirects++){
   if(/^sub\.wyzie\.(io|ru)$/.test(target.hostname)&&env.WYZIE_API_KEY)target.searchParams.set('key',env.WYZIE_API_KEY);
   const r=await fetch(target,{headers,signal:AbortSignal.timeout(5000),redirect:'manual'});
   if([301,302,303,307,308].includes(r.status)){const next=r.headers.get('location');await r.body?.cancel();if(!next)throw Error('Redirect missing');target=safeTarget(new URL(next,target).href);continue;}
   if(!r.ok)throw Error(`Subtitle HTTP ${r.status}`);
   const bytes=await r.arrayBuffer();if(bytes.byteLength>4e6)throw Error('Subtitle too large');
   let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{text=new TextDecoder('windows-1251').decode(bytes);}
   keep(resources,cacheKey,{text,until:Date.now()+DAY});
   let size=[...resources.values()].reduce((n,r)=>n+r.text.length*2,0);
   while(size>20e6&&resources.size){const first=resources.keys().next().value;size-=resources.get(first).text.length*2;resources.delete(first);}
   return text;
  }throw Error('Subtitle redirects');
 })().finally(()=>resourceJobs.delete(cacheKey));
 resourceJobs.set(cacheKey,job);return job;
}
export async function searchSubtitles(params,env,safeTarget){
 const id=params.get('id'),season=params.get('season')||'0',episode=params.get('episode')||'0';
 if(!/^tt\d+$/.test(id||'')||!/^\d{1,4}$/.test(season)||!/^\d{1,4}$/.test(episode))throw Error('Invalid subtitle identity');
 const key=`${id}:${season}:${episode}`,hit=searches.get(key);
 if(hit?.until>Date.now())return hit.list;
 if(searchJobs.has(key))return searchJobs.get(key);
 const job=(async()=>{
  let list=[];
  const query=new URLSearchParams({id,language:'en',format:'srt,vtt',encoding:'utf-8',machine:'exclude'});
  if(season!=='0'){query.set('season',season);query.set('episode',episode);}
  try{const data=JSON.parse(await subtitleText(`https://sub.wyzie.io/search?${query}`,env,safeTarget));list=Array.isArray(data)?data:data.subtitles||data.results||[];}catch{}
  list=list.filter(c=>c.url&&!c.machine&&!c.ai);
  if(!list.some(c=>/^(en|eng)(-|$)/i.test(c.language||c.lang||''))){
   const media=season==='0'?'movie':'series',identity=season==='0'?id:`${id}:${Number(season)}:${Number(episode)}`;
   try{const data=JSON.parse(await subtitleText(`https://opensubtitles-v3.strem.io/subtitles/${media}/${identity}.json`,env,safeTarget));list.push(...(data.subtitles||[]).map(c=>({...c,language:c.lang,provider:'stremio'})));}catch{}
  }
  // Cache even an empty search to avoid exhausting the quota on repeated opens.
  keep(searches,key,{list,until:Date.now()+DAY},300);return list;
 })().finally(()=>searchJobs.delete(key));searchJobs.set(key,job);return job;
}
export function parseTrack(text,fps){
 const rate=Number(String(fps).replace(',','.'));
 const time=s=>{
  const parts=s.replace(',','.').split(':');
  if(parts.length<2||parts.length>4||parts.some(x=>!/^\d+(?:\.\d+)?$/.test(x)))return NaN;
  const p=parts.map(Number);
  let fraction=0;
  if(p.length===4){
   const frame=p.pop();
   if(!(rate>=1&&rate<=120)||!Number.isInteger(frame)||frame>=Math.ceil(rate))return NaN;
   fraction=frame/rate;
  }
  if(p.at(-1)>=60||p.length===3&&p[1]>=60)return NaN;
  return p.reduce((n,x)=>n*60+x,0)+fraction;
 };
 return String(text).replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').split(/\n\s*\n/).flatMap(block=>{
  const lines=block.split('\n'),i=lines.findIndex(l=>l.includes('-->'));
  if(i<0)return [];
  const [a,b]=lines[i].split('-->'),start=time(a.trim()),end=time(b.trim().split(/\s/)[0]);
  const text=lines.slice(i+1).join(' ').replace(/<[^>]*>|\{\\[^}]*\}/g,'').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
  return Number.isFinite(start)&&Number.isFinite(end)&&start>=0&&end>start&&text?[{start,end,text}]:[];
 }).sort((a,b)=>a.start-b.start);
}
export function dialogue(track){
 return track.flatMap(c=>{
  if(/[♪♫]/.test(c.text)||/subtitles?\s+(by|from)|translated by|субтитры|перевод[: ]|opensubtitles|www\.|https?:/i.test(c.text))return [];
  const text=c.text.replace(/\[[^\]]*\]|\([^)]*\)/g,' ').replace(/^[A-ZА-ЯЁ][A-ZА-ЯЁ .'-]{1,25}:\s*/,'').replace(/\s+/g,' ').trim();
  return /[a-zа-яё]/i.test(text)?[{...c,text}]:[];
 });
}
export function russianRatio(track){const letters=track.map(c=>c.text).join('').match(/\p{L}/gu)||[];return letters.length?letters.filter(c=>/[а-яё]/i.test(c)).length/letters.length:0;}
const median=a=>{const sorted=[...a].sort((a,b)=>a-b),mid=Math.floor(sorted.length/2);return sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2;};
export function alignTracks(english,russian){
 const en=dialogue(english),ru=dialogue(russian);
 if(en.length<6||ru.length<6)return {en,ru:[],sync:{applied:false,reason:'insufficient-dialogue'}};
 const anchorCount=Math.min(10,en.length,ru.length);
 const scales=[1,25/23.976,23.976/25];
 const fits=scales.map(scale=>{
  const offsets=en.slice(0,anchorCount).map((c,i)=>c.start-scale*ru[i].start),offset=median(offsets);
  const errors=offsets.map(x=>Math.abs(x-offset)),residual=median(errors),inlierRatio=errors.filter(x=>x<=1.5).length/anchorCount;
  const endError=Math.abs(en.at(-1).end-(scale*ru.at(-1).end+offset));
  // Validate internal anchors too: opening lines alone cannot identify a release.
  const internal=[.2,.4,.6,.8].map(q=>Math.abs(en[Math.floor((en.length-1)*q)].start-(scale*ru[Math.floor((ru.length-1)*q)].start+offset)));
  return {scale,offset,residual,inlierRatio,anchorCount,endError,internalError:median(internal)};
 }).sort((a,b)=>(a.residual+a.endError+a.internalError)-(b.residual+b.endError+b.internalError));
 const best=fits[0];
 // Only use piecewise anchors when local windows support the same correspondence.
 // Quantiles alone are insufficient with substantially different cue segmentation.
 if(en.length>=40&&Math.abs(en.length/ru.length-1)<.12&&best.inlierRatio>=.7){
  const anchors=[0,.25,.5,.75,1].map(q=>{
   const ri=Math.round(q*(ru.length-1)),ei=Math.round(q*(en.length-1));
   const offsets=[];
   for(let d=-3;d<=3;d++)if(ru[ri+d]&&en[ei+d])offsets.push(en[ei+d].start-ru[ri+d].start);
   const offset=median(offsets),residual=median(offsets.map(x=>Math.abs(x-offset)));
   return {x:ru[ri].start,y:ru[ri].start+(Math.abs(offset)>=.6-1e-9?offset:0),residual};
  });
  anchors[0]={...anchors[0],y:anchors[0].x+(Math.abs(best.offset)>=.6-1e-9?best.offset:0)};
  const valid=anchors.every((a,i)=>a.residual<=1.5&&Math.abs(a.y-a.x)<=120&&(!i||(a.x>anchors[i-1].x&&(a.y-anchors[i-1].y)/(a.x-anchors[i-1].x)>.9&&(a.y-anchors[i-1].y)/(a.x-anchors[i-1].x)<1.1)));
  if(valid){
   const warp=t=>{let i=anchors.findIndex(a=>a.x>=t);i=Math.max(1,i<0?anchors.length-1:i);const a=anchors[i-1],b=anchors[i];return a.y+(t-a.x)*(b.y-a.y)/(b.x-a.x);};
   if(Math.abs(warp(ru.at(-1).end)-en.at(-1).end)<=8)return {en,ru:ru.map(c=>({...c,start:Math.max(0,warp(c.start)),end:Math.max(0,warp(c.end))})).filter(c=>c.end>c.start),sync:{...best,applied:true,anchors,reason:'validated-piecewise-dialogue-anchors'}};
  }
 }

 if(best.inlierRatio<.7||best.residual>1.5||best.endError>8||best.internalError>12||Math.abs(best.offset)>120)
  return {en,ru:[],sync:{...best,applied:false,reason:'ambiguous-alignment'}};
 const offset=Math.abs(best.offset)>=.6-1e-9?best.offset:0;
 return {en,ru:ru.map(c=>({...c,start:Math.max(0,c.start*best.scale+offset),end:Math.max(0,c.end*best.scale+offset)})).filter(c=>c.end>c.start),sync:{...best,measuredOffset:best.offset,offset,applied:true,reason:'dialogue-and-end-anchors'}};
}
export function toVtt(cues){
 const stamp=t=>{const ms=Math.round(t*1000);return `${String(Math.floor(ms/3600000)).padStart(2,'0')}:${String(Math.floor(ms/60000)%60).padStart(2,'0')}:${String(Math.floor(ms/1000)%60).padStart(2,'0')}.${String(ms%1000).padStart(3,'0')}`;};
 return 'WEBVTT\n\n'+cues.map(c=>`${stamp(c.start)} --> ${stamp(c.end)}\n${c.text.replace(/-->/g,'→')}\n`).join('\n');
}
async function buildSynchronizedSubs(params,env,safeTarget,signal){
 const id=params.get('id'),season=params.get('season')||'0',episode=params.get('episode')||'0';
 if(!/^tt\d+$/.test(id||'')||!/^\d{1,4}$/.test(season)||!/^\d{1,4}$/.test(episode))throw Error('Invalid subtitle identity');
 const runtime=Number(params.get('runtimeSec'))||0;
 const reference=params.get('externalOnly')==='1'?null:streamReferences.get(streamKey(params));
 const embedded=reference?.until>Date.now()?reference.tracks:[];
 const video=(params.get('video')||'')+JSON.stringify([embedded.map(t=>t.url),reference?.playlist||'']);
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(video)))).slice(0,8).map(x=>x.toString(16).padStart(2,'0')).join('');
 const key=`${id}-S${season}E${episode}-${digest}-english-v5-${runtime}`;
 const store=env.SUBTITLE_CACHE||env.SUBS_CACHE;
 let cached=memory.get(key);
 if(!cached&&store)try{cached=JSON.parse(await store.get(key)||'null');}catch{}
 if(cached?.until>Date.now()&&(cached.sync?.applied||cached.en?.length)){memory.delete(key);memory.set(key,cached);if(memory.size>60)memory.delete(memory.keys().next().value);return cached;}
 memory.delete(key);
 const budget=AbortSignal.any([signal,AbortSignal.timeout(20000)]);
 const get=(url,headers={})=>{budget.throwIfAborted();return subtitleText(url,env,safeTarget,headers);};
 let list=[];
 async function loadList(){
 const data=await searchSubtitles(params,env,safeTarget);
 list=(Array.isArray(data)?data:data.subtitles||data.results||[]).filter(c=>{
  if(!c.url||c.machine||c.ai)return false;
  if((c.match?.reasons||[]).some(x=>/wrong_|edition_mismatch|bad_timing/.test(x)))return false;
  const release=[c.release,c.fileName,...(c.releases||[])].join(' ');
  return ![...release.matchAll(/\bS(\d+)E(\d+)\b|\b(\d+)x(\d+)\b/gi)].some(m=>Number(m[1]||m[3])!==Number(season)||Number(m[2]||m[4])!==Number(episode));
 });
 const score=c=>{
  const fps=Number(String(c.fps||'').replace(',','.'));
  const length=Number(c.durationSeconds||c.durationSec);
  const penalty=runtime&&length?Math.min(100,Math.abs(length-runtime)/4):0;
  return Number(c.match?.score||0)+Number(c.quality?.score||0)+(/WEB[ ._-]?(DL|Rip)/i.test(JSON.stringify(c))?30:0)
    -(c.isHearingImpaired?20:0)-(fps===25?20:0)-penalty;
 };
 list.sort((a,b)=>score(b)-score(a));
 }
 async function externalEnglish(){
  await loadList();
  // Try an alternative only for invalid files or materially different cuts.
  for(const c of list.filter(c=>/^(en|eng|english)(-|$)/i.test(c.language||c.lang)).slice(0,3)){
   try{
    const parsed=parseTrack(await get(c.url),c.fps);
    if(!parsed.length)continue;
    const end=parsed.at(-1).end;
    if(runtime>=60&&(end>runtime+Math.max(35,runtime*.02)||end<runtime-Math.max(180,runtime*.22)))continue;
    return parsed;
   }catch{if(budget.aborted)break;}
  }
  return [];
 }
 const unwrap=link=>{let url=new URL(link),headers={};if(url.searchParams.has('url')){headers=JSON.parse(url.searchParams.get('headers')||'{}');url=new URL(url.searchParams.get('url'));}return {url:url.href,headers};};
 const loadEmbedded=async()=>{
  const candidates=[...embedded];
  if(!candidates.length&&reference?.until>Date.now()&&reference.playlist)try{
   const master=unwrap(reference.playlist),text=await get(master.url,master.headers);
   for(const line of text.split(/\r?\n/))if(line.startsWith('#EXT-X-MEDIA:')&&/TYPE=SUBTITLES/.test(line)&&/LANGUAGE="en(?:g|-[^"]+)?"/i.test(line)){
    const uri=line.match(/URI="([^"]+)"/)?.[1];if(uri)candidates.push({url:new URL(uri,master.url).href,headers:master.headers});
   }
  }catch{}
  for(const track of candidates.slice(0,2))try{
   const descriptor=unwrap(track.url),headers=track.headers||descriptor.headers;
   const text=await get(descriptor.url,headers);
   if(!text.startsWith('#EXTM3U')){const cues=parseTrack(text);if(cues.length)return cues;continue;}
   if(!text.includes('#EXT-X-ENDLIST')||text.includes('#EXT-X-DISCONTINUITY'))continue;
   const urls=text.split(/\r?\n/).map(x=>x.trim()).filter(x=>x&&!x.startsWith('#'));
   if(!urls.length||urls.length>120)continue;
   const segments=new Array(urls.length);let next=0;
   await Promise.all(Array.from({length:3},async()=>{while(next<urls.length){const i=next++;segments[i]=await get(new URL(urls[i],descriptor.url).href,headers);}}));
   const parsed=segments.map(segment=>{
    const stamp=segment.match(/X-TIMESTAMP-MAP[^\n]*MPEGTS:(\d+)/)?.[1];
    const local=segment.match(/X-TIMESTAMP-MAP[^\n]*LOCAL:([\d:.]+)/)?.[1];
    return {cues:parseTrack(segment),stamp:stamp?Number(stamp)/90000:null,local:local?local.split(':').reduce((n,x)=>n*60+Number(x),0):0};
   });
   const origin=parsed.find(x=>x.stamp!==null)?.stamp;
   const cues=parsed.flatMap(segment=>segment.cues.map(c=>{
    const delta=origin!==undefined&&segment.stamp!==null?segment.stamp-origin-segment.local:0;
    return {...c,start:c.start+delta,end:c.end+delta};
   })).filter(c=>c.start>=0&&c.end>c.start);
   const unique=[...new Map(cues.map(c=>[`${c.start}:${c.end}:${c.text}`,c])).values()].sort((a,b)=>a.start-b.start);
   if(unique.length)return unique;
  }catch{if(budget.aborted)break;}
  return [];
 };
 const embeddedCues=await loadEmbedded();
 const en=embeddedCues.length?embeddedCues:await externalEnglish();
 const value={version:2,imdbId:id,season:Number(season),episode:Number(episode),en,ru:[],sync:{applied:false,reason:'english-only',reference:embeddedCues.length?'stream':(list.some(c=>c.provider==='stremio')?'stremio':'wyzie')},vtt:toVtt(en),until:Date.now()+DAY};
 if(value.en.length){
  if(memory.size>=60)memory.delete(memory.keys().next().value);memory.set(key,value);
  if(store)try{await store.put(key,JSON.stringify(value),{expirationTtl:86400});}catch{}
 }
 return value;
}

// Coalesce prewarming and player requests for the same reference without tying
// the shared work to one browser connection. Each caller can cancel its own wait.
const preparing=new Map();
export async function synchronizedSubs(params,env,safeTarget,signal){
 signal?.throwIfAborted();
 const key=[params.get('id'),streamKey(params),params.get('externalOnly'),params.get('runtimeSec'),params.get('video')||'',JSON.stringify(streamReferences.get(streamKey(params))||{})].join('|');
 let job=preparing.get(key);
 if(!job){job=buildSynchronizedSubs(params,env,safeTarget,AbortSignal.timeout(20000)).finally(()=>{if(preparing.get(key)===job)preparing.delete(key);});preparing.set(key,job);}
 return new Promise((resolve,reject)=>{
  const abort=()=>{signal?.removeEventListener('abort',abort);reject(signal.reason);};
  signal?.addEventListener('abort',abort,{once:true});
  job.then(value=>{signal?.removeEventListener('abort',abort);resolve(value)},error=>{signal?.removeEventListener('abort',abort);reject(error)});
  if(signal?.aborted)abort();
 });
}
