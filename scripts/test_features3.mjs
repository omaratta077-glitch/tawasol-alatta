// Features 3 server tests: advanced search, story delete/limits, saved
// collections, notification preferences (stored + push), and @mentions.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const source=fs.readFileSync(new URL('../cloudflare-site/src/worker.js',import.meta.url),'utf8')
  .replace('import { DurableObject } from "cloudflare:workers";', 'class DurableObject {}');
const worker=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(source));
const {SignalingRoom}=worker;
const m=new Map();
const storage={
  async get(k){return m.get(k);},
  async put(k,v){m.set(k,v);},
  async delete(k){m.delete(k);},
  async list({prefix='',limit=1000,startAfter}={}){
    const keys=[...m.keys()].filter(k=>k.startsWith(prefix)&&(!startAfter||k>startAfter)).sort();
    return new Map(keys.slice(0,limit).map(k=>[k,m.get(k)]));
  },
  async getAlarm(){return null;},
  async setAlarm(){}
};
const pending=[];
const ctx={storage,getWebSockets:()=>[],waitUntil(p){pending.push(Promise.resolve(p).catch(()=>{}));}};
const room=new SignalingRoom(ctx,{FIREBASE_SERVICE_ACCOUNT_JSON:'{}'});
const pushes=[];
room.sendDevicePush=async(to,data)=>{pushes.push({to,data});return {accepted:1,attempted:1};};
const flush=async()=>{while(pending.length)await pending.shift();};
async function api(method,path,body){
  const reply=await room.api(new Request('https://unit.example'+path,{method,
    headers:{'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}));
  return {status:reply.status,data:await reply.json()};
}
const get=(path)=>api('GET',path);
const post=(path,body)=>api('POST',path,body);
const check=(label,value)=>{ assert.ok(value,label); console.log('PASS '+label); };
const notes=async(u)=>(await storage.get('notifications:'+u))||[];
const hasNote=async(u,type,from,postId)=>(await notes(u)).some(n=>
  n.type===type&&(!from||n.from===from)&&(!postId||n.postId===postId));

const names=['alice','bob','carol','dave','erin','frank','grace','heidi',
  'm1','m2','m3','m4','m5','m6'];
for(const name of names)
  await storage.put('user:'+name,{username:name,displayName:name,fullName:'User '+name,
    email:name+'@test.example',createdAt:1000000,
    ...(name==='erin'?{accountPrivate:true}:{}),
    ...(name==='frank'?{accountHidden:true,gender:'female'}:{})});
await storage.put('usernames',names);
const T={};
for(const name of names)T[name]=await room.createSession(name);
await storage.put('blocked:alice',['grace']);
await storage.put('blocked:grace',['alice']);
await storage.put('muted:alice',['heidi']);

let seq=0;
async function seedPost(author,fields={}){
  const id='seed-'+(++seq);
  const post={id,author,text:'',image:'',video:'',likes:[],comments:[],
    createdAt:2000000+seq,...fields};
  await storage.put('post:'+id,post);
  const ids=await storage.get('postIds')||[];ids.push(id);
  await storage.put('postIds',ids);
  return post;
}

// ---- health ----
const health=await worker.default.fetch(new Request('https://unit.example/health'),{},{});
check('health is V14.04-Features AL-ATTA',
  (await health.json()).version==='V14.04-Features');

// ---- 1) advanced search ----
const photoPost=await seedPost('bob',{text:'قطة لطيفة',image:'https://example.com/cat.png'});
const videoPost=await seedPost('carol',{text:'قطة تلعب',video:'/media/video/cat.mp4'});
const ytPost=await seedPost('dave',{text:'قطة يوتيوب https://www.youtube.com/watch?v=abcdefghijk'});
await seedPost('grace',{text:'قطة محظورة'});
await seedPost('heidi',{text:'قطة مكتومة'});
await seedPost('erin',{text:'قطة خاصة'});
await seedPost('frank',{text:'قطة مخفية الحساب'});
const hiddenPost=await seedPost('bob',{text:'قطة مخفية عني'});
await storage.put('hiddenPosts:alice',[hiddenPost.id]);
const archivedPost=await seedPost('carol',{text:'قطة مؤرشفة',archived:true});
const sched=(await post('/api/posts',{token:T.bob,text:'قطة مجدولة',
  publishAt:Date.now()+3600000})).data.post;

check('search requires auth',(await get('/api/search-advanced?q=x')).status===401);
check('search invalid type 400',
  (await get('/api/search-advanced?token='+T.alice+'&q=x&type=nope')).status===400);
check('search q over 100 chars 400',
  (await get('/api/search-advanced?token='+T.alice+'&q='+'x'.repeat(101))).status===400);
const empty=await get('/api/search-advanced?token='+T.alice+'&q=');
check('search empty q returns empty lists',
  empty.data.ok&&empty.data.people.length===0&&empty.data.posts.length===0);

let res=(await get('/api/search-advanced?token='+T.alice+'&q='+encodeURIComponent('قطة'))).data;
const foundIds=res.posts.map(p=>p.id);
check('search finds photo/video/youtube posts',
  [photoPost.id,videoPost.id,ytPost.id].every(id=>foundIds.includes(id)));
check('search excludes blocked/muted/private/hidden/archived/hidden-post/scheduled',
  res.posts.every(p=>!['grace','heidi','erin','frank'].includes(p.author))&&
  !foundIds.includes(hiddenPost.id)&&!foundIds.includes(archivedPost.id)&&
  !foundIds.includes(sched.id));
check('search post view has authorInfo/counts/mentions/savedByMe',
  res.posts[0].authorInfo?.username===res.posts[0].author&&
  typeof res.posts[0].likeCount==='number'&&Array.isArray(res.posts[0].mentions)&&
  res.posts[0].savedByMe===false);
res=(await get('/api/search-advanced?token='+T.alice+'&type=videos&q='+encodeURIComponent('قطة'))).data;
check('search type=videos only video/youtube',
  res.posts.length===2&&res.posts.every(p=>[videoPost.id,ytPost.id].includes(p.id))&&
  res.people.length===0);
res=(await get('/api/search-advanced?token='+T.alice+'&type=photos&q='+encodeURIComponent('قطة'))).data;
check('search type=photos only image posts',
  res.posts.length===1&&res.posts[0].id===photoPost.id);
res=(await get('/api/search-advanced?token='+T.alice+'&type=people&q=bob')).data;
check('search type=people finds bob, no posts',
  res.people.some(u=>u.username==='bob')&&res.posts.length===0);
check('search people excludes muted',
  !(await get('/api/search-advanced?token='+T.alice+'&type=people&q=heidi')).data.people.length);
check('search people excludes blocked',
  !(await get('/api/search-advanced?token='+T.alice+'&type=people&q=grace')).data.people.length);
check('search people excludes hidden account',
  !(await get('/api/search-advanced?token='+T.alice+'&type=people&q=frank')).data.people.length);
res=(await get('/api/search-advanced?token='+T.alice+'&q=carol')).data;
check('search matches author name',res.posts.some(p=>p.id===videoPost.id));
for(let i=0;i<35;i++)await seedPost('dave',{text:'زحمة بحث'});
res=(await get('/api/search-advanced?token='+T.alice+'&q='+encodeURIComponent('زحمة'))).data;
check('search posts capped at 30',res.posts.length===30);

// ---- 2) stories ----
const story=(await post('/api/stories',{token:T.bob,text:'حالة بوب'})).data.story;
check('story created with 24h expiry',
  story.id&&story.expiresAt-story.createdAt===86400000);
check('story text over 500 rejected',
  (await post('/api/stories',{token:T.bob,text:'x'.repeat(501)})).status===400);
check('story svg media rejected',
  (await post('/api/stories',{token:T.bob,text:'',mediaType:'image',
    media:'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='})).status===400);
check('story javascript media rejected',
  (await post('/api/stories',{token:T.bob,text:'',mediaType:'image',
    media:'javascript:alert(1)'})).status===400);
check('story media without mediaType rejected',
  (await post('/api/stories',{token:T.bob,text:'',media:'https://example.com/a.png'})).status===400);
check('story video data URL accepted',
  (await post('/api/stories',{token:T.bob,text:'',mediaType:'video',
    media:'data:video/mp4;base64,AAAA'})).status===200);
check('story delete requires auth',
  (await post('/api/story-delete',{token:'bad',id:story.id})).status===401);
check('story delete other user 403',
  (await post('/api/story-delete',{token:T.alice,id:story.id})).status===403);
check('story delete missing 404',
  (await post('/api/story-delete',{token:T.bob,id:'nope'})).status===404);
await post('/api/stories',{token:T.heidi,text:'حالة مكتومة'});
await post('/api/stories',{token:T.grace,text:'حالة محظورة'});
await storage.put('story:expired1',{id:'expired1',author:'carol',text:'منتهية',
  media:'',mediaType:'',createdAt:1,expiresAt:2});
{const ids=await storage.get('storyIds');ids.push('expired1');
 await storage.put('storyIds',ids);}
let stories=(await get('/api/stories?token='+T.alice)).data.stories;
check('stories exclude muted/blocked/expired authors',
  stories.some(st=>st.id===story.id)&&
  stories.every(st=>!['heidi','grace'].includes(st.author))&&
  !stories.some(st=>st.id==='expired1')&&await storage.get('story:expired1')===undefined);
check('owner deletes own story',
  (await post('/api/story-delete',{token:T.bob,id:story.id})).data.deleted===true);
stories=(await get('/api/stories?token='+T.alice)).data.stories;
check('deleted story gone from list',!stories.some(st=>st.id===story.id));
// active cap: 20
for(let i=0;i<20;i++)
  await post('/api/stories',{token:T.carol,text:'حالة '+i});
check('21st active story rejected',
  (await post('/api/stories',{token:T.carol,text:'زائدة'})).status===400);

// ---- 3) saved collections ----
check('collections require auth',(await get('/api/saved-collections')).status===401);
let cols=(await get('/api/saved-collections?token='+T.alice)).data;
check('collections start empty',cols.ok&&cols.collections.length===0);
const colRes=await post('/api/saved-collections',{token:T.alice,name:'  مفضلة  '});
const col=colRes.data.collection;
check('collection created trimmed with count 0',
  colRes.status===200&&col.name==='مفضلة'&&col.count===0&&col.createdAt>0);
check('duplicate collection name 409 (case-insensitive)',
  (await post('/api/saved-collections',{token:T.alice,name:'مفضلة'})).status===409);
check('collection name over 40 rejected',
  (await post('/api/saved-collections',{token:T.alice,name:'x'.repeat(41)})).status===400);
check('collection empty name rejected',
  (await post('/api/saved-collections',{token:T.alice,name:'   '})).status===400);
// assign auto-saves an unsaved post (documented contract choice)
const assign=await post('/api/saved-collections-assign',
  {token:T.alice,postId:photoPost.id,collectionId:col.id});
check('assign auto-saves post',assign.status===200&&assign.data.saved===true&&
  assign.data.collections.find(c=>c.id===col.id)?.count===1);
let savedPosts=(await get('/api/saved-posts?token='+T.alice)).data;
check('saved-posts carries collectionId and collections',
  savedPosts.posts.find(p=>p.id===photoPost.id)?.collectionId===col.id&&
  savedPosts.collections.find(c=>c.id===col.id)?.count===1);
check('assign to missing collection 404',
  (await post('/api/saved-collections-assign',
    {token:T.alice,postId:photoPost.id,collectionId:'nope'})).status===404);
check('assign other user collection 404 (isolation)',
  (await post('/api/saved-collections-assign',
    {token:T.bob,postId:photoPost.id,collectionId:col.id})).status===404);
check('assign invisible private post 403',
  (await post('/api/saved-collections-assign',
    {token:T.alice,postId:(await seedPost('erin',{text:'خاص آخر'})).id,
     collectionId:col.id})).status===403);
const unassign=await post('/api/saved-collections-assign',
  {token:T.alice,postId:photoPost.id,collectionId:null});
savedPosts=(await get('/api/saved-posts?token='+T.alice)).data;
check('assign null keeps post saved without collection',
  unassign.data.collectionId===null&&
  savedPosts.posts.find(p=>p.id===photoPost.id)?.collectionId===null);
await post('/api/saved-collections-assign',
  {token:T.alice,postId:photoPost.id,collectionId:col.id});
check('delete missing collection 404',
  (await post('/api/saved-collections-delete',{token:T.alice,id:'nope'})).status===404);
const delCol=await post('/api/saved-collections-delete',{token:T.alice,id:col.id});
savedPosts=(await get('/api/saved-posts?token='+T.alice)).data;
check('delete collection keeps posts saved, collectionId null',
  delCol.data.deleted===true&&delCol.data.collections.length===0&&
  savedPosts.posts.find(p=>p.id===photoPost.id)?.collectionId===null);
// unsaving clears assignment
const col2=(await post('/api/saved-collections',{token:T.alice,name:'ثانية'})).data.collection;
await post('/api/saved-collections-assign',
  {token:T.alice,postId:photoPost.id,collectionId:col2.id});
await post('/api/post-save',{token:T.alice,postId:photoPost.id}); // unsave
await post('/api/post-save',{token:T.alice,postId:photoPost.id}); // re-save
savedPosts=(await get('/api/saved-posts?token='+T.alice)).data;
check('unsave clears collection assignment',
  savedPosts.posts.find(p=>p.id===photoPost.id)?.collectionId===null);
// collection cap 30
await storage.put('savedCollections:dave',
  Array.from({length:30},(_,i)=>({id:'c'+i,name:'مجموعة '+i,createdAt:1})));
check('31st collection rejected',
  (await post('/api/saved-collections',{token:T.dave,name:'زائدة'})).status===400);

// ---- 4) notification prefs ----
let prefs=(await get('/api/notification-prefs?token='+T.bob)).data.prefs;
check('prefs default all true, nobody muted',
  Object.values(prefs.types).every(v=>v===true)&&
  Object.keys(prefs.types).length===7&&prefs.mutedUsers.length===0);
check('prefs require auth',(await get('/api/notification-prefs')).status===401);
check('prefs unknown type key rejected',
  (await post('/api/notification-prefs',{token:T.bob,prefs:{types:{nope:true}}})).status===400);
check('prefs non-boolean type rejected',
  (await post('/api/notification-prefs',{token:T.bob,prefs:{types:{like:'no'}}})).status===400);
check('prefs unknown top field rejected',
  (await post('/api/notification-prefs',{token:T.bob,prefs:{extra:1}})).status===400);
check('prefs mutedUsers over 200 rejected',
  (await post('/api/notification-prefs',{token:T.bob,
    prefs:{mutedUsers:Array.from({length:201},(_,i)=>'u'+i)}})).status===400);
check('prefs mutedUsers self/invalid rejected',
  (await post('/api/notification-prefs',{token:T.bob,prefs:{mutedUsers:['bob']}})).status===400&&
  (await post('/api/notification-prefs',{token:T.bob,prefs:{mutedUsers:['bad name!']}})).status===400);
prefs=(await post('/api/notification-prefs',
  {token:T.bob,prefs:{types:{like:false}}})).data.prefs;
check('prefs partial update merges',
  prefs.types.like===false&&prefs.types.comment===true);

const bobPost=(await post('/api/posts',{token:T.bob,text:'منشور بوب'})).data.post;
await post('/api/post-like',{token:T.alice,postId:bobPost.id});
check('like type disabled: no stored notification',
  !await hasNote('bob','like','alice',bobPost.id));
await post('/api/post-comment',{token:T.alice,postId:bobPost.id,text:'تعليق'});
check('comment still notified while like disabled',
  await hasNote('bob','comment','alice',bobPost.id));
// muted sender blocks everything, incl. mention + push
await post('/api/notification-prefs',
  {token:T.bob,prefs:{types:{like:true},mutedUsers:['alice']}});
const bobPost2=(await post('/api/posts',{token:T.bob,text:'منشور بوب الثاني'})).data.post;
await post('/api/post-comment',{token:T.alice,postId:bobPost2.id,text:'تعليق آخر'});
check('muted sender: no comment notification',
  !await hasNote('bob','comment','alice',bobPost2.id));
await post('/api/posts',{token:T.alice,text:'مرحبا @bob'});
check('muted sender: no mention notification',
  !await hasNote('bob','mention','alice'));
// push gate (message type + muted sender), calls never muted
await storage.put('messages:bob:carol',
  [{id:'e1',from:'carol',to:'bob',text:'سلام',mediaType:'text',ts:1}]);
await storage.put('messages:alice:bob',
  [{id:'e2',from:'alice',to:'bob',text:'سلام',mediaType:'text',ts:1}]);
await post('/api/notification-prefs',{token:T.bob,prefs:{types:{message:false}}});
pushes.length=0;
await room.deliverUserPush('bob',{type:'chat',from:'carol',eventId:'e1',createdAt:1});
check('message type disabled: no push',pushes.length===0);
await post('/api/notification-prefs',{token:T.bob,prefs:{types:{message:true}}});
await room.deliverUserPush('bob',{type:'chat',from:'alice',eventId:'e2',createdAt:1});
check('muted sender: no message push',pushes.length===0);
await room.deliverUserPush('bob',{type:'chat',from:'carol',eventId:'e1',createdAt:1});
check('message push delivered when enabled and sender not muted',
  pushes.length===1&&pushes[0].data.type==='chat');
pushes.length=0;
check('calls never muted by prefs',
  await room.notificationAllowed('bob','call-request','alice')===true);
room.scheduleCallPush('bob',{type:'call-request',from:'alice',callId:'call-12345678',
  callType:'audio',createdAt:Date.now()});
await flush();
check('call push delivered despite muted sender',
  pushes.some(p=>p.to==='bob'&&p.data.type==='call-request'));
await post('/api/notification-prefs',{token:T.bob,prefs:{mutedUsers:[]}});
// new-post (post type) gate via alarm
await post('/api/notification-prefs',{token:T.carol,prefs:{types:{post:false}}});
const davePost=(await post('/api/posts',{token:T.dave,text:'منشور ديف الجديد'})).data.post;
for(let i=0;i<12;i++)await room.alarm();
check('post type disabled: no new-post notification',
  !await hasNote('carol','new-post','dave',davePost.id));
check('new-post still reaches others',
  await hasNote('alice','new-post','dave',davePost.id));
// friend type gate: request stored, notification suppressed
await post('/api/notification-prefs',{token:T.dave,prefs:{types:{friend:false}}});
await post('/api/friend-request',{token:T.carol,username:'dave'});
check('friend type disabled: no notification but request stored',
  !await hasNote('dave','friend-request','carol')&&
  ((await storage.get('friendIncoming:dave'))||[]).some(r=>r.from==='carol'));

// ---- 5) mentions ----
const mentionPost=(await post('/api/posts',
  {token:T.alice,text:'أهلا @bob و @bob و @alice و @nobody و @carol'})).data.post;
check('mentions deduped, self/nonexistent excluded, stored on post',
  JSON.stringify(mentionPost.mentions)===JSON.stringify(['bob','carol']));
check('mention notifications with postId',
  await hasNote('bob','mention','alice',mentionPost.id)&&
  await hasNote('carol','mention','alice',mentionPost.id)&&
  !await hasNote('alice','mention','alice',mentionPost.id));
const many=(await post('/api/posts',
  {token:T.alice,text:'@m1 @m2 @m3 @m4 @m5 @m6'})).data.post;
check('mentions capped at 5',many.mentions.length===5&&
  !await hasNote('m6','mention','alice',many.id));
const blockedMention=(await post('/api/posts',
  {token:T.alice,text:'مرحبا @grace'})).data.post;
check('blocked mention excluded, no notification',
  blockedMention.mentions.length===0&&!await hasNote('grace','mention','alice'));
const privateMention=(await post('/api/posts',
  {token:T.erin,text:'سر @alice'})).data.post;
check('mention by private author to non-friend leaks nothing',
  privateMention.mentions.length===0&&
  !await hasNote('alice','mention','erin',privateMention.id));
// comment + reply mentions
const host=(await post('/api/posts',{token:T.alice,text:'منشور المضيف'})).data.post;
const cmt=(await post('/api/post-comment',
  {token:T.bob,postId:host.id,text:'شوف @carol و @alice'})).data.comment;
check('comment mentions stored, post author excluded (gets comment notif)',
  JSON.stringify(cmt.mentions)===JSON.stringify(['carol'])&&
  await hasNote('carol','mention','bob',host.id)&&
  await hasNote('alice','comment','bob',host.id));
const reply=(await post('/api/comment-reply',
  {token:T.carol,postId:host.id,commentId:cmt.id,text:'رد @dave'})).data.reply;
check('reply mentions stored and notified',
  JSON.stringify(reply.mentions)===JSON.stringify(['dave'])&&
  await hasNote('dave','mention','carol',host.id));
const feed=(await get('/api/posts?token='+T.alice)).data.posts;
const hostInFeed=feed.find(p=>p.id===host.id);
check('mentions visible in feed post/comment/reply views',
  Array.isArray(hostInFeed.mentions)&&
  hostInFeed.comments[0].mentions.includes('carol')&&
  hostInFeed.comments[0].replies[0].mentions.includes('dave'));
// edit: only newly added mentions notify
const editPost=(await post('/api/posts',{token:T.alice,text:'بدون منشن'})).data.post;
await post('/api/post-edit',{token:T.alice,postId:editPost.id,text:'الآن @dave'});
const daveMentions1=(await notes('dave')).filter(n=>n.type==='mention'&&n.postId===editPost.id).length;
await post('/api/post-edit',{token:T.alice,postId:editPost.id,text:'الآن @dave مجددًا'});
const daveMentions2=(await notes('dave')).filter(n=>n.type==='mention'&&n.postId===editPost.id).length;
check('edit notifies new mention once, not on re-edit',
  daveMentions1===1&&daveMentions2===1);
// scheduled mention waits for publication
const schedMention=(await post('/api/posts',{token:T.alice,text:'مجدول @bob',
  publishAt:Date.now()+3600000})).data.post;
check('scheduled mention stored, not notified before publish',
  schedMention.mentions.includes('bob')&&
  !await hasNote('bob','mention','alice',schedMention.id));
{const stored=await storage.get('scheduledPost:'+schedMention.id);
 stored.publishAt=Date.now()-1000;
 await storage.put('scheduledPost:'+schedMention.id,stored);
 const index=await storage.get('scheduledIndex');
 for(const e of index)if(e.id===schedMention.id)e.publishAt=Date.now()-1000;
 await storage.put('scheduledIndex',index);}
await room.publishDueScheduledPosts();
check('mention notified at scheduled publication',
  await hasNote('bob','mention','alice',schedMention.id));

await flush();
console.log('ALL FEATURES3 TESTS PASSED');
