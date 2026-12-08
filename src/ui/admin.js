import { firebaseContext, account } from '../services/account.js';
import { PERIODS, extendAccess, remaining } from '../services/access.js';
import { SelectMenu } from './select-menu.js';
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};
export async function mountAdmin(host){
 const {sdk:f,db}=await firebaseContext();host.replaceChildren(el('h3','Viewing access'));
 const form=el('form',null,'admin-search'),email=el('input');email.type='email';email.placeholder='User email';email.required=true;email.setAttribute('aria-label','User email');const search=el('button','Find','btn-surface');form.append(email,search);const status=el('p'),result=el('div'),list=el('div');status.setAttribute('role','status');host.append(form,status,result,el('h4','Granted access'),list);
 const profiles=new Map();
 let cursor;let menus=[];let serial=0;
 const tick=()=>host.querySelectorAll('[data-access-until]').forEach(n=>{const until=Number(n.dataset.accessUntil);n.textContent=`${n.dataset.label}: ${remaining(until)}${until>Date.now()?' · until '+new Date(until).toLocaleDateString('en-GB'):''}`});
 const timer=setInterval(tick,60000);
 host.cleanup=()=>{clearInterval(timer);menus.forEach(m=>m.destroy());menus=[];};
 const more=el('button','Show more','btn-surface');host.append(more);
 const run=async fn=>{status.textContent='Working…';try{await fn();if(status.textContent==='Working…')status.textContent='Done'}catch{status.textContent='Unable to save changes. Check your connection and permissions.'}};
 function row(uid,data){
  menus=menus.filter(m=>{if(m.select.isConnected)return true;m.destroy();return false;});
  const card=el('article',null,'access-card');card.dataset.uid=uid;
  const heading=el('div',null,'access-card-heading'),identity=el('div',null,'access-user-identity');
  const nickname=profiles.get(uid)?.displayName||data.displayName||String(data.email||'User').split('@')[0];
  identity.append(el('strong',nickname),el('small',data.email));
  const remove=el('button','Удалить','access-remove');remove.type='button';remove.setAttribute('aria-label',`Отозвать весь доступ: ${nickname}`);
  remove.onclick=()=>run(async()=>{
   const cards=[...host.querySelectorAll('.access-card')].filter(c=>c.dataset.uid===uid);
   const controls=cards.flatMap(c=>[...c.querySelectorAll('button,select')]),disabled=controls.map(c=>c.disabled);controls.forEach(c=>c.disabled=true);
   try{
    await f.runTransaction(db,async tx=>{const ref=f.doc(db,'access',uid);await tx.get(ref);tx.set(ref,{email:data.email,movieUntil:f.Timestamp.fromMillis(0),tvUntil:f.Timestamp.fromMillis(0),updatedAt:f.serverTimestamp(),updatedBy:account.user.uid});});
    if(!host.isConnected)return;cards.forEach(c=>c.remove());
    if(!list.children.length)list.append(el('p','No access has been granted yet.'));status.textContent='Access revoked';
   }finally{controls.forEach((c,i)=>{if(c.isConnected)c.disabled=disabled[i]});}
  });
  heading.append(identity,remove);card.append(heading);
  for(const [type,label] of [['movie','Movies'],['tv','Series']]){
   const section=el('div',null,'access-row'),until=data[type+'Until']?.toMillis?.()||0;
   const text=el('span',`${label}: ${remaining(until)}${until>Date.now()?' · until '+new Date(until).toLocaleDateString('en-GB'):''}`);
   text.dataset.accessUntil=until;text.dataset.label=label;
   const period=el('select');period.id=`period-${++serial}-${type}`;period.setAttribute('aria-label',`Duration: ${label}`);for(const [v,t] of PERIODS)period.add(new Option(t,v));
   const grant=el('button',until>Date.now()?'Extend':'Grant','btn-surface'),revoke=el('button','Revoke','profile-link');revoke.disabled=until<=Date.now();
   const update=async disable=>{
    const controls=[...host.querySelectorAll('.access-card')].filter(c=>c.dataset.uid===uid).flatMap(c=>[...c.querySelectorAll('button,select')]);
    const previous=controls.map(c=>c.disabled);controls.forEach(c=>c.disabled=true);
    const oldLabel=grant.textContent;grant.textContent=disable?'Revoking…':'Saving…';
    try{
     const saved=await f.runTransaction(db,async tx=>{
      const ref=f.doc(db,'access',uid),snap=await tx.get(ref),old=snap.data()||{};
      const next={email:data.email,movieUntil:old.movieUntil||f.Timestamp.fromMillis(0),tvUntil:old.tvUntil||f.Timestamp.fromMillis(0),[type+'Until']:f.Timestamp.fromMillis(disable?0:extendAccess(old[type+'Until']?.toMillis?.(),period.value)),updatedAt:f.serverTimestamp(),updatedBy:account.user.uid};
      tx.set(ref,next);return next;
     });
     if(!host.isConnected)return;
     // Transaction already returns the committed values: no reread or full-list reload.
     [...host.querySelectorAll('.access-card')].filter(c=>c.dataset.uid===uid).forEach(c=>c.replaceWith(row(uid,saved)));
     if(![...list.querySelectorAll('.access-card')].some(c=>c.dataset.uid===uid)){
      list.querySelector('p')?.remove();list.prepend(row(uid,saved));
     }
    }finally{controls.forEach((c,i)=>{if(c.isConnected)c.disabled=previous[i]});grant.textContent=oldLabel;}
   };
   grant.onclick=()=>run(()=>update(false));revoke.onclick=()=>run(()=>update(true));section.append(text,period,grant,revoke);card.append(section);menus.push(new SelectMenu(period));
  }return card;
 }
 form.onsubmit=e=>{e.preventDefault();if(search.disabled)return;search.disabled=true;search.textContent='Searching…';run(async()=>{result.replaceChildren();const q=await f.getDocs(f.query(f.collection(db,'users'),f.where('email','==',email.value.trim().toLowerCase()),f.limit(1)));if(q.empty){status.textContent='This user has not registered yet.';return;}const user=q.docs[0];profiles.set(user.id,user.data());const grant=await f.getDoc(f.doc(db,'access',user.id));result.append(row(user.id,{email:user.data().email,...grant.data()}));}).finally(()=>{search.disabled=false;search.textContent='Find'})};
 async function load(){const filters=[f.orderBy(f.documentId()),f.limit(25)];if(cursor)filters.push(f.startAfter(cursor));const page=await f.getDocs(f.query(f.collection(db,'access'),...filters));if(page.docs.length){try{const users=await f.getDocs(f.query(f.collection(db,'users'),f.where(f.documentId(),'in',page.docs.map(d=>d.id))));users.docs.forEach(d=>profiles.set(d.id,d.data()));}catch{} }for(const doc of page.docs){const data=doc.data();if((data.movieUntil?.toMillis?.()||0)>Date.now()||(data.tvUntil?.toMillis?.()||0)>Date.now())list.append(row(doc.id,data));}cursor=page.docs.at(-1);more.hidden=page.size<25;if(!list.children.length)list.append(el('p','No access has been granted yet.'));}
 more.onclick=()=>run(load);await run(load);
}
