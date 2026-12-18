import { FIREBASE_CONFIG, REQUIRE_ACCESS } from '../firebase-config.js';
export const account={user:null,admin:false,access:{},favorites:[],words:[],history:[],avatar:'',libraryCached:false,error:'',ready:false,libraryReady:false,verified:false,preview:null};
let sdk,auth,db,ready,unsubscribe,revision=0,refreshJob,lastRefresh=0,restartSubscriptions;
let accessRetryTimer,accessRetryDelay=5000;
function retryAccess(){
 if(accessRetryTimer||!auth?.currentUser)return;
 accessRetryTimer=setTimeout(()=>{accessRetryTimer=null;refreshAccount().catch(()=>{});},accessRetryDelay);
 accessRetryTimer.unref?.();accessRetryDelay=Math.min(accessRetryDelay*2,60000);
}
// Cached data is presentation only. Permissions always come from Firebase.
const profiles=new Map(), histories=new Map();
const SESSION_CACHE='lernish:session-preview:v1';
const profileKey=uid=>'lernish:profile:v2:'+uid;
const historyKey=uid=>'lernish:history:v1:'+uid;
const readLocal=key=>{try{return JSON.parse(localStorage.getItem(key));}catch{return null;}};
const writeLocal=(key,value)=>{try{localStorage.setItem(key,JSON.stringify(value));}catch{/* Storage may be disabled. */}};
function cachedProfile(uid){
 if(!uid)return null;
 const value=profiles.get(uid)||readLocal(profileKey(uid));
 if(value?.uid!==uid||!(value.until>Date.now()))return null;
 profiles.set(uid,value);
 return value;
}
let session=readLocal(SESSION_CACHE);
if(session?.uid&&session.until>Date.now()){
 const cached=cachedProfile(session.uid);
 account.preview=cached||(session.email?session:null);
}
function savePreview(){
 const user=account.user;
 if(!user){
  if(account.ready){
   account.preview=null;session=null;
   try{localStorage.removeItem(SESSION_CACHE);}catch{}
  }
  return;
 }
 const uid=user.uid,previous=profiles.get(uid);
 if(!account.verified&&!account.libraryReady)return;
 const access=account.verified?{movieUntil:accessUntil('movie'),tvUntil:accessUntil('tv')}:(!account.ready?account.preview?.access:null);
 const snapshot={uid,email:user.email,displayName:user.displayName,avatar:account.avatar,access,
  favorites:account.favorites,words:account.words,hasLibrary:account.libraryReady||account.libraryCached,
  until:Date.now()+86400000};
 account.preview=snapshot;
 if(previous&&session?.uid===uid&&previous.until>Date.now()+43200000&&previous.email===snapshot.email&&
    previous.displayName===snapshot.displayName&&previous.avatar===snapshot.avatar&&
    previous.hasLibrary===snapshot.hasLibrary&&previous.words===snapshot.words&&previous.favorites===snapshot.favorites&&
    previous.access?.movieUntil===access?.movieUntil&&previous.access?.tvUntil===access?.tvUntil)return;
 profiles.set(uid,snapshot);
 session={uid,until:snapshot.until};
 writeLocal(SESSION_CACHE,session);
 writeLocal(profileKey(uid),snapshot);
}
function restoreProfile(user){
 const uid=user?.uid;
 const cached=cachedProfile(uid);
 const preview=cached||(uid&&account.preview?.uid===uid?account.preview:null);
 account.preview=preview;
 account.avatar=preview?.avatar||'';
 account.libraryCached=Boolean(cached?.hasLibrary&&Array.isArray(cached.favorites)&&Array.isArray(cached.words));
 account.favorites=account.libraryCached?cached.favorites:[];
 account.words=account.libraryCached?cached.words:[];
 const history=uid&&(histories.get(uid)||readLocal(historyKey(uid)));
 account.history=Array.isArray(history)?history.filter(row=>row?.key).slice(0,50):[];
 if(uid)histories.set(uid,account.history);
}
export function recordViewing(movie){
 const uid=account.user?.uid;
 if(!uid||!movie||!canWatch(movie.type))return;
 const {type='movie',tmdbId,season=0,episode=0}=movie;
 const key=[type,tmdbId,season,episode].join(':');
 if(account.history[0]?.key===key&&Date.now()-account.history[0].at<60000)return;
 const entry={key,type,tmdbId,season,episode,at:Date.now()};
 account.history=[entry,...account.history.filter(row=>row.key!==key)].slice(0,50);
 histories.set(uid,account.history);
 writeLocal(historyKey(uid),account.history);
}
const emit=()=>{savePreview();globalThis.dispatchEvent?.(new Event('lernish-account'));};
function guestRead(){try{const v=JSON.parse(localStorage.getItem('lernish:guest-library')||'{}');account.favorites=v.favorites||[];account.words=v.words||[];}catch{account.favorites=[];account.words=[];}}
function guestWrite(){localStorage.setItem('lernish:guest-library',JSON.stringify({favorites:account.favorites,words:account.words}));}
export function initAccount() {
 if(ready)return ready;
 guestRead();
 ready=(async()=>{
  const base='https://www.gstatic.com/firebasejs/12.6.0/';
  const [app,a,f]=await Promise.all([import(base+'firebase-app.js'),import(base+'firebase-auth.js'),import(base+'firebase-firestore.js')]);
  sdk={...a,...f};const instance=app.initializeApp(FIREBASE_CONFIG);auth=a.getAuth(instance);db=f.getFirestore(instance);
  await new Promise((resolve,reject)=>a.onAuthStateChanged(auth,async user=>{
   const version=++revision;
   unsubscribe?.();
   unsubscribe=null;
   restartSubscriptions=null;
   clearTimeout(accessRetryTimer);accessRetryTimer=null;accessRetryDelay=5000;
   Object.assign(account,{user,admin:false,access:{},error:'',ready:false,verified:false,libraryReady:!user});
   restoreProfile(user);
   if(user){
    emit();
    // This metadata write is not a prerequisite for reading the account or playing media.
    syncUserIdentity(user).catch(()=>{if(version===revision){account.error='Unable to sync your profile';emit()}});
    // Start both groups in the same turn. Slow library reads never gate access.
    const initial={words:account.words,favorites:account.favorites,avatar:account.avatar};
    const library=Promise.all([
     f.getDocs(f.collection(db,'users',user.uid,'favorites')),
     f.getDocs(f.collection(db,'users',user.uid,'words')),
     f.getDoc(f.doc(db,'users',user.uid,'profile','main'))
    ]);
    library.then(([favorites,words,profile])=>{
     if(version!==revision)return;
     for(const [name,documents] of [['favorites',favorites],['words',words]]){
      const rows=documents.docs.map(d=>d.data());
      if(account[name]===initial[name]&&JSON.stringify(rows)!==JSON.stringify(initial[name]))account[name]=rows;
     }
     if(account.avatar===initial.avatar)account.avatar=profile.data()?.avatar||'';
     account.libraryReady=true;
     emit();
    }).catch(()=>{if(version===revision){account.libraryReady=true;account.error='Unable to load your library';emit()}});
    try{
     const [role,access]=await Promise.all([
      f.getDocFromServer(f.doc(db,'admins',user.email.toLowerCase())),
      f.getDocFromServer(f.doc(db,'access',user.uid))
     ]);
     if(version!==revision)return;
     account.admin=user.emailVerified&&role.exists()&&role.data().enabled===true;account.access=access.data()||{};account.verified=true;
    }catch{if(version!==revision)return;account.error='Unable to verify access. Try again.';}
     // Subscribe even if the initial read failed; both server snapshots must arrive
     // before permissions can recover. Cached snapshots never grant access.
     restartSubscriptions=()=>{
     unsubscribe?.();
     let accessConfirmed=account.verified,roleConfirmed=account.verified;
     const deny=()=>{if(version!==revision)return;accessConfirmed=false;roleConfirmed=false;account.access={};account.admin=false;account.verified=false;account.error='Unable to verify access';emit();retryAccess();};
     const accessListener=f.onSnapshot(f.doc(db,'access',user.uid),{includeMetadataChanges:true},snapshot=>{
      if(version!==revision||snapshot.metadata.fromCache)return;
      const next=snapshot.data()||{};
      accessConfirmed=true;
      account.access=next;account.verified=accessConfirmed&&roleConfirmed;
      if(account.verified&&account.error.startsWith('Unable to verify access'))account.error='';
      emit();
     },deny);
     const roleListener=f.onSnapshot(f.doc(db,'admins',user.email.toLowerCase()),{includeMetadataChanges:true},snapshot=>{
      if(version!==revision||snapshot.metadata.fromCache)return;
      const next=user.emailVerified&&snapshot.exists()&&snapshot.data().enabled===true;
      roleConfirmed=true;
      account.admin=next;account.verified=accessConfirmed&&roleConfirmed;
      if(account.verified&&account.error.startsWith('Unable to verify access'))account.error='';
      emit();
     },deny);
     unsubscribe=()=>{accessListener();roleListener();};
     };
     restartSubscriptions();
   }else guestRead();
   if(version!==revision)return;account.ready=true;emit();resolve();
  },reject));
 })().catch(()=>{account.error='Sign-in is temporarily unavailable';account.verified=false;account.user=null;account.admin=false;account.access={};account.ready=true;emit()});
 return ready;
}
async function syncUserIdentity(user){
 const ref=sdk.doc(db,'users',user.uid),base={email:user.email.toLowerCase(),updatedAt:sdk.serverTimestamp()};
 try{await sdk.setDoc(ref,{...base,displayName:(user.displayName||'').slice(0,40)},{merge:true});}
 catch(e){if(e.code!=='permission-denied')throw e;await sdk.setDoc(ref,base,{merge:true});}
}
export async function signIn(email,password,register=false,nickname=''){
 await initAccount();
 if(!sdk||!auth)throw Error('Sign-in unavailable');
 const authenticate=register?sdk.createUserWithEmailAndPassword:sdk.signInWithEmailAndPassword;
 const result=await authenticate(auth,email.trim(),password);
 if(register){
  const user=result.user;
  const report=message=>{
   if(auth.currentUser?.uid===user.uid){account.error=message;emit();}
  };
  // Creating the account is complete. Offline Firestore writes must not hold the form open.
  sdk.updateProfile(user,{displayName:nickname.trim().slice(0,40)}).then(()=>{
   if(auth.currentUser?.uid!==user.uid)return;
   emit();
   return syncUserIdentity(user);
  }).catch(()=>report('Account created. Please update your nickname in Settings.'));
  sdk.sendEmailVerification(user).catch(()=>report('Account created. Use Send email to retry verification.'));
 }
 return result;
}
export async function signOut(){await initAccount();return sdk.signOut(auth);}
export async function verifyEmail(){await initAccount();await sdk.sendEmailVerification(auth.currentUser);}
export async function refreshAccount(){
 const user=auth?.currentUser,version=revision;
 if(!user)return;
 if(refreshJob?.user===user)return refreshJob.promise;
 const current=()=>version===revision&&auth.currentUser===user;
 const promise=(async()=>{
  try{
   await user.reload();await user.getIdToken(true);
   const [role,access]=await Promise.all([sdk.getDocFromServer(sdk.doc(db,'admins',user.email.toLowerCase())),sdk.getDocFromServer(sdk.doc(db,'access',user.uid))]);
   if(!current())return;
   account.user=user;account.admin=user.emailVerified&&role.exists()&&role.data().enabled===true;
   account.access=access.data()||{};account.verified=true;
   clearTimeout(accessRetryTimer);accessRetryTimer=null;accessRetryDelay=5000;
   restartSubscriptions?.();
   if(account.error.startsWith('Unable to verify access'))account.error='';
   lastRefresh=Date.now();
  }catch(e){if(current()){account.verified=false;account.admin=false;account.access={};account.error='Unable to verify access. Try again.';retryAccess();}throw e;}
  finally{if(current())emit();}
 })();
 const job={user,promise};refreshJob=job;
 try{return await promise;}finally{if(refreshJob===job)refreshJob=null;}
}
// Returning from email verification or a suspended tab must refresh Auth as well
// as Firestore. No local preview is ever accepted as permission.
const refreshOnReturn=()=>{if(auth?.currentUser&&Date.now()-lastRefresh>15000){lastRefresh=Date.now();refreshAccount().catch(()=>{});}};
globalThis.addEventListener?.('focus',refreshOnReturn);
globalThis.addEventListener?.('online',refreshOnReturn);

export async function resetPassword(email){await initAccount();return sdk.sendPasswordResetEmail(auth,email.trim());}
export async function authHeaders(){await initAccount();try{return account.user?{Authorization:`Bearer ${await account.user.getIdToken()}`}:{ };}catch(e){account.verified=false;account.admin=false;account.access={};emit();throw e;}}
export function accessUntil(type){const field=type==='tv'?'tvUntil':'movieUntil';return account.access[field]?.toMillis?.()||(!account.ready&&account.preview?.uid===account.user?.uid?Number(account.preview?.access?.[field])||0:0);}
export function canWatch(type){return !REQUIRE_ACCESS || Boolean(account.verified&&account.user?.emailVerified&&(account.admin||(account.access[type==='tv'?'tvUntil':'movieUntil']?.toMillis?.()||0)>Date.now()));}
export const favoriteKey=m=>`${m.type||'movie'}-${m.tmdbId}`;
// Update the UI immediately; serialize each item's writes and roll back failed saves.
const mutations=new Map();
function putLocal(collection,key,item){account[collection]=item?[item,...account[collection].filter(x=>x.key!==key)]:account[collection].filter(x=>x.key!==key)}
function mutateLibrary(collection,key,item){
 const user=account.user,id=`${user?.uid||'guest'}:${collection}:${key}`;
 let state=mutations.get(id);if(!state){state={committed:account[collection].find(x=>x.key===key),version:0,queue:Promise.resolve()};mutations.set(id,state)}
 const version=++state.version;putLocal(collection,key,item);emit();
 const task=state.queue.then(async()=>{if(user){const ref=sdk.doc(db,'users',user.uid,collection,key);await(item?sdk.setDoc(ref,item):sdk.deleteDoc(ref))}else guestWrite();state.committed=item;});
 state.queue=task.catch(()=>{});
 return task.catch(error=>{if(version===state.version&&account.user?.uid===user?.uid){putLocal(collection,key,state.committed);emit()}throw error}).finally(()=>{if(version===state.version)mutations.delete(id)});
}
export async function toggleFavorite(movie){
 if(account.user&&!account.libraryReady)throw Error("Your library is still loading");
 const key=favoriteKey(movie),existing=account.favorites.some(x=>x.key===key);
 const item={key,tmdbId:movie.tmdbId,type:movie.type||'movie',titleEn:movie.titleEn,poster:movie.poster||''};
 await mutateLibrary('favorites',key,existing?null:item);return !existing;
}
export async function saveWord(item){
 if(account.user&&!account.libraryReady)throw Error("Your library is still loading");
 const word=String(item.word||'').trim().toLowerCase().slice(0,80);if(!word)return;
 const key=encodeURIComponent(word),entry={key,word,translation:String(item.translation||'').slice(0,300),sentence:String(item.sentence||'').slice(0,1000),learned:false};
 return mutateLibrary('words',key,entry);
}
export async function changeWord(key,remove=false){const item=account.words.find(x=>x.key===key);if(!item)return;return mutateLibrary('words',key,remove?null:{...item,learned:!item.learned})}
export async function updateNickname(value){const name=value.trim();if(name.length<2||name.length>40)throw Error('Nickname must contain 2 to 40 characters.');await initAccount();if(!account.user)throw Error('Sign in to your account');await sdk.updateProfile(account.user,{displayName:name});await syncUserIdentity(account.user);emit();}
export async function firebaseContext(){await initAccount();if(!account.admin)throw Error('Permission denied');return {sdk,db};}

export async function updateAvatar(avatar){await initAccount();if(!account.user)throw Error('Sign in to your account');if(avatar.length>100000)throw Error('The photo is too large');const previous=account.avatar,uid=account.user.uid;account.avatar=avatar;emit();try{await sdk.setDoc(sdk.doc(db,'users',uid,'profile','main'),{avatar});}catch(e){if(account.user?.uid===uid){account.avatar=previous;emit()}throw e;}}
