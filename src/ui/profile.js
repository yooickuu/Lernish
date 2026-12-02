import { account, initAccount, signIn, signOut, verifyEmail, refreshAccount, resetPassword, toggleFavorite, changeWord, accessUntil, updateAvatar, updateNickname } from '../services/account.js';
import { remaining } from '../services/access.js';
import { avatarImage, cropAvatar } from './avatar.js';
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};
const trash='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6m4-6v6"/></svg>';
export function initProfile(openMovie){
 const page=el('main',null,'profile-page hidden');page.id='profile-page';document.getElementById('app').append(page);
 const dialog=document.createElement('dialog');dialog.className='auth-dialog';dialog.setAttribute('aria-label','Вход и доступ к аккаунту');document.body.append(dialog);
 let tab='favorites',mode='login',busy=0,adminVersion=0,wordFilter='learning',practice=false;
 const dismissDialog=()=>{dialog.classList.add('is-closing');setTimeout(()=>{dialog.close();dialog.classList.remove('is-closing')},matchMedia('(prefers-reduced-motion: reduce)').matches?0:150)};
 dialog.addEventListener('cancel',e=>{e.preventDefault();dismissDialog()});
 const notice=el('p',null,'profile-message');notice.setAttribute('role','status');
 const button=(text,action,cls='btn-surface')=>{const b=el('button',text,cls);b.type='button';b.onclick=action;return b};
 const run=async(fn,success='')=>{busy++;notice.textContent='Сохраняем…';try{await fn();notice.textContent=success}catch(e){notice.textContent=({'auth/invalid-credential':'Неверный email или пароль.','auth/email-already-in-use':'Этот email уже зарегистрирован.','auth/weak-password':'Пароль должен содержать минимум 6 символов.','auth/too-many-requests':'Слишком много попыток. Попробуйте позже.'})[e.code]||e.message||'Не удалось выполнить действие.'}finally{busy--}};
 function cleanup(){++adminVersion;page.querySelector('.admin-host')?.cleanup?.()}
 function route(){const active=location.hash==='#profile';page.classList.toggle('hidden',!active);document.body.classList.toggle('profile-active',active);if(active){if(!account.user){auth();return}render()}else cleanup()}
 function show(){if(!account.user){auth();return}tab='favorites';location.hash='profile';route();window.scrollTo(0,0)}
 function auth(nextMode='login'){
  mode=nextMode;dialog.replaceChildren();dialog.append(button('Закрыть',dismissDialog,'auth-close profile-link'));
  const tabs=el('nav',null,'auth-tabs');for(const [key,label] of [['login','Войти'],['register','Зарегистрироваться']]){const b=button(label,()=>auth(key));b.classList.toggle('active',mode===key);b.setAttribute('aria-pressed',String(mode===key));tabs.append(b)}dialog.append(tabs);
  const form=el('form',null,'auth-form');const input=(type,label,auto)=>{const wrap=el('label',label),n=el('input');n.type=type;n.required=true;n.autocomplete=auto;wrap.append(n);form.append(wrap);return n};
  let nickname,confirm;if(mode==='register'){nickname=input('text','Никнейм','nickname');nickname.minLength=2;nickname.maxLength=40;nickname.pattern='.*\\S.*'}
  const email=input('email','Email','email'),password=input('password','Пароль',mode==='register'?'new-password':'current-password');password.minLength=6;
  if(mode==='register')confirm=input('password','Повторите пароль','new-password');
  const submit=el('button',mode==='register'?'Создать аккаунт':'Войти','btn-watch');submit.type='submit';form.append(submit);
  form.onsubmit=e=>{e.preventDefault();if(busy)return;if(confirm&&confirm.value!==password.value){notice.textContent='Пароли не совпадают.';return}submit.disabled=true;run(async()=>{await signIn(email.value,password.value,mode==='register',nickname?.value||'');await initAccount();dialog.close();show()},mode==='register'?'Подтвердите email по ссылке в письме.':'').finally(()=>submit.disabled=false)};
  const reset=button('Забыли пароль?',()=>{if(email.reportValidity())run(()=>resetPassword(email.value),'Письмо для восстановления отправлено.')},'profile-link');form.append(reset);dialog.append(form,notice);notice.textContent='';if(!dialog.open)dialog.showModal();
 }
 function settings(){
  mode='settings';dialog.replaceChildren();dialog.setAttribute('aria-label','Настройки профиля');
  dialog.append(button('Закрыть',dismissDialog,'auth-close profile-link'),el('h2','Настройки профиля'));
  const feedback=el('p',null,'profile-message');feedback.setAttribute('role','status');
  const perform=async(action,success)=>{feedback.textContent='Сохраняем…';try{await action();feedback.textContent=success}catch(e){feedback.textContent=e.message||'Не удалось сохранить'}};
  const preview=el('div',null,'settings-avatar');preview.append(avatarImage(account.avatar));
  const upload=el('input');upload.type='file';upload.accept='image/jpeg,image/png,image/webp,image/gif';upload.hidden=true;
  const remove=button('Удалить аватар',()=>perform(async()=>{await updateAvatar('');preview.replaceChildren(avatarImage(''));remove.disabled=true},'Аватар удалён'),'profile-link danger');remove.disabled=!account.avatar;
  upload.onchange=()=>perform(async()=>{const file=upload.files[0];if(!file)return;const data=await cropAvatar(file);upload.value='';if(!data)return;await updateAvatar(data);preview.replaceChildren(avatarImage(data));remove.disabled=false},'');
  const avatarActions=el('div',null,'settings-avatar-actions');avatarActions.append(button('Изменить фото',()=>upload.click()),remove,upload);
  const form=el('form',null,'auth-form'),label=el('label','Никнейм'),name=el('input');name.value=account.user.displayName||'';name.required=true;name.minLength=2;name.maxLength=40;name.autocomplete='nickname';label.append(name);const submit=el('button','Сохранить никнейм','btn-watch');submit.type='submit';form.append(label,submit);
  form.onsubmit=e=>{e.preventDefault();submit.disabled=true;perform(()=>updateNickname(name.value),'Никнейм сохранён').finally(()=>submit.disabled=false)};
  dialog.append(preview,avatarActions,form,feedback);if(!dialog.open)dialog.showModal();
 }
 function render(){
  if(page.classList.contains('hidden')||!account.user)return;cleanup();page.replaceChildren();
  const hero=el('header',null,'profile-hero'),identity=el('div',null,'profile-identity'),avatar=el('div',null,'profile-avatar');avatar.append(avatarImage(account.avatar));
  const details=el('div',null,'profile-details'),top=el('div',null,'profile-name-row');top.append(el('h1',account.user.displayName||account.user.email.split('@')[0]));top.append(button('Настройки',settings,'btn-surface profile-settings-button'));details.append(top,el('p',account.user.email,'profile-note'));
  const avatarColumn=el('div',null,'avatar-column');avatarColumn.append(avatar,button('Выйти',()=>run(async()=>{await signOut();location.hash='home';route()}),'profile-link profile-logout'));
  const access=el('div',null,'profile-access-summary');access.append(el('span',`Фильмы: ${account.admin?'Администратор':remaining(accessUntil('movie'))}`),el('span',`Сериалы: ${account.admin?'Администратор':remaining(accessUntil('tv'))}`));details.append(access);
  identity.append(avatarColumn,details);hero.append(identity);page.append(hero,notice);
  if(!account.user.emailVerified){const verify=el('div',null,'verify-banner');verify.append(el('span','Подтвердите email, чтобы смотреть видео.'),button('Отправить письмо',()=>run(verifyEmail,'Письмо отправлено.')),button('Я подтвердил',()=>run(refreshAccount)));page.append(verify)}
  if(account.error)page.append(el('p',account.error,'profile-message'));
  const layout=el('div',null,'profile-layout'),nav=el('nav',null,'profile-nav'),content=el('section',null,'profile-content');nav.setAttribute('aria-label','Разделы профиля');
  for(const [key,label] of [['favorites','Избранное'],['words','Слова'],...(account.admin?[['admin','Админ панель']]:[])]){const b=button(label,()=>{tab=key;render()});b.classList.toggle('active',tab===key);b.setAttribute('aria-current',tab===key?'page':'false');nav.append(b)}
  layout.append(nav,content);page.append(layout);
  if(tab!=='admin'&&!account.libraryReady){content.append(el('p','Загрузка личных списков…','profile-note'));return;}
  if(tab==='admin'&&account.admin){const host=el('div',null,'admin-host');content.append(host);const version=adminVersion;import('./admin.js').then(async({mountAdmin})=>{if(version===adminVersion&&host.isConnected)await mountAdmin(host)}).catch(()=>{host.textContent='Не удалось загрузить админ панель.'});return}
  if(tab==='words'){renderWords(content);return}
  content.append(el('h2','Избранное'));const grid=el('div',null,'favorites-grid');
  for(const movie of account.favorites){const card=el('article',null,'favorite-card'),watch=button('',()=>openMovie(movie),'favorite-open'),img=el('img');img.src=movie.poster;img.alt='';img.loading='lazy';watch.append(img,el('span',movie.titleEn));const remove=button('',()=>run(()=>toggleFavorite(movie)),'favorite-trash');remove.innerHTML=trash;remove.setAttribute('aria-label',`Удалить ${movie.titleEn} из избранного`);card.append(watch,remove);grid.append(card)}content.append(grid);if(!account.favorites.length)content.append(el('p','Сохраните фильм или сериал — он появится здесь.','profile-note'));
 }
 function renderWords(content){
  content.append(el('h2','Мои слова'));const controls=el('div',null,'word-tools');for(const [v,t] of [['learning','Учу'],['learned','Выучено'],['all','Все']]){const b=button(t,()=>{wordFilter=v;render()});b.classList.toggle('active',wordFilter===v);controls.append(b)}controls.append(button(practice?'Показать переводы':'Проверить себя',()=>{practice=!practice;render()}));content.append(controls);
  const words=account.words.filter(w=>wordFilter==='all'||w.learned===(wordFilter==='learned'));content.append(el('p',`${words.length} слов · ${practice?'Вспомните значение, затем откройте перевод.':'Английское слово слева, перевод справа.'}`,'profile-note'));
  const wordList=el('div',null,'study-list');content.append(wordList);
  for(const word of words){const row=el('article',null,'study-word'),pair=el('div',null,'study-pair');pair.append(el('strong',word.word));const translation=button(practice?'Показать перевод':word.translation||'Перевод недоступен',()=>{translation.textContent=word.translation||'Перевод недоступен'},'word-translation');pair.append(translation);row.append(pair);if(word.sentence)row.append(el('p',word.sentence,'word-example'));const actions=el('div',null,'word-actions');const learned=button(word.learned?'Повторить':'Выучено',()=>run(()=>changeWord(word.key)));const remove=button('',()=>run(()=>changeWord(word.key,true)),'word-trash profile-link danger');remove.innerHTML=trash;remove.setAttribute('aria-label',`Удалить слово ${word.word}`);actions.append(learned,remove);row.append(actions);wordList.append(row)}
  if(!words.length)content.append(el('p','Сохраняйте слова из субтитров или выберите другую вкладку.','profile-note'));
 }
 const sync=()=>{const b=document.getElementById('profile-btn');b.replaceChildren(avatarImage(account.avatar));if(account.user&&dialog.open&&['login','register'].includes(mode)&&!busy){dialog.close();show()}if(!account.user&&location.hash==='#profile'){location.hash='home';route()}render()};
 window.addEventListener('lernish-account',sync);window.addEventListener('hashchange',route);
 window.addEventListener('lernish-auth-required',()=>auth());
 window.addEventListener('lernish-access-required',()=>{if(!account.user){auth();return}mode='access';dialog.replaceChildren(button('Закрыть',dismissDialog,'auth-close profile-link'),el('h2','Доступ к просмотру закрыт'),el('p','Свяжитесь с администратором, чтобы получить доступ к фильмам или сериалам.'));const contact=el('a','Написать в WhatsApp','btn-watch');contact.href='https://wa.me/77064248246';contact.target='_blank';contact.rel='noopener noreferrer';dialog.append(contact,button('Мой профиль',()=>{dialog.close();show()}));if(!dialog.open)dialog.showModal()});
 document.getElementById('profile-btn').onclick=show;window.addEventListener('lernish-open-profile',show);initAccount().then(()=>{sync();route()});return {show};
}
