// Responsive layout only: move the existing controls without replacing their handlers.
export function initMobilePlayerControls(){
 const row=document.querySelector('.controls-right'),topbar=document.querySelector('.player-topbar'),captions=document.getElementById('ctrl-subs-toggle');
 const controls=[['Quality',document.getElementById('ctrl-quality')?.closest('.select-menu')],['Speed',document.getElementById('ctrl-speed')?.closest('.select-menu')],['Subtitle timing',document.querySelector('.subtitle-sync')]];
 if(!row||!topbar||!captions||controls.some(([,node])=>!node))return;
 const menu=document.createElement('details');menu.className='mobile-player-settings';menu.dataset.menu='';
 const trigger=document.createElement('summary');trigger.setAttribute('aria-label','Playback settings');trigger.setAttribute('aria-expanded','false');
 trigger.innerHTML='<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3" fill="#151820"/><circle cx="15" cy="17" r="3" fill="#151820"/></svg>';
 const panel=document.createElement('div');panel.className='mobile-player-settings-panel';panel.setAttribute('aria-label','Playback settings');
 const entries=controls.map(([label,node])=>{const anchor=document.createComment(label);node.before(anchor);const field=document.createElement('div');field.className='mobile-player-setting';const text=document.createElement('span');text.textContent=label;field.append(text);panel.append(field);return {node,anchor,field}});
 menu.append(trigger,panel);row.insertBefore(menu,document.getElementById('ctrl-fullscreen'));
 const captionsAnchor=document.createComment('Captions');captions.before(captionsAnchor);
 const topActions=document.createElement('div');topActions.className='mobile-player-top-actions';topbar.append(topActions);
 const close=()=>{menu.open=false;trigger.setAttribute('aria-expanded','false')};
 menu.addEventListener('toggle',()=>trigger.setAttribute('aria-expanded',String(menu.open)));
 menu.addEventListener('keydown',e=>{if(e.key==='Escape'){e.stopPropagation();close();trigger.focus()}});
 document.addEventListener('pointerdown',e=>{if(menu.open&&!menu.contains(e.target))close()});
 document.getElementById('player-close-btn').addEventListener('click',close);
 const mq=matchMedia('(max-width:760px), (max-height:500px) and (pointer:coarse)');
 const layout=()=>{close();for(const {node,anchor,field}of entries){if(mq.matches)field.append(node);else anchor.after(node)}if(mq.matches)topActions.append(captions,menu);else{captionsAnchor.after(captions);row.insertBefore(menu,document.getElementById('ctrl-fullscreen'))}};
 mq.addEventListener('change',layout);layout();
}
