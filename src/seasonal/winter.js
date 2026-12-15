// Crisp aspect-locked feathered pine garlands + fitted hat + layered snow
export function initWinter() {
  if (document.getElementById("winter-snow")) return;
  // An older cached page may not include the seasonal stylesheet.
  if (!getComputedStyle(document.documentElement).getPropertyValue('--winter-ready')) {
    const sheet=document.createElement('link');
    sheet.rel='stylesheet';
    sheet.href=new URL('./winter.css?v=2',import.meta.url).href;
    sheet.onload=()=>{if(getComputedStyle(document.documentElement).getPropertyValue('--winter-ready'))initWinter();};
    document.head.append(sheet);
    return;
  }

  const hatUrl = new URL("./santa-hat.png", import.meta.url).href;
  const garlandUrl = new URL("./pine-garland.webp", import.meta.url).href;

  const brand = document.querySelector(".brand-mark");
  if (brand && !brand.querySelector(".winter-hat")) {
    const hat = document.createElement("span");
    hat.className = "winter-hat";
    hat.setAttribute("aria-hidden", "true");
    hat.innerHTML = `<img src="${hatUrl}" width="38" height="32" alt="">`;
    brand.append(hat);
  }

  const excluded = ["movie-modal-backdrop", "player-overlay", "watch-modal", "video-modal"]
    .map((id) => document.getElementById(id))
    .filter(Boolean);

  const garlandImg = new Image();
  garlandImg.src = garlandUrl;
  const garlands = [];

  const seeded = (n) => {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  };

  // Coordinates of the lights on one half of the supplied 1344px repeat.
  const lamps = [[75,355],[101,411],[192,419],[258,372],[415,419],
    [496,425],[518,380],[551,353],[610,347]];

  function hangStockings(hero) {
    let rail = hero.querySelector('.winter-stockings');
    if (!rail) {
      rail = document.createElement('div');
      rail.className = 'winter-stockings';
      rail.setAttribute('aria-hidden','true');
      hero.append(rail);
    }
    const width = document.documentElement.clientWidth;
    const count = Math.max(3, Math.round(width / (width < 600 ? 74 : 108)));
    if (rail.childElementCount === count) return;
    rail.replaceChildren();
    for (let i=0; i<count; i++) {
      const hook = document.createElement('span');
      const sock = new Image();
      sock.src = new URL('./stocking.webp',import.meta.url).href;
      sock.alt = '';
      sock.decoding = 'async';
      sock.style.setProperty('--swing', (3 + seeded(i+1)*4)+'deg');
      sock.style.animationDuration = (3.2 + seeded(i+31)*2.3)+'s';
      sock.style.animationDelay = (-seeded(i+67)*6)+'s';
      hook.append(sock);
      rail.append(hook);
    }
  }

  function buildGarlandCanvas(item) {
    if (!garlandImg.complete || !garlandImg.naturalWidth) return;

    const rect = item.el.getBoundingClientRect();
    const w = Math.max(300, Math.round(rect.width || window.innerWidth));
    const h = item.height;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const off = document.createElement("canvas");
    off.width = Math.ceil(w * dpr);
    off.height = Math.ceil(h * dpr);
    const c = off.getContext("2d");
    c.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Trim transparent margins only. Both ends join at the holly berries.
    const top = 267, height = 222;
    const step = Math.round(1344*h/height);
    item.bulbs = [];
    // Centre the holly crest and crop equal amounts at the two edges.
    const start = Math.round((w - Math.ceil(w/step)*step)/2);
    for (let i=0; start+i*step<w; i++) {
      const x = start + i*step;
      c.drawImage(garlandImg,0,top,1344,height,x,0,step,h);
      for (let b=0; b<lamps.length*2; b++) {
        const [lx,ly] = lamps[b%lamps.length];
        const bx = x + (lx + (b>=lamps.length ? 672 : 0))*step/1344;
        if (bx<0 || bx>w) continue;
        const by = (ly-top)*h/height;
        item.bulbs.push({
          x: bx,
          y: by,
          phase: seeded(item.seed + i * 31 + b) * Math.PI * 2,
          speed: 1.4 + seeded(item.seed + i * 41 + b) * 1.5,
          warm: seeded(item.seed + i * 53 + b) > 0.28,
        });
      }
    }

    item.baseLayer = off;
    item.w = w;
    item.canvas.width = off.width;
    item.canvas.height = off.height;
    renderGarland(item, 0);
  }

  // Draw the soft edges once per colour, not once per particle per frame.
  const glows=new Map();
  function glowSprite(rgb){
    if(glows.has(rgb))return glows.get(rgb);
    const sprite=document.createElement('canvas');
    sprite.width=sprite.height=48;
    const c=sprite.getContext('2d');
    const gradient=c.createRadialGradient(24,24,0,24,24,24);
    gradient.addColorStop(0,'rgb('+rgb+')');
    gradient.addColorStop(.55,'rgba('+rgb+',.55)');
    gradient.addColorStop(1,'rgba('+rgb+',0)');
    c.fillStyle=gradient;
    c.fillRect(0,0,48,48);
    glows.set(rgb,sprite);
    return sprite;
  }

  function renderGarland(item, t) {
    if (!item.baseLayer || !item.ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const c = item.ctx;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, item.w, item.height);
    c.drawImage(item.baseLayer, 0, 0, item.w, item.height);

    for (const b of item.bulbs) {
      const pulse = 0.55 + 0.45 * Math.sin(t * b.speed + b.phase);
      const rgb = b.warm ? "255, 214, 130" : "165, 222, 255";
      c.globalAlpha=pulse*.85;
      c.drawImage(glowSprite(rgb),b.x-11,b.y-11,22,22);
      c.globalAlpha=1;
      c.fillStyle = `rgba(255, 252, 240, ${0.72 + pulse * 0.28})`;
      c.beginPath();
      c.arc(b.x, b.y, 1.6, 0, Math.PI * 2);
      c.fill();
    }
  }

  const visible=new Set();
  const observer=new IntersectionObserver(entries=>{
    for(const entry of entries){
      if(entry.isIntersecting)visible.add(entry.target);
      else visible.delete(entry.target);
    }
  });

  function attachGarland(target, type, height) {
    if (!target || target.dataset.winterDecorated) return;
    target.dataset.winterDecorated = "1";
    target.classList.add("winter-garland-host");

    const wrap = document.createElement("div");
    wrap.className = `winter-garland-wrap is-${type}`;
    wrap.setAttribute("aria-hidden", "true");
    const canvas = document.createElement("canvas");
    wrap.append(canvas);
    target.append(wrap);

    const item = {
      el: wrap,
      canvas,
      ctx: canvas.getContext("2d"),
      type,
      height,
      seed: 17 + garlands.length * 43,
      w: 0,
      baseLayer: null,
      bulbs: [],
    };
    observer.observe(wrap);
    garlands.push(item);
    buildGarlandCanvas(item);
  }

  function scanTargets() {
    // Release canvases belonging to the previous catalogue tab.
    for(let i=garlands.length-1;i>=0;i--){
      if(!garlands[i].el.isConnected){
        observer.unobserve(garlands[i].el);
        visible.delete(garlands[i].el);
        garlands.splice(i,1);
      }
    }
    const header = document.querySelector(".site-header, header");
    if (header) attachGarland(header, "header", 42);

    const profileHero = document.querySelector(".profile-hero");
    if (profileHero) {
      hangStockings(profileHero);
      attachGarland(profileHero, "profile", 44);
    }

    const rows = document.querySelectorAll("#levels-container > .level-row");
    for (let i = 1; i < rows.length; i++) {
      attachGarland(rows[i], "row", 34);
    }
  }

  garlandImg.onload = () => {
    for (const g of garlands) buildGarlandCanvas(g);
  };

  // Multi-layered realistic snow (kept identical)
  const snowCanvas = document.createElement("canvas");
  snowCanvas.id = "winter-snow";
  snowCanvas.setAttribute("aria-hidden", "true");
  document.body.append(snowCanvas);
  const ctx = snowCanvas.getContext("2d");

  let w = 0, h = 0, dpr = 1, flakes = [], muted = false, light = false, rafId = 0, lastTs = 0;
  let seed = 4099;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  function spawnFlake(randomY = false) {
    const roll = rand();
    const layer = roll < 0.45 ? 0 : roll < 0.85 ? 1 : 2;
    const r =
      layer === 0
        ? 1.2 + rand() * 1.3
        : layer === 1
        ? 2.2 + rand() * 2.0
        : 3.4 + rand() * 2.4;
    return {
      x: rand() * w,
      y: randomY ? rand() * h : -16 - rand() * 40,
      r,
      layer,
      vy: (layer === 0 ? 14 : layer === 1 ? 26 : 42) * (0.75 + rand() * 0.55),
      drift: (rand() - 0.5) * 14,
      wobbleFreq: 0.45 + rand() * 1.1,
      wobbleAmp: (layer === 0 ? 6 : layer === 1 ? 14 : 22) * (0.6 + rand() * 0.8),
      phase: rand() * Math.PI * 2,
      spin: rand() * Math.PI * 2,
      spinSpeed: (rand() - 0.5) * 1.4,
      alpha: (layer === 0 ? 0.35 : layer === 1 ? 0.62 : 0.82) + rand() * 0.16,
    };
  }

  function resize() {
    const root = document.documentElement;
    root.style.setProperty('--winter-width',root.clientWidth+'px');
    const hero = document.querySelector('.profile-hero');
    if(hero)hangStockings(hero);
    w = window.innerWidth;
    h = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    snowCanvas.width = Math.ceil(w * dpr);
    snowCanvas.height = Math.ceil(h * dpr);
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const targetCount = Math.min(w < 640 ? 95 : 175, Math.max(55, Math.round((w * h) / 7200)));
    if (flakes.length === 0) {
      flakes = Array.from({ length: targetCount }, () => spawnFlake(true));
    }
    for (const g of garlands) buildGarlandCanvas(g);
  }

  function drawCrystal(x, y, r, angle, alpha, rgb) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.strokeStyle = `rgba(${rgb}, ${alpha})`;
    ctx.lineWidth = 1.05;
    ctx.lineCap = "round";
    ctx.beginPath();
    const arm = r * 1.35;
    const twig = arm * 0.44;
    for (let k = 0; k < 3; k++) {
      const a = (k * Math.PI) / 3;
      const dx = Math.cos(a) * arm, dy = Math.sin(a) * arm;
      ctx.moveTo(-dx, -dy);
      ctx.lineTo(dx, dy);
      for (const dir of [-1, 1]) {
        const bx = dx * 0.55 * dir, by = dy * 0.55 * dir;
        ctx.moveTo(bx, by);
        ctx.lineTo(bx + Math.cos(a + 0.58) * twig * dir, by + Math.sin(a + 0.58) * twig * dir);
        ctx.moveTo(bx, by);
        ctx.lineTo(bx + Math.cos(a - 0.58) * twig * dir, by + Math.sin(a - 0.58) * twig * dir);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawSoftFlake(x, y, r, alpha, rgb) {
    ctx.globalAlpha=alpha;
    ctx.drawImage(glowSprite(rgb),x-r,y-r,r*2,r*2);
    ctx.globalAlpha=1;
  }

  function renderSnow(t, dt) {
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    const rgb = light ? "105, 145, 180" : "240, 248, 255";
    const globalWind = Math.sin(t * 0.27) * 14 + Math.sin(t * 0.71) * 7;

    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i];
      if (dt > 0) {
        const gustFactor = f.layer === 0 ? 0.35 : f.layer === 1 ? 0.75 : 1.15;
        const flutter = Math.sin(t * f.wobbleFreq + f.phase) * f.wobbleAmp;
        const verticalTurbulence = 1 + 0.18 * Math.cos(t * 0.9 + f.phase);

        f.y += f.vy * verticalTurbulence * dt;
        f.x += (f.drift + globalWind * gustFactor + flutter * 0.45) * dt;
        f.spin += f.spinSpeed * dt;

        if (f.y > h + 20) {
          flakes[i] = spawnFlake(false);
          continue;
        }
        if (f.x > w + 20) f.x = -16;
        if (f.x < -20) f.x = w + 16;
      }

      const a = light ? f.alpha * 0.8 : f.alpha;
      if (f.layer === 2) {
        drawSoftFlake(f.x, f.y, f.r * 1.1, a * 0.35, rgb);
        drawCrystal(f.x, f.y, f.r, f.spin, a, rgb);
      } else {
        drawSoftFlake(f.x, f.y, f.r, a, rgb);
      }
    }
  }

  let lastLights=0;
  function frame(now) {
    rafId = 0;
    if (muted || document.hidden) return;
    if(lastTs && now-lastTs<32){rafId=requestAnimationFrame(frame);return;}
    const dt = lastTs ? Math.min((now - lastTs) / 1000, 0.05) : 0;
    lastTs = now;
    const t = now / 1000;

    renderSnow(t, dt);
    if(now-lastLights>=80){
      lastLights=now;
      for(const g of garlands)if(visible.has(g.el))renderGarland(g,t);
    }
    rafId = requestAnimationFrame(frame);
  }

  function syncState() {
    const modalOpen = excluded.some((el) => !el.classList.contains("hidden") && el.offsetParent !== null);
    const video = document.querySelector("#player-overlay video, video");
    muted = modalOpen || Boolean(video && !video.paused && video.offsetParent !== null);
    snowCanvas.hidden = muted;
    for (const g of garlands) g.el.hidden = muted;
    cancelAnimationFrame(rafId);
    rafId = 0;
    lastTs = 0;
    if (!muted && !document.hidden) rafId = requestAnimationFrame(frame);
  }

  let resizeTimer;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 140);
  }, { passive: true });
  document.addEventListener("visibilitychange", syncState);
  excluded.forEach((el) => new MutationObserver(syncState).observe(el, { attributes: true, attributeFilter: ["class"] }));
  new MutationObserver(() => { light = document.documentElement.dataset.theme === "light"; }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

  const header = document.querySelector('.site-header');
  if(header)new ResizeObserver(()=>{
    document.documentElement.style.setProperty('--winter-header',header.offsetHeight+'px');
  }).observe(header);

  const levels=document.getElementById('levels-container');
  if(levels)new MutationObserver(scanTargets).observe(levels,{childList:true});

  // Let the top needles overlap the header edge only while the profile is at the top.
  function syncRail() {
    document.documentElement.classList.toggle('winter-at-top', window.scrollY <= 10);
  }
  syncRail();
  window.addEventListener('scroll', syncRail, {passive:true});
  const profile=document.getElementById('profile-page');
  if(profile)new MutationObserver(scanTargets).observe(profile,{childList:true});

  resize();
  scanTargets();
  syncState();
}
