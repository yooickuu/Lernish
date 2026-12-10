import test from 'node:test';
import assert from 'node:assert/strict';
import {loadBakedSubtitles,bakedFilename} from '../src/services/baked-subtitles.js';
import {prepareCueTranslations,cueTranslation} from '../src/services/cue-translations.js';
test('Baked track keeps timestamps, applies offset once and translates without API',async()=>{
 const original=fetch;let calls=0;
 globalThis.fetch=async url=>{calls++;assert.ok(String(url).endsWith('/data/baked/movie-987654321.json'));return Response.json({offsetSec:1.5,cues:[{start:2,end:4,en:'Hello!',ru:'Привет!',words:{hello:{lemma:'hello',ru:'привет'}}}]});};
 try{
  const result=await loadBakedSubtitles({tmdbId:987654321,type:'movie'});
  assert.equal(result.cues[0].start,3.5);assert.equal(result.cues[0].end,5.5);
  globalThis.fetch=()=>{throw Error('No remote translation permitted');};
  await prepareCueTranslations(result.cues,{mediaKey:'movie:987654321'});
  assert.equal(cueTranslation('Hello!').words.hello,'привет');
  assert.equal((await loadBakedSubtitles({tmdbId:987654321})).baked,true);assert.equal(calls,1);
 }finally{globalThis.fetch=original;}
});
test('Missing or incomplete baked track allows the live fallback',async()=>{
 const original=fetch;
 try{
  assert.equal(bakedFilename({type:'tv',tmdbId:88,season:2,episode:3}),'tv-88-s2e3.json');
  globalThis.fetch=async()=>new Response('',{status:404});assert.equal(await loadBakedSubtitles({tmdbId:987654322}),null);
  globalThis.fetch=async()=>Response.json({offsetSec:0,cues:[{start:1,end:2,en:'Hello',ru:'Привет',words:{}}]});assert.equal(await loadBakedSubtitles({tmdbId:987654323}),null);
 }finally{globalThis.fetch=original;}
});
