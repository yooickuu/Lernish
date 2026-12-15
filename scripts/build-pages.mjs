import { cp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
const root=new URL('../',import.meta.url),output=new URL('../dist/',import.meta.url);
await rm(output,{recursive:true,force:true});
await mkdir(output,{recursive:true});
// Ship both shelf previews in the HTML. The full catalogues can load independently.
const preview=[];
for(const name of ['movies','series']){
 const rows=JSON.parse(await readFile(new URL('src/data/'+name+'.json',root),'utf8'));
 const counts=new Map();
 for(const row of rows){
  const count=counts.get(row.level)||0;
  if(count>=10)continue;
  preview.push(row);
  counts.set(row.level,count+1);
 }
}
const winter=await readFile(new URL('src/seasonal/winter.css',root),'utf8');
const json=JSON.stringify(preview).replaceAll('<','\\u003c');
const html=(await readFile(new URL('index.html',root),'utf8'))
 .replace('<link rel="stylesheet" href="./src/seasonal/winter.css" />',()=>'<style>'+winter.replaceAll('url("./','url("./src/seasonal/')+'</style>')
 .replace('<script type="module" src="./src/app.js"></script>',()=>`<script type="application/json" id="catalog-preview">${json}</script>
  <script type="module" src="./src/app.js?v=catalog-2"></script>`);
await writeFile(new URL('index.html',output),html);
await cp(new URL('src/',root),new URL('src/',output),{recursive:true});
try{await cp(new URL('public/data/baked/',root),new URL('data/baked/',output),{recursive:true});}catch(e){if(e.code!=='ENOENT')throw e;}
await writeFile(new URL('.nojekyll',output),'');
if(process.env.PROXY_WORKER_URL){
 const worker=new URL(process.env.PROXY_WORKER_URL);if(worker.protocol!=='https:')throw Error('HTTPS required');
 const file=new URL('src/config.js',output);const source=await readFile(file,'utf8');
 await writeFile(file,source.replace(/export const PROXY_WORKER_URL = [^;]+;/,`export const PROXY_WORKER_URL = ${JSON.stringify(worker.origin)};`));
}
console.log('Lernish: статическая сборка dist/ готова.');
