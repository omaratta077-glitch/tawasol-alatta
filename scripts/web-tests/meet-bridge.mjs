import fs from "node:fs"; import readline from "node:readline";
const src=fs.readFileSync('cloudflare-site/src/worker.js','utf8').replace('import { DurableObject } from "cloudflare:workers";','class DurableObject {}');
const {SignalingRoom}=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(src));
const data=new Map(),storage={get:async k=>data.get(k),put:async(k,v)=>data.set(k,v)};
const sockets=[],users=['alice','bob','carol'],room=new SignalingRoom({storage,getWebSockets:()=>sockets},{});
let out=[];
for(let i=0;i<users.length;i++){
 const user=users[i];data.set("user:"+user,{username:user});data.set("friends:"+user,users.filter(x=>x!==user));
 let att={user,token:await room.createSession(user)};
 sockets.push({serializeAttachment:a=>att=a,deserializeAttachment:()=>att,send:v=>out.push([i,JSON.parse(v)])});
}
for await(const line of readline.createInterface({input:process.stdin})){
 const [idx,m]=JSON.parse(line);out=[];await room.webSocketMessage(sockets[idx],JSON.stringify({type:'meet',...m}));console.log(JSON.stringify(out));
}
