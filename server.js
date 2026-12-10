import { fileSubtitleCache } from './backend/lib/subtitle-cache.mjs';
// Локальный просмотр: тот же Worker API, который разворачивается отдельно от Pages.
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import worker from './backend/lib/worker.mjs';
import { FIREBASE_CONFIG } from './src/firebase-config.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.dirname(fileURLToPath(import.meta.url));
try { process.loadEnvFile(path.join(root,'.env')); } catch {}
const subtitleCache=fileSubtitleCache(path.join(root,'data/subs-cache'));
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml'};
const sessionSecret=process.env.SESSION_SECRET||randomBytes(32).toString('hex');
export function createLocalServer(workerImpl=worker){return http.createServer(async(req,res)=>{
  try {
    const name=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
    if(name==='/src/preview-config.js') {
      res.writeHead(200,{'Content-Type':'text/javascript','Cache-Control':'no-store'});
      res.end('globalThis.LERNISH_PREVIEW_PROXY = location.origin;');return;
    }
    const route=name.replace(/^\/api(?=\/)/,'/').replace(/^\/\//,'/');
    const canonical=route==='/stream'?'/resolve':route;
    if(['/resolve','/proxy','/subs','/health','/warm','/translations'].includes(canonical)) {
      const controller=new AbortController();
      res.on('close',()=>{if(!res.writableEnded)controller.abort()});
      const scheme=req.headers['x-forwarded-proto']==='https'?'https':'http';
      const target=new URL(req.url,`${scheme}://${req.headers.host}`);target.pathname=canonical;
      let body;
      if(req.method==='POST'){let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>131072){res.writeHead(413);res.end();return;}chunks.push(chunk);}body=Buffer.concat(chunks);}
      const request=new Request(target,{method:req.method,headers:req.headers,body,signal:controller.signal});
      const background=[];
      const response=await workerImpl.fetch(request,{...process.env,ALLOWED_ORIGIN:target.origin,SUBTITLE_CACHE:subtitleCache,FIREBASE_API_KEY:FIREBASE_CONFIG.apiKey,FIREBASE_PROJECT_ID:FIREBASE_CONFIG.projectId,SESSION_SECRET:sessionSecret},{waitUntil:task=>background.push(task)});
      res.writeHead(response.status,Object.fromEntries(response.headers));
      if(response.body) await pipeline(Readable.fromWeb(response.body),res);
      else res.end();
      await Promise.allSettled(background);
      return;
    }
    const baked=/^\/data\/baked\/(movie-\d+|tv-\d+-s\d+e\d+)\.json$/.test(name);
    const file=baked?path.join(root,'public',name):path.resolve(root,'.'+(name==='/'?'/index.html':name));
    if(!(baked || file===path.join(root,'index.html') || file.startsWith(path.join(root,'src')+path.sep))) {res.writeHead(404);res.end('Not found');return;}
    fs.readFile(file,(error,data)=>{if(error){res.writeHead(404);res.end('Not found');return;}res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-cache'});res.end(data);});
  } catch {if(!res.headersSent)res.writeHead(502);if(!res.destroyed)res.end('Request failed');}
});}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const server=createLocalServer();
 server.listen(Number(process.env.PORT)||8080,'0.0.0.0',()=>console.log(`Lernish: http://localhost:${server.address().port} (local frontend + API)`));
}
