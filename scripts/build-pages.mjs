import { cp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
const root=new URL('../',import.meta.url),output=new URL('../dist/',import.meta.url);
await rm(output,{recursive:true,force:true});
await mkdir(output,{recursive:true});
await cp(new URL('index.html',root),new URL('index.html',output));
await cp(new URL('src/',root),new URL('src/',output),{recursive:true});
try{await cp(new URL('public/data/baked/',root),new URL('data/baked/',output),{recursive:true});}catch(e){if(e.code!=='ENOENT')throw e;}
await writeFile(new URL('.nojekyll',output),'');
if(process.env.PROXY_WORKER_URL){
 const worker=new URL(process.env.PROXY_WORKER_URL);if(worker.protocol!=='https:')throw Error('HTTPS required');
 const file=new URL('src/config.js',output);const source=await readFile(file,'utf8');
 await writeFile(file,source.replace(/export const PROXY_WORKER_URL = [^;]+;/,`export const PROXY_WORKER_URL = ${JSON.stringify(worker.origin)};`));
}
console.log('Lernish: статическая сборка dist/ готова.');
