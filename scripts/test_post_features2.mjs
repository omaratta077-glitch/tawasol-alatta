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
const room=new SignalingRoom({storage},{});
async function api(method,path,body){
  const reply=await room.api(new Request('https://unit.example'+path,{method,headers:{'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}));
  return {status:reply.status,data:await reply.json()};
}
const get=(path)=>api('GET',path);
const post=(path,body)=>api('POST',path,body);
const check=(label,value)=>{ assert.ok(value,label); console.log('PASS '+label); };
const feedOf=async(token)=>(await get('/api/posts?token='+token)).data.posts;

for(const name of ['alice','bob','carol','dave'])
  await storage.put('user:'+name,{username:name,displayName:name,email:name+'@test.example',createdAt:1000000});
await storage.put('usernames',['alice','bob','carol','dave']);
const ta=await room.createSession('alice'),tb=await room.createSession('bob'),
  tc=await room.createSession('carol'),td=await room.createSession('dave');

// توافق قديم: منشور بلا editedAt/pinnedCommentId/hiddenByMe
await storage.put('post:legacy',{id:'legacy',author:'bob',text:'منشور قديم',likes:[],
  comments:[{id:'lc1',author:'alice',text:'تعليق قديم',createdAt:1000002,replies:[{id:'lr1',author:'bob',text:'رد قديم',createdAt:1000003}]}],
  createdAt:1000001});
await storage.put('postIds',['legacy']);
let feed=await feedOf(ta);
check('Legacy post exposes null editedAt/pinnedCommentId and hiddenByMe=false',
  feed[0].id==='legacy'&&feed[0].editedAt===null&&feed[0].pinnedCommentId===null&&feed[0].hiddenByMe===false);
check('Legacy comments carry pinned=false incl replies',
  feed[0].comments[0].pinned===false&&feed[0].comments[0].replies[0].pinned===false);

// ---- 1) تعديل منشوري ----
const mine=(await post('/api/posts',{token:ta,text:'نص أصلي'})).data.post;
check('New post editedAt null',mine.editedAt===null);
check('Non-owner cannot edit',(await post('/api/post-edit',{token:tb,postId:mine.id,text:'عبث'})).status===403);
check('Edit without auth rejected',(await post('/api/post-edit',{token:'bad',postId:mine.id,text:'x'})).status===401);
check('Edit missing post 404',(await post('/api/post-edit',{token:ta,postId:'nope',text:'x'})).status===404);
check('Edit non-string text rejected',(await post('/api/post-edit',{token:ta,postId:mine.id,text:42})).status===400);
check('Edit over 50000 rejected',(await post('/api/post-edit',{token:ta,postId:mine.id,text:'x'.repeat(50001)})).status===400);
check('Edit cannot empty text-only post',(await post('/api/post-edit',{token:ta,postId:mine.id,text:'   '})).status===400);
const beforeEdit=Date.now();
const edited=await post('/api/post-edit',{token:ta,postId:mine.id,text:'  نص معدّل  '});
check('Owner edits with trim and editedAt',
  edited.status===200&&edited.data.post.text==='نص معدّل'&&
  edited.data.post.editedAt>=beforeEdit&&edited.data.post.editedAt<=Date.now());
feed=await feedOf(tb);
check('editedAt visible in feed',feed.find(p=>p.id===mine.id)?.editedAt===edited.data.post.editedAt);
const single=(await get('/api/post?token='+tb+'&postId='+mine.id)).data.post;
check('editedAt visible in single post',single.editedAt===edited.data.post.editedAt&&single.text==='نص معدّل');

const imagePost=(await post('/api/posts',{token:ta,text:'مع صورة',image:'https://example.com/x.png'})).data.post;
check('Edit can empty text when media present',
  (await post('/api/post-edit',{token:ta,postId:imagePost.id,text:''})).status===200);
const pollPost=(await post('/api/posts',{token:ta,text:'سؤال',poll:{question:'أم؟',options:['أ','ب'],durationHours:24}})).data.post;
check('Edit can empty text when poll present',
  (await post('/api/post-edit',{token:ta,postId:pollPost.id,text:''})).status===200);
await post('/api/post-archive',{token:ta,postId:imagePost.id,archived:true});
check('Edit archived rejected',(await post('/api/post-edit',{token:ta,postId:imagePost.id,text:'جديد'})).status===400);
await post('/api/post-archive',{token:ta,postId:imagePost.id,archived:false});

// ---- 2) إخفاء من موجزي ----
const bobPost=(await post('/api/posts',{token:tb,text:'منشور بوب للإخفاء'})).data.post;
check('Hide requires boolean',(await post('/api/post-hide',{token:ta,postId:bobPost.id,hidden:'yes'})).status===400);
check('Hide missing post 404',(await post('/api/post-hide',{token:ta,postId:'nope',hidden:true})).status===404);
check('Hide without auth rejected',(await post('/api/post-hide',{token:'bad',postId:bobPost.id,hidden:true})).status===401);
check('Alice hides bob post',(await post('/api/post-hide',{token:ta,postId:bobPost.id,hidden:true})).status===200);
await post('/api/post-hide',{token:ta,postId:bobPost.id,hidden:true});
check('Hidden list deduped',(await storage.get('hiddenPosts:alice')).filter(id=>id===bobPost.id).length===1);
feed=await feedOf(ta);
check('Feed excludes hidden post',!feed.some(p=>p.id===bobPost.id));
check('Other user feed still shows it',(await feedOf(tc)).some(p=>p.id===bobPost.id));
const bobProfile=(await get('/api/posts?token='+ta+'&page=1&author=bob')).data.posts;
const inProfile=bobProfile.find(p=>p.id===bobPost.id);
check('Author profile still shows hidden post with hiddenByMe=true',!!inProfile&&inProfile.hiddenByMe===true);
check('Single post still reachable with hiddenByMe=true',
  (await get('/api/post?token='+ta+'&postId='+bobPost.id)).data.post.hiddenByMe===true);
check('Unhide works',(await post('/api/post-hide',{token:ta,postId:bobPost.id,hidden:false})).status===200);
check('Feed shows post again after unhide',(await feedOf(ta)).some(p=>p.id===bobPost.id));
check('Unhide missing post is ok cleanup',(await post('/api/post-hide',{token:ta,postId:'gone',hidden:false})).status===200);
// حد 500
await storage.put('hiddenPosts:alice',Array.from({length:500},(_,i)=>'fake-'+i));
check('Hide beyond 500 rejected',(await post('/api/post-hide',{token:ta,postId:bobPost.id,hidden:true})).status===400);
await storage.put('hiddenPosts:alice',[]);

// ---- 3) تثبيت تعليق ----
const host=(await post('/api/posts',{token:tb,text:'منشور التعليقات'})).data.post;
const c1=(await post('/api/post-comment',{token:ta,postId:host.id,text:'أول تعليق'})).data.comment;
const c2=(await post('/api/post-comment',{token:tc,postId:host.id,text:'تعليق كارول'})).data.comment;
const c3=(await post('/api/post-comment',{token:tb,postId:host.id,text:'تعليق بوب'})).data.comment;
check('New comment response pinned=false',c1.pinned===false);
check('Non-owner cannot pin comment',
  (await post('/api/post-comment-pin',{token:ta,postId:host.id,commentId:c1.id,pinned:true})).status===403);
check('Pin comment requires boolean',
  (await post('/api/post-comment-pin',{token:tb,postId:host.id,commentId:c1.id,pinned:'yes'})).status===400);
check('Pin missing comment 404',
  (await post('/api/post-comment-pin',{token:tb,postId:host.id,commentId:'nope',pinned:true})).status===404);
check('Pin missing post 404',
  (await post('/api/post-comment-pin',{token:tb,postId:'nope',commentId:c1.id,pinned:true})).status===404);
const pinRes=await post('/api/post-comment-pin',{token:tb,postId:host.id,commentId:c2.id,pinned:true});
check('Owner pins comment',pinRes.status===200&&pinRes.data.pinned===true&&pinRes.data.pinnedCommentId===c2.id);
await post('/api/comment-reply',{token:ta,postId:host.id,commentId:c2.id,text:'رد على المثبت'});
feed=await feedOf(ta);
const hostInFeed=feed.find(p=>p.id===host.id);
check('Pinned comment first in feed with pinned flag',
  hostInFeed.comments[0].id===c2.id&&hostInFeed.comments[0].pinned===true&&
  hostInFeed.comments.filter(c=>c.pinned).length===1&&hostInFeed.pinnedCommentId===c2.id);
check('Reply to pinned comment pinned=false',hostInFeed.comments[0].replies[0].pinned===false);
const interactions=(await get('/api/post-interactions?token='+ta+'&postId='+host.id+'&kind=comments')).data;
check('Pinned comment first in interactions panel',
  interactions.comments[0].id===c2.id&&interactions.comments[0].pinned===true&&
  interactions.comments.slice(1).every(c=>c.pinned===false));
await post('/api/post-comment-pin',{token:tb,postId:host.id,commentId:c1.id,pinned:true});
feed=await feedOf(ta);
const host2=feed.find(p=>p.id===host.id);
check('Pinning another replaces (only one pinned)',
  host2.comments[0].id===c1.id&&host2.comments.filter(c=>c.pinned).length===1&&host2.pinnedCommentId===c1.id);
await post('/api/post-comment-pin',{token:tb,postId:host.id,commentId:c3.id,pinned:false});
check('Unpinning non-pinned keeps current pin',
  (await storage.get('post:'+host.id)).pinnedCommentId===c1.id);
const unpin=await post('/api/post-comment-pin',{token:tb,postId:host.id,commentId:c1.id,pinned:false});
check('Unpin clears pinnedCommentId',unpin.data.pinned===false&&unpin.data.pinnedCommentId===null);
await post('/api/post-archive',{token:tb,postId:host.id,archived:true});
check('Pin comment on archived rejected',
  (await post('/api/post-comment-pin',{token:tb,postId:host.id,commentId:c1.id,pinned:true})).status===400);
await post('/api/post-archive',{token:tb,postId:host.id,archived:false});

// ---- 4) جدولة منشور ----
const now=Date.now();
for(const [label,publishAt] of [
  ['past',now-1000],['under a minute',now+30000],['over 30 days',now+31*24*3600000],
  ['string',String(now+3600000)],['float',now+3600000.5],['boolean',true]
])
  check('Invalid publishAt rejected: '+label,
    (await post('/api/posts',{token:tb,text:'مجدول',publishAt})).status===400);

const schedAt=Date.now()+3600000;
const sched=await post('/api/posts',{token:tb,text:'منشور مجدول لبوب',publishAt:schedAt});
check('Scheduled post created',sched.status===200&&sched.data.scheduled===true&&
  sched.data.publishAt===schedAt&&sched.data.post.publishAt===schedAt&&sched.data.post.scheduled===true);
const schedId=sched.data.post.id;
check('Scheduled not in postIds',!(await storage.get('postIds')).includes(schedId));
check('Scheduled has no notification job',await storage.get('post-notify:'+schedId)===undefined);
check('Scheduled absent from author feed',!(await feedOf(tb)).some(p=>p.id===schedId));
check('Scheduled absent from other feed',!(await feedOf(ta)).some(p=>p.id===schedId));
const bobProfile2=(await get('/api/posts?token='+tb+'&page=1&author=bob')).data.posts;
check('Scheduled absent from author profile',!bobProfile2.some(p=>p.id===schedId));
check('Scheduled single-post lookup 404 for others',
  (await get('/api/post?token='+ta+'&postId='+schedId)).status===404);
check('Cannot like scheduled post',
  (await post('/api/post-like',{token:ta,postId:schedId})).status===404);
check('Cannot comment on scheduled post',
  (await post('/api/post-comment',{token:ta,postId:schedId,text:'مبكر'})).status===404);
for(let i=0;i<8;i++)await room.alarm();
check('No notification before scheduled time',
  !(await storage.get('notifications:alice')||[]).some(n=>n.postId===schedId));

const bobSched=(await get('/api/scheduled-posts?token='+tb)).data.posts;
check('Owner scheduled list contains post with publishAt',
  bobSched.length===1&&bobSched[0].id===schedId&&bobSched[0].publishAt===schedAt&&bobSched[0].scheduled===true);
check('Other user scheduled list empty of it',
  !(await get('/api/scheduled-posts?token='+ta)).data.posts.some(p=>p.id===schedId));
check('Scheduled list requires auth',(await get('/api/scheduled-posts?token=bad')).status===401);
check('Non-owner cannot cancel scheduled',
  (await post('/api/scheduled-post-cancel',{token:ta,postId:schedId})).status===403);
check('Cancel missing scheduled 404',
  (await post('/api/scheduled-post-cancel',{token:tb,postId:'nope'})).status===404);

// تعديل مجدول من صاحبه
const schedEdit=await post('/api/post-edit',{token:tb,postId:schedId,text:'مجدول معدّل'});
check('Owner can edit scheduled post',
  schedEdit.status===200&&schedEdit.data.post.text==='مجدول معدّل'&&
  schedEdit.data.post.scheduled===true&&schedEdit.data.post.editedAt>0);

// استطلاع مجدول: نهايته من وقت النشر
const pollSchedAt=Date.now()+24*3600000;
const pollSched=await post('/api/posts',{token:tb,text:'',publishAt:pollSchedAt,
  poll:{question:'غدًا؟',options:['نعم','لا'],durationHours:24}});
check('Scheduled poll endsAt shifted to publish time',
  Math.abs(pollSched.data.post.poll.endsAt-(pollSchedAt+24*3600000))<60000);
check('Cancel scheduled poll',
  (await post('/api/scheduled-post-cancel',{token:tb,postId:pollSched.data.post.id})).status===200);

// إلغاء ثم محاكاة استحقاق: لا يُنشر
const cancelMe=(await post('/api/posts',{token:tb,text:'سيُلغى',publishAt:Date.now()+7200000})).data.post;
check('Owner cancels scheduled',
  (await post('/api/scheduled-post-cancel',{token:tb,postId:cancelMe.id})).status===200);
check('Cancelled removed from list',
  !(await get('/api/scheduled-posts?token='+tb)).data.posts.some(p=>p.id===cancelMe.id));

// النشر الكسول عند الاستحقاق عبر GET /api/posts
const storedSched=await storage.get('scheduledPost:'+schedId);
const createdBefore=storedSched.createdAt;
storedSched.publishAt=Date.now()-1000;
await storage.put('scheduledPost:'+schedId,storedSched);
const index=await storage.get('scheduledIndex');
index.find(e=>e.id===schedId).publishAt=Date.now()-1000;
await storage.put('scheduledIndex',index);
const publishMoment=Date.now();
feed=await feedOf(ta);
const publishedPost=feed.find(p=>p.id===schedId);
check('Due scheduled published lazily into feed',!!publishedPost&&publishedPost.text==='مجدول معدّل');
check('createdAt is publish time, publishAt removed',
  publishedPost.createdAt>=publishMoment&&publishedPost.createdAt>createdBefore&&
  publishedPost.publishAt===undefined&&publishedPost.scheduled===undefined);
check('Published enters postIds once',
  (await storage.get('postIds')).filter(id=>id===schedId).length===1);
check('Scheduled storage cleaned after publish',
  await storage.get('scheduledPost:'+schedId)===undefined&&
  !(await get('/api/scheduled-posts?token='+tb)).data.posts.some(p=>p.id===schedId));
await feedOf(ta);
check('Second feed fetch does not duplicate',
  (await storage.get('postIds')).filter(id=>id===schedId).length===1);
for(let i=0;i<10;i++)await room.alarm();
check('Notification sent after scheduled publish',
  (await storage.get('notifications:alice')||[]).some(n=>n.postId===schedId&&n.type==='new-post'));

// حد 20 مجدولة لكل مستخدم
for(let i=0;i<20;i++){
  const r=await post('/api/posts',{token:td,text:'مجدول '+i,publishAt:Date.now()+7200000+i*60000});
  assert.equal(r.status,200,'scheduled #'+i);
}
check('21st scheduled rejected',
  (await post('/api/posts',{token:td,text:'زائد',publishAt:Date.now()+7200000})).status===400);
check('Scheduled list capped at 20',
  (await get('/api/scheduled-posts?token='+td)).data.posts.length===20);

// حد تعديل معقول: 429 بعد تجاوز الحد في الدقيقة (المحاولات المرفوضة تُحسب أيضًا)
let sawRateLimit=false;
for(let i=0;i<25;i++){
  const r=await post('/api/post-edit',{token:tc,postId:host.id,text:'x'});
  if(r.status===429){sawRateLimit=true;break;}
  assert.equal(r.status,403);
}
check('Edit rate limit eventually 429',sawRateLimit);

// /health
const health=await worker.default.fetch(new Request('https://unit.example/health'),{});
check('Health version V14.04-Features',(await health.json()).version==='V14.04-Features');

// scheduled() في export default: ينشر المستحق حتى وبوابة الكتالوج مغلقة،
// ومن دون أي endpoint داخلي (RPC مباشر على الـ Durable Object).
const cronPost=(await post('/api/posts',{token:tb,text:'مجدول للكرون',publishAt:Date.now()+3600000})).data.post;
const cronStored=await storage.get('scheduledPost:'+cronPost.id);
cronStored.publishAt=Date.now()-1000;
await storage.put('scheduledPost:'+cronPost.id,cronStored);
const cronIndex=await storage.get('scheduledIndex');
cronIndex.find(e=>e.id===cronPost.id).publishAt=Date.now()-1000;
await storage.put('scheduledIndex',cronIndex);
const waits=[];
const fakeCtx={waitUntil(p){waits.push(p);}};
const fakeEnv={
  CLOUD_CATALOG_AUTO_ENABLED:'no',
  SIGNALING:{idFromName:()=>'global-room',get:()=>room}
};
await worker.default.scheduled({cron:'0 0 * * *'},fakeEnv,fakeCtx);
await Promise.all(waits.splice(0));
check('Wrong cron does not publish',await storage.get('post:'+cronPost.id)===undefined);
await worker.default.scheduled({cron:'*/5 * * * *'},fakeEnv,fakeCtx);
await Promise.all(waits.splice(0));
check('Cron publishes due scheduled despite catalog gate off',
  !!(await storage.get('post:'+cronPost.id))&&await storage.get('scheduledPost:'+cronPost.id)===undefined);
check('Cron-published enters postIds',(await storage.get('postIds')).includes(cronPost.id));
check('publishDueScheduledPosts idempotent',await room.publishDueScheduledPosts()===0);

console.log('ALL POST FEATURES 2 TESTS PASSED');
