import assert from 'node:assert/strict';
import fs from 'node:fs';
import {webcrypto} from 'node:crypto';
globalThis.crypto ??= webcrypto;

// Phase 1: stored-XSS via profile avatar/cover must be rejected server-side,
// neutralised in the web UI, and legitimate images must keep working.
const source=fs.readFileSync(new URL('../cloudflare-site/src/worker.js',import.meta.url),'utf8')
  .replace('import { DurableObject } from "cloudflare:workers";','class DurableObject {}');
const {default:worker,SignalingRoom}=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(source));

const data=new Map();
const storage={
  async get(k){return structuredClone(data.get(k))},
  async put(k,v){data.set(k,structuredClone(v))},
  async delete(k){return data.delete(k)},
  async list({prefix=''}={}){return new Map([...data].filter(([k])=>k.startsWith(prefix)))}
};
const room=new SignalingRoom(
  {storage,getWebSockets:()=>[],waitUntil:p=>p.catch(()=>{})},
  {SUPER_ADMIN_USERNAME:'owner'}
);
for(const username of ['owner','alice'])
  data.set('user:'+username,{username,email:username+'@test.example',passwordHash:'x',avatar:'',cover:''});
const alice=await room.createSession('alice');
const owner=await room.createSession('owner');
const post=(path,body)=>room.api(new Request('https://unit.test'+path,{
  method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)
}));
const get=(path)=>room.api(new Request('https://unit.test'+path));

let checks=0;
const check=(name,pass)=>{assert.ok(pass,name);checks++;console.log('PASS '+name)};

const payloads=[
  'x" onerror="alert(1)',
  "x' onerror='alert(1)",
  'data:image/svg+xml,<svg onload=alert(1)>',
  'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+',
  'javascript:alert(1)',
  'https://example.com/a.jpg" onerror="alert(1)',
  '//evil.example/a.jpg',
  '/media/../secret',
  'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg=='
];
for(const payload of payloads){
  const r=await post('/api/profile',{token:alice,avatar:payload});
  check('profile rejects avatar payload: '+payload.slice(0,32),r.status===400);
  const r2=await post('/api/profile',{token:alice,cover:payload});
  check('profile rejects cover payload: '+payload.slice(0,32),r2.status===400);
  const r3=await post('/api/profile-media',{token:alice,kind:'avatar',data:payload});
  check('profile-media rejects payload: '+payload.slice(0,32),r3.status===400);
}
check('stored avatar untouched by attacks',data.get('user:alice').avatar==='');

const legit=[
  'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
  'data:image/png;base64,iVBORw0KGgo=',
  'data:image/webp;base64,UklGRg==',
  '/media/avatar/alice-1.jpg',
  'https://lh3.googleusercontent.com/a/photo=s96-c'
];
for(const value of legit){
  const r=await post('/api/profile',{token:alice,avatar:value});
  check('profile accepts legitimate avatar: '+value.slice(0,40),r.status===200&&data.get('user:alice').avatar===value);
}
const cleared=await post('/api/profile',{token:alice,avatar:'',cover:''});
check('profile accepts clearing avatar/cover',cleared.status===200&&data.get('user:alice').avatar==='');
const mediaOk=await post('/api/profile-media',{token:alice,kind:'cover',data:legit[0]});
check('profile-media accepts legitimate jpeg',mediaOk.status===200);

// Diagnostics is admin-only now.
check('diagnostics rejects anonymous',(await get('/api/diagnostics/env')).status===401);
check('diagnostics rejects normal user',(await get('/api/diagnostics/env?token='+alice)).status===403);
check('diagnostics allows owner',(await get('/api/diagnostics/env?token='+owner)).status===200);

// YouTube: cached/public behaviour preserved, uncached upstream calls rate-limited per IP.
let upstream=0;
globalThis.caches={default:{async match(){return null},async put(){}}};
const realFetch=globalThis.fetch;
globalThis.fetch=async()=>{upstream++;return Response.json({items:[]})};
try{
  let last;
  for(let i=0;i<31;i++){
    last=await worker.fetch(new Request('https://unit.test/api/youtube?q=test'+i,{
      headers:{'cf-connecting-ip':'203.0.113.7'}
    }),{YOUTUBE_API_KEY:'test-key'});
  }
  check('youtube allows 30 uncached searches then 429',last.status===429&&upstream===30);
  const otherIp=await worker.fetch(new Request('https://unit.test/api/youtube?q=other',{
    headers:{'cf-connecting-ip':'203.0.113.8'}
  }),{YOUTUBE_API_KEY:'test-key'});
  check('youtube rate limit is per-IP',otherIp.status===200);
}finally{globalThis.fetch=realFetch}

// Web UI helper: extract esc()+safeMediaSrc() from app.js and exercise them.
const app=fs.readFileSync(new URL('../cloudflare-site/public/app.js',import.meta.url),'utf8');
const escSrc=app.match(/function esc\(s\)\{[\s\S]*?\n\}/)[0];
const safeSrc=app.match(/function safeMediaSrc\(value\)\{[\s\S]*?\n\}/)[0];
const safeMediaSrc=new Function(escSrc+'\n'+safeSrc+'\nreturn safeMediaSrc;')();
for(const payload of payloads)
  check('safeMediaSrc neutralises: '+payload.slice(0,32),safeMediaSrc(payload)==='');
for(const value of legit)
  check('safeMediaSrc keeps legitimate: '+value.slice(0,40),safeMediaSrc(value)===value.replace(/&/g,'&amp;'));
const fallback='data:image/svg+xml;charset=utf-8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
check('safeMediaSrc keeps encoded initial-letter fallback',safeMediaSrc(fallback)===fallback);
check('no unescaped template src left in app.js',!/src="\$\{(?!safeMediaSrc\()/.test(app));
check('no unescaped template href left in app.js',!/href="\$\{(?!safeMediaSrc\()/.test(app));

console.log(`PASS profile image XSS phase1: ${checks} checks`);
