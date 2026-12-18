import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../src/services/account.js',import.meta.url),'utf8')
 .replace(/^import .*;$/m,'const REQUIRE_ACCESS=true,FIREBASE_CONFIG={};')
 .replace(/export /g,'')
 .replace(/import\(base\+'firebase-(?:app|auth|firestore)\.js'\)/g,'Promise.resolve(mock)');
async function harness(failInitial=false){
 const listeners=new Map(),events=[];
 let authCallback,denied=failInitial,stored={};
 const user={uid:'viewer',email:'viewer@example.test',emailVerified:true,reload:async()=>{},getIdToken:async()=> 'token'};
 const auth={currentUser:user};
 const snapshot=(data={},cached=false)=>({data:()=>data,exists:()=>false,metadata:{fromCache:cached}});
 const mock={initializeApp:()=>({}),getAuth:()=>auth,getFirestore:()=>({}),
  onAuthStateChanged:(_a,callback)=>{authCallback=callback;queueMicrotask(()=>callback(user));},
  doc:(_db,...parts)=>parts.join('/'),collection:()=>'',getDocs:async()=>({docs:[]}),getDoc:async()=>snapshot(),
  setDoc:async()=>{},serverTimestamp:()=>0,
  getDocFromServer:async path=>{if(denied)throw Error('offline');return snapshot(path.startsWith('access/')?stored:{});},
  onSnapshot:(path,_options,next,error)=>{const listener={next,error};listeners.set(path,listener);return()=>{if(listeners.get(path)===listener)listeners.delete(path);};}};
 const context=vm.createContext({mock,queueMicrotask,setTimeout,clearTimeout,Event,console,localStorage:{getItem:()=>null,setItem(){},removeItem(){}},dispatchEvent:e=>events.push(e.type),addEventListener(){}});
 vm.runInContext(source+'\nglobalThis.api={account,initAccount,refreshAccount,canWatch};',context);
 await context.api.initAccount();
 return {...context.api,user,auth,listeners,events,snapshot,setStored:data=>{stored=data;},setOffline:value=>{denied=value;},changeUser:u=>{auth.currentUser=u;return authCallback(u);}};
}
const grant=()=>({movieUntil:{toMillis:()=>Date.now()+60000},tvUntil:{toMillis:()=>Date.now()+60000}});
test('Live grant and revocation update both permissions without reload; cached snapshots cannot grant',async()=>{
 const h=await harness(),listener=h.listeners.get('access/viewer');
 assert.equal(h.canWatch('movie'),false);
 listener.next(h.snapshot(grant(),true));assert.equal(h.canWatch('movie'),false);
 listener.next(h.snapshot(grant()));assert.equal(h.canWatch('movie'),true);assert.equal(h.canWatch('tv'),true);
 listener.next(h.snapshot());assert.equal(h.canWatch('movie'),false);assert.equal(h.canWatch('tv'),false);
});
test('Initial read failure still installs live listeners and recovers only with both server snapshots',async()=>{
 const h=await harness(true);assert.equal(h.account.verified,false);
 h.listeners.get('access/viewer').next(h.snapshot(grant()));assert.equal(h.canWatch('movie'),false);
 h.listeners.get('admins/viewer@example.test').next(h.snapshot());assert.equal(h.canWatch('movie'),true);
 assert.equal(h.account.error,'');
});
test('Refreshing email verification restores granted access and stale requests cannot sign a user back in',async()=>{
 const h=await harness();h.user.emailVerified=false;h.setStored(grant());
 await h.refreshAccount();assert.equal(h.canWatch('movie'),false);
 h.user.reload=async()=>{h.user.emailVerified=true;};
 await h.refreshAccount();assert.equal(h.canWatch('movie'),true);
 let finish;h.user.reload=()=>new Promise(resolve=>{finish=resolve;});
 const refresh=h.refreshAccount();await h.changeUser(null);finish();await refresh;
 assert.equal(h.account.user,null);assert.equal(h.canWatch('movie'),false);
});
test('A failed live listener can reconnect with a refresh and receive subsequent revocation',async()=>{
 const h=await harness();h.setStored(grant());
 h.listeners.get('access/viewer').error(Error('connection interrupted'));
 assert.equal(h.canWatch('movie'),false);
 await h.refreshAccount();assert.equal(h.canWatch('movie'),true);
 h.listeners.get('access/viewer').next(h.snapshot());assert.equal(h.canWatch('movie'),false);
});
