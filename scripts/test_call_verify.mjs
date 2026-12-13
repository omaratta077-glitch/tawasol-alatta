import assert from 'node:assert/strict';
import fs from 'node:fs';
import {webcrypto} from 'node:crypto';
globalThis.crypto ??= webcrypto;

// Phase 1 (Android): a forged incoming-call Intent must not ring or be
// accepted. The app confirms the call with POST /api/call-verify using its
// own session; only a real, still-ringing server record verifies. Also covers
// Authorization: Bearer + X-App-Version acceptance with legacy tokens intact.
const source=fs.readFileSync(new URL('../cloudflare-site/src/worker.js',import.meta.url),'utf8')
  .replace('import { DurableObject } from "cloudflare:workers";','class DurableObject {}');
const {SignalingRoom}=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(source));

const data=new Map();
const storage={
  async get(k){return structuredClone(data.get(k))},
  async put(k,v){data.set(k,structuredClone(v))},
  async delete(k){return data.delete(k)},
  async list({prefix=''}={}){return new Map([...data].filter(([k])=>k.startsWith(prefix)))}
};
const uploads=new Map();
const room=new SignalingRoom(
  {storage,getWebSockets:()=>[],waitUntil:p=>p.catch(()=>{})},
  {SUPER_ADMIN_USERNAME:'owner',
   MEDIA_BUCKET:{async put(k,v){uploads.set(k,v);return{size:3}},async delete(k){uploads.delete(k)}}}
);
for(const username of ['owner','alice','bob','mallory'])
  data.set('user:'+username,{username,email:username+'@test.example',passwordHash:'x',avatar:'',cover:''});
data.set('friends:alice',['bob']);
data.set('friends:bob',['alice']);
const alice=await room.createSession('alice');
const bob=await room.createSession('bob');
const mallory=await room.createSession('mallory');

const post=(path,body,headers={})=>room.api(new Request('https://unit.test'+path,{
  method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)
}));
const get=(path,headers={})=>room.api(new Request('https://unit.test'+path,{headers}));

let checks=0;
const check=(name,pass)=>{assert.ok(pass,name);checks++;console.log('PASS '+name)};

// Forged call: no server record at all.
let r=await post('/api/call-verify',{token:bob,callId:'forged-call-1',from:'alice'});
check('forged call is rejected',r.status===404&&(await r.json()).verified===false);

// Real call: alice signals bob through the authenticated API.
r=await post('/api/call-signal',{token:alice,to:'bob',
  signal:{type:'call-request',callId:'real-call-1',callType:'video'}});
check('real call-request accepted by server',r.status===200);
r=await post('/api/call-verify',{token:bob,callId:'real-call-1',from:'alice'});
let body=await r.json();
check('real ringing call verifies for recipient',
  r.status===200&&body.verified===true&&body.call.state==='ringing'&&
  body.call.from==='alice'&&body.call.to==='bob'&&body.call.callType==='video');

// Wrong caller claim / wrong recipient / stranger / anonymous.
r=await post('/api/call-verify',{token:bob,callId:'real-call-1',from:'mallory'});
check('call with wrong claimed caller is rejected',r.status===404);
r=await post('/api/call-verify',{token:alice,callId:'real-call-1',from:'bob'});
check('caller cannot verify own outgoing call as incoming',r.status===404);
r=await post('/api/call-verify',{token:mallory,callId:'real-call-1',from:'alice'});
check('non-friend cannot verify someone else\'s call',r.status===404);
r=await post('/api/call-verify',{callId:'real-call-1',from:'alice'});
check('anonymous verify is 401',r.status===401);

// Ended call no longer verifies.
r=await post('/api/call-signal',{token:alice,to:'bob',
  signal:{type:'hangup',callId:'real-call-1',callType:'video'}});
check('hangup accepted',r.status===200);
r=await post('/api/call-verify',{token:bob,callId:'real-call-1',from:'alice'});
check('ended call is rejected',r.status===404&&(await r.json()).verified===false);

// Authorization header: GET with no query token, POST with no body token.
r=await get('/api/me',{authorization:'Bearer '+bob,'x-app-version':'1.0.292 (392)'});
check('GET accepts Authorization header only',r.status===200);
r=await get('/api/me?token='+bob);
check('legacy query token still works',r.status===200);
r=await post('/api/call-signal',{to:'bob',
  signal:{type:'call-request',callId:'real-call-2',callType:'audio'}},
  {authorization:'Bearer '+alice});
check('POST accepts Authorization header only',r.status===200);
r=await post('/api/call-verify',{callId:'real-call-2',from:'alice'},
  {authorization:'Bearer '+bob,'x-app-version':'1.0.292 (392)'});
body=await r.json();
check('call-verify via header returns app version handshake',
  r.status===200&&body.verified===true&&body.appVersion==='1.0.292 (392)'&&
  body.minSupportedAppVersion===null);

// Media upload via header only (no token in URL).
r=await room.api(new Request('https://unit.test/api/media-upload?kind=image&name=a.jpg',{
  method:'POST',
  headers:{'content-type':'image/jpeg',authorization:'Bearer '+bob,
    'x-app-version':'1.0.292 (392)'},
  body:new Uint8Array([1,2,3])
}));
check('media upload accepts Authorization header only',r.status===200&&uploads.size===1);

// Push registration records the app version, still accepts body token.
r=await post('/api/push/register',{token:bob,
  deviceToken:'d'.repeat(64),provider:'fcm',callWindow:true},
  {'x-app-version':'1.0.292 (392)'});
check('push register ok and records app version',
  r.status===200&&data.get('appVersion:bob')==='1.0.292 (392)');

console.log(`PASS call verify phase1: ${checks} checks`);
