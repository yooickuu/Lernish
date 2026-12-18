import { account, canWatch, initAccount, signIn, signOut, verifyEmail, refreshAccount, resetPassword, toggleFavorite, changeWord, accessUntil, updateAvatar, updateNickname } from '../services/account.js';
import { remaining } from '../services/access.js';
import { avatarImage, cropAvatar } from './avatar.js';
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};
const trash='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6m4-6v6"/></svg>';
export function initProfile(openMovie){
 const page=el('main',null,'profile-page hidden');page.id='profile-page';document.getElementById('app').append(page);
 const dialog=document.createElement('dialog');dialog.className='auth-dialog';dialog.setAttribute('aria-label','Sign in to your account');document.body.append(dialog);
 let tab='favorites',mode='login',busy=0,adminVersion=0,wordFilter='learning',practice=false;
 const dismissDialog=()=>{dialog.classList.add('is-closing');setTimeout(()=>{dialog.close();dialog.classList.remove('is-closing')},matchMedia('(prefers-reduced-motion: reduce)').matches?0:150)};
 dialog.addEventListener('cancel',e=>{e.preventDefault();dismissDialog()});
 const notice=el('p',null,'profile-message');notice.setAttribute('role','status');
 const button=(text,action,cls='btn-surface')=>{const b=el('button',text,cls);b.type='button';b.onclick=action;return b};
 let accessType=null;
 function renderAccess(){
  if(mode!=='access'||!dialog.open)return;
  const allowed=accessType?canWatch(accessType):canWatch('movie')&&canWatch('tv');
  if(allowed){dialog.close();return;}
  if(!account.user)auth('register');
 }
 const run=async(fn,success='')=>{busy++;notice.textContent='';try{await fn();notice.textContent=success}catch(e){notice.textContent=({'auth/invalid-credential':'Incorrect email or password.','auth/email-already-in-use':'This email is already registered.','auth/weak-password':'Your password must contain at least 6 characters.','auth/too-many-requests':'Too many attempts. Please try again later.'})[e.code]||e.message||'Unable to complete the action.'}finally{busy--}};
 let rendered=[],lastAvatar;
 const preview=()=>!account.ready&&!account.user?account.preview:null;
 function cleanup(){++adminVersion;page.querySelector('.admin-host')?.cleanup?.()}
 function route(){
  const active=location.hash==='#profile';
  page.classList.toggle('hidden',!active);
  document.body.classList.toggle('profile-active',active);
  if(!active){cleanup();rendered=[];return;}
  if(!account.user&&!preview()){auth();return;}
  render();
 }
 function show(){
  if(!account.user&&!preview()){auth();return;}
  tab='favorites';location.hash='profile';route();window.scrollTo(0,0);
 }
 function auth(nextMode='login'){
  mode=nextMode;dialog.replaceChildren();dialog.append(button('Close',dismissDialog,'auth-close profile-link'));
  const tabs=el('nav',null,'auth-tabs');for(const [key,label] of [['login','Sign in'],['register','Sign Up']]){const b=button(label,()=>auth(key));b.classList.toggle('active',mode===key);b.setAttribute('aria-pressed',String(mode===key));tabs.append(b)}dialog.append(tabs);
  const form=el('form',null,'auth-form');const input=(type,label,auto)=>{const wrap=el('label',label),n=el('input');n.type=type;n.required=true;n.autocomplete=auto;wrap.append(n);form.append(wrap);return n};
  let nickname,confirm;if(mode==='register'){nickname=input('text','Nickname','nickname');nickname.minLength=2;nickname.maxLength=40;nickname.pattern='.*\\S.*'}
  const email=input('email','Email','email'),password=input('password','Password',mode==='register'?'new-password':'current-password');password.minLength=6;
  if(mode==='register')confirm=input('password','Confirm password','new-password');
  const submit=el('button',mode==='register'?'Create account':'Sign in','btn-watch');submit.type='submit';form.append(submit);
  form.onsubmit=async event=>{
   event.preventDefault();
   if(submit.disabled)return;
   if(confirm&&confirm.value!==password.value){notice.textContent='Passwords do not match.';return;}
   submit.disabled=true;
   const register=mode==='register';
   let timer;
   try{
    await run(async()=>{
     await Promise.race([
      signIn(email.value,password.value,register,nickname?.value||''),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Sign-in timed out. Check your connection and try again.')),20000);})
     ]);
     if(dialog.open&&form.isConnected){dialog.close();show();}
    },register?'Check your inbox for the verification link.':'');
   }finally{clearTimeout(timer);submit.disabled=false;}
  };
  const reset=button('Forgot password?',()=>{if(email.reportValidity())run(()=>resetPassword(email.value),'Password reset email sent.')},'profile-link');form.append(reset);dialog.append(form,notice);notice.textContent='';if(!dialog.open)dialog.showModal();
 }
 function settings(){
  mode='settings';dialog.replaceChildren();dialog.setAttribute('aria-label','Profile settings');
  dialog.append(button('Close',dismissDialog,'auth-close profile-link'),el('h2','Profile settings'));
  const feedback=el('p',null,'profile-message');feedback.setAttribute('role','status');
  const perform=async(action,success)=>{feedback.textContent='Saving…';try{await action();feedback.textContent=success}catch(e){feedback.textContent=e.message||'Unable to save'}};
  const preview=el('div',null,'settings-avatar');preview.append(avatarImage(account.avatar));
  const upload=el('input');upload.type='file';upload.accept='image/jpeg,image/png,image/webp,image/gif';upload.hidden=true;
  const remove=button('Remove avatar',()=>perform(async()=>{await updateAvatar('');preview.replaceChildren(avatarImage(''));remove.disabled=true},'Avatar removed'),'profile-link danger');remove.disabled=!account.avatar;
  upload.onchange=()=>perform(async()=>{const file=upload.files[0];if(!file)return;const data=await cropAvatar(file);upload.value='';if(!data)return;await updateAvatar(data);preview.replaceChildren(avatarImage(data));remove.disabled=false},'');
  const avatarActions=el('div',null,'settings-avatar-actions');avatarActions.append(button('Change photo',()=>upload.click()),remove,upload);
  const form=el('form',null,'auth-form'),label=el('label','Nickname'),name=el('input');name.value=account.user.displayName||'';name.required=true;name.minLength=2;name.maxLength=40;name.autocomplete='nickname';label.append(name);const submit=el('button','Save nickname','btn-watch');submit.type='submit';form.append(label,submit);
  form.onsubmit=e=>{e.preventDefault();submit.disabled=true;perform(()=>updateNickname(name.value),'Nickname saved').finally(()=>submit.disabled=false)};
  dialog.append(preview,avatarActions,form,feedback);if(!dialog.open)dialog.showModal();
 }
 function render(){
  if(page.classList.contains('hidden'))return;
  const user=account.user||preview();
  if(!user)return;
  if(tab==='admin'&&!account.admin)tab='favorites';
  const photo=account.avatar||preview()?.avatar||'';
  const label=type=>account.admin?'Administrator':remaining(preview()?.access?.[type+'Until']||accessUntil(type));
  const movies=label('movie'),series=label('tv');
  const available=account.libraryReady||account.libraryCached;
  const next=[user.uid,user.displayName,user.email,user.emailVerified,Boolean(account.user),photo,
   account.admin,movies,series,account.error,available,tab,wordFilter,practice,account[tab]];
  if(next.every((value,i)=>value===rendered[i]))return;
  rendered=next;
  cleanup();page.replaceChildren();
  const hero=el('header',null,'profile-hero'),identity=el('div',null,'profile-identity'),avatar=el('div',null,'profile-avatar');avatar.append(avatarImage(photo));
  const details=el('div',null,'profile-details'),top=el('div',null,'profile-name-row');top.append(el('h1',user.displayName||user.email?.split('@')[0]||'Profile'));top.append(button('Settings',settings,'btn-surface profile-settings-button'));details.append(top,el('p',user.email,'profile-note'));
  const avatarColumn=el('div',null,'avatar-column');avatarColumn.append(avatar,button('Sign out',()=>run(async()=>{await signOut();location.hash='home';route()}),'profile-link profile-logout'));
  const access=el('div',null,'profile-access-summary');access.append(el('span',`Movies: ${movies}`),el('span',`Series: ${series}`));details.append(access);
  identity.append(avatarColumn,details);hero.append(identity);page.append(hero,notice);
  // During Auth restoration only render the existing identity preview, never private lists or admin actions.
  if(!account.user){
   top.querySelector('button')?.remove();
   avatarColumn.querySelector('button')?.remove();
   return;
  }
  if(!account.user.emailVerified){const verify=el('div',null,'verify-banner');verify.append(el('span','Verify your email to watch videos.'),button('Send email',()=>run(verifyEmail,'Email sent.')),button('I have verified',()=>run(refreshAccount)));page.append(verify)}
  if(account.error)page.append(el('p',account.error,'profile-message'));
  const layout=el('div',null,'profile-layout'),nav=el('nav',null,'profile-nav'),content=el('section',null,'profile-content');nav.setAttribute('aria-label','Profile sections');
  for(const [key,label] of [['favorites','Favourites'],['words','Words'],...(account.admin?[['admin','Admin panel']]:[])]){const b=button(label,()=>{tab=key;render()});b.classList.toggle('active',tab===key);b.setAttribute('aria-current',tab===key?'page':'false');nav.append(b)}
  layout.append(nav,content);page.append(layout);
  if(tab!=='admin'&&!available)return;
  if(tab==='admin'&&account.admin){const host=el('div',null,'admin-host');content.append(host);const version=adminVersion;import('./admin.js').then(async({mountAdmin})=>{if(version===adminVersion&&host.isConnected)await mountAdmin(host)}).catch(()=>{host.textContent='Unable to load the admin panel.'});return}
  if(tab==='words'){renderWords(content);return}
  content.append(el('h2','Favourites'));const grid=el('div',null,'favorites-grid');
  for(const movie of account.favorites){const card=el('article',null,'favorite-card'),watch=button('',()=>openMovie(movie),'favorite-open'),img=el('img');img.src=movie.poster;img.alt='';img.loading='lazy';watch.append(img,el('span',movie.titleEn));const remove=button('',()=>run(()=>toggleFavorite(movie)),'favorite-trash');remove.innerHTML=trash;remove.setAttribute('aria-label',`Remove ${movie.titleEn} from favourites`);card.append(watch,remove);grid.append(card)}content.append(grid);if(!account.favorites.length)content.append(el('p','Save a movie or series to see it here.','profile-note'));
 }
 function renderWords(content){
  content.append(el('h2','My words'));const controls=el('div',null,'word-tools');for(const [v,t] of [['learning','Learning'],['learned','Learned'],['all','All']]){const b=button(t,()=>{wordFilter=v;render()});b.classList.toggle('active',wordFilter===v);controls.append(b)}controls.append(button(practice?'Show translations':'Test yourself',()=>{practice=!practice;render()}));content.append(controls);
  const words=account.words.filter(w=>wordFilter==='all'||w.learned===(wordFilter==='learned'));content.append(el('p',`${words.length} words · ${practice?'Recall the meaning, then reveal the translation.':'English on the left, translation on the right.'}`,'profile-note'));
  const wordList=el('div',null,'study-list');content.append(wordList);
  for(const word of words){const row=el('article',null,'study-word'),pair=el('div',null,'study-pair');pair.append(el('strong',word.word));const translation=button(practice?'Show translation':word.translation||'Translation unavailable',()=>{translation.textContent=word.translation||'Translation unavailable'},'word-translation');pair.append(translation);row.append(pair);if(word.sentence)row.append(el('p',word.sentence,'word-example'));const actions=el('div',null,'word-actions');const learned=button(word.learned?'Review':'Learned',()=>run(()=>changeWord(word.key)));const remove=button('',()=>run(()=>changeWord(word.key,true)),'word-trash profile-link danger');remove.innerHTML=trash;remove.setAttribute('aria-label',`Remove word ${word.word}`);actions.append(learned,remove);row.append(actions);wordList.append(row)}
  if(!words.length)content.append(el('p','Save words from subtitles or select another tab.','profile-note'));
 }
 const sync=()=>{
  if(mode==='access'&&dialog.open)renderAccess();
  const button=document.getElementById('profile-btn');
  const photo=account.avatar||preview()?.avatar||'';
  if(lastAvatar!==photo){button.replaceChildren(avatarImage(photo));lastAvatar=photo;}
  const title=account.user?.displayName||preview()?.displayName||'Profile';
  if(button.title!==title)button.title=title;
  if(account.user&&dialog.open&&['login','register'].includes(mode)&&!busy){dialog.close();show();}
  if(!account.user&&!preview()&&location.hash==='#profile'){
   location.hash='home';route();page.replaceChildren();return;
  }
  render();
 };
 window.addEventListener('lernish-account',sync);window.addEventListener('hashchange',route);
 window.addEventListener('lernish-auth-required',()=>auth('register'));
 window.addEventListener('lernish-access-required',event=>{if(!account.user){auth('register');return;}mode='access';accessType=['movie','tv'].includes(event.detail?.type)?event.detail.type:null;dialog.replaceChildren(button('Close',dismissDialog,'auth-close profile-link'),el('h2','Viewing access required'),el('p','Contact the administrator to request access to movies or series.'));const contact=el('a','Contact on WhatsApp','btn-watch');contact.href='https://wa.me/77029611669';contact.target='_blank';contact.rel='noopener noreferrer';dialog.append(contact,button('My profile',()=>{dialog.close();show()}));if(!dialog.open)dialog.showModal();refreshAccount().catch(()=>{});});
 document.getElementById('profile-btn').onclick=show;
 window.addEventListener('lernish-open-profile',show);
 if(preview()){sync();if(location.hash==='#profile')route();}
 requestAnimationFrame(()=>initAccount().then(()=>{sync();route()}));
 return {show};
}
