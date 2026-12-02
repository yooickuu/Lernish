import { firebaseContext, account } from '../services/account.js';
import { PERIODS, extendAccess, remaining } from '../services/access.js';
import { SelectMenu } from './select-menu.js';
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};
export async function mountAdmin(host){
 const {sdk:f,db}=await firebaseContext();host.replaceChildren(el('h3','Доступ к просмотру'));
 const form=el('form',null,'admin-search'),email=el('input');email.type='email';email.placeholder='Email пользователя';email.required=true;email.setAttribute('aria-label','Email пользователя');const search=el('button','Найти','btn-surface');form.append(email,search);const status=el('p'),result=el('div'),list=el('div');status.setAttribute('role','status');host.append(form,status,result,el('h4','Выданные доступы'),list);
 let cursor;let menus=[];let serial=0;
 const tick=()=>host.querySelectorAll('[data-access-until]').forEach(n=>{const until=Number(n.dataset.accessUntil);n.textContent=`${n.dataset.label}: ${remaining(until)}${until>Date.now()?' · до '+new Date(until).toLocaleDateString('ru-RU'):''}`});
 const timer=setInterval(tick,60000);
 host.cleanup=()=>{clearInterval(timer);menus.forEach(m=>m.destroy());menus=[];};
 const more=el('button','Показать ещё','btn-surface');host.append(more);
 const run=async fn=>{status.textContent='Выполняем…';try{await fn();if(status.textContent==='Выполняем…')status.textContent='Готово'}catch{status.textContent='Не удалось сохранить изменения. Проверьте соединение и права.'}};
 function row(uid,data){
  menus=menus.filter(m=>{if(m.select.isConnected)return true;m.destroy();return false;});
  const card=el('article',null,'access-card');card.dataset.uid=uid;card.append(el('strong',data.email));
  for(const [type,label] of [['movie','Фильмы'],['tv','Сериалы']]){
   const section=el('div',null,'access-row'),until=data[type+'Until']?.toMillis?.()||0;
   const text=el('span',`${label}: ${remaining(until)}${until>Date.now()?' · до '+new Date(until).toLocaleDateString('ru-RU'):''}`);
   text.dataset.accessUntil=until;text.dataset.label=label;
   const period=el('select');period.id=`period-${++serial}-${type}`;period.setAttribute('aria-label',`Срок: ${label}`);for(const [v,t] of PERIODS)period.add(new Option(t,v));
   const grant=el('button',until>Date.now()?'Продлить':'Выдать','btn-surface'),revoke=el('button','Отключить','profile-link');revoke.disabled=until<=Date.now();
   const update=async disable=>{
    const controls=[...host.querySelectorAll('.access-card')].filter(c=>c.dataset.uid===uid).flatMap(c=>[...c.querySelectorAll('button,select')]);
    const previous=controls.map(c=>c.disabled);controls.forEach(c=>c.disabled=true);
    const oldLabel=grant.textContent;grant.textContent=disable?'Отключаем…':'Сохраняем…';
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
 form.onsubmit=e=>{e.preventDefault();if(search.disabled)return;search.disabled=true;search.textContent='Ищем…';run(async()=>{result.replaceChildren();const q=await f.getDocs(f.query(f.collection(db,'users'),f.where('email','==',email.value.trim().toLowerCase()),f.limit(1)));if(q.empty){status.textContent='Пользователь ещё не зарегистрирован.';return;}const user=q.docs[0],grant=await f.getDoc(f.doc(db,'access',user.id));result.append(row(user.id,{email:user.data().email,...grant.data()}));}).finally(()=>{search.disabled=false;search.textContent='Найти'})};
 async function load(){const filters=[f.orderBy(f.documentId()),f.limit(25)];if(cursor)filters.push(f.startAfter(cursor));const page=await f.getDocs(f.query(f.collection(db,'access'),...filters));for(const doc of page.docs)list.append(row(doc.id,doc.data()));cursor=page.docs.at(-1);more.hidden=page.size<25;if(!list.children.length)list.append(el('p','Пока доступ никому не выдан.'));}
 more.onclick=()=>run(load);await run(load);
}
