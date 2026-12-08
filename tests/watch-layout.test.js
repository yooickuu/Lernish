import test from 'node:test';
import assert from 'node:assert/strict';
import {similarTitles} from '../src/services/similar.js';
import {LernishPlayer} from '../src/player/player.js';

test('Similar titles rank genre/theme across media types without language-level bias',()=>{
 const current={type:'movie',tmdbId:1,titleEn:'Orbital rescue',description:'Astronauts rescue a stranded spacecraft',genres:[{id:878}],level:'beginner'};
 const catalog=[current,{type:'movie',tmdbId:2,titleEn:'Cooking family',description:'A chef prepares dinner',level:'beginner'}, {type:'tv',tmdbId:3,titleEn:'Lost astronauts',description:'Astronauts rescue their stranded spacecraft',genre_ids:[878],level:'advanced'}];
 assert.equal(similarTitles(current,catalog)[0].tmdbId,3);
 const changed=catalog.map(m=>({...m,level:'beginner'}));assert.deepEqual(similarTitles(current,catalog).map(m=>m.tmdbId),similarTitles(current,changed).map(m=>m.tmdbId));
 assert.ok(similarTitles(current,catalog).every(m=>m.tmdbId!==1));
});
test('Fullscreen button toggles explicitly without touching media source',async()=>{
 const prior=globalThis.document;let entered=0,exited=0;
 const player=Object.create(LernishPlayer.prototype);
 player.container={requestFullscreen(){entered++;globalThis.document.fullscreenElement=player.container;return Promise.resolve()}};player.video={};
 globalThis.document={fullscreenElement:null,exitFullscreen(){exited++;this.fullscreenElement=null;return Promise.resolve()}};
 try{player.toggleFullscreen();assert.equal(entered,1);player.toggleFullscreen();assert.equal(exited,1);}finally{if(prior===undefined)delete globalThis.document;else globalThis.document=prior;}
});
