import test from 'node:test';
import assert from 'node:assert/strict';
import {alignTracks,dialogue,russianRatio,toVtt,parseTrack,synchronizedSubs} from '../backend/lib/subtitles.mjs';
import {translateWord,cachedWord} from '../src/services/dictionary.js';
const en=Array.from({length:20},(_,i)=>({start:30+i*80,end:33+i*80,text:`Hello friend ${i}`}));
test('SDH cleanup, offset and PAL drift preserve dialogue anchors',()=>{
 const ru=en.map(c=>({...c,start:(c.start-4)/(25/23.976),end:(c.end-4)/(25/23.976),text:'Привет, друг'}));
 const result=alignTracks([{start:0,end:3,text:'[Music]'},...en],[{start:0,end:2,text:'♪ музыка ♪'},...ru]);
 assert.equal(result.sync.applied,true);assert.ok(Math.abs(result.ru[10].start-en[10].start)<.001);
 assert.equal(dialogue([{start:0,end:1,text:'[sighs] Hello (quietly)'}])[0].text,'Hello');
 assert.ok(russianRatio(ru)>.6);assert.equal(parseTrack(toVtt(result.ru)).length,20);
});
test('Unrelated opening timings are not forcibly aligned',()=>{
 const ru=en.map((c,i)=>({...c,start:c.start+(i%2?12:0),text:'Привет'}));
 assert.equal(alignTracks(en,ru).sync.applied,false);
});
test('Synchronized cache avoids external requests',async()=>{
 const original=globalThis.fetch;globalThis.fetch=()=>{throw Error('Unexpected network');};
 try{
  const result=await synchronizedSubs(new URLSearchParams({id:'tt1234567'}),{SUBTITLE_CACHE:{get:async()=>JSON.stringify({until:Date.now()+10000,sync:{applied:true},vtt:'WEBVTT\n'})}},()=>{},new AbortController().signal);
  assert.equal(result.sync.applied,true);
 }finally{globalThis.fetch=original;}
});
test('Context translation uses complete line and caches by scene',async()=>{
 const original=globalThis.fetch;let count=0;
 globalThis.fetch=async url=>{count++;const q=new URL(url).searchParams.get('q');assert.equal(q,'The ⟦bank⟧ is near the river.');return Response.json([[['Этот ⟦берег⟧ рядом с рекой.']]]);};
 try{
  const sentence='The bank is near the river.';
  assert.equal(await translateWord('bank',{sentence}),'берег');
  assert.equal(cachedWord('bank',sentence),'берег');
  assert.equal(await translateWord('bank',{sentence}),'берег');assert.equal(count,1);
  assert.equal(cachedWord('bank','The bank approved the loan.'),null);
 }finally{globalThis.fetch=original;}
});
test('Abandoned hover cancels its network request',async()=>{
 const original=globalThis.fetch;let aborted=false;
 globalThis.fetch=(_url,{signal})=>new Promise((resolve,reject)=>{signal.addEventListener('abort',()=>{aborted=true;reject(new DOMException('Aborted','AbortError'));},{once:true});});
 try{
  const controller=new AbortController(),pending=translateWord('quay',{sentence:'The quay is empty.',signal:controller.signal});
  controller.abort();assert.equal(await pending,'');assert.equal(aborted,true);
 }finally{globalThis.fetch=original;}
});

test('Small shifts from 0.6s are aligned using ten robust opening anchors',()=>{
 for(const shift of [.6,1,2]){
  const ru=en.map(c=>({...c,start:c.start-shift,end:c.end-shift,text:'Привет, друг'}));
  ru[2]={...ru[2],start:ru[2].start+5,end:ru[2].end+5};
  const r=alignTracks(en,ru);
  assert.equal(r.sync.applied,true);assert.equal(r.sync.anchorCount,10);
  assert.ok(Math.abs(r.sync.offset-shift)<.0001);assert.ok(Math.abs(r.ru[5].start-en[5].start)<.0001);
 }
 const ru=en.map(c=>({...c,start:c.start-.4,end:c.end-.4,text:'Привет'}));
 assert.equal(alignTracks(en,ru).sync.offset,0);
});

test('Manual offset survives episodes, reset and legacy-key migration',async()=>{
 const {LernishPlayer}=await import('../src/player/player.js');
 const previous=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
 const store=new Map([['lernish:offset:tv:42:1:1','1.5']]);
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)}});
 try{
  const p=Object.create(LernishPlayer.prototype);p.updateOffsetUI=()=>{};
  p.restoreSubtitleOffset({type:'tv',tmdbId:42,season:1,episode:1});assert.equal(p.subtitleOffset,1.5);
  p.restoreSubtitleOffset({type:'tv',tmdbId:42,season:2,episode:8});assert.equal(p.subtitleOffset,1.5);
  store.set(p.offsetKey,'0');p.restoreSubtitleOffset({type:'tv',tmdbId:42,season:1,episode:1});assert.equal(p.subtitleOffset,0);
  p.restoreSubtitleOffset({type:'movie',tmdbId:42});assert.equal(p.subtitleOffset,0);
 }finally{if(previous)Object.defineProperty(globalThis,'localStorage',previous);else delete globalThis.localStorage;}
});

test('Subtitle preparation shares one search and one file per language across references',async()=>{
 const original=fetch,calls=[];
 const track=lang=>'WEBVTT\n\n'+Array.from({length:12},(_,i)=>`00:00:${String(i*3).padStart(2,'0')}.000 --> 00:00:${String(i*3+2).padStart(2,'0')}.000\n${lang==='en'?'Hello friend':'Привет друг'}\n`).join('\n');
 globalThis.fetch=async url=>{
  const u=new URL(url);calls.push(u.href);
  if(u.pathname==='/search')return Response.json([{url:'https://subs.example/en.vtt',language:'en',release:'WEB-DL'},{url:'https://subs.example/ru.vtt',language:'ru',release:'WEB-DL'},{url:'https://subs.example/unused.vtt',language:'en'}]);
  return new Response(track(u.pathname.includes('/en.')?'en':'ru'));
 };
 try{
  const params=new URLSearchParams({id:'tt876543210',type:'movie',tmdbId:'123'}),signal=new AbortController().signal;
  const a=await synchronizedSubs(params,{},u=>new URL(u),signal);
  params.set('video','alternate-reference');
  const b=await synchronizedSubs(params,{},u=>new URL(u),signal);
  assert.ok(a.en.length&&b.en.length);assert.equal(calls.length,3);assert.equal(calls.filter(u=>u.includes('/search?')).length,1);
 }finally{globalThis.fetch=original;}
});
test('Wyzie quota failure uses Stremio without a key and caches English-only result',async()=>{
 const original=fetch,calls=[];
 globalThis.fetch=async url=>{
  const u=new URL(url);calls.push(u.href);
  if(u.hostname==='sub.wyzie.io')return new Response('',{status:429});
  if(u.hostname==='opensubtitles-v3.strem.io')return Response.json({subtitles:[{lang:'eng',url:'https://subs.example/fallback.vtt'}]});
  return new Response('WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHello friend\n');
 };
 try{
  const params=new URLSearchParams({id:'tt876543211',type:'tv',season:'2',episode:'3'}),signal=new AbortController().signal;
  const a=await synchronizedSubs(params,{},u=>new URL(u),signal);
  const b=await synchronizedSubs(params,{},u=>new URL(u),signal);
  assert.equal(a.en.length,1);assert.equal(b.en.length,1);assert.equal(calls.length,3);
  assert.ok(calls.some(u=>u.endsWith('/subtitles/series/tt876543211:2:3.json')));
 }finally{globalThis.fetch=original;}
});
