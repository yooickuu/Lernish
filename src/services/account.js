import { FIREBASE_CONFIG, REQUIRE_ACCESS } from '../firebase-config.js';
export const account={user:null,admin:false,access:{},favorites:[],words:[],avatar:'',error:'',ready:false,libraryReady:false,verified:false,preview:null};
let sdk,auth,db,ready,unsubscribe,revision=0;
const SESSION_CACHE='lernish:session-preview:v1';
function savePreview(){try{
 if(account.verified&&account.user){account.preview={uid:account.user.uid,email:account.user.email,displayName:account.user.displayName,avatar:account.avatar,access:{movieUntil:accessUntil('movie'),tvUntil:accessUntil('tv')},until:Date.now()+86400000};localStorage.setItem(SESSION_CACHE,JSON.stringify(account.preview));}
 else if(account.ready&&!account.user){account.preview=null;localStorage.removeItem(SESSION_CACHE);}
}catch{}}
try{const value=JSON.parse(localStorage.getItem(SESSION_CACHE)||'null');if(value?.until>Date.now())account.preview=value;}catch{}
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
   const version=++revision;unsubscribe?.();account.user=user;account.avatar=user&&account.preview?.uid===user.uid?account.preview.avatar||'':'';account.admin=false;account.access={};account.error='';account.favorites=[];account.words=[];account.ready=false;account.verified=false;account.libraryReady=!user;emit();
   if(user){
    // This metadata write is not a prerequisite for reading the account or playing media.
    syncUserIdentity(user).catch(()=>{if(version===revision){account.error='Unable to sync your profile';emit()}});
    const library=Promise.all([f.getDocs(f.collection(db,'users',user.uid,'favorites')),f.getDocs(f.collection(db,'users',user.uid,'words')),f.getDoc(f.doc(db,'users',user.uid,'profile','main'))]);
    library.then(([favorites,words,profile])=>{
     if(version!==revision)return;
     account.favorites=favorites.docs.map(d=>d.data());account.words=words.docs.map(d=>d.data());account.avatar=profile.data()?.avatar||'';account.libraryReady=true;emit();
    }).catch(()=>{if(version===revision){account.libraryReady=true;account.error='Unable to load your library';emit()}});
    try{
     const [role,access]=await Promise.all([f.getDocFromServer(f.doc(db,'admins',user.email.toLowerCase())),f.getDocFromServer(f.doc(db,'access',user.uid))]);
     if(version!==revision)return;
     account.admin=user.emailVerified&&role.exists()&&role.data().enabled===true;account.access=access.data()||{};account.verified=true;
     const deny=()=>{if(version!==revision)return;account.access={};account.admin=false;account.verified=false;account.error='Unable to verify access';emit();};
     const accessListener=f.onSnapshot(f.doc(db,'access',user.uid),{includeMetadataChanges:true},snapshot=>{if(version!==revision||snapshot.metadata.fromCache)return;account.access=snapshot.data()||{};emit()},deny);
     const roleListener=f.onSnapshot(f.doc(db,'admins',user.email.toLowerCase()),{includeMetadataChanges:true},snapshot=>{if(version!==revision||snapshot.metadata.fromCache)return;account.admin=user.emailVerified&&snapshot.exists()&&snapshot.data().enabled===true;emit()},deny);
     unsubscribe=()=>{accessListener();roleListener();};

    }catch{account.error='Unable to verify access. Try again.';}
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
export async function refreshAccount(){if(auth?.currentUser){
 try{await auth.currentUser.reload();await auth.currentUser.getIdToken(true);account.user=auth.currentUser;
 const [role,access]=await Promise.all([sdk.getDocFromServer(sdk.doc(db,'admins',account.user.email.toLowerCase())),sdk.getDocFromServer(sdk.doc(db,'access',account.user.uid))]);
 account.admin=account.user.emailVerified&&role.exists()&&role.data().enabled===true;account.access=access.data()||{};account.verified=true;
 }catch(e){account.verified=false;account.admin=false;account.access={};throw e;}finally{emit();}
}}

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
