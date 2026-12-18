import assert from "node:assert/strict";
import fs from "node:fs";
const read=p=>fs.readFileSync(new URL("../"+p,import.meta.url),"utf8");
const worker=read("cloudflare-site/src/worker.js").replace('import { DurableObject } from "cloudflare:workers";','class DurableObject {}');
const {SignalingRoom}=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(worker));
const records=new Map();
const storage={
 async get(key){return structuredClone(records.get(key))},
 async put(key,v){records.set(key,structuredClone(v))},
 async delete(key){records.delete(key)},
 async list({prefix="",limit=100,startAfter=""}){return new Map([...records].filter(([k])=>k.startsWith(prefix)&&k>startAfter).sort(([a],[b])=>a<b?-1:1).slice(0,limit))}
};
const room=new SignalingRoom({storage,getWebSockets:()=>[]},{});
const tokens={};
for(const name of ["alice","bob","carol"]){
 records.set("user:"+name,{username:name,fullName:name,email:name+"@example.test",emailVerified:true});
 tokens[name]=await room.createSession(name);
}
records.set("friends:alice",["bob"]);records.set("friends:bob",["alice"]);
async function call(path,body,user="alice"){
 const r=await room.api(new Request("https://unit.test/api/"+path,{headers:{Authorization:"Bearer "+tokens[user],"content-type":"application/json"},...(body?{method:"POST",body:JSON.stringify(body)}:{})}));
 return {status:r.status,...await r.json()};
}
const items=Array.from({length:351},(_,i)=>({id:"message-"+i,from:"alice",to:"bob",text:String(i),mediaType:"text",ts:Date.now()}));
await room.saveMessages("alice:bob",items);
const page=await call("conversation?with=bob");
let before=page.before,history=page.messages;
while(before){
 const r=await call("history?with=bob&before="+before);
 assert.equal(r.status,200);history=r.messages.concat(history);before=r.before;
}
assert.deepEqual(history.map(m=>Number(m.text)),Array.from({length:351},(_,i)=>i));
assert.equal((await call("history?with=bob&before=h:1",null,"carol")).status,403);
assert.equal((await call("message-edit",{with:"alice",id:"message-350",text:"bad"},"bob")).status,403);
assert.equal((await call("message-edit",{with:"bob",id:"message-350",text:"good"})).status,200);
assert.equal((await call("conversation?with=alice",null,"bob")).messages.at(-1).text,"good");
await call("conversation-delete",{with:"bob"});
assert.equal((await call("history?with=bob&before=h:50")).messages.length,0);
const ids=Array.from({length:612},(_,i)=>"post"+i);
for(const id of ids)records.set("post:"+id,{id,author:"alice",text:id,comments:[],likes:[]});
await room.savePostIds([...ids]);
const collected=[];let cursor="";
do{
 const r=await call("posts?page=1&limit=20&before="+cursor);
 assert.equal(r.status,200);
 collected.push(...r.posts.map(p=>p.id));cursor=r.nextCursor;
}while(cursor);
assert.deepEqual(collected,ids.reverse());
for(const [audience,viewer,allowed] of [["friends","bob",true],["friends","carol",false],["onlyMe","bob",false],["onlyMe","alice",true]]){
 const post=await room.visiblePost({author:"alice",id:"a",text:"sample",audience},viewer);
 assert.equal(!!post,allowed);
}
const old=await room.createSession("alice");
const sessions=await call("my-security",{});
assert.equal(sessions.devices.length,2);assert(!JSON.stringify(sessions).includes(old));
await call("my-security",{action:"revoke",id:"others"});
assert.equal(await room.session(old),null);assert(await room.session(tokens.alice));
const alice=records.get("user:alice");alice.twoStep=true;
let code;room.sendVerificationEmail=async(_,c)=>{code=c;return true};
const proof=await (await room.loginResult(alice,new Request("https://unit.test"))).json();
assert(!proof.token);assert(proof.challenge);
assert.equal((await call("login-confirm",{...proof,code:String((Number(code)+1)%1000000).padStart(6,"0")})).status,401);
assert((await call("login-confirm",{...proof,code})).token);
assert.equal((await call("login-confirm",{...proof,code})).status,401);
console.log("PASS timeline, chat history, deletion, editing, audience, sessions and one-time login");
const community=(action,user,extra={})=>call("community",{action,...extra},user);
const channel=await community("page-create","alice",{text:"page",kind:"business"});
assert(channel.id);
assert.equal((await community("page-write","bob",{id:channel.id,text:"bad"})).status,403);
await community("page-write","alice",{id:channel.id,text:"hello"});
await community("page-follow","bob",{id:channel.id,follow:true});
assert.equal((await community("directory","bob")).pages[0].count,1);
assert.equal((await community("page-read","bob",{id:channel.id})).entries[0].text,"hello");
const group=(await call("groups",{name:"group"})).group;
assert.equal((await community("join","bob",{id:group.id})).status,403);
await community("discover","alice",{id:group.id,enabled:true});
await community("join","bob",{id:group.id});
assert.equal((await community("approve","carol",{id:group.id,target:"bob"})).status,403);
await community("approve","alice",{id:group.id,target:"bob"});
assert((await community("directory","bob")).groups[0].member);
const story=(await call("stories",{text:"hi"})).story;
await call("story-view",{id:story.id},"bob");
assert.deepEqual((await call("story-view",{id:story.id})).viewers,["bob"]);
assert(!("viewers" in (await call("stories",null,"carol")).stories[0]));
await Promise.all(["bob","carol","bob"].map(name=>call("story-view",{id:story.id},name)));
assert.deepEqual((await call("story-view",{id:story.id})).viewers.sort(),["bob","carol"]);
const published=await Promise.all(Array.from({length:21},(_,i)=>call("stories",{text:String(i)})));
assert.equal(published.filter(r=>r.ok).length,19);
assert.equal((await call("stories",null)).stories.length,20);
console.log("PASS page ownership, group membership, approvals and story viewers");
const sockets=["alice","bob","carol"].map(user=>{
 let attachment={user,token:tokens[user]};
 return {events:[],send(value){this.events.push(JSON.parse(value))},deserializeAttachment:()=>structuredClone(attachment),serializeAttachment:v=>attachment=v};
});
room.ctx.getWebSockets=()=>sockets;
const packet=(i,action,payload={})=>room.webSocketMessage(sockets[i],JSON.stringify({type:"meet",action,...payload}));
await packet(0,"open",{mode:"live",invited:["bob"]});
const id=sockets[0].events.at(-1).id;
assert.equal(sockets[1].events.at(-1).action,"invite");
await packet(2,"join",{id});assert.equal(sockets[2].events.at(-1).action,"error");
await packet(1,"join",{id});assert.equal(sockets[1].events.at(-1).action,"ready");
await packet(1,"offer",{id,to:"alice",value:"denied"});
assert.equal(sockets[0].events.at(-1).action,"joined");
await packet(0,"offer",{id,to:"bob",value:"test"});
assert.equal(sockets[1].events.at(-1).value,"test");
await packet(1,"comment",{id,text:"hello"});
assert.equal(sockets[0].events.at(-1).text,"hello");
await packet(0,"leave");assert.equal(sockets[1].events.at(-1).action,"ended");
console.log("PASS authenticated invitations, broadcast media roles, chat and room shutdown");
const {DatabaseSync}=await import("node:sqlite");
const db=new DatabaseSync(":memory:");
db.exec(read("cloudflare-site/migrations/0001_feed.sql"));
room.env.FEED_DB={prepare:sql=>({bind:(...args)=>({run:()=>db.prepare(sql).run(...args),first:()=>db.prepare(sql).get(...args)})})};
await room.syncFeedIndex();
await room.syncFeedIndex();
assert.equal(db.prepare("SELECT count(*) AS n FROM feed_blocks").get().n,2);
assert.deepEqual(await room.readFeedBlock(1),records.get("olderPosts:1"));
db.close();
assert.deepEqual(await room.readFeedBlock(1),records.get("olderPosts:1"));
console.log("PASS incremental feed copy, repeat synchronization and fallback with database unavailable");
const batch=Array.from({length:25},(_,i)=>({to:"bob",clientId:"parallel-"+i,text:"batch "+i}));
const submitted=await Promise.all(batch.map(item=>call("message-send",item)));
assert(submitted.every(r=>r.ok));
await Promise.all(batch.map(item=>call("message-send",item)));
const written=records.get("messages:alice:bob").filter(m=>m.id.startsWith("parallel-"));
assert.equal(written.length,batch.length);
assert.equal(new Set(written.map(m=>m.id)).size,batch.length);
await Promise.all(batch.map(item=>room.updateIndex([item.clientId])));
const index=records.get("postIds");
assert(batch.every(b=>index.includes(b.clientId)));
assert.equal(room.writes.size,0);
console.log("PASS simultaneous chat messages, retries and timeline appends");
