const PREFIX = 'lernish:v1:';
export function readCache(key) {
  try { const item = JSON.parse(localStorage.getItem(PREFIX + key)); return item && item.until > Date.now() ? item.value : null; } catch { return null; }
}
export function writeCache(key, value, ttl = 86400000) {
  try { localStorage.setItem(PREFIX + key, JSON.stringify({ value, until: Date.now() + ttl })); } catch { /* Private mode/quota: приложение работает без кэша. */ }
  return value;
}
export function dropCache(key) { try { localStorage.removeItem(PREFIX + key); } catch {} }
async function fetchTimedNow(url, options = {}, timeout = 12000) {
  const c = new AbortController();
  const abort = () => c.abort();
  if (options.signal?.aborted) abort();
  options.signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, timeout);
  try {
    const r = await fetch(url, { ...options, signal: c.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    // Читаем тело внутри таймаута; вызывающий выбирает JSON или текст.
    const body = await r.text();
    return { body, headers: r.headers, url: r.url, status: r.status };
  } finally { clearTimeout(timer); options.signal?.removeEventListener('abort', abort); }
}

const requests=[];let activeRequests=0;
function drainRequests(){while(activeRequests<4&&requests.length){const job=requests.shift();if(job.options.signal?.aborted){job.reject(new DOMException('Aborted','AbortError'));continue;}activeRequests++;fetchTimedNow(job.url,job.options,job.timeout).then(job.resolve,job.reject).finally(()=>{activeRequests--;drainRequests();});}}
export function fetchTimed(url,options={},timeout=12000){return new Promise((resolve,reject)=>{requests.push({url,options,timeout,resolve,reject});drainRequests();});}
