import fs from 'node:fs';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const source=fs.readFileSync(new URL('../cloudflare-site/src/worker.js',import.meta.url),'utf8')
  .replace('import { DurableObject } from "cloudflare:workers";', 'class DurableObject {}');
const {SignalingRoom}=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(source));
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

for(const name of ['alice','bob','carol'])
  await storage.put('user:'+name,{username:name,displayName:name,email:name+'@test.example',createdAt:1000000});
await storage.put('usernames',['alice','bob','carol']);
const ta=await room.createSession('alice'),tb=await room.createSession('bob'),tc=await room.createSession('carol');

// منشور قديم بلا poll يبقى متوافقًا
await storage.put('post:legacy',{id:'legacy',author:'bob',text:'منشور قديم',likes:[],comments:[],createdAt:1000001});
await storage.put('postIds',['legacy']);
let feed=(await get('/api/posts?token='+ta)).data.posts;
check('Legacy post has no poll and pinned=false',feed[0].id==='legacy'&&feed[0].poll===undefined&&feed[0].pinned===false);

// إنشاء استطلاع صالح بنص فارغ
const created=await post('/api/posts',{token:ta,text:'',poll:{question:'أفضل وقت؟',options:['صباحًا','مساءً'],durationHours:24}});
check('Poll post created with empty text',created.status===200&&created.data.post.poll.question==='أفضل وقت؟');
const pollId=created.data.post.id;
check('Poll summary shape without voter names',
  created.data.post.poll.totalVotes===0&&created.data.post.poll.myVote===null&&
  created.data.post.poll.options.length===2&&created.data.post.poll.options[0].id==='1'&&
  created.data.post.poll.options[0].count===0&&!('votes' in created.data.post.poll.options[0])&&
  Math.abs(created.data.post.poll.endsAt-Date.now()-24*3600000)<60000);
check('Stored poll keeps internal votes arrays',
  Array.isArray((await storage.get('post:'+pollId)).poll.options[0].votes));

// استطلاعات غير صالحة
const invalidPolls=[
  ['one option',{question:'س؟',options:['أ']}],
  ['five options',{question:'س؟',options:['أ','ب','ج','د','ه']}],
  ['duplicate after trim',{question:'س؟',options:['نعم',' نعم ']}],
  ['empty question',{question:'  ',options:['أ','ب']}],
  ['long question',{question:'x'.repeat(281),options:['أ','ب']}],
  ['empty option',{question:'س؟',options:['أ',' ']}],
  ['long option',{question:'س؟',options:['أ','x'.repeat(81)]}],
  ['duration zero',{question:'س؟',options:['أ','ب'],durationHours:0}],
  ['duration too long',{question:'س؟',options:['أ','ب'],durationHours:169}],
  ['duration fraction',{question:'س؟',options:['أ','ب'],durationHours:1.5}],
  ['duration string',{question:'س؟',options:['أ','ب'],durationHours:'24'}],
  ['options not array',{question:'س؟',options:'أ'}],
  ['poll not object','نص']
];
for(const [label,poll] of invalidPolls)
  check('Invalid poll rejected: '+label,(await post('/api/posts',{token:ta,text:'',poll})).status===400);
check('Empty post without poll still rejected',(await post('/api/posts',{token:ta,text:''})).status===400);

// التصويت وتغيير الصوت
let vote=await post('/api/post-poll-vote',{token:tb,postId:pollId,optionId:'1'});
check('Vote counted',vote.status===200&&vote.data.poll.totalVotes===1&&vote.data.poll.myVote==='1'&&vote.data.poll.options[0].count===1);
vote=await post('/api/post-poll-vote',{token:tb,postId:pollId,optionId:'2'});
check('Vote change moves the vote',vote.data.poll.totalVotes===1&&vote.data.poll.myVote==='2'&&
  vote.data.poll.options[0].count===0&&vote.data.poll.options[1].count===1);
check('Invalid option rejected',(await post('/api/post-poll-vote',{token:tb,postId:pollId,optionId:'9'})).status===400);
check('Vote on non-poll rejected',(await post('/api/post-poll-vote',{token:tb,postId:'legacy',optionId:'1'})).status===400);
check('Vote without auth rejected',(await post('/api/post-poll-vote',{token:'bad',postId:pollId,optionId:'1'})).status===401);

// عدم تسريب أسماء المصوتين في أي استجابة مرئية
await post('/api/post-save',{token:tc,postId:pollId});
const share=await post('/api/post-share',{token:tc,postId:pollId,text:'شارك رأيك'});
check('Share created',share.status===200);
const views={
  feed:(await get('/api/posts?token='+tc)).data,
  single:(await get('/api/post?token='+tc+'&postId='+pollId)).data,
  saved:(await get('/api/saved-posts?token='+tc)).data,
  profile:(await get('/api/posts?token='+tc+'&page=1&author=alice')).data,
  explore:(await get('/api/explore?token='+tc+'&q='+encodeURIComponent('أفضل'))).data
};
for(const [label,data] of Object.entries(views)){
  const json=JSON.stringify(data);
  check('No voter leak in '+label,!json.includes('"votes"'));
}
const sharedInFeed=views.feed.posts.find(p=>p.id===share.data.post.id);
check('Shared post carries safe poll summary',sharedInFeed?.sharedPost?.poll?.totalVotes===1&&
  !('votes' in sharedInFeed.sharedPost.poll.options[0]));

// انتهاء الاستطلاع
const stored=await storage.get('post:'+pollId);
stored.poll.endsAt=Date.now()-1000;
await storage.put('post:'+pollId,stored);
check('Vote after end rejected',(await post('/api/post-poll-vote',{token:tc,postId:pollId,optionId:'1'})).status===400);
stored.poll.endsAt=Date.now()+3600000;
await storage.put('post:'+pollId,stored);
await post('/api/post-archive',{token:ta,postId:pollId,archived:true});
check('Vote on archived poll rejected',(await post('/api/post-poll-vote',{token:tc,postId:pollId,optionId:'1'})).status===403);
await post('/api/post-archive',{token:ta,postId:pollId,archived:false});

// التثبيت: صلاحيات وواحد فقط وأول البروفايل
const a1=(await post('/api/posts',{token:ta,text:'منشور أليس الأول'})).data.post;
const a2=(await post('/api/posts',{token:ta,text:'منشور أليس الثاني'})).data.post;
const a3=(await post('/api/posts',{token:ta,text:'منشور أليس الثالث'})).data.post;
check('Non-owner cannot pin',(await post('/api/post-pin',{token:tb,postId:a1.id,pinned:true})).status===403);
check('Pin requires boolean',(await post('/api/post-pin',{token:ta,postId:a1.id,pinned:'yes'})).status===400);
check('Owner pins oldest post',(await post('/api/post-pin',{token:ta,postId:a1.id,pinned:true})).status===200);
let profile=(await get('/api/posts?token='+tb+'&page=1&limit=2&author=alice')).data;
check('Pinned first in profile page',profile.posts[0].id===a1.id&&profile.posts[0].pinned===true);
check('Pinned added above page limit',profile.posts.length===3);
const seen=new Set(profile.posts.map(p=>p.id));
let cursor=profile.nextCursor,guard=0;
while(cursor&&guard++<10){
  const page=(await get('/api/posts?token='+tb+'&page=1&limit=2&author=alice&before='+cursor)).data;
  for(const p of page.posts){check('No duplicate across pages: '+p.id,!seen.has(p.id));seen.add(p.id);}
  cursor=page.nextCursor;
}
check('Pagination covers all author posts',seen.has(a2.id)&&seen.has(a3.id)&&seen.has(pollId));
await post('/api/post-pin',{token:ta,postId:a2.id,pinned:true});
profile=(await get('/api/posts?token='+tb+'&page=1&limit=20&author=alice')).data;
check('Only one pinned per author',profile.posts.filter(p=>p.pinned).length===1&&profile.posts[0].id===a2.id);
await post('/api/post-pin',{token:ta,postId:a2.id,pinned:false});
profile=(await get('/api/posts?token='+tb+'&page=1&limit=20&author=alice')).data;
check('Unpin clears badge',profile.posts.every(p=>p.pinned===false));
await post('/api/post-pin',{token:ta,postId:a3.id,pinned:true});
await post('/api/post-archive',{token:ta,postId:a3.id,archived:true});
check('Archiving pinned clears pin',await storage.get('pinnedPost:alice')===undefined);
check('Pinning archived rejected',(await post('/api/post-pin',{token:ta,postId:a3.id,pinned:true})).status===400);
await post('/api/post-archive',{token:ta,postId:a3.id,archived:false});
await post('/api/post-pin',{token:ta,postId:a3.id,pinned:true});
await post('/api/post-delete',{token:ta,postId:a3.id});
check('Deleting pinned clears pin',await storage.get('pinnedPost:alice')===undefined);

// الكتم: استبعاد الموجز وبقاء البروفايل
const bobPost=(await post('/api/posts',{token:tb,text:'منشور بوب الجديد'})).data.post;
check('Cannot mute self',(await post('/api/user-mute',{token:ta,username:'alice',muted:true})).status===400);
check('Cannot mute missing user',(await post('/api/user-mute',{token:ta,username:'nobody',muted:true})).status===404);
check('Mute requires boolean',(await post('/api/user-mute',{token:ta,username:'bob',muted:'yes'})).status===400);
check('Mute bob',(await post('/api/user-mute',{token:ta,username:'bob',muted:true})).status===200);
await post('/api/user-mute',{token:ta,username:'bob',muted:true});
check('Muted list deduped',(await get('/api/muted-users?token='+ta)).data.muted.join()=== 'bob');
feed=(await get('/api/posts?token='+ta)).data.posts;
check('Feed excludes muted author',feed.every(p=>p.author!=='bob'));
const bobProfile=(await get('/api/posts?token='+ta+'&page=1&author=bob')).data.posts;
check('Muted author profile still visible',bobProfile.some(p=>p.id===bobPost.id));
const users=(await get('/api/users?token='+ta+'&q=bob')).data.users;
check('mutedByMe in user search',users.find(u=>u.username==='bob')?.mutedByMe===true);
check('mutedByMe in public profile',(await get('/api/profile-public?token='+ta+'&username=bob')).data.mutedByMe===true);

// إشعارات منشورات المكتوم تُتخطى، وغير المكتوم تصل
const carolPost=(await post('/api/posts',{token:tc,text:'منشور كارول'})).data.post;
const bobPost2=(await post('/api/posts',{token:tb,text:'منشور بوب آخر'})).data.post;
for(let i=0;i<30;i++)await room.alarm();
const aliceNotes=await storage.get('notifications:alice')||[];
check('No notification for muted author post',!aliceNotes.some(n=>n.postId===bobPost2.id));
check('Notification for non-muted author post',aliceNotes.some(n=>n.postId===carolPost.id));

await post('/api/user-mute',{token:ta,username:'bob',muted:false});
check('Unmute empties list',(await get('/api/muted-users?token='+ta)).data.muted.length===0);
feed=(await get('/api/posts?token='+ta)).data.posts;
check('Feed includes author again after unmute',feed.some(p=>p.author==='bob'));

console.log('ALL POST FEATURES TESTS PASSED');
