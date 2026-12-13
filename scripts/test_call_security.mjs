import assert from 'node:assert/strict';
import fs from 'node:fs';
import {webcrypto} from 'node:crypto';
globalThis.crypto ??= webcrypto;

// Call-server hardening: signals are whitelist-normalized (identity/time
// from the session and server), state signals only take effect when the
// call record applies them (direction/state/age), side effects (queue,
// push, call log, relay, storage) are gated on that, call-verify trusts an
// existing record over the queue, and push scheduling works HMS-only.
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

// HMS-only push: no FIREBASE_SERVICE_ACCOUNT_JSON anywhere in this test.
// Mock fetch so scheduling is proven without any real network.
const hmsPushes=[];
let hmsAuthCalls=0;
globalThis.fetch=async(url,options={})=>{
  const target=String(url);
  if(target.startsWith('https://oauth-login.cloud.huawei.com/')){
    hmsAuthCalls++;
    return Response.json({access_token:'hms-test-token',expires_in:3600});
  }
  if(target.startsWith('https://push-api.cloud.huawei.com/')){
    const body=JSON.parse(options.body);
    hmsPushes.push(JSON.parse(body.message.data));
    return Response.json({code:'80000000'});
  }
  throw Error('Unexpected network request '+target);
};
const pushesFor=(callId,type)=>hmsPushes.filter(p=>p.callId===callId&&(!type||p.type===type));

// Sockets: bob has two (phone + web), alice and mallory one each.
const makeSocket=(user,token)=>{
  const received=[];
  return {received,
    deserializeAttachment:()=>({user,token}),
    send:text=>{received.push(JSON.parse(text))}};
};
const pending=[];
let sockets=[];
const room=new SignalingRoom(
  {storage,getWebSockets:()=>sockets,
   waitUntil:p=>{pending.push(Promise.resolve(p).catch(()=>{}))}},
  {SUPER_ADMIN_USERNAME:'owner',
   HUAWEI_PUSH_APP_ID:'hms-app-id',HUAWEI_PUSH_APP_SECRET:'hms-test-secret',
   MEDIA_BUCKET:{async put(){return{size:3}},async delete(){}}}
);
const flushPush=async()=>{while(pending.length)await Promise.all(pending.splice(0))};

for(const username of ['owner','alice','bob','mallory'])
  data.set('user:'+username,{username,email:username+'@test.example',passwordHash:'x',avatar:'',cover:''});
data.set('friends:alice',['bob']);
data.set('friends:bob',['alice','mallory']);
data.set('friends:mallory',['bob']);
data.set('hmsTokens:alice',['hms-device-alice']);
data.set('hmsTokens:bob',['hms-device-bob']);
const alice=await room.createSession('alice');
const bob=await room.createSession('bob');
const mallory=await room.createSession('mallory');
const aliceWs=makeSocket('alice',alice);
const bobWs1=makeSocket('bob',bob);
const bobWs2=makeSocket('bob',bob);
const malloryWs=makeSocket('mallory',mallory);
sockets=[aliceWs,bobWs1,bobWs2,malloryWs];

const post=(path,body)=>room.api(new Request('https://unit.test'+path,{
  method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)
}));
const sendSignal=(token,to,signal)=>post('/api/call-signal',{token,to,signal});
const sendStored=(token,to,signal)=>post('/api/message-send',
  {token,to,text:'',mediaType:'call-signal',media:JSON.stringify(signal)});
const recordOf=callId=>(data.get('messages:alice:bob')||[])
  .find(m=>m.mediaType==='call-event'&&m.callId===callId);
const queueFor=user=>data.get('callSignals:'+user)||[];

let checks=0;
const check=(name,pass)=>{assert.ok(pass,name);checks++;console.log('PASS '+name)};

// 1. Forged from/token/fromName in /api/call-signal are stripped; the
//    client's valid signalId is preserved; both of bob's sockets get it.
let r=await sendSignal(alice,'bob',{type:'call-request',callId:'call-sec-0001',
  callType:'video',signalId:'signal-sec-0001',from:'mallory',to:'mallory',
  token:'SECRET-TOKEN',fromName:'Mallory',createdAt:1});
let body=await r.json();
check('call-request accepted with client signalId preserved',
  r.status===200&&body.signalId==='signal-sec-0001'&&body.online===true&&body.queued===true);
await flushPush();
const queued1=queueFor('bob').find(x=>x.callId==='call-sec-0001');
check('queued signal identity is from the session, forged fields dropped',
  queued1&&queued1.from==='alice'&&queued1.to==='bob'&&
  !('token' in queued1)&&!('fromName' in queued1)&&
  Math.abs(queued1.createdAt-Date.now())<10000);
check('signal relayed to every socket of the recipient, normalized',
  [bobWs1,bobWs2].every(ws=>ws.received.some(m=>m.type==='call-request'&&
    m.callId==='call-sec-0001'&&m.from==='alice'&&!('token' in m))));
check('HMS-only deployment schedules the call push (mock fetch)',
  hmsAuthCalls>=1&&pushesFor('call-sec-0001','call-request').length===1&&
  pushesFor('call-sec-0001')[0].from==='alice');
check('call log direction/kind per owner',
  (data.get('calls:alice')||[]).some(c=>c.callId==='call-sec-0001'&&
    c.status==='outgoing'&&c.direction==='outgoing'&&c.kind==='video')&&
  (data.get('calls:bob')||[]).some(c=>c.callId==='call-sec-0001'&&
    c.status==='incoming'&&c.direction==='incoming'&&c.kind==='video'));

// 2. Duplicate call-request while ringing: no second queue/push/log.
r=await sendSignal(alice,'bob',{type:'call-request',callId:'call-sec-0001',
  callType:'video',signalId:'signal-sec-dup1'});
body=await r.json();
await flushPush();
check('duplicate call-request is flagged duplicate, not queued again',
  r.status===200&&body.duplicate===true&&body.queued===false&&
  queueFor('bob').filter(x=>x.callId==='call-sec-0001'&&x.type==='call-request').length===1);
check('duplicate call-request sends no new push and no new log entry',
  pushesFor('call-sec-0001','call-request').length===1&&
  (data.get('calls:alice')||[]).filter(c=>c.callId==='call-sec-0001').length===1);

// 3. The caller cannot accept their own call.
r=await sendSignal(alice,'bob',{type:'call-accept',callId:'call-sec-0001',callType:'video'});
body=await r.json();
await flushPush();
check('caller self-accept is not applied and record stays ringing',
  body.applied===false&&recordOf('call-sec-0001').callStatus==='ringing'&&
  !queueFor('bob').some(x=>x.callId==='call-sec-0001'&&x.type==='call-accept')&&
  ![bobWs1,bobWs2].some(ws=>ws.received.some(m=>m.type==='call-accept'&&m.callId==='call-sec-0001')));
r=await post('/api/call-verify',{token:bob,callId:'call-sec-0001',from:'alice'});
check('call still verifies as ringing after self-accept attempt',
  r.status===200&&(await r.json()).call.state==='ringing');

// 4. Real accept, then reject after answered changes nothing.
r=await sendSignal(bob,'alice',{type:'call-accept',callId:'call-sec-0001',callType:'video'});
check('callee accept applies',r.status===200&&recordOf('call-sec-0001').callStatus==='answered');
r=await sendSignal(bob,'alice',{type:'call-reject',callId:'call-sec-0001',reason:'rejected'});
body=await r.json();
await flushPush();
check('reject after answered is not applied, no queue/push',
  body.applied===false&&recordOf('call-sec-0001').callStatus==='answered'&&
  !queueFor('alice').some(x=>x.callId==='call-sec-0001'&&x.type==='call-reject')&&
  pushesFor('call-sec-0001','call-reject').length===0);
r=await sendSignal(alice,'bob',{type:'hangup',callId:'call-sec-0001'});
check('hangup by a party after answered completes the call',
  r.status===200&&recordOf('call-sec-0001').callStatus==='completed');

// 5. A third friend cannot cancel someone else's call, by any transport.
r=await sendSignal(alice,'bob',{type:'call-request',callId:'call-sec-0002',callType:'audio'});
await flushPush();
check('second call ringing',r.status===200&&recordOf('call-sec-0002').callStatus==='ringing');
const bobReceivedBefore=bobWs1.received.length+bobWs2.received.length;
r=await sendSignal(mallory,'bob',{type:'hangup',callId:'call-sec-0002'});
body=await r.json();
await flushPush();
check('third-friend hangup via call-signal does not cancel, queue or push',
  body.applied===false&&recordOf('call-sec-0002').callStatus==='ringing'&&
  !queueFor('bob').some(x=>x.callId==='call-sec-0002'&&x.type==='hangup')&&
  pushesFor('call-sec-0002','hangup').length===0&&
  bobWs1.received.length+bobWs2.received.length===bobReceivedBefore);
r=await sendStored(mallory,'bob',{type:'hangup',callId:'call-sec-0002',
  from:'alice',token:'SECRET-TOKEN'});
body=await r.json();
await flushPush();
check('third-friend hangup via message-send is not stored or pushed',
  body.stored===false&&body.applied===false&&
  !(data.get('messages:bob:mallory')||[]).some(m=>m.mediaType==='call-signal')&&
  pushesFor('call-sec-0002','hangup').length===0&&
  recordOf('call-sec-0002').callStatus==='ringing');
r=await sendSignal(bob,'alice',{type:'call-reject',callId:'call-sec-0002',reason:'busy'});
check('callee busy-reject applies',r.status===200&&recordOf('call-sec-0002').callStatus==='busy');

// 6. Forged fields in message-send: stored media is the normalized signal.
r=await sendStored(alice,'bob',{type:'ice',callId:'call-sec-0002',callType:'audio',
  signalId:'signal-sec-ice1',from:'mallory',token:'SECRET-TOKEN',
  candidate:{candidate:'candidate:1 1 udp 1 192.0.2.1 9 typ host',
    sdpMid:'0',sdpMLineIndex:0,usernameFragment:'drop-me'}});
body=await r.json();
const storedIce=JSON.parse(body.message.media);
check('stored call-signal media is normalized (from/token/extra dropped)',
  r.status===200&&storedIce.from==='alice'&&storedIce.to==='bob'&&
  !('token' in storedIce)&&storedIce.candidate.sdpMid==='0'&&
  !('usernameFragment' in storedIce.candidate));
const storedCount=(data.get('messages:alice:bob')||[])
  .filter(m=>m.mediaType==='call-signal').length;
r=await sendStored(alice,'bob',{type:'call-request',callId:'bad id!'});
check('invalid call signal via message-send is 400 and not stored',
  r.status===400&&(data.get('messages:alice:bob')||[])
    .filter(m=>m.mediaType==='call-signal').length===storedCount);
r=await sendStored(alice,'bob',{type:'offer',callId:'call-sec-0002',
  sdp:{type:'answer',sdp:'v=0'}});
check('offer with mismatched sdp type is 400',r.status===400);

// 7. Cancelled record + live queue entry must not verify.
r=await sendSignal(alice,'bob',{type:'call-request',callId:'call-sec-0003',callType:'audio'});
r=await sendSignal(alice,'bob',{type:'hangup',callId:'call-sec-0003'});
await flushPush();
check('caller hangup while ringing cancels',
  recordOf('call-sec-0003').callStatus==='cancelled');
const liveQueue=queueFor('bob');
liveQueue.push({type:'call-request',callId:'call-sec-0003',callType:'audio',
  signalId:'signal-sec-live',from:'alice',to:'bob',createdAt:Date.now()});
data.set('callSignals:bob',liveQueue);
r=await post('/api/call-verify',{token:bob,callId:'call-sec-0003',from:'alice'});
check('cancelled record does not verify through a live queue entry',
  r.status===404&&(await r.json()).verified===false);

// 8. Queue fallback (no record): ended must match from/to too.
const fallbackQueue=queueFor('bob').filter(x=>x.callId!=='call-sec-0003');
fallbackQueue.push(
  {type:'call-request',callId:'call-sec-0004',callType:'audio',
   signalId:'signal-sec-fb01',from:'alice',to:'bob',createdAt:Date.now()},
  {type:'hangup',callId:'call-sec-0004',signalId:'signal-sec-fb02',
   from:'mallory',to:'bob',createdAt:Date.now()});
data.set('callSignals:bob',fallbackQueue);
r=await post('/api/call-verify',{token:bob,callId:'call-sec-0004',from:'alice'});
check('fallback ignores a third-party ended entry',
  r.status===200&&(await r.json()).verified===true);
fallbackQueue.push({type:'hangup',callId:'call-sec-0004',
  signalId:'signal-sec-fb03',from:'alice',to:'bob',createdAt:Date.now()});
data.set('callSignals:bob',fallbackQueue);
r=await post('/api/call-verify',{token:bob,callId:'call-sec-0004',from:'alice'});
check('fallback honours the caller ended entry',r.status===404);

// 9. Raw WebSocket signal: normalized relay to all sockets; the stored
//    duplicate copy does not queue/push again. No callType => audio log.
await room.webSocketMessage(aliceWs,JSON.stringify({type:'call-request',to:'bob',
  callId:'call-sec-0005',signalId:'signal-sec-ws01',from:'mallory',
  token:'SECRET-TOKEN',createdAt:1}));
await flushPush();
check('raw WS call-request relayed normalized to every recipient socket',
  [bobWs1,bobWs2].every(ws=>ws.received.some(m=>m.type==='call-request'&&
    m.callId==='call-sec-0005'&&m.from==='alice'&&m.callType==='audio'&&
    !('token' in m)))&&recordOf('call-sec-0005').callStatus==='ringing');
check('missing callType defaults to audio in the call log',
  (data.get('calls:alice')||[]).some(c=>c.callId==='call-sec-0005'&&c.kind==='audio'));
r=await sendStored(alice,'bob',{type:'call-request',callId:'call-sec-0005',
  signalId:'signal-sec-ws01'});
await flushPush();
check('stored duplicate copy does not queue or push again',
  queueFor('bob').filter(x=>x.callId==='call-sec-0005'&&x.type==='call-request').length===1&&
  pushesFor('call-sec-0005','call-request').length===1);

// 10. WS chat call-signal is a full signal: normalized storage + queue +
//     record + push, like message-send.
await room.webSocketMessage(bobWs1,JSON.stringify({type:'chat',to:'alice',text:'',
  mediaType:'call-signal',
  media:JSON.stringify({type:'call-reject',callId:'call-sec-0005',
    reason:'rejected',from:'mallory',token:'SECRET-TOKEN',
    signalId:'signal-sec-ws02'})}));
await flushPush();
const storedReject=(data.get('messages:alice:bob')||[])
  .filter(m=>m.mediaType==='call-signal')
  .map(m=>JSON.parse(m.media))
  .find(s=>s.type==='call-reject'&&s.callId==='call-sec-0005');
check('WS chat call-reject applies, stores normalized, queues and pushes',
  recordOf('call-sec-0005').callStatus==='rejected'&&
  storedReject&&storedReject.from==='bob'&&!('token' in storedReject)&&
  queueFor('alice').some(x=>x.callId==='call-sec-0005'&&x.type==='call-reject'&&x.from==='bob')&&
  pushesFor('call-sec-0005','call-reject').length===1&&
  aliceWs.received.some(m=>m.type==='chat'&&m.mediaType==='call-signal'&&
    JSON.parse(m.media).from==='bob'));

// 11. Accept after the 55s ringing window: lazy expiry to missed.
r=await sendSignal(alice,'bob',{type:'call-request',callId:'call-sec-0006',callType:'audio'});
const messages=data.get('messages:alice:bob');
messages.find(m=>m.mediaType==='call-event'&&m.callId==='call-sec-0006')
  .ts=Date.now()-56000;
data.set('messages:alice:bob',messages);
r=await sendSignal(bob,'alice',{type:'call-accept',callId:'call-sec-0006'});
body=await r.json();
check('accept after 55s is not applied and the call becomes missed',
  body.applied===false&&recordOf('call-sec-0006').callStatus==='missed');

// 12. HMS-only also schedules ordinary user push (chat).
const pushesBefore=hmsPushes.length;
r=await post('/api/message-send',{token:alice,to:'bob',text:'hello',mediaType:'text'});
await flushPush();
check('HMS-only deployment schedules chat user push',
  r.status===200&&hmsPushes.slice(pushesBefore)
    .some(p=>p.type==='chat'&&p.from==='alice'&&p.to==='bob'));

console.log(`PASS call security: ${checks} checks`);
