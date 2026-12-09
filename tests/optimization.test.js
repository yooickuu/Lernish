import test from 'node:test';
import assert from 'node:assert/strict';
import {account,canWatch} from '../src/services/account.js';
import {alignTracks} from '../backend/lib/subtitles.mjs';
import {translateBatch,wordsOf} from '../backend/lib/translations.mjs';
import worker from '../backend/lib/worker.mjs';
import {hydrateCueTranslations,cueTranslation} from '../src/services/cue-translations.js';
import {writeCache,fetchTimed} from '../src/services/cache.js';
import {LernishPlayer} from '../src/player/player.js';

test('Cached/forged profile never grants viewing; verified access and revocation still work',()=>{
 const previous={...account};try{
  account.preview={access:{movieUntil:Date.now()+999999}};account.user={emailVerified:true};account.admin=true;account.verified=false;
  assert.equal(canWatch('movie'),false);
  account.verified=true;account.admin=false;account.access={movieUntil:{toMillis:()=>Date.now()+10000}};
  assert.equal(canWatch('movie'),true);assert.equal(canWatch('tv'),false);
  account.access={};assert.equal(canWatch('movie'),false);
  account.user=null;account.admin=true;assert.equal(canWatch('movie'),false);
 }finally{Object.assign(account,previous);}
});
test('Piecewise anchors compensate nonlinear drift without flattening cue durations',()=>{
 const ru=Array.from({length:81},(_,i)=>({start:30+i*60,end:33+i*60,text:'Привет, друг'}));
 const shift=i=>i<20?1+i*.04:i<40?1.8+(i-20)*.1:i<60?3.8-(i-40)*.06:2.6+(i-60)*.1;
 const en=ru.map((c,i)=>({...c,start:c.start+shift(i),end:c.end+shift(i),text:'Hello friend'}));
 const result=alignTracks(en,ru);assert.equal(result.sync.applied,true);assert.equal(result.sync.anchors.length,5);
 for(const i of [20,40,60])assert.ok(Math.abs(result.ru[i].start-en[i].start)<.7);
 assert.ok(result.ru.every(c=>c.end>c.start));
});
test('One provider request returns complete contextual sentence+word packs and is reused',async()=>{
 const original=fetch;let calls=0;
 globalThis.fetch=async(_url,options)=>{
  calls++;const body=JSON.parse(options.body),text=body.contents[0].parts[0].text;
  const input=JSON.parse(text.split('Input: ')[1]);
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{thought:true,text:'Internal reasoning is not JSON'},{text:'```json\n'+JSON.stringify({lines:input.map(row=>({id:row.id,ru:'Привет, мой друг.',words:row.words.map(en=>({en,ru:'друг'}))}))})+'\n```'}]}}]});
 };
 try{
  const lines=Array.from({length:40},(_,i)=>`Hello friend ${i}`);
  const result=await translateBatch(lines,{GEMINI_API_KEY:'mock'},new AbortController().signal);
  assert.equal(result.length,40);assert.deepEqual(Object.keys(result[0].words),wordsOf(lines[0]));
  await translateBatch(lines,{GEMINI_API_KEY:'mock'},new AbortController().signal);assert.equal(calls,1);
 }finally{globalThis.fetch=original;}
});
test('Batch endpoint rejects anonymous requests before contacting translation service',async()=>{
 const response=await worker.fetch(new Request('https://lernish.example/translations',{method:'POST',body:JSON.stringify({lines:['Hi']})}),{});
 assert.equal(response.status,403);
});
test('Hover renders the same cached sentence and contextual word without network',()=>{
 const descriptor=Object.getOwnPropertyDescriptor(globalThis,'localStorage'),store=new Map(),original=fetch;
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)}});
 try{
  const en='The bank is beside the river.';
  writeCache('cue:context:v1:'+en,{en,ru:'Берег рядом с рекой.',words:{bank:'берег'}});
  hydrateCueTranslations([{en}]);assert.equal(cueTranslation(en).words.bank,'берег');
  globalThis.fetch=()=>{throw Error('Hover must not request the network');};
  const p=Object.create(LernishPlayer.prototype);p.popoverWordRu={};p.popoverSentenceRu={};
  p.showPreparedTranslation('bank',{en,ru:'Другое предложение'});
  assert.equal(p.popoverWordRu.textContent,'берег');assert.equal(p.popoverSentenceRu.textContent,'Берег рядом с рекой.');
 }finally{globalThis.fetch=original;if(descriptor)Object.defineProperty(globalThis,'localStorage',descriptor);else delete globalThis.localStorage;}
});
test('Metadata request queue caps simultaneous requests at four',async()=>{
 const original=fetch;let active=0,max=0;
 globalThis.fetch=async()=>{active++;max=Math.max(max,active);await new Promise(r=>setTimeout(r,5));active--;return new Response('ok');};
 try{await Promise.all(Array.from({length:12},()=>fetchTimed('https://mock.example')));assert.equal(max,4);}finally{globalThis.fetch=original;}
});

test('Translation falls back on 404 and 429 and disables supported thinking',async()=>{
 const original=fetch,models=[];
 globalThis.fetch=async(url,options)=>{
  const model=String(url).match(/models\/([^:]+)/)[1];models.push(model);
  if(models.length===1)return new Response('',{status:404});
  const body=JSON.parse(options.body);assert.equal(body.generationConfig.thinkingConfig.thinkingBudget,0);
  if(models.length===2)return new Response('',{status:429});
  const input=JSON.parse(body.contents[0].parts[0].text.split('Input: ')[1]);
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify({lines:input.map(r=>({id:r.id,ru:'Запасной перевод',words:r.words.map(en=>({en,ru:'перевод'}))}))})}]}}]});
 };
 try{
  const result=await translateBatch(['Fallback verification'],{GEMINI_API_KEY:'mock',GEMINI_TRANSLATION_MODEL:'configured-flash'},new AbortController().signal);
  assert.deepEqual(models,['configured-flash','gemini-2.5-flash-lite','gemini-2.5-flash']);assert.equal(result[0].ru,'Запасной перевод');
 }finally{globalThis.fetch=original;}
});
test('Urgent translation does not wait for a background batch',async()=>{
 const original=fetch;let release,started=0;
 const gate=new Promise(resolve=>release=resolve);
 globalThis.fetch=async(_url,options)=>{
  started++;await gate;
  const input=JSON.parse(JSON.parse(options.body).contents[0].parts[0].text.split('Input: ')[1]);
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify({lines:input.map(r=>({id:r.id,ru:'Проверка очереди',words:r.words.map(en=>({en,ru:'перевод'}))}))})}]}}]});
 };
 const env={GEMINI_API_KEY:'mock'},signal=new AbortController().signal;
 const tasks=[translateBatch(Array.from({length:35},(_,i)=>`Background lane ${i}`),env,signal),translateBatch(['Urgent lane'],env,signal)];
 try{await new Promise(resolve=>setImmediate(resolve));assert.equal(started,2);}finally{release();await Promise.allSettled(tasks);globalThis.fetch=original;}
});
