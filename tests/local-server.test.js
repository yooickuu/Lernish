import test from 'node:test';
import assert from 'node:assert/strict';
import {createLocalServer} from '../server.js';
import worker from '../backend/lib/worker.mjs';

test('npm start routes: local bootstrap, API aliases and subtitle sync query',async()=>{
 const seen=[];
 const server=createLocalServer({async fetch(request,env){seen.push({url:new URL(request.url),env});return Response.json({ok:true});}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin=`http://127.0.0.1:${server.address().port}`;
 try{
  const bootstrap=await (await fetch(origin+'/src/preview-config.js')).text();
  assert.match(bootstrap,/LERNISH_PREVIEW_PROXY = location.origin/);
  for(const route of ['/resolve','/api/resolve','/api/stream','/proxy','/api/proxy','/subs?sync=1&id=tt1234','/api/subs?sync=1&id=tt1234','/warm','/api/warm','/api/health']){
   assert.equal((await fetch(origin+route)).status,200);
  }
  assert.equal(seen[2].url.pathname,'/resolve');
  assert.equal(seen[4].url.pathname,'/proxy');
  assert.equal(seen[6].url.pathname,'/subs');assert.equal(seen[6].url.searchParams.get('sync'),'1');
  assert.ok(seen.every(x=>x.env.ALLOWED_ORIGIN===origin&&x.env.SESSION_SECRET.length>=32));
 }finally{await new Promise(resolve=>server.close(resolve));}
});

test('Config uses local override only when served by local bootstrap',async()=>{
 const previous=globalThis.LERNISH_PREVIEW_PROXY;
 try{
  delete globalThis.LERNISH_PREVIEW_PROXY;
  const prod=await import('../src/config.js?test=production');
  assert.equal(prod.MEDIA_PROXY_URL,'https://lernish-media.vercel.app');
  globalThis.LERNISH_PREVIEW_PROXY='http://localhost:8080';
  const local=await import('../src/config.js?test=local');
  assert.equal(local.MEDIA_PROXY_URL,'http://localhost:8080');
 }finally{if(previous===undefined)delete globalThis.LERNISH_PREVIEW_PROXY;else globalThis.LERNISH_PREVIEW_PROXY=previous;}
});

test('Local HLS keeps provider headers, rewrites segments locally and handles CORS/Range',async()=>{
 const original=globalThis.fetch;
 const origin='http://localhost:8080';
 try{
  globalThis.fetch=async(target,{headers})=>{
   assert.equal(headers.get('referer'),'https://hexa.su/');assert.equal(headers.get('origin'),'https://hexa.su');
   if(String(target).endsWith('.m3u8'))return new Response('#EXTM3U\npart.ts\n',{headers:{'Content-Type':'application/vnd.apple.mpegurl'}});
   assert.equal(headers.get('range'),'bytes=0-3');return new Response('abcd',{status:206,headers:{'Content-Range':'bytes 0-3/10'}});
  };
  const env={REQUIRE_ACCESS:'false',ALLOWED_ORIGIN:origin}; // mock test only; real server retains authorization
  const params=new URLSearchParams({url:'https://media.example.org/main.m3u8',headers:JSON.stringify({Referer:'https://hexa.su/',Origin:'https://hexa.su'})});
  const response=await worker.fetch(new Request(`${origin}/api/proxy?${params}`,{headers:{Origin:origin,Referer:origin+'/'}}),env);
  assert.equal(response.status,200);assert.equal(response.headers.get('Access-Control-Allow-Origin'),'*');
  const segment=(await response.text()).split('\n').find(x=>x.startsWith('http'));
  assert.ok(segment.startsWith(origin+'/api/proxy?'));
  const range=await worker.fetch(new Request(segment,{headers:{Origin:origin,Range:'bytes=0-3'}}),env);
  assert.equal(range.status,206);assert.equal(await range.text(),'abcd');
  const cors=await worker.fetch(new Request(origin+'/resolve',{method:'OPTIONS',headers:{Origin:origin,'Access-Control-Request-Headers':'authorization'}}),env);
  assert.equal(cors.status,204);assert.match(cors.headers.get('Access-Control-Allow-Headers'),/Authorization/);
 }finally{globalThis.fetch=original;}
});
