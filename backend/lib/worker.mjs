import { translateBatch } from './translations.mjs';
import { synchronizedSubs, rememberStreamReference, searchSubtitles } from './subtitles.mjs';
// Lernish — Cloudflare Workers ES Module. No npm dependencies.
// Optional secrets/vars: WYZIE_API_KEY, ALLOWED_ORIGIN, ALLOWED_HOSTS.
const WYZIE = 'https://sub.wyzie.io';
export function validTarget(value, allowedHosts = '') {
  let u; try { u = new URL(value); } catch { throw new Error('Invalid URL'); }
  const host = u.hostname.toLowerCase();
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443') ||
      !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host) || /(^|\.)(localhost|local|internal|test|invalid)$/.test(host) || host.includes('..')) throw new Error('Invalid target');
  const allowed = allowedHosts.split(',').map(s=>s.trim()).filter(Boolean);
  if(allowed.length && !allowed.some(h=>host===h || host.endsWith('.'+h))) throw new Error('Host not allowed');
  return u;
}
export function rewritePlaylist(text, base, worker, headers = {}) {
  const proxy = value => {
    const url = new URL(value,base);
    if(!['http:','https:'].includes(url.protocol)) return value;
    return `${worker}/api/proxy?${new URLSearchParams({url:url.href,headers:JSON.stringify(headers)})}`;
  };
  return text.split(/\r?\n/).map(line=>{
    const value=line.trim();
    if(!value) return line;
    if(value.startsWith('#')) return line.replace(/URI="([^"]+)"/g,(_,uri)=>`URI="${proxy(uri)}"`);
    return proxy(value);
  }).join('\n');
}
// Получаем точный фильм/эпизод; HTML не исполняется.
export function parseMasterPlaylist(html) {
  const block = html.match(/window\.masterPlaylist\s*=\s*\{([\s\S]*?)\n\s*\}(?!,)/)?.[1];
  const address = block?.match(/\burl:\s*['"]([^'"]+)['"]/)?.[1];
  if (!address) throw new Error('Playlist not found');
  const url = validTarget(address, 'vixsrc.to,vixcloud.co');
  for (const key of ['token', 'expires', 'asn']) {
    const value = block.match(new RegExp(`['"]${key}['"]\\s*:\\s*['"]([^'"]*)['"]`))?.[1];
    if (value !== undefined) url.searchParams.set(key, value);
  }
  if (!url.searchParams.get('token')) throw new Error('Missing playlist token');
  return url.href;
}
export function preferEnglish(text) {
  const lines = text.split(/\r?\n/);
  if (!lines.some(l => l.startsWith('#EXT-X-MEDIA:TYPE=AUDIO') && /LANGUAGE="(eng|en)"/.test(l))) return text;
  return lines.map(l => {
    if (!l.startsWith('#EXT-X-MEDIA:TYPE=AUDIO')) return l;
    const english = /LANGUAGE="(eng|en)"/.test(l);
    return l.replace(/DEFAULT=(YES|NO)/, `DEFAULT=${english?'YES':'NO'}`).replace(/AUTOSELECT=(YES|NO)/, `AUTOSELECT=${english?'YES':'NO'}`);
  }).join('\n');
}

let hexaToken = { value: "", uses: 0, until: 0 };
let hexaPending, hexaRetryAt = 0;
async function getHexaToken(signal, forceNew = false, reserve = true) {
  if(forceNew)hexaToken.until=0;
  if (!hexaToken.value || hexaToken.uses >= 8 || hexaToken.until <= Date.now()) {
    if (!hexaPending) {
      if(Date.now()<hexaRetryAt)throw Error("Token warming unavailable");
      hexaPending=solveHexaToken(AbortSignal.timeout(17000)).catch(e=>{hexaRetryAt=Date.now()+10000;throw e}).finally(()=>{hexaPending=null});
    }
    await hexaPending;
  }
  signal?.throwIfAborted();
  if(reserve)hexaToken.uses++;
  return hexaToken.value;
}
async function solveHexaToken(signal) {
  const chH = { origin: "https://hexa.su", referer: "https://hexa.su/", "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36" };
  const challenge = await (await fetch("https://cap.hexa.su/15d2cf0395/challenge", { method: "POST", headers: chH, signal })).json();
  const encRes = await (await fetch("https://enc-dec.app/api/enc-hexa", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ challenge_data: challenge }), signal })).json();
  if (encRes.status !== 200 || !encRes.result) throw new Error("Hexa enc failed");
  const redeem = await (await fetch("https://cap.hexa.su/15d2cf0395/redeem", { method: "POST", headers: { ...chH, "Content-Type": "application/json" }, body: JSON.stringify(encRes.result), signal })).json();
  if (!redeem.token) throw new Error("Hexa redeem failed");
  hexaToken = { value: redeem.token, uses: 0, until: Date.now() + 8 * 60000 };
  return redeem.token;
}
async function resolveHexa(url, signal) {
  const id = url.searchParams.get("tmdbId"), type = url.searchParams.get("type") || "movie";
  const season = url.searchParams.get("season"), episode = url.searchParams.get("episode");
  if (!/^[1-9]\d*$/.test(id || "") || !["movie", "tv"].includes(type) || (type === "tv" && ![season, episode].every(v => /^[1-9]\d*$/.test(v || "")))) return { status: 400, error: "Invalid movie or episode." };
  const reqSignal = AbortSignal.any([signal, AbortSignal.timeout(22000)]);
  const endpoint = type === "tv"
    ? `https://theemoviedb.hexa.su/api/tmdb/tv/${id}/season/${season}/episode/${episode}/images`
    : `https://theemoviedb.hexa.su/api/tmdb/movie/${id}/images`;
  let resp, key;
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getHexaToken(reqSignal, attempt > 0);
    key = Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join("");
    resp = await fetch(endpoint, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36", Referer: "https://hexa.su/", Accept: "text/plain", "X-Fingerprint-Lite": "e9136c41504646444", "X-Cap-Token": token, "X-Api-Key": key },
      signal: reqSignal
    });
    if (resp.ok) break;
    hexaToken.until = 0;
  }
  if (!resp || !resp.ok) return { status: 502, error: "Hexa upstream error" };
  const encrypted = await resp.text();
  const dec = await (await fetch("https://enc-dec.app/api/dec-hexa", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: encrypted, key }), signal: reqSignal
  })).json();
  const list = dec?.result?.sources || [];
  const mediaHeaders = { Referer: "https://hexa.su/", Origin: "https://hexa.su" };
  const sources = list.filter(s => s?.url).map(s => ({
    type: "hls",
    url: `${url.origin}/api/proxy?${new URLSearchParams({ url: validTarget(s.url).href, headers: JSON.stringify(mediaHeaders) })}`
  }));
  return sources.length ? { status: 200, sources } : { status: 404, error: "No video found on Hexa." };
}

async function resolveSource(url, signal) {
  const id=url.searchParams.get('tmdbId'), type=url.searchParams.get('type') || 'movie';
  const season=url.searchParams.get('season'), episode=url.searchParams.get('episode');
  if (!/^[1-9]\d*$/.test(id || '') || !['movie','tv'].includes(type) ||
    (type==='tv' && ![season,episode].every(v=>/^[1-9]\d*$/.test(v || '')))) return {status:400,error:'Invalid movie or episode.'};
  const route=type==='tv'?`tv/${id}/${season}/${episode}`:`movie/${id}`;
  const base='https://vixsrc.to';
  const headers={
    'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Accept':'application/json, text/html, */*',
    'Accept-Language':'en-US,en;q=0.9',
    Referer:`${base}/${route}`
  };
  const options={headers,signal:AbortSignal.any([signal,AbortSignal.timeout(18000)])};
  const response=await fetch(`${base}/api/${route}`,options);
  if(response.status===404) return {status:404,error:'This movie or episode is unavailable from the provider. Please choose another.'};
  if(!response.ok) return {status:502,error:`The provider is temporarily unavailable (${response.status}).`};
  const data=await response.json();
  if(!data?.src) return {status:404,error:'This movie or episode is unavailable from the provider. Please choose another.'};
  const embed=validTarget(new URL(data.src,base).href,'vixsrc.to,vixcloud.co');
  const page=await fetch(embed,options);
  if(!page.ok) return {status:502,error:`The provider page is unavailable (${page.status}).`};
  const playlist=parseMasterPlaylist(await page.text());
  // Два транспорта одного источника; резерв не задерживает первый старт.
  const alternative=new URL(playlist);alternative.searchParams.set('cf','0');
  const sources=[playlist,alternative.href].map(link=>({type:'hls',url:`${url.origin}/api/proxy?${new URLSearchParams({url:link,headers:JSON.stringify(headers)})}`}));
  return {status:200,sources};
}
// VidLink supplies browser-compatible streams and subtitles for the same media.
const encryptionCache=new Map();
async function resolveVidlink(url, signal){
 const id=url.searchParams.get('tmdbId'),type=url.searchParams.get('type')||'movie';
 const season=url.searchParams.get('season'),episode=url.searchParams.get('episode');
 if(!/^[1-9]\d*$/.test(id||'')||!['movie','tv'].includes(type)||(type==='tv'&&![season,episode].every(v=>/^[1-9]\d*$/.test(v||''))))return {status:400,error:'Invalid movie or episode.'};
 const requestSignal=AbortSignal.any([signal,AbortSignal.timeout(17000)]);
 let encrypted=encryptionCache.get(id);
 if(!encrypted||encrypted.until<Date.now()){
  const r=await fetch(`https://enc-dec.app/api/enc-vidlink?text=${id}`,{signal:requestSignal});
  if(!r.ok)throw Error('Video resolver unavailable');
  const data=await r.json();if(typeof data.result!=='string'||!data.result)throw Error('Invalid resolver response');
  encrypted={value:data.result,until:Date.now()+30*60000};
  if(encryptionCache.size>=500)encryptionCache.delete(encryptionCache.keys().next().value);
  encryptionCache.set(id,encrypted);
 }
 const headers={Referer:'https://vidlink.pro/',Origin:'https://vidlink.pro','User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'};
 const route=type==='tv'?`tv/${encodeURIComponent(encrypted.value)}/${season}/${episode}`:`movie/${encodeURIComponent(encrypted.value)}`;
 const response=await fetch(`https://vidlink.pro/api/b/${route}`,{headers,signal:requestSignal});
 if(!response.ok)return {status:502,error:'The video provider is temporarily unavailable.'};
 const data=await response.json(),stream=data?.stream;
 if(!stream)return {status:404,error:'No video is available for this movie or episode.'};
 const mediaHeaders={...headers,...stream.playlistHeaders,...stream.headers};
 const proxy=(target,h=mediaHeaders)=>`${url.origin}/api/proxy?${new URLSearchParams({url:validTarget(target).href,headers:JSON.stringify(h)})}`;
 const subtitles=(stream.captions||[]).filter(c=>c.url&&/^(en|eng|english)([- (]|$)/i.test(c.language||'')).map(c=>({language:'en',url:proxy(c.url,{Referer:'https://vidlink.pro/'})}));
 const sources=[];
 if(stream.type==='hls'&&stream.playlist)sources.push({type:'hls',url:proxy(stream.playlist),subtitles});
 if(stream.type==='file')for(const quality of ['720','480','1080','360']){const file=stream.qualities?.[quality];if(file?.url&&(file.type==='mp4'||/\.mp4(?:[?#]|$)/i.test(file.url)))sources.push({type:'mp4',quality,url:proxy(file.url),subtitles});}
 return sources.length?{status:200,sources}:{status:404,error:'The provider does not offer a supported video format.'};
}
// Access is enforced on every media request. A ticket is encrypted and bound to one URL.
const permissionCache=new Map();
const pendingPermissions=new Map();
const enc=new TextEncoder();
const b64=bytes=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const unb64=value=>Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
let cachedTicketSecret,cachedTicketKey;
async function ticketKey(secret){if(!secret||secret.length<32)throw Error('Access configuration missing');if(secret===cachedTicketSecret)return cachedTicketKey;cachedTicketSecret=secret;return cachedTicketKey=crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',enc.encode(secret)),{name:'AES-GCM'},false,['encrypt','decrypt']);}
export async function sealTicket(data,secret){const iv=crypto.getRandomValues(new Uint8Array(12));return b64(iv)+'.'+b64(new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},await ticketKey(secret),enc.encode(JSON.stringify(data)))));}
export async function openTicket(ticket,secret){const [iv,body]=String(ticket).split('.');const data=JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(iv)},await ticketKey(secret),unb64(body))));if(!data.exp||data.exp<=Date.now())throw Error('Access expired');return data;}
async function firebasePermission(token,type,env){
 if(!['movie','tv'].includes(type)||!env.FIREBASE_API_KEY||!env.FIREBASE_PROJECT_ID)throw Error('Access configuration missing');
 const key=b64(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(token+':'+type))));
 const cached=permissionCache.get(key);if(cached&&cached.checkedUntil>Date.now()&&cached.exp>Date.now())return cached;
 if(pendingPermissions.has(key))return pendingPermissions.get(key);
 const pending=(async()=>{
 const response=await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${env.FIREBASE_API_KEY}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({idToken:token}),signal:AbortSignal.timeout(8000)});
 if(!response.ok)throw Error('Sign in required');const user=(await response.json()).users?.[0];if(!user?.localId||!user.emailVerified||user.disabled)throw Error('Verify email');
 const claims=JSON.parse(new TextDecoder().decode(unb64(token.split('.')[1])));
 if(claims.aud!==env.FIREBASE_PROJECT_ID || claims.iss!==`https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}` || claims.sub!==user.localId || claims.exp*1000<=Date.now())throw Error('Invalid token');
 const root=`https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents`;
 const get=async path=>{const r=await fetch(root+'/'+path,{headers:{Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(8000)});if(r.status===404)return {};if(!r.ok)throw Error('Access denied');return (await r.json()).fields||{}};
 const [role,access]=await Promise.all([get(`admins/${encodeURIComponent(user.email.toLowerCase())}`),get(`access/${user.localId}`)]);
 const until=role.enabled?.booleanValue===true?claims.exp*1000:Date.parse(access[type==='tv'?'tvUntil':'movieUntil']?.timestampValue||'');
 if(!(until>Date.now()))throw Error('Access expired');
 const entry={uid:user.localId,token,type,exp:Math.min(until,claims.exp*1000),checkedUntil:Date.now()+60000};
 if(permissionCache.size>1000)permissionCache.clear();permissionCache.set(key,entry);return entry;
 })();
 pendingPermissions.set(key,pending);
 try{return await pending;}finally{pendingPermissions.delete(key);}
}
async function authorizeMedia(request,url,env){
 if(env.REQUIRE_ACCESS==='false')return null;
 const ticket=url.searchParams.get('ticket');
 if(ticket){const data=await openTicket(ticket,env.SESSION_SECRET);if(data.target!==url.searchParams.get('url'))throw Error('Invalid target ticket');const access=await firebasePermission(data.token,data.type,env);if(access.uid!==data.uid)throw Error('Invalid ticket');return {...access,headers:data.headers||{}};}
 if(url.pathname==='/proxy')throw Error('Media ticket required');
 const token=request.headers.get('authorization')?.replace(/^Bearer /i,'');if(!token)throw Error('Sign in required');
 return firebasePermission(token,url.searchParams.get('type')||'movie',env);
}
async function protectLink(link,access,env){if(!access)return link;const u=new URL(link);const target=u.searchParams.get('url');if(!target)return link;const headers=JSON.parse(u.searchParams.get('headers')||'{}');u.searchParams.delete('headers');u.searchParams.set('ticket',await sealTicket({...access,target,headers},env.SESSION_SECRET));return u.href;}
async function protectPlaylist(text,access,env){if(!access)return text;const lines=text.split('\n');return (await Promise.all(lines.map(async line=>{if(!line.startsWith('#')&&line.trim())return protectLink(line.trim(),access,env);const refs=[...line.matchAll(/URI="([^"]+)"/g)];for(const ref of refs)if(/^https?:/.test(ref[1]))line=line.replace(ref[0],`URI="${await protectLink(ref[1],access,env)}"`);return line;}))).join('\n');}
export function filterQuality(text,height){
 if(!height||!/^\d{3,4}$/.test(height))return text;
 const lines=text.split(/\r?\n/),out=[];let found=false;
 for(let i=0;i<lines.length;i++){if(lines[i].startsWith('#EXT-X-STREAM-INF:')){if(new RegExp(`RESOLUTION=\\d+x${height}(?:,|$)`).test(lines[i])){out.push(lines[i],lines[i+1]);found=true;}i++;}else out.push(lines[i]);}
 return found?out.join('\n'):text;
}

export default {
  async fetch(request, env = {}, context = {}) {
    const origin=request.headers.get('origin') || '';
    const origins=(env.ALLOWED_ORIGIN || '').split(',').map(s=>s.trim()).filter(Boolean);
    const cors={ 'Access-Control-Allow-Origin':'*', 'Access-Control-Allow-Methods':'GET,HEAD,OPTIONS,POST', 'Access-Control-Allow-Headers':'Range,If-Range,Content-Type,Authorization', 'Access-Control-Expose-Headers':'Content-Range,Accept-Ranges,Content-Length,X-Final-Url', 'Vary':'Origin' };
    const reply=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{...cors,'Content-Type':'application/json','Cache-Control':'no-store'}});
    if(origins.length && origin && !origins.includes(origin)) return new Response('Origin not allowed',{status:403});
    if(request.method==='OPTIONS') return new Response(null,{status:204,headers:cors});
    if(!['GET','HEAD'].includes(request.method)&&!(request.method==='POST'&&/^\/(api\/)?translations$/.test(new URL(request.url).pathname))) return reply({error:'Method not allowed'},405);
    const url=new URL(request.url);
    if(url.pathname==='/api/translations')url.pathname='/translations';
    if(url.pathname==='/api/resolve')url.pathname='/resolve';
    if(url.pathname==='/api/warm')url.pathname='/warm';
    if(url.pathname==='/api/stream')url.pathname='/resolve';
    if(url.pathname==='/api/subs')url.pathname='/subs';
    if(url.pathname==='/api/proxy')url.pathname='/proxy';
    if(url.pathname==='/health') return reply({ok:true,app:'Lernish'});
    if(url.pathname==='/warm'){
      try{await getHexaToken(request.signal,false,false);return reply({ok:true});}
      catch{return reply({ok:false},503);}
    }
    let access;
    try {access=await authorizeMedia(request,url,env);}catch{return reply({error:'Viewing access is unavailable. Open your profile.'},403);}
    try {
      if(url.pathname==='/translations'){
        if(request.method!=='POST')return reply({error:'POST required'},405);
        const raw=await request.text();if(raw.length>131072)return reply({error:'Batch too large'},413);
        try{const body=JSON.parse(raw);if(body.trackKey!==undefined&&(typeof body.trackKey!=='string'||body.trackKey.length>256))return reply({error:'Invalid track key'},400);return reply({lines:await translateBatch(body.lines,env,AbortSignal.any([request.signal,AbortSignal.timeout(25000)]),{priority:body.priority==='urgent'?'urgent':'background',trackKey:body.trackKey||''})});}
        catch(e){return reply({error:e.status===503?'Context translation is not configured':'Translation temporarily unavailable'},e.status||502);}
      }
      if(url.pathname==='/resolve') {
        globalThis.__resolveCache ||= new Map();
        const requested=url.searchParams.get('provider')||'auto';
        if(!['auto','hexa','vidlink'].includes(requested))return reply({error:'Invalid provider'},400);
        const rKey = `${requested}:${url.searchParams.get("type")||"movie"}:${url.searchParams.get("tmdbId")}:${url.searchParams.get("season")||0}:${url.searchParams.get("episode")||0}`;
        const hit = globalThis.__resolveCache.get(rKey);
        if (hit && hit.until > Date.now() && url.searchParams.get("refresh")!=="1") {
          const cloned = structuredClone(hit.result);
          rememberStreamReference(url.searchParams,cloned.sources);
          if (cloned.sources) for (const s of cloned.sources) { s.url = await protectLink(s.url, access, env); for (const t of s.subtitles||[]) t.url = await protectLink(t.url, access, env); }
          return reply(cloned, 200);
        }
        const controller=new AbortController();
        const budget=AbortSignal.any([request.signal,controller.signal,AbortSignal.timeout(17000)]);
        const attempt=resolver=>resolver(url,budget).catch(()=>({status:502,error:'Video provider unavailable'}));
        let resolved;
        if(requested==='auto'){
          // Legacy clients also get a single bounded wait, even if one provider stalls.
          try{
            resolved=await Promise.any([resolveHexa,resolveVidlink].map(async resolver=>{
              const response=await attempt(resolver);
              if(!response.sources?.length)throw response;
              return response;
            }));
          }catch(error){
            resolved=error.errors.find(r=>r.status===400)||error.errors.find(r=>r.status===404)||error.errors[0];
          }finally{controller.abort();}
        }else{
          resolved=await attempt(requested==='vidlink'?resolveVidlink:resolveHexa);
        }
        const {status,...result}=resolved;
        if(status>=200&&status<300&&result.sources?.length){
          rememberStreamReference(url.searchParams,result.sources);
          if(globalThis.__resolveCache.size > 300) globalThis.__resolveCache.clear();
          globalThis.__resolveCache.set(rKey, { until: Date.now() + 20 * 60000, result: structuredClone(result) });
          for(const source of result.sources){source.url=await protectLink(source.url,access,env);for(const track of source.subtitles||[])track.url=await protectLink(track.url,access,env);}
        }
        return reply(result,status);
      }
      const headers=new Headers({'Accept-Encoding':'identity'});
      let target;
      if(url.pathname==='/subs') {
        if(url.searchParams.get('sync')==='1'){
          const result=await synchronizedSubs(url.searchParams,env,validTarget,request.signal);
          if(url.searchParams.get('output')==='vtt')return new Response(result.vtt,{headers:{...cors,'Content-Type':'text/vtt; charset=utf-8','Cache-Control':'private, max-age=86400'}});
          return new Response(JSON.stringify(result),{headers:{...cors,'Content-Type':'application/json','Cache-Control':'private, max-age=86400'}});
        }
        const id=url.searchParams.get('id');
        if(!/^tt\d+$/.test(id || '')) return reply({error:'Invalid IMDb ID'},400);
        const list=structuredClone(await searchSubtitles(url.searchParams,env,validTarget));
        for(const item of list)if(item.url){const u=new URL(item.url);u.searchParams.delete('key');item.url=access?await protectLink(`${url.origin}/api/proxy?${new URLSearchParams({url:u.href})}`,access,env):u.href;}
        return new Response(JSON.stringify(list),{headers:{...cors,'Content-Type':'application/json','Cache-Control':'private, max-age=86400'}});
      } else if(url.pathname==='/proxy') {
        target=validTarget(url.searchParams.get('url'),env.ALLOWED_HOSTS);
        const supplied={Referer:'https://vidlink.pro/',Origin:'https://vidlink.pro',...(access?.headers || JSON.parse(url.searchParams.get('headers') || '{}'))};
        for(const [key,value] of Object.entries(supplied || {})) {
          if(/^(referer|origin|user-agent|accept|cookie|authorization|x-[a-z0-9-]+)$/i.test(key) && typeof value==='string') headers.set(key,value);
        }
      } else return reply({error:'Not found'},404);
      for(const key of ['range','if-range']) if(request.headers.has(key)) headers.set(key,request.headers.get(key));
      let upstream;
      for(let redirects=0;redirects<5;redirects++) {
        validTarget(target.href,url.pathname==='/subs'?'':env.ALLOWED_HOSTS);
        if(env.WYZIE_API_KEY && /^(sub\.wyzie\.(ru|io))$/.test(target.hostname)) target.searchParams.set('key',env.WYZIE_API_KEY);
        upstream=await fetch(target,{method:request.method,headers,redirect:'manual',signal:request.signal});
        if(![301,302,303,307,308].includes(upstream.status)) break;
        const location=upstream.headers.get('location');
        await upstream.body?.cancel();
        if(!location) throw new Error('Invalid redirect');
        const next=validTarget(new URL(location,target).href,url.pathname==='/subs'?'':env.ALLOWED_HOSTS);
        if(next.origin!==target.origin) { headers.delete('cookie'); headers.delete('authorization'); }
        target=next;
        if(redirects===4) throw new Error('Too many redirects');
      }
      const out=new Headers(cors);
      for(const key of ['content-type','content-range','accept-ranges','cache-control','etag','last-modified']) if(upstream.headers.has(key)) out.set(key,upstream.headers.get(key));
      const safeTarget=new URL(target);safeTarget.searchParams.delete('key');
      if(!access)out.set('X-Final-Url',safeTarget.href);
      if(access){out.set('Cache-Control',/\.m3u8$/i.test(target.pathname)?'private, no-store':'private, max-age=3600');out.set('Referrer-Policy','no-referrer');}
      if(!upstream.ok)out.set('Cache-Control','no-store');
      if(request.method==='HEAD') return new Response(null,{status:upstream.status,headers:out});
      if(url.pathname==='/subs' && upstream.ok) {
        const data=await upstream.json();
        // Не выдаём секрет Worker в возвращаемых ссылках.
        for(const item of Array.isArray(data)?data:(data.subtitles||data.results||[])) if(item.url) {const u=new URL(item.url);u.searchParams.delete('key');item.url=access?await protectLink(`${url.origin}/api/proxy?${new URLSearchParams({url:u.href})}`,access,env):u.href;}
        out.set('Content-Type','application/json');
        return new Response(JSON.stringify(data),{status:200,headers:out});
      }
      if(upstream.ok && (/mpegurl/i.test(upstream.headers.get('content-type')||'') || /\.m3u8$/i.test(target.pathname))) {
        const text=await upstream.text();
        if(text.length>2*1024*1024) throw new Error('Playlist too large');
        const supplied={Referer:'https://vidlink.pro/',Origin:'https://vidlink.pro',...(access?.headers || JSON.parse(url.searchParams.get('headers') || '{}'))};
        out.set('Content-Type','application/vnd.apple.mpegurl');out.set('Cache-Control','no-store');
        return new Response(await protectPlaylist(rewritePlaylist(filterQuality(preferEnglish(text),url.searchParams.get("quality")),target.href,url.origin,supplied),access,env),{headers:out});
      }
      if(!upstream.headers.has('content-encoding') && upstream.headers.has('content-length')) out.set('Content-Length',upstream.headers.get('content-length'));
      return new Response(upstream.body,{status:upstream.status,headers:out});
    } catch { return reply({error:'Upstream unavailable'},502); }
  }
};
