// Temporary winter decoration. No playback, catalogue or account dependencies.
export function initWinter(){
 if(document.getElementById('winter-scene'))return;
 const sheet=document.createElement('link');sheet.rel='stylesheet';sheet.href=new URL('./winter.css',import.meta.url).href;document.head.append(sheet);
 const brand=document.querySelector('.brand-mark');
 if(brand){const hat=document.createElement('span');hat.className='winter-hat';hat.setAttribute('aria-hidden','true');hat.innerHTML=`<img src="${new URL('./santa-hat.svg',import.meta.url).href}" alt="" width="56" height="50">`;brand.append(hat);}
 const canvas=document.createElement('canvas');canvas.id='winter-scene';canvas.setAttribute('aria-hidden','true');canvas.inert=true;canvas.style.cssText='position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:110';document.body.append(canvas);
 const ctx=canvas.getContext('2d');if(!ctx)return;
 const reduced=matchMedia('(prefers-reduced-motion: reduce)');
 const header=document.querySelector('.site-header');
 const excluded=['movie-modal-backdrop','player-overlay'].map(id=>document.getElementById(id)).filter(Boolean);
 let width=0,height=0,ratio=1,flakes=[],garlands=[],lights=[],frame=0,last=0,muted=false,light=false;
 let seed=2037;const random=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
 const colors=['#183c37','#286052','#4c8170','#89aa98','#ced7ce','#e1e5de','#c9b87d'];
 function strand(points){
  // Fine irregular metallic needles are rendered once; only their layer sways.
  const x=Math.max(0,Math.min(...points.map(p=>p.x))-16),y=Math.max(0,Math.min(...points.map(p=>p.y))-16);
  const w=Math.min(width,Math.max(...points.map(p=>p.x))+16)-x,h=Math.min(height,Math.max(...points.map(p=>p.y))+16)-y;
  const layer=document.createElement('canvas');layer.width=Math.max(1,Math.ceil(w*ratio));layer.height=Math.max(1,Math.ceil(h*ratio));
  const c=layer.getContext('2d');c.scale(ratio,ratio);c.translate(-x,-y);c.lineCap='round';
  c.beginPath();for(let i=0;i<points.length;i++){const p=points[i];if(i)c.lineTo(p.x,p.y);else c.moveTo(p.x,p.y);}c.strokeStyle='#1c3932';c.lineWidth=4;c.stroke();
  for(let i=1;i<points.length-1;i++){
   const p=points[i],a=points[i-1],b=points[i+1],angle=Math.atan2(b.y-a.y,b.x-a.x);
   for(let j=0;j<7;j++){
    const side=j%2?1:-1,reach=4+random()*11,turn=angle+side*(.5+random()*1.9),sx=p.x+(random()-.5)*4,sy=p.y+(random()-.5)*4;
    c.beginPath();c.moveTo(sx,sy);c.lineTo(sx+Math.cos(turn)*reach,sy+Math.sin(turn)*reach);c.strokeStyle=colors[Math.floor(random()*colors.length)];c.globalAlpha=.5+random()*.5;c.lineWidth=.45+random()*.7;c.stroke();
   }
  }
  c.globalAlpha=1;c.beginPath();points.forEach((p,i)=>{const x=p.x+Math.sin(i*.18)*3,y=p.y+Math.cos(i*.18)*3;i?c.lineTo(x,y):c.moveTo(x,y)});c.strokeStyle='#8a795a';c.lineWidth=.65;c.stroke();
  const phase=random()*6.28,index=garlands.length;garlands.push({layer,phase,x,y,w,h});
  for(let i=12;i<points.length;i+=width<600?18:25){const p=points[i];lights.push({x:p.x+Math.sin(i*.18)*3,y:p.y+Math.cos(i*.18)*3,phase:random()*6.28,index,blue:random()<.22});}
 }
 function build(){
  width=innerWidth;height=innerHeight;ratio=Math.min(devicePixelRatio||1,1.5);canvas.width=Math.ceil(width*ratio);canvas.height=Math.ceil(height*ratio);ctx.setTransform(ratio,0,0,ratio,0,0);
  light=document.documentElement.dataset.theme==='light';garlands=[];lights=[];seed=2037;
  const top=Math.max(48,header?.getBoundingClientRect().bottom||68),small=width<600;
  // Suspended swags instead of a rectangular frame; fixed to the viewport.
  const horizontal=[];for(let x=0;x<=width;x+=2){const wave=Math.abs(Math.sin(Math.PI*x/(small?width/2:width/3)));horizontal.push({x,y:top-11+wave*(small?17:29)});}strand(horizontal);
  for(const right of [false,true]){
   const points=[],reach=small?68:130;
   for(let t=0;t<=1;t+=.012){const x=reach*(1-t)*(1-t),y=top+12+t*(small?80:140);points.push({x:right?width-x:x,y});}strand(points);
   const bottom=[],length=Math.min(width*.33,300);
   for(let x=0;x<length;x+=2)bottom.push({x:right?width-x:x,y:height-16-Math.sin(Math.PI*x/length)*18});strand(bottom);
  }
  const count=Math.min(small?110:230,Math.max(70,Math.round(width*height/4500)));flakes=Array.from({length:count},()=>makeFlake(true));
  draw(0,0);
 }
 function makeFlake(scattered=false){const depth=.25+random()*.75;return {x:random()*width,y:scattered?random()*height:-12,r:.7+depth*2.2,speed:12+depth*29,phase:random()*6.28,depth,spin:random()*6.28};}
 function draw(time,dt){
  ctx.clearRect(0,0,width,height);const t=time/1000;
  const sway=garlands.map(g=>reduced.matches?0:Math.sin(t*.55+g.phase)*1.2);
  garlands.forEach((g,i)=>ctx.drawImage(g.layer,g.x,g.y+sway[i],g.w,g.h));
  for(const bulb of lights){
   const y=bulb.y+sway[bulb.index],strength=reduced.matches?.95:.83+.16*Math.sin(t*.8+bulb.phase),color=bulb.blue?'153,203,255':'255,218,147';
   const glow=ctx.createRadialGradient(bulb.x,y,0,bulb.x,y,19);glow.addColorStop(0,`rgba(${color},${strength*.8})`);glow.addColorStop(1,`rgba(${color},0)`);ctx.fillStyle=glow;ctx.fillRect(bulb.x-19,y-19,38,38);
   ctx.fillStyle=`rgba(${color},${strength})`;ctx.beginPath();ctx.ellipse(bulb.x,y,2.7,3.6,.15,0,Math.PI*2);ctx.fill();ctx.fillStyle='#fff9e9';ctx.beginPath();ctx.arc(bulb.x-.3,y-.5,1.2,0,Math.PI*2);ctx.fill();
  }
  for(const f of flakes){
   if(dt){f.y+=f.speed*dt;f.x+=(Math.sin(t*.45+f.phase)*7+4)*f.depth*dt;f.spin+=dt*.25;if(f.y>height+12){Object.assign(f,makeFlake());}if(f.x>width+12)f.x=-8;}
   const x=f.x+Math.sin(t*.65+f.phase)*5*f.depth,alpha=(light?.38:.45)+f.depth*.35;
   ctx.fillStyle=light?`rgba(122,153,177,${alpha*.7})`:`rgba(238,247,255,${alpha})`;
   ctx.beginPath();ctx.arc(x,f.y,f.r,0,Math.PI*2);ctx.fill();
   if(f.depth>.82){ctx.strokeStyle=light?`rgba(110,145,173,${alpha*.7})`:`rgba(255,255,255,${alpha*.65})`;ctx.lineWidth=.55;ctx.beginPath();for(let j=0;j<3;j++){const a=f.spin+j*Math.PI/3,dx=Math.cos(a)*f.r*1.6,dy=Math.sin(a)*f.r*1.6;ctx.moveTo(x-dx,f.y-dy);ctx.lineTo(x+dx,f.y+dy);}ctx.stroke();}
  }
 }
 function tick(now){frame=0;if(muted||document.hidden||reduced.matches)return;if(!last||now-last>=33){const dt=last?Math.min((now-last)/1000,.06):0;draw(now,dt);last=now;}frame=requestAnimationFrame(tick);}
 function sync(){muted=excluded.some(el=>!el.classList.contains('hidden'));canvas.hidden=muted;cancelAnimationFrame(frame);frame=0;last=0;if(!muted&&!document.hidden){if(reduced.matches)draw(0,0);else frame=requestAnimationFrame(tick);}}
 const observer=new MutationObserver(sync);excluded.forEach(el=>observer.observe(el,{attributes:true,attributeFilter:['class']}));
 const themeObserver=new MutationObserver(()=>{light=document.documentElement.dataset.theme==='light';if(reduced.matches)draw(0,0)});themeObserver.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
 let resizeTimer;const resize=()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{build();sync()},140)};
 addEventListener('resize',resize,{passive:true});if(header)new ResizeObserver(resize).observe(header);
 document.addEventListener('visibilitychange',sync);reduced.addEventListener('change',sync);
 build();sync();
}
