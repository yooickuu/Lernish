import { readFile, mkdir, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
export function fileSubtitleCache(directory){
 const file=key=>{if(!/^[a-zA-Z0-9-]+$/.test(key))throw Error('Invalid cache key');return path.join(directory,key);};
 return {
  async get(key){try{return await readFile(file(key)+'.json','utf8');}catch(e){if(e.code==='ENOENT')return null;throw e;}},
  async put(key,value){
   await mkdir(directory,{recursive:true});const base=file(key),suffix='.'+randomUUID()+'.tmp';
   for(const [ext,body] of [['.vtt',JSON.parse(value).vtt],['.json',value]]){await writeFile(base+ext+suffix,body);await rename(base+ext+suffix,base+ext);}
  }
 };
}
