// Shared by Node and Workers; storage is injected by the hosting adapter.
const memory=new Map();
const DAY=86400000;
export function parseTrack(text){
 const time=s=>{const p=s.replace(',','.').split(':').map(Number);return p.every(Number.isFinite)?p.reduce((n,x)=>n*60+x,0):NaN;};
 return String(text).replace(/^\uFEFF/,'').replace(/\r/g,'').split(/\n\s*\n/).flatMap(block=>{
  const lines=block.split('\n'),i=lines.findIndex(l=>l.includes('-->'));
  if(i<0)return [];
  const [a,b]=lines[i].split('-->'),start=time(a.trim()),end=time(b.trim().split(/\s/)[0]);
  const text=lines.slice(i+1).join(' ').replace(/<[^>]*>|\{\\[^}]*\}/g,'').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
  return Number.isFinite(start)&&start>=0&&end>start&&text?[{start,end,text}]:[];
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
 if(best.inlierRatio<.7||best.residual>1.5||best.endError>8||best.internalError>12||Math.abs(best.offset)>120)
  return {en,ru:[],sync:{...best,applied:false,reason:'ambiguous-alignment'}};
 const offset=Math.abs(best.offset)>=.6-1e-9?best.offset:0;
 return {en,ru:ru.map(c=>({...c,start:Math.max(0,c.start*best.scale+offset),end:Math.max(0,c.end*best.scale+offset)})).filter(c=>c.end>c.start),sync:{...best,measuredOffset:best.offset,offset,applied:true,reason:'dialogue-and-end-anchors'}};
}
export function toVtt(cues){
 const stamp=t=>{const ms=Math.round(t*1000);return `${String(Math.floor(ms/3600000)).padStart(2,'0')}:${String(Math.floor(ms/60000)%60).padStart(2,'0')}:${String(Math.floor(ms/1000)%60).padStart(2,'0')}.${String(ms%1000).padStart(3,'0')}`;};
 return 'WEBVTT\n\n'+cues.map(c=>`${stamp(c.start)} --> ${stamp(c.end)}\n${c.text.replace(/-->/g,'→')}\n`).join('\n');
}
export async function synchronizedSubs(params,env,safeTarget,signal){
 const id=params.get('id'),season=params.get('season')||'0',episode=params.get('episode')||'0';
 if(!/^tt\d+$/.test(id||'')||!/^\d{1,4}$/.test(season)||!/^\d{1,4}$/.test(episode))throw Error('Invalid subtitle identity');
 const video=params.get('video')||'';
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(video)))).slice(0,8).map(x=>x.toString(16).padStart(2,'0')).join('');
 const key=`${id}-S${season}E${episode}-${digest}-sync-v2`;
 const store=env.SUBTITLE_CACHE||env.SUBS_CACHE;
 let cached=memory.get(key);
 if(!cached&&store)try{cached=JSON.parse(await store.get(key)||'null');}catch{}
 if(cached?.until>Date.now()&&cached.sync?.applied)return cached;
 const budget=AbortSignal.any([signal,AbortSignal.timeout(20000)]);
 async function get(url){
  let target=safeTarget(String(url));
  for(let redirects=0;redirects<4;redirects++){
   if(/^sub\.wyzie\.(io|ru)$/.test(target.hostname)&&env.WYZIE_API_KEY)target.searchParams.set('key',env.WYZIE_API_KEY);
   const r=await fetch(target,{signal:AbortSignal.any([budget,AbortSignal.timeout(5000)]),redirect:'manual'});
   if([301,302,303,307,308].includes(r.status)){const next=r.headers.get('location');await r.body?.cancel();if(!next)throw Error('Redirect missing');target=safeTarget(new URL(next,target).href);continue;}
   if(!r.ok)throw Error(`Subtitle HTTP ${r.status}`);
   const bytes=await r.arrayBuffer();if(bytes.byteLength>4e6)throw Error('Subtitle too large');
   try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{return new TextDecoder('windows-1251').decode(bytes);}
  }throw Error('Subtitle redirects');
 }
 const query=new URLSearchParams({id,language:'en,ru',format:'srt,vtt',encoding:'utf-8',machine:'exclude'});
 if(season!=='0'){query.set('season',season);query.set('episode',episode);}if(video)query.set('video',video);
 const data=JSON.parse(await get(`https://sub.wyzie.io/search?${query}`));
 const list=(Array.isArray(data)?data:data.subtitles||data.results||[]).filter(c=>{
  if(!c.url||c.machine||c.ai)return false;
  if((c.match?.reasons||[]).some(x=>/wrong_|edition_mismatch|bad_timing/.test(x)))return false;
  const release=[c.release,c.fileName,...(c.releases||[])].join(' ');
  return ![...release.matchAll(/\bS(\d+)E(\d+)\b|\b(\d+)x(\d+)\b/gi)].some(m=>Number(m[1]||m[3])!==Number(season)||Number(m[2]||m[4])!==Number(episode));
 });
 const score=c=>Number(c.match?.score||0)+Number(c.quality?.score||0)+(/WEB[ ._-]?(DL|Rip)/i.test(JSON.stringify(c))?30:0)-(c.isHearingImpaired?20:0);
 list.sort((a,b)=>score(b)-score(a));
 async function tracks(langs){const out=[];for(const c of list.filter(c=>langs.includes(String(c.language||c.lang).toLowerCase().split('-')[0])).slice(0,3)){
  try{const parsed=parseTrack(await get(c.url));if(parsed.length&&(langs[0]!=='ru'||russianRatio(parsed)>.6))out.push(parsed);}catch{if(budget.aborted)break;}
  if(langs[0]==='en'&&out.length)break;
 }return out;}
 const [ens,rus]=await Promise.all([tracks(['en','eng']),tracks(['ru','rus'])]);
 const en=ens[0]||[];
 let aligned={en:dialogue(en),ru:[],sync:{applied:false,reason:'no-matching-russian-track'}};
 for(const ru of rus){const candidate=alignTracks(en,ru);if(candidate.sync.applied){aligned=candidate;break;}}
 const value={version:1,imdbId:id,season:Number(season),episode:Number(episode),...aligned,vtt:toVtt(aligned.ru),until:Date.now()+7*DAY};
 if(value.sync.applied){
  if(memory.size>=60)memory.delete(memory.keys().next().value);memory.set(key,value);
  if(store)try{await store.put(key,JSON.stringify(value),{expirationTtl:7*86400});}catch{}
 }
 return value;
}
