import { fileSubtitleCache } from '../lib/subtitle-cache.mjs';
import path from 'node:path';
const subtitleCache=fileSubtitleCache(process.env.VERCEL?'/tmp/lernish/data/subs-cache':path.resolve('data/subs-cache'));
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import worker from '../lib/worker.mjs';
export default async function handler(req,res){
 const controller=new AbortController();
 res.on('close',()=>{if(!res.writableEnded)controller.abort()});
 try{
  const url=new URL(req.url,`https://${req.headers.host}`);
  // Vercel may expose rewrite parameters on req.query instead of req.url.
  for(const [key,value] of Object.entries(req.query || {})){
   if(!url.searchParams.has(key) && typeof value==='string')url.searchParams.set(key,value);
  }
  const rawRoute=(url.searchParams.get('__route') || url.pathname).replace(/^\/+/, '').replace(/^api\//, '');
  const route=rawRoute==='stream'?'resolve':rawRoute;
  if(!['resolve','proxy','subs','health','warm','translations'].includes(route)){
   res.writeHead(404,{'Content-Type':'application/json','Access-Control-Allow-Origin':'*'});
   res.end(JSON.stringify({error:'Unknown API route'}));return;
  }
  url.pathname='/'+route;
  url.searchParams.delete('__route');
  let body;
  if(req.method==='POST'){
    if(req.body!==undefined)body=typeof req.body==='string'?req.body:JSON.stringify(req.body);
    else{let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>131072){res.writeHead(413);res.end();return;}chunks.push(chunk);}body=Buffer.concat(chunks).toString();}
    if(body.length>131072){res.writeHead(413);res.end();return;}
  }
  const request=new Request(url,{method:req.method,headers:req.headers,body,signal:controller.signal});
  const background=[];
  const response=await worker.fetch(request,{...process.env,SUBTITLE_CACHE:subtitleCache},{waitUntil:task=>background.push(task)});
  res.writeHead(response.status,Object.fromEntries(response.headers));
  res.flushHeaders?.(); // Send headers before streaming binary chunks with backpressure.
  if(response.body)await pipeline(Readable.fromWeb(response.body),res);else res.end();
  await Promise.allSettled(background); // The response has already been sent.
 }catch{if(!res.headersSent)res.writeHead(502,{'Content-Type':'application/json','Access-Control-Allow-Origin':'*'});if(!res.destroyed)res.end(JSON.stringify({error:'Video service is temporarily unavailable.'}));}
}
