import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {JSDOM,VirtualConsole} from 'jsdom';
const root=path.resolve(import.meta.dirname,'../..'),pub=path.join(root,'cloudflare-site/public');
const read=f=>fs.readFileSync(path.join(pub,f),'utf8');
const html=read('index.html'),app=read('app.js'),css=read('native-parity.css');
const dom=new JSDOM(html,{url:'https://example.test/',runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:new VirtualConsole()});
const w=dom.window,d=w.document;
w.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});
w.setTimeout=()=>1;w.setInterval=()=>1;w.clearTimeout=()=>{};w.clearInterval=()=>{};w.queueMicrotask=()=>{};
w.alert=()=>{};w.confirm=()=>true;w.HTMLElement.prototype.scrollIntoView=function(){};
w.Audio=class{play(){return Promise.resolve();}pause(){}load(){}};
w.AbortController=AbortController;
let requests=[],mode='data',postFixtures=[];
w.fetch=async(url,opts={})=>{
 requests.push({url,opts});
 if(mode==='network')throw new w.TypeError('Failed to fetch');
 if(mode==='401')return new Response(JSON.stringify({error:'الجلسة منتهية'}),{status:401});
 const target=String(url).split('?')[0];
 if(target.startsWith('/knowledge/'))return new Response(fs.readFileSync(path.join(pub,target)));
 if(target==='/api/posts')return Response.json({ok:true,posts:postFixtures});
 if(target==='/api/football')return Response.json({ok:true,matches:[{home:'<img src=x onerror=boom()>',away:'B',league:'Test',startsAt:1790000000000,status:'scheduled'}],channels:Array.from({length:20},(_,i)=>({id:'sports-'+(i+1),name:'beIN SPORTS '+(i+1),category:'beIN SPORTS (1080P)',provider:'YTV PRO',format:'ytv',enabled:true,streamUrl:String(9001+i)}))});
 return Response.json({ok:true,users:[],friends:[],requests:[],notifications:[],stories:[],voices:[]});
};
w.eval(read('icons.js'));
const index=app.indexOf('})();\n\n\n/* ===== دعم التثبيت في Android وPWA، الإصدار V13.28');
w.eval(app.slice(0,index)+'window.__webTest={api,restoreSavedLogin,showPage,loadPosts,setSession(){token="fixture";me={username:"fixture"}}};'+app.slice(index));
w.eval(read('ytv-web-launch.js'));
w.eval(read('web-modules.js'));
const tick=async()=>{for(let i=0;i<10;i++)await new Promise(r=>setImmediate(r));};
// يجب أن تصل كل وجهات التنقل الحالية والجديدة؛ وأول تطابق من اليمين يوافق التطبيق الأصلي.
const buttons=[...d.querySelectorAll('.premium-nav .nav-btn')];
assert.deepEqual(buttons.map(b=>b.dataset.page),['homePage','messagesPage','profilePage','quranPage','hadithPage','azkarPage','sportsPage','youtubePage','morePage']);
assert.ok(buttons.every(b=>d.getElementById(b.dataset.page)));
const before=d.querySelector('.active-page').id;
assert.equal(w.__webTest.showPage(undefined),false);assert.equal(d.querySelector('.active-page').id,before);
d.getElementById('railMoreBtn').click();assert.equal(d.querySelector('.active-page').id,'morePage');
assert.equal(d.getElementById('webAdminGo').hidden,true);
assert.ok(!read('style.css').includes('html.mobile-device'));
assert.ok(!html.includes('mobile-final-clean')&&!html.includes('atta-native-parity-web-only'));
assert.match(css,/flex:0 0 66px/);assert.match(css,/height:62px/);assert.match(css,/prefers-reduced-motion/);
// يُنسخ كل مسار أيقونة ويب من رسم Android المتجهي المطابق له تمامًا.
for(const file of fs.readdirSync(path.join(root,'android-native/app/src/main/res/drawable')).filter(f=>f.startsWith('atta_ic_')&&f.endsWith('.xml'))){
 const xml=fs.readFileSync(path.join(root,'android-native/app/src/main/res/drawable',file),'utf8');
 const name=file.slice(8,-4).replaceAll('_','-');const svg=w.AttaIcons.icon(name);
 const svgNode=d.createElement('div');svgNode.innerHTML=svg;const paths=svgNode.querySelectorAll('path');
 const nativePaths=[...xml.matchAll(/<path\b[^>]*>/g)];assert.equal(paths.length,nativePaths.length);
 nativePaths.forEach(([tag],i)=>{
  const attr=name=>tag.match(new RegExp('android:'+name+'="([^"<]*)"'))?.[1];
  assert.equal(paths[i].getAttribute('d'),attr('pathData'),name+' geometry');
  assert.equal(paths[i].getAttribute('fill'),['#00000000','@android:color/transparent'].includes(attr('fillColor'))?'none':'currentColor',name+' fill');
  assert.equal(paths[i].getAttribute('stroke'),attr('strokeColor')&&!['#00000000','@android:color/transparent'].includes(attr('strokeColor'))?'currentColor':'none',name+' stroke');
 });
}
// تحافظ إخفاقات الاتصال الفعلية على تسجيل الدخول المحفوظ؛ ولا يمسح بياناته إلا رفض صريح للمصادقة.
const key='tawasol_alatta_session_v1';w.localStorage.setItem(key,JSON.stringify({token:'fixture'}));mode='network';requests=[];
assert.equal(await w.__webTest.restoreSavedLogin(),false);assert.ok(w.localStorage.getItem(key));assert.equal(requests.length,2);
requests=[];await assert.rejects(w.__webTest.api('/api/posts',{method:'POST',body:'{}'}));assert.equal(requests.length,1,'POST is never replayed');
mode='401';assert.equal(await w.__webTest.restoreSavedLogin(),false);assert.equal(w.localStorage.getItem(key),null);mode='data';
// اعرض تفاعلات الموجز الفعلية، مع الحفاظ على الرمز التعبيري المختار والترتيب الأصلي المعتمد.
w.__webTest.setSession();
postFixtures=['','like','love','angry'].map((myReaction,i)=>({id:'reaction-'+i,author:'fixture',authorInfo:{username:'fixture',fullName:'اختبار'},myReaction,createdAt:Date.now(),likes:[],comments:[],text:'اختبار التفاعلات'}));
await w.__webTest.loadPosts();
const symbols=[...d.querySelectorAll('[data-react-main]')];
assert.equal(symbols[0].querySelector('svg path').getAttribute('fill'),'none');
assert.equal(symbols[1].querySelector('svg path').getAttribute('fill'),'currentColor');
assert.equal(symbols[2].textContent,'❤️أحببته');assert.equal(symbols[3].textContent,'😡أغضبني');
assert.deepEqual([...d.querySelector('[data-reaction-picker]').querySelectorAll('[data-reaction]')].map(b=>b.dataset.reaction),['love','haha','wow','sad','angry']);
assert.equal(d.querySelector('[data-post="reaction-0"]').querySelectorAll('[data-share-post]').length,1,'one native-style share action');
postFixtures=[];
// استخدم الفهارس الأصلية كاملة؛ بلا نص مختصر أو بديل مختلق.
const azkar=JSON.parse(read('knowledge/azkar.json'));assert.equal(azkar.find(g=>g.id==='morning').entries.length,39);assert.equal(azkar.find(g=>g.id==='evening').entries.length,37);
for(const id of ['morning','evening']){
 const entries=azkar.find(g=>g.id===id).entries;
 assert.deepEqual(entries.slice(0,7).map(e=>e.id),['fatiha','kursi','baqarah-ending','ikhlas','falaq','nas','kingdom']);
 assert.deepEqual(entries.slice(28,32).map(e=>e.id),['tawhid','trust-refuge-abu-darda','tasbih','all-good']);
 assert.deepEqual(entries.slice(31).map(e=>e.id),['all-good','lasting-blessing',...(id==='morning'?['knowledge']:[]),'hawqala','four-phrases','beloved-words','repent-day',...(id==='morning'?['tawhid-day']:[])]);
 assert.deepEqual(['hawqala','four-phrases','beloved-words','salawat-daily','tawhid','tasbih','repent-day'].map(key=>entries.find(e=>e.id===key).target),[10,10,10,10,100,100,100]);
 assert.equal(entries.find(e=>e.id==='worry-debt').target,3);
 assert.ok(entries.find(e=>e.id==='worry-debt').text.includes('قَهْرِ الرِّجَالِ'));
 assert.equal(entries.find(e=>e.id==='beloved-words').title,'كلمتان حبيبتان إلى الرحمن');
 assert.equal(entries.find(e=>e.id==='beloved-words').text,'سُبْحَانَ اللَّهِ وَبِحَمْدِهِ، سُبْحَانَ اللَّهِ الْعَظِيمِ');
 assert.equal(entries.find(e=>e.id==='beloved-words').target,10);
 assert.equal(entries.find(e=>e.id==='tawhid').target,100);
 assert.equal(entries.filter(e=>e.id==='salawat-daily').length,1);
 assert.equal(entries.filter(e=>e.id==='repent-day').length,1);
 assert.equal(new Set(entries.map(e=>e.id)).size,entries.length);
 assert.equal(entries[23].id,'salawat-daily');
 assert.ok(entries.every(e=>e.target>=1));
 assert.ok(entries.find(e=>e.id==='trust-refuge-abu-darda').source.includes('ضعيف'));
}
w.AttaWeb.navigate('azkarPage');await tick();assert.equal(d.querySelectorAll('[data-dhikr-group]').length,6);
const counter=d.querySelector('[data-dhikr-count]');counter.click();assert.ok(counter.textContent.startsWith('1 /'));
d.querySelector('[data-dhikr-reset]').click();assert.ok(d.querySelector('[data-dhikr-count]').textContent.startsWith('0 /'));
w.AttaWeb.navigate('hadithPage');await tick();assert.equal(d.querySelectorAll('[data-hadith-book]').length,4);
d.querySelector('[data-hadith-book="nawawi"]').click();await tick();assert.equal(d.querySelectorAll('[data-share-hadith]').length,32);
requests=[];d.querySelector('[data-share-hadith]').click();await tick();
assert.equal(d.querySelector('.active-page').id,'homePage');assert.ok(d.getElementById('postText').value.includes('الأربعون النووية'));
assert.ok(!requests.some(r=>r.opts.method==='POST'),'share prepares draft, never silently publishes');
w.AttaWeb.navigate('hadithPage');d.getElementById('hadithSearch').value='الأعمال بالنيات';d.getElementById('hadithSearchBtn').click();await tick();assert.ok(d.querySelectorAll('[data-share-hadith]').length>0,'full-book normalized search returns real hadith');
w.AttaWeb.navigate('quranPage');assert.equal(d.querySelectorAll('#quranMount iframe').length,1);w.AttaWeb.navigate('homePage');w.AttaWeb.navigate('quranPage');assert.equal(d.querySelectorAll('#quranMount iframe').length,1);
w.AttaWeb.navigate('sportsPage');await tick();assert.equal(d.querySelectorAll('#footballResults img').length,0,'channel/match text is escaped');
assert.equal(d.querySelectorAll('.sports-channel-card').length,20,'all synced channels appear');
assert.equal(d.querySelector('[data-sports-tab]').textContent,'القنوات','channels are the first tab');
assert.equal(d.querySelector('.sports-tab.selected').textContent,'القنوات');
assert.ok(!d.querySelector('#footballResults').textContent.includes('YTV'),'legacy provider labels stay out of channel cards');
assert.deepEqual([...d.querySelectorAll('[data-ytv-launch]')].slice(0,3).map(b=>b.dataset.ytvLaunch),['sports-1','sports-2','sports-3'],'YTV channels use numeric ordering');
assert.equal(d.querySelectorAll('[data-ytv-launch]').length,20,'YTV channels offer direct app launch links');
d.querySelector('[data-sports-favorite="sports-1"]').click();d.querySelector('[data-sports-tab="المفضلة"]').click();
assert.equal(d.querySelectorAll('.sports-channel-card').length,1,'favorites filter works');
d.querySelector('[data-sports-tab="المباريات"]').click();
assert.equal(d.querySelectorAll('#footballResults img').length,0,'match names remain escaped after selecting matches');
assert.ok(d.querySelector('#footballResults').textContent.includes('<img src=x onerror=boom()>'));

const generated=path.join(pub,'knowledge/generated');
const manifest=JSON.parse(read('knowledge/generated/hadith/books.json'));assert.equal(manifest.total,14006);
let total=0;for(const book of manifest.books){let count=0;for(let page=0;page<Math.ceil(book.count/32);page++)count+=JSON.parse(read(`knowledge/generated/hadith/${book.id}/${page}.json`)).length;assert.equal(count,book.count);total+=count;}assert.equal(total,14006);
for(let p=1;p<=604;p++)assert.ok(fs.statSync(path.join(generated,'mushaf',String(p).padStart(3,'0')+'.svg')).size>1000);
const provenance=JSON.parse(read('knowledge/generated/provenance.json'));
assert.equal(provenance.azkarSourceSha256,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'android-native/app/src/main/java/com/alatta/nativeapp/AzkarCatalog.kt'))).digest('hex'));
assert.match(read('knowledge/generated/quran.html'),/linkedPage/);
assert.ok(!fs.existsSync(path.join(generated,'.export.db')));
assert.ok(read('sw.js').includes('u.pathname.startsWith("/knowledge/generated/")'));
console.log('PASS: native navigation/icons, invalid target recovery, safe session restore, GET/POST retry, 6 Azkar groups/counters, all 14006 hadiths/search/share, 604 Quran pages, escaped football, single reader, on-demand assets');
dom.window.close();
