import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import worker from '../lib/worker.mjs';
export default async function handler(req,res){
 const controller=new AbortController();
 res.on('close',()=>{if(!res.writableEnded)controller.abort()});
 try{
  const url=new URL(req.url,`https://${req.headers.host}`);
  const route=url.searchParams.get('__route');
  if(['resolve','proxy','subs','health'].includes(route))url.pathname='/'+route;
  url.searchParams.delete('__route');
  const request=new Request(url,{method:req.method,headers:req.headers,signal:controller.signal});
  const response=await worker.fetch(request,process.env);
  res.writeHead(response.status,Object.fromEntries(response.headers));
  if(response.body)await pipeline(Readable.fromWeb(response.body),res);else res.end();
 }catch{if(!res.headersSent)res.writeHead(502,{'Content-Type':'application/json'});if(!res.destroyed)res.end(JSON.stringify({error:'Video service is temporarily unavailable.'}));}
}
