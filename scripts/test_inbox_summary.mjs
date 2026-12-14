import assert from 'node:assert/strict';
import fs from 'node:fs';
import {webcrypto} from 'node:crypto';
globalThis.crypto ??=webcrypto;
const source=fs.readFileSync(new URL('../cloudflare-site/src/worker.js',import.meta.url),'utf8').replace('import { DurableObject } from "cloudflare:workers";','class DurableObject {}');
const {SignalingRoom}=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(source));
const data=new Map(),messageReads=[];
const storage={async get(k){if(k.startsWith('messages:'))messageReads.push(k);return structuredClone(data.get(k))},async put(k,v){data.set(k,structuredClone(v))},async delete(k){data.delete(k)}};
const room=new SignalingRoom({storage,getWebSockets:()=>[]},{});
for(const name of ['alice','bob','carol','dave','erin'])data.set('user:'+name,{username:name,displayName:name,email:'PRIVATE@example.com',passwordHash:'PRIVATE',cover:'large-unneeded-cover',accountHidden:true});
data.set('friends:alice',['bob','carol','dave','erin']);
for(const name of ['bob','carol','erin'])data.set('friends:'+name,['alice']);
data.set('blocked:carol',['alice']);data.get('user:erin').disabled=true;
const messages=Array.from({length:200},(_,i)=>({id:String(i),from:'bob',to:'alice',text:'x'.repeat(500),mediaType:'image',media:'A'.repeat(20000),ts:i+1}));
messages.push({id:'signal',from:'bob',to:'alice',mediaType:'call-signal',media:'PRIVATE_SDP',ts:999});
data.set('messages:alice:bob',messages);
for(const name of ['carol','dave','erin'])data.set('messages:alice:'+name,[{text:'FORBIDDEN'}]);
const token=await room.createSession('alice');
const get=async (query)=>{const r=await room.api(new Request('https://unit.test/api/inbox?'+query));return{status:r.status,headers:r.headers,body:await r.json()}};
assert.equal((await get('peers=bob')).status,401);
const result=await get('token='+token+'&peers=bob,bob,carol,dave,erin,alice,unknown');
assert.equal(result.status,200);assert.equal(result.body.summaries.length,1);
assert.equal(result.body.summaries[0].user.username,'bob');assert.equal(result.body.summaries[0].lastMessage.id,'199');
assert.equal(result.body.summaries[0].unreadCount,200,'all visible incoming messages count, the call-signal does not');
assert.equal(result.body.summaries[0].lastMessage.text.length,160);
const serialized=JSON.stringify(result.body);
assert.ok(!serialized.includes('PRIVATE')&&!serialized.includes('FORBIDDEN')&&!serialized.includes('unneeded-cover'));
assert.ok(serialized.length<1000,'no media bodies or conversation history in the preview');
assert.deepEqual(messageReads,['messages:alice:bob'],'only authorized, deduplicated conversations are read');
assert.equal(data.get('messages:alice:bob')[0].deliveredAt,undefined,'preview does not mark unseen history delivered');
assert.equal(result.headers.get('cache-control'),'no-store');
assert.equal((await get('token='+token+'&peers='+Array.from({length:51},(_,i)=>'peer'+i).join(','))).status,400);
assert.equal((await get('token='+token+'&peers=..%2Fprivate')).status,400);
assert.equal((await get('token='+token+'&peers='+('a'.repeat(4001)))).status,400);
data.set('messages:alice:bob',[{id:'call',mediaType:'call-event',from:'bob',to:'alice',callType:'video',callStatus:'completed',ts:20}]);
const call=(await get('token='+token+'&peers=bob')).body.summaries[0].lastMessage;
assert.equal(call.callType,'video');assert.equal(call.callStatus,'completed');
// unreadCount: only the peer's visible, still-unread messages. Own messages,
// call-signals, deleted-for-everyone and hidden-for-me never count; a message
// already read (read flag or a readAt stamp) does not either.
const inboxCount=async()=>(await get('token='+token+'&peers=bob')).body.summaries[0].unreadCount;
const mix=[
 {id:'u1',from:'bob',to:'alice',text:'one',mediaType:'text',ts:1,read:false},
 {id:'u2',from:'bob',to:'alice',text:'two',mediaType:'image',ts:2},
 {id:'r1',from:'bob',to:'alice',text:'seen',mediaType:'text',ts:3,read:true,readAt:50},
 {id:'r2',from:'bob',to:'alice',text:'seen by stamp',mediaType:'text',ts:4,read:false,readAt:60},
 {id:'mine',from:'alice',to:'bob',text:'mine',mediaType:'text',ts:5,read:false},
 {id:'sig',from:'bob',to:'alice',mediaType:'call-signal',media:'PRIVATE_SDP',ts:6,read:false},
 {id:'gone',from:'bob',to:'alice',mediaType:'text',ts:7,read:false,deletedForEveryone:true},
 {id:'hidden1',from:'bob',to:'alice',text:'hidden',mediaType:'text',ts:8,read:false},
 {id:'call1',from:'bob',to:'alice',mediaType:'call-event',callType:'audio',callStatus:'missed',ts:9,read:false}
];
data.set('messages:alice:bob',structuredClone(mix));
data.set('chat-view:alice:bob',{hiddenIds:['hidden1']});
assert.equal(await inboxCount(),3,'u1+u2+missed call-event only; own/signal/deleted/hidden/already-read excluded');
// A plain conversation fetch (background polling) must not mark anything read.
const plain=await room.api(new Request('https://unit.test/api/conversation?token='+token+'&with=bob'));
assert.equal(plain.status,200);await plain.json();
assert.equal(await inboxCount(),3,'plain fetch does not zero the unread count');
// Opening the conversation (explicit markRead=1) zeroes it, stamps read+readAt
// on the counted messages only, and leaves my own and hidden messages alone.
const opened=await room.api(new Request('https://unit.test/api/conversation?token='+token+'&with=bob&markRead=1'));
assert.equal(opened.status,200);await opened.json();
assert.equal(await inboxCount(),0,'unread count zeroed after reading');
const stored=Object.fromEntries(data.get('messages:alice:bob').map(m=>[m.id,m]));
for(const id of ['u1','u2','call1']){assert.equal(stored[id].read,true,id+' marked read');assert.ok(stored[id].readAt>0,id+' readAt stamped');}
assert.equal(stored.mine.read,false,'my own message is not marked read by me opening the chat');
assert.equal(stored.hidden1.read,false,'hidden message is not claimed as read');
assert.equal(stored.r2.readAt,60,'an existing readAt stamp is preserved');
// The WebSocket read receipt (website path) zeroes the count the same way.
const after=[...data.get('messages:alice:bob'),{id:'u3',from:'bob',to:'alice',text:'three',mediaType:'text',ts:10,read:false}];
data.set('messages:alice:bob',after);
assert.equal(await inboxCount(),1,'new incoming message counts again');
const ws={deserializeAttachment:()=>({user:'alice',token}),send(){},close(){}};
await room.handleSocketMessage(ws,JSON.stringify({type:'read',with:'bob'}));
assert.equal(await inboxCount(),0,'WebSocket read receipt zeroes the unread count');
assert.ok(data.get('messages:alice:bob').find(m=>m.id==='u3').readAt>0,'WebSocket read stamps readAt');
console.log('PASS inbox: one compact authorized preview, no full histories/attachments/secrets, mutual friendship and blocks enforced, deduplication/caps and call status preserved, unreadCount counts only visible unread peer messages and zeroes on explicit read (markRead=1 or WebSocket receipt) but not on plain fetch');
