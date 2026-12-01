// Small transparent vector marks, adapted to the current theme.
export function brandAvatar(){const n=document.createElement('span');n.className='lernish-avatar';for(const theme of ['dark','light']){const img=document.createElement('img');img.src=new URL(`../assets/mark-${theme}.png`,import.meta.url).href;img.alt='';img.className=`mark-${theme}`;n.append(img)}return n;}
export function avatarImage(url){if(!url)return brandAvatar();const img=document.createElement('img');img.src=url;img.alt='Аватар';img.className='user-avatar';return img;}
export async function cropAvatar(file){
 if(!['image/jpeg','image/png','image/webp','image/gif'].includes(file.type)||file.size>12*1024*1024)throw Error('Выберите JPG, PNG, WebP или GIF до 12 МБ.');
 const url=URL.createObjectURL(file),img=new Image();img.src=url;
 try{await img.decode()}catch{URL.revokeObjectURL(url);throw Error('Не удалось открыть фотографию.')}
 return new Promise(resolve=>{
  const dlg=document.createElement('dialog');dlg.className='crop-dialog';dlg.innerHTML='<h2>Выберите область аватара</h2><p>Перемещайте фото и меняйте масштаб.</p><canvas width="320" height="320" aria-label="Предпросмотр обрезки"></canvas><label>Масштаб<input type="range" min="1" max="3" step="0.01" value="1"></label><label>По горизонтали<input class="crop-x" type="range" min="0" max="100" value="50"></label><label>По вертикали<input class="crop-y" type="range" min="0" max="100" value="50"></label><div class="crop-actions"><button class="btn-surface" data-cancel>Отмена</button><button class="btn-watch" data-save>Сохранить</button></div>';
  document.body.append(dlg);const canvas=dlg.querySelector('canvas'),ctx=canvas.getContext('2d'),[zoom,x,y]=dlg.querySelectorAll('input');let drag;
  const geometry=()=>{const size=Math.min(img.width,img.height)/Number(zoom.value);return {size,sx:(img.width-size)*Number(x.value)/100,sy:(img.height-size)*Number(y.value)/100}};
  const draw=()=>{const {size,sx,sy}=geometry();ctx.clearRect(0,0,320,320);ctx.drawImage(img,sx,sy,size,size,0,0,320,320)};
  for(const input of [zoom,x,y])input.oninput=draw;
  canvas.onpointerdown=e=>{drag={x:e.clientX,y:e.clientY,...geometry()};canvas.setPointerCapture(e.pointerId)};
  canvas.onpointermove=e=>{if(!drag)return;const scale=drag.size/canvas.getBoundingClientRect().width;x.value=Math.max(0,Math.min(100,100*(drag.sx-(e.clientX-drag.x)*scale)/Math.max(1,img.width-drag.size)));y.value=Math.max(0,Math.min(100,100*(drag.sy-(e.clientY-drag.y)*scale)/Math.max(1,img.height-drag.size)));draw()};
  canvas.onpointerup=canvas.onpointercancel=()=>drag=null;
  const done=value=>{dlg.close();dlg.remove();URL.revokeObjectURL(url);resolve(value)};
  dlg.querySelector('[data-cancel]').onclick=()=>done(null);dlg.oncancel=e=>{e.preventDefault();done(null)};
  dlg.querySelector('[data-save]').onclick=()=>{const out=document.createElement('canvas');out.width=out.height=192;out.getContext('2d').drawImage(canvas,0,0,192,192);done(out.toDataURL('image/jpeg',.8))};draw();dlg.showModal();
 });
}
