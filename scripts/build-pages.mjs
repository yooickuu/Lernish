import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const root = new URL('../', import.meta.url);
const output = new URL('../dist/', import.meta.url);
await mkdir(output, { recursive: true });
// Только публичные файлы: server.js, .env и data никогда не попадают в сборку.
await cp(new URL('index.html', root), new URL('index.html', output));
await cp(new URL('src/', root), new URL('src/', output), { recursive: true });
await writeFile(new URL('.nojekyll', output), '');
if (process.env.PUBLIC_API_URL) {
  const url = new URL(process.env.PUBLIC_API_URL);
  if (url.protocol !== 'https:') throw new Error('Для GitHub Pages требуется HTTPS API');
  const config = new URL('src/config.js', output);
  const text = await readFile(config, 'utf8');
  await writeFile(config, text.replace('export const API_BASE_URL = "";', `export const API_BASE_URL = ${JSON.stringify(url.origin)};`));
}
console.log(`Публичные файлы подготовлены: ${fileURLToPath(output)}`);
console.log('Для просмотра через GitHub Pages нужен работающий HTTPS Node-сервер и API_BASE_URL.');
