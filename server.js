// Локальный просмотр: тот же Worker API, который разворачивается отдельно от Pages.
import http from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import worker from './cloudflare-worker.js';
import { FIREBASE_CONFIG } from './src/firebase-config.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.dirname(fileURLToPath(import.meta.url));
try { process.loadEnvFile(path.join(root,'.env')); } catch {}
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml'};
const server=http.createServer(async(req,res)=>{
  try {
    const name=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
    if(name==='/src/preview-config.js') {
      res.writeHead(200,{'Content-Type':'text/javascript','Cache-Control':'no-store'});
      res.end('globalThis.LERNISH_PREVIEW_PROXY = location.origin;');return;
    }
    if(['/resolve','/proxy','/subs','/health'].includes(name)) {
      const controller=new AbortController();
      res.on('close',()=>{if(!res.writableEnded)controller.abort()});
      const scheme=req.headers['x-forwarded-proto']==='https'?'https':'http';
      const request=new Request(`${scheme}://${req.headers.host}${req.url}`,{method:req.method,headers:req.headers,signal:controller.signal});
      const response=await worker.fetch(request,{WYZIE_API_KEY:process.env.WYZIE_API_KEY,REQUIRE_ACCESS:process.env.REQUIRE_ACCESS,FIREBASE_API_KEY:FIREBASE_CONFIG.apiKey,FIREBASE_PROJECT_ID:FIREBASE_CONFIG.projectId,SESSION_SECRET:process.env.SESSION_SECRET});
      res.writeHead(response.status,Object.fromEntries(response.headers));
      if(response.body) await pipeline(Readable.fromWeb(response.body),res);
      else res.end();
      return;
    }
    const file=path.resolve(root,'.'+(name==='/'?'/index.html':name));
    if(!(file===path.join(root,'index.html') || file.startsWith(path.join(root,'src')+path.sep))) {res.writeHead(404);res.end('Not found');return;}
    fs.readFile(file,(error,data)=>{if(error){res.writeHead(404);res.end('Not found');return;}res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-cache'});res.end(data);});
  } catch {if(!res.headersSent)res.writeHead(502);if(!res.destroyed)res.end('Request failed');}
});
server.listen(Number(process.env.PORT)||8080,'0.0.0.0',()=>console.log(`Lernish: http://localhost:${server.address().port}`));
