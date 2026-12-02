import {mkdir,copyFile} from 'node:fs/promises';
await mkdir(new URL('../backend/lib/',import.meta.url),{recursive:true});
await copyFile(new URL('../cloudflare-worker.js',import.meta.url),new URL('../backend/lib/worker.mjs',import.meta.url));
console.log('Backend prepared');
