import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import WebTorrent from 'webtorrent';
import { parseSubtitleText, cleanSubtitleLine } from '../src/services/subtitles.js';
import { CinePlayer } from '../src/player/player.js';

const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'cinelevel-test-'));
process.env.DATA_DIR = temp;
const { server, shutdown, parseByteRange, rewriteM3u8, rankReleases, getOrStartTorrent, stopActiveTorrent, wtClient, protectTorrentLifecycle } = await import('../server.js');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const originalFetch = globalThis.fetch;
let seeder;
let upstream;
after(async () => {
  globalThis.fetch = originalFetch;
  await shutdown();
  if (seeder) await new Promise(resolve => seeder.destroy(resolve));
  if (upstream) await new Promise(resolve => upstream.close(resolve));
  await fs.rm(temp, { recursive: true, force: true });
});

test('Range: bounded, open, suffix, clamped, invalid', () => {
  assert.deepEqual(parseByteRange('bytes=10-20', 100), { start: 10, end: 20 });
  assert.deepEqual(parseByteRange('bytes=90-', 100), { start: 90, end: 99 });
  assert.deepEqual(parseByteRange('bytes=-10', 100), { start: 90, end: 99 });
  assert.deepEqual(parseByteRange('bytes=90-999', 100), { start: 90, end: 99 });
  for (const range of ['bytes=100-', 'bytes=40-20', 'bytes=-0', 'bytes=0-2,5-9', 'oops']) assert.equal(parseByteRange(range, 100), false);
});

test('HLS rewrites segments, child playlists, keys and maps with headers', () => {
  const result = rewriteM3u8('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key"\n#EXT-X-MAP:URI="init.mp4"\nchild.m3u8\nhttps://cdn.test/seg.ts', 'https://host.test/path/master.m3u8', 'https://ref.test/', { origin: 'https://ref.test' });
  assert.equal((result.match(/\/api\/proxy\?/g) || []).length, 4);
  assert.match(result, /url=https%3A%2F%2Fhost.test%2Fpath%2Fkey/);
  assert.equal((result.match(/referer=/g) || []).length, 4);
  assert.equal((result.match(/headers=/g) || []).length, 4);
});

test('SRT/VTT cleanup, exact timing and release preference', () => {
  assert.equal(cleanSubtitleLine('<i>Hello</i> <b>world</b> <font color="red">!</font> {\\an8} &lt;i&gt;Yes&lt;/i&gt;'), 'Hello world ! Yes');
  assert.deepEqual(parseSubtitleText('1\n00:01:02,500 --> 00:01:04,000\n<i>Hello</i>\n'), [{ start: 62.5, end: 64, text: 'Hello' }]);
  assert.equal(parseSubtitleText('WEBVTT\n\n00:12.000 --> 00:14.000 align:start\nHi')[0].start, 12);
  assert.equal(rankReleases([{ release: 'CAM' }, { release: 'Movie.WEB-DL' }])[0].release, 'Movie.WEB-DL');
});

function element() {
  const classes = new Set(['hidden']);
  return { classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c), toggle(c, yes) { yes ? classes.add(c) : classes.delete(c); } }, style: {}, textContent: '', innerHTML: '' };
}
test('Player hides silent gaps, restores toggled cue, pauses and translates on inspection', async () => {
  const p = Object.create(CinePlayer.prototype);
  Object.assign(p, { cues: [{ start: 10, end: 12, en: 'Hello', ru: 'Привет' }], subtitleOffset: 0, subtitlesEnabled: true, activeCue: null, subtitleBox: element(), subtitleEnLine: element(), popover: element(), popoverWordEn: element(), popoverWordRu: element(), popoverSentenceRu: element(), popoverContinueBtn: element(), lookupToken: 0, video: { paused: false, pause() { this.paused = true; } } });
  p.renderCueWords = () => {};
  p.positionPopover = () => {};
  for (const [time, visible] of [[0, false], [9.99, false], [10, true], [12, true], [12.01, false]]) {
    p.syncSubtitleAt(time); assert.equal(!p.subtitleBox.classList.contains('hidden'), visible);
  }
  p.syncSubtitleAt(11); p.subtitlesEnabled = false; p.syncSubtitleAt(11); p.subtitlesEnabled = true; p.syncSubtitleAt(11);
  assert.equal(p.subtitleBox.classList.contains('hidden'), false);
  await p.handleWordInspect(element(), 'hello', p.cues[0], true);
  assert.equal(p.video.paused, true);
  assert.equal(p.popoverWordRu.textContent, 'привет');
  assert.equal(p.popoverSentenceRu.textContent, 'Привет');
  assert.equal(p.popoverContinueBtn.classList.contains('hidden'), false);
});

test('Proxy forwards Range/Referer and streams bytes', async () => {
  upstream = http.createServer((req, res) => {
    assert.equal(req.headers.range, 'bytes=2-5');
    assert.equal(req.headers.referer, 'https://ref.test/');
    res.writeHead(206, { 'Content-Type': 'video/mp4', 'Content-Range': 'bytes 2-5/10', 'Content-Length': 4, 'Accept-Ranges': 'bytes' });
    res.end('2345');
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const r = await fetch(`${base}/api/proxy?url=${encodeURIComponent(`http://127.0.0.1:${upstream.address().port}/movie.mp4`)}&referer=https%3A%2F%2Fref.test%2F`, { headers: { Range: 'bytes=2-5' } });
  assert.equal(r.status, 206); assert.equal(r.headers.get('content-range'), 'bytes 2-5/10'); assert.equal(await r.text(), '2345');
});

test('Exact TMDB identity overrides supplied ID; Wyzie release selection and disk cache', async () => {
  let searches = 0;
  globalThis.fetch = async (url, options) => {
    const u = String(url);
    if (u.startsWith('https://api.themoviedb.org/')) return Response.json(u.includes('external_ids') ? { imdb_id: 'tt1234567' } : { title: 'Fixture', release_date: '2020-01-01' });
    if (u.startsWith('https://sub.wyzie.ru/search')) {
      searches++; assert.equal(new URL(u).searchParams.get('id'), 'tt1234567');
      return Response.json([{ language: 'en', release: 'CAM', url: 'https://subs.test/bad' }, { language: 'en', release: 'WEB-DL', url: 'https://subs.test/en' }, { language: 'ru', release: 'BluRay', url: 'https://subs.test/ru' }]);
    }
    if (u.startsWith('https://subs.test/')) { assert.ok(!u.endsWith('bad')); return new Response(`1\n00:00:10,000 --> 00:00:12,000\n<i>${u.endsWith('en') ? 'Hello' : 'Привет'}</i> {\\an8}`); }
    return originalFetch(url, options);
  };
  try {
    for (let i = 0; i < 2; i++) {
      const r = await fetch(`${base}/api/subtitles?tmdbId=123456&imdbId=tt9999999`);
      const d = await r.json(); assert.equal(r.status, 200); assert.equal(d.imdbId, 'tt1234567'); assert.deepEqual(d.cues, [{ start: 10, end: 12, en: 'Hello', ru: 'Привет' }]);
    }
    assert.equal(searches, 1);
    assert.ok(JSON.parse(await fs.readFile(path.join(temp, 'subs-cache/tt1234567.json'), 'utf8')).complete);
    assert.equal((await fetch(`${base}/api/subtitles?imdbId=../../bad`)).status, 400);
    assert.equal((await fetch(`${base}/.env`)).status, 403);
    assert.equal((await fetch(`${base}/src/..%2f.env`)).status, 403);
  } finally { globalThis.fetch = originalFetch; }
});

test('Real local WebTorrent transfer: shared readiness, 206, suffix, HEAD and destroy', { timeout: 15000 }, async () => {
  seeder = new WebTorrent({ utp: false, dht: false, tracker: false, lsd: false, natUpnp: false, natPmp: false });
  const bytes = Buffer.alloc(65536, 7); bytes.name = 'fixture.mp4';
  const seed = await new Promise(resolve => seeder.seed(bytes, { announce: [], store: undefined }, resolve));
  const magnet = `magnet:?xt=urn:btih:${seed.infoHash}`;
  const first = getOrStartTorrent(magnet);
  const second = getOrStartTorrent(magnet);
  assert.equal(first, second);
  const downloading = wtClient.torrents[0];
  if (!downloading.infoHash) await new Promise(resolve => downloading.once('infoHash', resolve));
  downloading.addPeer(`127.0.0.1:${seeder.torrentPort}`);
  const torrent = await first;
  const route = `${base}/api/torrent-stream?magnet=${encodeURIComponent(magnet)}`;
  for (const range of ['bytes=0-1023', 'bytes=-1024']) {
    const r = await fetch(route, { headers: { Range: range } });
    assert.equal(r.status, 206); assert.deepEqual(Buffer.from(await r.arrayBuffer()), Buffer.alloc(1024, 7));
  }
  assert.equal((await fetch(route, { method: 'HEAD' })).headers.get('content-length'), '65536');
  assert.equal((await fetch(route, { headers: { Range: 'bytes=999999-' } })).status, 416);
  stopActiveTorrent(); assert.equal(torrent.destroyed, true);
});


test('WebTorrent late metadata after destroy does not crash the process', () => {
  const torrent = new EventEmitter();
  torrent.client = { _debugId: 'fixture' };
  torrent._debug = function () { return this.client._debugId; };
  const metadata = new EventEmitter();
  let calls = 0;
  metadata.on('metadata', () => { torrent._debug(); calls++; });
  protectTorrentLifecycle(torrent);
  torrent.emit('wire', { ut_metadata: metadata });
  metadata.emit('metadata');
  assert.equal(calls, 1);
  torrent.destroyed = true;
  torrent.client = null;
  assert.doesNotThrow(() => metadata.emit('metadata'));
  assert.doesNotThrow(() => torrent._debug());
  assert.equal(calls, 1);
});
