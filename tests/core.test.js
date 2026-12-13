import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { formatDuration, formatPlaybackTime } from '../src/services/format.js';
import { parseSubtitleText, cleanSubtitleLine, pairDualSubtitles, rankReleases } from '../src/services/subtitles.js';
import { lookupLocalWord } from '../src/services/dictionary.js';
import { readCache, writeCache } from '../src/services/cache.js';
import { streamKey, normalizeStream } from '../src/services/streams.js';
import worker, { rewritePlaylist, validTarget } from '../cloudflare-worker.js';
import { LernishPlayer } from '../src/player/player.js';

test('Duration: Russian plural forms and exact-hour values',()=>{
 for(const [input,expected] of [[90,'1 час 30 минут'],[135,'2 часа 15 минут'],[45,'45 минут'],[120,'2 часа'],[61,'1 час 1 минута'],[22,'22 минуты'],[11,'11 минут'],[0,'0 минут']]) assert.equal(formatDuration(input),expected);
});
test('Subtitle cleaning and bilingual interval pairing',()=>{
 assert.equal(cleanSubtitleLine('<i>Hello</i> <b>world</b> {\\an8} &lt;font&gt;yes&lt;/font&gt;'),'Hello world yes');
 const en=parseSubtitleText('1\n00:01:02,500 --> 00:01:04,000\nHello');
 assert.deepEqual(en,[{start:62.5,end:64,text:'Hello'}]);
 assert.equal(pairDualSubtitles(en,[{start:62.5,end:64,text:'Привет'}])[0].ru,'Привет');
});
test('Local dictionary is synchronous and normalizes endings',()=>{
 assert.equal(lookupLocalWord('hello'),'привет');
 assert.equal(lookupLocalWord('running'),lookupLocalWord('run'));
 assert.equal(lookupLocalWord('friends'),lookupLocalWord('friend'));
 assert.ok(!(lookupLocalWord('hello') instanceof Promise));
});
test('Persistent cache expiration and unavailable storage',()=>{
 const store=new Map();globalThis.localStorage={getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)};
 writeCache('test',{a:1},1000);assert.deepEqual(readCache('test'),{a:1});
 writeCache('expired',1,-1);assert.equal(readCache('expired'),null);
 globalThis.localStorage={getItem(){throw Error('blocked')},setItem(){throw Error('quota')}};
 assert.equal(readCache('test'),null);assert.doesNotThrow(()=>writeCache('test',1));delete globalThis.localStorage;
});
test('Episode stream identities and provider output',()=>{
 assert.notEqual(streamKey({type:'tv',tmdbId:1668,season:1,episode:1}),streamKey({type:'tv',tmdbId:1668,season:1,episode:2}));
 const stream=normalizeStream({type:'file',qualities:{720:{type:'mp4',url:'https://media.example.org/a.mp4'}}});
 assert.equal(stream.type,'mp4');
 assert.equal(new URL(stream.url).searchParams.get('url'),'https://media.example.org/a.mp4');
});
test('Worker rewrites nested HLS, keys, maps and segments',()=>{
 const result=rewritePlaylist('#EXTM3U\n#EXT-X-KEY:URI="key"\n#EXT-X-MAP:URI="init.mp4"\nchild.m3u8\nhttps://cdn.example.org/a.ts','https://media.example.org/path/main.m3u8','https://worker.example.org',{Referer:'https://media.example.org/'});
 assert.equal((result.match(/https:\/\/worker.example.org\/api\/proxy\?/g)||[]).length,4);
 assert.match(result,/path%2Fkey/);assert.match(result,/Referer/);
 for(const bad of ['http://media.example.org/a','https://127.0.0.1/a','https://localhost/a','https://user:pass@example.org/a']) assert.throws(()=>validTarget(bad));
});
test('Worker Range, CORS, upstream status and secret containment',async()=>{
 const old=globalThis.fetch;
 try{
  globalThis.fetch=async(url,options)=>{assert.equal(options.headers.get('range'),'bytes=2-5');return new Response('2345',{status:206,headers:{'content-type':'video/mp4','content-range':'bytes 2-5/10','content-length':'4'}})};
  const r=await worker.fetch(new Request('https://worker.example.org/proxy?url=https%3A%2F%2Fmedia.example.org%2Fa.mp4',{headers:{Range:'bytes=2-5'}}),{REQUIRE_ACCESS:'false'});
  assert.equal(r.status,206);assert.equal(r.headers.get('content-range'),'bytes 2-5/10');assert.equal(await r.text(),'2345');
  globalThis.fetch=async url=>{assert.equal(new URL(url).searchParams.get('key'),'private');return Response.json([{url:'https://sub.wyzie.ru/file?key=private'}])};
  const subs=await worker.fetch(new Request('https://worker.example.org/subs?id=tt1234'),{WYZIE_API_KEY:'private',REQUIRE_ACCESS:'false'});
  assert.ok(!(await subs.text()).includes('private'));assert.ok(!subs.headers.get('x-final-url').includes('private'));
 }finally{globalThis.fetch=old;}
});
test('Catalog: unique records, six balanced levels and complete metadata',()=>{
 const series=JSON.parse(fs.readFileSync(new URL('../src/data/series.json',import.meta.url)));
 const movies=JSON.parse(fs.readFileSync(new URL('../src/data/movies.json',import.meta.url)));
 assert.ok(series.length>=60);assert.ok(movies.length>=72);assert.equal(new Set(series.map(s=>s.tmdbId)).size,series.length);assert.equal(new Set(movies.map(s=>s.tmdbId)).size,movies.length);
 for(const level of new Set(series.map(s=>s.level))) assert.ok(series.filter(s=>s.level===level).length>=10);
 for(const s of series){assert.equal(s.type,'tv');assert.ok(s.tmdbId>0);assert.match(s.poster,/image.tmdb.org/);assert.ok(!/[А-Яа-я]/.test(s.description));assert.ok(s.seasons.length>0);assert.ok(s.seasons.every(x=>x.episode_count>0));}
});
function element(){const classes=new Set();return {textContent:'',style:{},classList:{add:c=>classes.add(c),remove:c=>classes.delete(c),contains:c=>classes.has(c),toggle(c,v){v?classes.add(c):classes.delete(c)}},setAttribute(){},querySelector(){return null}};}
test('Player: exact cue intervals and immediate local word before sentence resolution',async()=>{
 const p=Object.create(LernishPlayer.prototype);
 Object.assign(p,{cues:[{start:10,end:12,en:'Hello',ru:'Привет'}],subtitleOffset:0,subtitlesEnabled:true,activeCue:null,subtitleBox:element(),subtitleEnLine:element(),popover:element(),saveWordBtn:element(),popoverWordEn:element(),popoverWordRu:element(),popoverSentenceRu:element(),popoverContinueBtn:element(),container:element(),lookupToken:0,video:{paused:false,pause(){this.paused=true}}});
 p.renderCueWords=()=>{};p.positionPopover=()=>{};
 for(const [time,shown] of [[0,false],[9.99,false],[10,true],[12,true],[12.01,false]]){p.syncSubtitleAt(time);assert.equal(!p.subtitleBox.classList.contains('hidden'),shown);}
 const oldFetch=globalThis.fetch;globalThis.fetch=async()=>Response.json({responseStatus:200,responseData:{translatedText:'Привет'}});
 const promise=p.handleWordInspect(element(),'hello',p.cues[0],true);
 assert.equal(p.popoverWordRu.textContent,'привет');assert.equal(p.video.paused,true);await promise;globalThis.fetch=oldFetch;
});
test('Static relative import paths and matching DOM identifiers',()=>{
 const root=path.resolve('.');
 const files=fs.readdirSync('src',{recursive:true}).filter(f=>f.endsWith('.js'));
 for(const file of files){const full=path.join(root,'src',file);const text=fs.readFileSync(full,'utf8');for(const m of text.matchAll(/(?:from\s+|import\s*)["'](\.[^"']+)["']/g)) assert.ok(fs.existsSync(path.resolve(path.dirname(full),m[1])),`${file}: ${m[1]}`);}
 const html=fs.readFileSync('index.html','utf8');
 for(const file of ['src/app.js','src/player/player.js'])for(const m of fs.readFileSync(file,'utf8').matchAll(/getElementById\("([^"]+)"\)/g))assert.ok(html.includes(`id="${m[1]}"`),m[1]);
 assert.ok(!html.includes('CineLevel'));assert.ok(!fs.readFileSync('src/services/streams.js','utf8').includes('/api/stream'));
});

test('Source parser preserves signed parameters and selects English audio',async()=>{
 const {parseMasterPlaylist,preferEnglish}=await import('../cloudflare-worker.js');
 const html=`window.masterPlaylist = {\n params: {\n 'token':'signed',\n 'expires':'123',\n 'asn':'',\n },\n url: 'https://vixsrc.to/playlist/42',\n }\n window.canPlayFHD=false`;
 const url=new URL(parseMasterPlaylist(html));assert.equal(url.searchParams.get('token'),'signed');assert.equal(url.searchParams.get('expires'),'123');
 assert.throws(()=>parseMasterPlaylist('window.masterPlaylist = {broken}'));
 const playlist='#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,NAME="Italian",DEFAULT=YES,AUTOSELECT=YES,LANGUAGE="ita"\n#EXT-X-MEDIA:TYPE=AUDIO,NAME="English",DEFAULT=NO,AUTOSELECT=NO,LANGUAGE="eng"';
 const result=preferEnglish(playlist);assert.match(result,/NAME="English",DEFAULT=YES,AUTOSELECT=YES/);assert.match(result,/NAME="Italian",DEFAULT=NO/);
 const bad=await worker.fetch(new Request('https://worker.example.org/resolve?type=tv&tmdbId=1668&season=1&episode=0'),{REQUIRE_ACCESS:'false'});assert.equal(bad.status,400);
});

test('Player clock: hours, minutes, seconds; catalog stays human-readable',()=>{
 for(const [n,t] of [[0,'00:00:00'],[65,'00:01:05'],[3661.9,'01:01:01'],[NaN,'00:00:00'],[Infinity,'00:00:00'],[-10,'00:00:00']]) assert.equal(formatPlaybackTime(n),t);
 assert.equal(formatDuration(90),'1 час 30 минут');
 for(const name of ['movies','series']){const items=JSON.parse(fs.readFileSync(new URL(`../src/data/${name}.json`,import.meta.url)));for(const item of items){assert.ok(item.titleEn);assert.ok(item.description);assert.ok(!/[А-Яа-я]/.test(item.titleEn+item.description),String(item.tmdbId));}}
});

test('Playback failover preserves position and stops after the last provider',()=>{
 const p=Object.create(LernishPlayer.prototype),calls=[];
 Object.assign(p,{video:{currentTime:42},sources:[{url:'a'},{url:'b'}],activeSourceIndex:0,providerIndex:1,playingMovie:{tmdbId:862},detachStream(){},renderSources(){},attachStream(s,t){calls.push(['attach',s.url,t])},nextProvider(t){calls.push(['next',t])},showPlaybackError(t){calls.push(['error',t])}});
 p.failSource('failed');p.failSource('failed');p.providerIndex=99;p.failSource('failed');
 assert.deepEqual(calls,[['attach','b',42],['next',42],['error','failed']]);
});

test('Access periods extend from the later date and clamp calendar months',async()=>{
 const {extendAccess,remaining}=await import('../src/services/access.js');const now=Date.UTC(2026,0,31);
 assert.equal(extendAccess(0,'month',now),Date.UTC(2026,1,28));
 assert.equal(extendAccess(now+86400000,'week',now),now+8*86400000);
 assert.equal(remaining(now,now),'Нет доступа');assert.throws(()=>extendAccess(0,'forever',now));
});
test('Quality filtering keeps audio and only the requested video variant',async()=>{
 const {filterQuality}=await import('../cloudflare-worker.js');
 const input='#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,URI="audio"\n#EXT-X-STREAM-INF:RESOLUTION=854x480,AUDIO="audio"\n480.m3u8\n#EXT-X-STREAM-INF:RESOLUTION=1280x720,AUDIO="audio"\n720.m3u8';
 const output=filterQuality(input,'720');assert.match(output,/TYPE=AUDIO/);assert.ok(!output.includes('480.m3u8'));assert.match(output,/720.m3u8/);assert.equal(filterQuality(input,'1080'),input);
});
test('Playback protection rejects anonymous requests and tampered/expired tickets',async()=>{
 const {sealTicket,openTicket}=await import('../cloudflare-worker.js');const secret='a'.repeat(48);
 const ticket=await sealTicket({uid:'owner',target:'https://example.org/video',exp:Date.now()+10000},secret);
 assert.equal((await openTicket(ticket,secret)).uid,'owner');await assert.rejects(()=>openTicket(ticket,'b'.repeat(48)));
 await assert.rejects(()=>openTicket(ticket.slice(0,-8)+'changed',secret));
 const expired=await sealTicket({exp:1},secret);await assert.rejects(()=>openTicket(expired,secret));
 for(const route of ['/resolve?tmdbId=862','/proxy?url=https://example.org/a.m3u8','/subs?id=tt1234'])assert.equal((await worker.fetch(new Request('https://worker.example.org'+route))).status,403);
});

test('Library changes are immediate, reversible and safe under rapid toggles',async()=>{
 const {account,toggleFavorite,changeWord}=await import('../src/services/account.js');
 const storage=globalThis.localStorage,previous={favorites:account.favorites,words:account.words,user:account.user};
 try{
  account.user=null;account.favorites=[];globalThis.localStorage={setItem(){}};
  const movie={type:'movie',tmdbId:862,titleEn:'Toy Story',poster:''};
  const add=toggleFavorite(movie);assert.equal(account.favorites.length,1);
  const remove=toggleFavorite(movie);assert.equal(account.favorites.length,0);await Promise.all([add,remove]);
  globalThis.localStorage={setItem(){throw Error('Storage unavailable')}};
  const failed=toggleFavorite(movie);assert.equal(account.favorites.length,1);await assert.rejects(failed);assert.equal(account.favorites.length,0);
  account.words=[{key:'hello',word:'hello',learned:false}];const failedWord=changeWord('hello',true);assert.equal(account.words.length,0);await assert.rejects(failedWord);assert.equal(account.words.length,1);
 }finally{globalThis.localStorage=storage;Object.assign(account,previous)}
});


test('Subtitles reject wrong episodes and do not pair incidental timeline overlap',()=>{
 const ranked=rankReleases([
  {id:'wrong',match:{score:100,reasons:['wrong_episode']}},
  {id:'machine',machine:true,release:'WEB-DL'},
  {id:'good',rank:{score:95},release:'WEB-DL'}
 ]);
 assert.deepEqual(ranked.map(s=>s.id),['good','machine']);
 assert.equal(pairDualSubtitles([{start:10,end:12,text:'Hello'}],[{start:11.9,end:14,text:'Другое предложение'}])[0].ru,'');
});
test('Parallel media requests share one Firebase permission lookup',async()=>{
 const original=globalThis.fetch;
 const project='test-permission-project',uid='test-user';
 const claims={aud:project,iss:`https://securetoken.google.com/${project}`,sub:uid,exp:Math.floor(Date.now()/1000)+3600};
 const token='header.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.signature';
 const env={FIREBASE_API_KEY:'test-key',FIREBASE_PROJECT_ID:project};
 let lookups=0;
 try{
  globalThis.fetch=async url=>{
   if(String(url).includes('accounts:lookup')){lookups++;await new Promise(r=>setTimeout(r,10));return Response.json({users:[{localId:uid,email:'test@example.org',emailVerified:true}]});}
   return Response.json({fields:{enabled:{booleanValue:true}}});
  };
  const responses=await Promise.all([1,2,3].map(()=>worker.fetch(new Request('https://worker.example.org/missing?type=movie',{headers:{Authorization:`Bearer ${token}`}}),env)));
  assert.equal(lookups,1);assert.ok(responses.every(r=>r.status===404));
 }finally{globalThis.fetch=original;}
});

test('Subtitle pairing never substitutes an earlier Russian line; negation is preserved',()=>{
 assert.equal(pairDualSubtitles([{start:10,end:12,text:'Stay here'}],[{start:9,end:11.8,text:'Прошлая реплика'}])[0].ru,'');
 assert.match(lookupLocalWord("wasn't"),/не/);
 assert.match(lookupLocalWord("don't"),/не/);
});
