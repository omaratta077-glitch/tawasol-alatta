/* متصفح YouTube في Tawasol Alatta. يتولى المشغّل الرسمي لـYouTube الإعلانات. */
(()=>{
'use strict';
const btn=document.getElementById('attaYouTubeBtn');
if(!btn)return;
const overlay=document.createElement('div');
overlay.className='atta-youtube-overlay';
overlay.hidden=true;
overlay.setAttribute('role','dialog');
overlay.setAttribute('aria-modal','true');
overlay.setAttribute('aria-label','فيديوهات يوتيوب');
overlay.innerHTML=`<section class="atta-youtube-panel" dir="rtl"><div class="atta-youtube-heading"><h2>يوتيوب</h2><button class="atta-youtube-close" type="button" aria-label="إغلاق">×</button></div><form class="atta-youtube-form"><input type="search" placeholder="ابحث عن فيديو أو قناة" aria-label="ابحث في يوتيوب" maxlength="100"><button type="submit">بحث</button></form><h3 class="atta-yt-suggestions-title">اقتراحات</h3><div class="atta-yt-topics"><button type="button" data-q="تلاوة القرآن الكريم">قرآن</button><button type="button" data-q="أحاديث نبوية صحيحة شرح">أحاديث</button><button type="button" data-q="أذكار الصباح والمساء">الأذكار</button><button type="button" data-q="كرة القدم ملخص مباريات">رياضة</button><button type="button" data-q="أخبار الجزيرة اليوم">أخبار</button></div><p class="atta-youtube-error" role="status" aria-live="polite"></p><div class="atta-yt-results" aria-live="polite"></div><div class="atta-youtube-frame" id="attaYouTubeFrame" hidden></div><button class="atta-yt-more" type="button" hidden>عرض المزيد</button><p class="atta-youtube-note">التشغيل عبر مشغّل YouTube الرسمي؛ قد تظهر إعلانات يوتيوب. النتائج العامة ليست اقتراحات حسابك الشخصية.</p></section>`;
document.body.appendChild(overlay);
const panel=overlay.querySelector('.atta-youtube-panel');
const inlineMount=document.getElementById('youtubeInlineMount');
const mobile=window.matchMedia('(max-width:999px)');
let activePage=document.getElementById('appView')?.dataset.page||'homePage';
const inlineMode=()=>mobile.matches&&inlineMount&&!window.__attaAndroidYoutubeVideo;
function placePanel(){
 const inline=inlineMode();
 (inline?inlineMount:overlay).append(panel);
 panel.classList.toggle('atta-youtube-inline',!!inline);
 if(inline){overlay.hidden=true;document.body.style.overflow=overlay.dataset.oldOverflow||'';}
 if(inline&&activePage==='youtubePage')ensureLoaded();
}
function ensureLoaded(){if(!loadedOnce){loadedOnce=true;load();}}

const input=overlay.querySelector('input');
const frame=overlay.querySelector('#attaYouTubeFrame');
const error=overlay.querySelector('.atta-youtube-error');
const results=overlay.querySelector('.atta-yt-results');
const more=overlay.querySelector('.atta-yt-more');
let query='',nextPageToken='',loading=false,loadedOnce=false,seq=0,loadedVideos=[];
// تخدم لوحة ومشغّل واحدان العرض المضمّن على الهاتف والنافذة على الكمبيوتر.
const suggestions=document.createElement('div');suggestions.className='atta-yt-topics atta-yt-readers';
const topicSuggestions={
 'قرآن':['محمد صديق المنشاوي','محمود خليل الحصري','عبدالباسط عبدالصمد','مصطفى إسماعيل','محمد رفعت','علي جابر','بدر التركي','ماهر المعيقلي','خالد الجليل'],
 'أحاديث':['سمير مصطفى','إسحاق الحويني','مصطفى العدوي','محمد حسين يعقوب','محمد حسان','عبدالرزاق البدر'],
 'الأذكار':['أذكار الصباح','أذكار المساء','أذكار النوم','أذكار بعد الصلاة','حصن المسلم'],
 'أخبار':['الجزيرة مباشر','العربية أخبار','الجزيرة نت']
};
function showSuggestions(topic){
 suggestions.replaceChildren();
 for(const name of topicSuggestions[topic]||[]){
  const button=document.createElement('button');button.type='button';button.textContent=name;
  button.onclick=()=>{query=name;input.value=name;load();};suggestions.append(button);
 }
 suggestions.hidden=!suggestions.children.length;
 panel.querySelectorAll('[data-q]').forEach(button=>button.setAttribute('aria-pressed',String(button.textContent===topic)));
}
showSuggestions('قرآن');
panel.querySelector('.atta-yt-topics').after(suggestions);
panel.querySelector('.atta-youtube-form').after(frame);
// قائمة مشاركة ذهبية واحدة، بدلاً من الحقل اليدوي لشورتس.
const shareOverlay=document.createElement('div');
shareOverlay.className='atta-yt-share-options';
shareOverlay.style.cssText='position:fixed;inset:0;z-index:2147483600;display:none;align-items:center;justify-content:center;padding:16px;background:#000b';
shareOverlay.innerHTML='<section role="dialog" aria-modal="true" aria-label="مشاركة فيديو يوتيوب" dir="rtl" style="width:min(100%,390px);border:1px solid #E4E6EB;border-radius:12px;background:#ffffff;color:#050505;box-shadow:0 12px 28px rgba(0,0,0,.2);padding:18px;box-sizing:border-box;display:grid;gap:12px;font-family:inherit"><h3 style="margin:0">مشاركة فيديو يوتيوب</h3><p class="atta-yt-share-title" style="color:#050505;margin:0;overflow-wrap:anywhere"></p><button type="button" data-share="post" style="background:#E4E6EB;color:#050505;border:1px solid #E4E6EB;border-radius:12px;padding:12px;font:inherit">مشاركة كمنشور</button><button type="button" data-share="reels" style="background:#1877F2;color:#fff;border:1px solid #1877F2;border-radius:12px;padding:12px;font:inherit;font-weight:bold">مشاركة في الريلز</button><small style="color:#65676B">الريلز يقبل الفيديوهات القصيرة والطويلة إذا كان يوتيوب يسمح بالتضمين.</small><p class="atta-yt-share-message" role="status" aria-live="polite" style="margin:0;color:#E41E3F"></p><button type="button" data-share="cancel" style="color:#1877F2;background:transparent;border:0;padding:8px;font:inherit">إلغاء</button></section>';
document.body.append(shareOverlay);
const postChoice=shareOverlay.querySelector('[data-share=post]');
const reelsChoice=shareOverlay.querySelector('[data-share=reels]');
const cancelChoice=shareOverlay.querySelector('[data-share=cancel]');
const shareMessage=shareOverlay.querySelector('.atta-yt-share-message');
const shareVideoTitle=shareOverlay.querySelector('.atta-yt-share-title');
let selectedVideo=null,shareChecking=false;
function closeShareOptions(){if(shareChecking)return;selectedVideo=null;shareOverlay.style.display='none';}
function openShareOptions(video){
 if(!/^[A-Za-z0-9_-]{11}$/.test(video.id||''))return;
 selectedVideo=video;shareMessage.textContent='';
 shareVideoTitle.textContent=video.title||'فيديو يوتيوب';
 shareOverlay.style.display='flex';postChoice.focus();
}
cancelChoice.addEventListener('click',closeShareOptions);
shareOverlay.addEventListener('click',event=>{if(event.target===shareOverlay)closeShareOptions();});
postChoice.addEventListener('click',()=>{
 if(!selectedVideo||shareChecking)return;
 const video=selectedVideo;closeShareOptions();
 window.AttaWeb?.preparePost((video.title||'فيديو يوتيوب')+'\n[[alatta-youtube:'+video.id+']]');
});
reelsChoice.addEventListener('click',async()=>{
 if(!selectedVideo||shareChecking)return;
 const video=selectedVideo;
 shareChecking=true;postChoice.disabled=true;reelsChoice.disabled=true;
 shareMessage.textContent='جارٍ التحقق من إمكانية تضمين الفيديو...';
 try{
  const response=await fetch('/api/youtube-short?id='+encodeURIComponent(video.id));
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.ok)throw Error(data.error||'تعذر التحقق من الفيديو');
  if(!data.eligible){
   shareMessage.textContent='يوتيوب لا يسمح بتضمين هذا الفيديو. يمكنك مشاركته كمنشور.';
   return;
  }
  selectedVideo=null;shareOverlay.style.display='none';
  window.AttaWeb?.preparePost((video.title||'YouTube Short')+'\n[[alatta-youtube-short:'+video.id+']]');
 }catch(e){shareMessage.textContent=e.message||'تعذر التحقق من الفيديو';}
 finally{shareChecking=false;postChoice.disabled=false;reelsChoice.disabled=false;}
});
placePanel();mobile.addEventListener?.('change',placePanel);
document.addEventListener('atta:page',event=>{
 activePage=event.detail.pageId;
 if(inlineMode()&&activePage==='youtubePage')ensureLoaded();
 else if(inlineMode()){frame.hidden=true;frame.replaceChildren();}
});
function videoId(value){
 try{const u=new URL(value);const h=u.hostname.toLowerCase();let id='';if(['youtu.be','www.youtu.be'].includes(h))id=u.pathname.split('/')[1]||'';else if(['youtube.com','www.youtube.com','m.youtube.com','music.youtube.com','youtube-nocookie.com','www.youtube-nocookie.com'].includes(h)){if(u.pathname==='/watch')id=u.searchParams.get('v')||'';else if(/^\/(shorts|embed|live)\//.test(u.pathname))id=u.pathname.split('/')[2]||'';}return /^[a-zA-Z0-9_-]{11}$/.test(id)?id:null;}catch{return null;}
}

function openSwipePlayer(startIndex){
 const videos=loadedVideos.slice();
 if(!videos.length)return;
 const coverFrame=v=>{
  const f=window.AttaYouTubeEmbed.create(v.id,v.title||'فيديو يوتيوب');
  f.style.cssText='position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:100vw;height:56.25vw;border:0;z-index:1';
  return f;
 };
 const root=document.createElement('div');
 root.className='atta-yt-swipe';
 root.style.cssText='position:fixed;inset:0;z-index:9500;background:#000';
 root.setAttribute('role','dialog');
 root.setAttribute('aria-label','مشغل الفيديوهات');
 const closeBtn=document.createElement('button');
 closeBtn.type='button';closeBtn.className='atta-yt-swipe-close';closeBtn.textContent='×';
 closeBtn.setAttribute('aria-label','إغلاق');
 closeBtn.style.cssText='position:absolute;top:calc(12px + env(safe-area-inset-top));inset-inline-start:14px;width:42px;height:42px;border-radius:50%;border:0;background:rgba(255,255,255,.22);color:#fff;font-size:26px;line-height:1;cursor:pointer;z-index:2';
 const track=document.createElement('div');
 track.className='atta-yt-swipe-track';
 track.style.cssText='height:100dvh;overflow-y:auto;scroll-snap-type:y mandatory;scrollbar-width:none';
 const slides=videos.map(v=>{
  const slide=document.createElement('section');
  slide.className='atta-yt-swipe-slide';
  slide.style.cssText='height:100dvh;scroll-snap-align:start;scroll-snap-stop:always;display:flex;flex-direction:column;justify-content:center;position:relative';
  const stage=document.createElement('div');
  stage.className='atta-yt-swipe-stage';
  stage.style.cssText='position:absolute;inset:0;overflow:hidden;background:#000';
  const thumb=document.createElement('img');
  thumb.src=v.thumbnail||'';thumb.alt='';thumb.referrerPolicy='no-referrer';thumb.style.cssText='position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:100vw;height:56.25vw;object-fit:cover;display:block;z-index:1';
  stage.append(thumb);
  const meta=document.createElement('div');
  meta.className='atta-yt-swipe-meta';
  meta.style.cssText='position:absolute;bottom:28px;inset-inline:16px;color:#fff;display:grid;gap:4px;text-shadow:0 1px 4px rgba(0,0,0,.8);font-size:16px;line-height:1.5';
  const title=document.createElement('strong');title.textContent=v.title||'فيديو';
  const channel=document.createElement('small');channel.textContent=v.channel||'';
  meta.append(title,channel);
  slide.append(stage,meta);
  const backdrop=document.createElement('img');
  backdrop.src=v.thumbnail||'';backdrop.alt='';backdrop.referrerPolicy='no-referrer';
  backdrop.style.cssText='position:absolute!important;inset:0!important;width:100%!important;height:100%!important;object-fit:cover!important;filter:blur(28px) brightness(.55);transform:scale(1.2)';
  stage.prepend(backdrop);
  slide._video=v;slide._stage=stage;slide._thumb=thumb;slide._backdrop=backdrop;
  track.append(slide);
  return slide;
 });
 root.append(track,closeBtn);
 document.body.appendChild(root);
 document.body.style.overflow='hidden';
 const observer=new IntersectionObserver(entries=>{
  for(const entry of entries){
   const slide=entry.target;
   if(entry.isIntersecting&&entry.intersectionRatio>0.6){
    if(!slide._stage.querySelector('iframe')){
     slide._stage.replaceChildren(slide._backdrop,coverFrame(slide._video));
    }
   }else if(slide._stage.querySelector('iframe')){
    slide._stage.replaceChildren(slide._backdrop,slide._thumb);
   }
  }
 },{root:track,threshold:[0.6]});
 slides.forEach(s=>observer.observe(s));
 const startSlide=slides[Math.max(0,startIndex)];
 if(startSlide&&!startSlide._stage.querySelector('iframe')){
  startSlide._stage.replaceChildren(startSlide._backdrop,coverFrame(startSlide._video));
 }
 requestAnimationFrame(()=>{
  track.scrollTop=Math.max(0,startIndex)*track.clientHeight;
 });
 const fsBtn=document.createElement('button');
 fsBtn.type='button';fsBtn.className='atta-yt-swipe-fullscreen';fsBtn.textContent='⛶';
 fsBtn.setAttribute('aria-label','ملء الشاشة');fsBtn.title='ملء الشاشة';
 fsBtn.style.cssText='position:absolute;top:calc(12px + env(safe-area-inset-top));inset-inline-end:14px;width:42px;height:42px;border-radius:50%;border:0;background:rgba(255,255,255,.22);color:#fff;font-size:20px;line-height:1;cursor:pointer;z-index:2';
 fsBtn.onclick=async()=>{
  try{
   if(document.fullscreenElement===root){
    await document.exitFullscreen();
    try{screen.orientation?.unlock?.();}catch(_){}
   }else{
    await root.requestFullscreen();
    try{await screen.orientation?.lock?.('landscape');}catch(_){}
   }
  }catch(_){}
 };
 root.append(fsBtn);
 closeBtn.onclick=()=>{
  observer.disconnect();
  if(document.fullscreenElement===root)document.exitFullscreen().catch(()=>{});
  root.remove();
  document.body.style.overflow='';
 };
}
function play(id){
 if(!/^[a-zA-Z0-9_-]{11}$/.test(id))return;
 const iframe=window.AttaYouTubeEmbed.create(id,'مشغّل فيديو يوتيوب');
 frame.hidden=false;frame.replaceChildren(iframe);
 // تجنّب تمرير DOM داخل WebView عند فتح مشغل الريلز.
 if(!window.__attaAndroidYoutubeVideo) frame.scrollIntoView({behavior:'smooth',block:'start'});
}
async function load(append=false){
 if(loading)return;
 loading=true;const requestId=++seq;error.textContent='جاري تحميل الفيديوهات...';more.hidden=true;
 if(!append){results.replaceChildren();frame.hidden=true;frame.replaceChildren();loadedVideos=[];}
 try{
  const p=new URLSearchParams();if(query)p.set('q',query);if(append&&nextPageToken)p.set('pageToken',nextPageToken);
  const r=await fetch('/api/youtube?'+p.toString());const data=await r.json().catch(()=>({}));
  if(requestId!==seq)return;
  if(!r.ok||!data.ok)throw new Error(data.error||'تعذر تحميل الفيديوهات');
  nextPageToken=data.nextPageToken||'';
  for(const v of data.items||[]){loadedVideos.push(v);
   const card=document.createElement('button');card.type='button';card.className='atta-yt-card';
   const img=document.createElement('img');img.loading='lazy';img.alt='';img.referrerPolicy='no-referrer';img.src=v.thumbnail||'';
   const info=document.createElement('span');info.className='atta-yt-card-info';
   const title=document.createElement('strong');title.textContent=v.title||'فيديو';
   const channel=document.createElement('small');channel.textContent=v.channel||'';
   info.append(title,channel);card.append(img,info);card.addEventListener('click',()=>openSwipePlayer(loadedVideos.indexOf(v)));
   const item=document.createElement('article');item.className='atta-yt-result';item.append(card);
   const share=document.createElement('button');share.type='button';share.className='native-button atta-yt-share';share.setAttribute('aria-label','اختيار مشاركة كمنشور أو في الريلز');share.title='اختيار مكان المشاركة';share.innerHTML=window.AttaIcons?.icon?.('share')||'<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 10.5 6.8-4M8.6 13.5l6.8 4"/></svg>';
   share.onclick=()=>openShareOptions(v);
   // نتائج YouTube العادية لا تُصنَّف Shorts تلقائيًا.
   item.append(share);results.append(item);
  }
  error.textContent=results.children.length?'':'لا توجد نتائج';more.hidden=!nextPageToken;if(!append&&results.children.length)results.scrollIntoView({behavior:'smooth',block:'nearest'});
 }catch(e){if(requestId===seq)error.textContent=e.message||'حدث خطأ أثناء البحث';}
 finally{loading=false;}
}
function close(){overlay.hidden=true;frame.hidden=true;frame.replaceChildren();document.body.style.overflow=overlay.dataset.oldOverflow||'';btn.focus();}
btn.addEventListener('click',()=>{placePanel();if(inlineMode()){window.AttaWeb?.navigate('youtubePage');return;}overlay.dataset.oldOverflow=document.body.style.overflow;document.body.style.overflow='hidden';overlay.hidden=false;if(!window.__attaAndroidYoutubeVideo){ensureLoaded();input.focus();}});
panel.querySelector('.atta-youtube-close').addEventListener('click',close);
overlay.addEventListener('click',e=>{if(e.target===overlay)close();});
document.addEventListener('keydown',e=>{if(e.key!=='Escape')return;if(shareOverlay.style.display!=='none')closeShareOptions();else if(!overlay.hidden)close();});
panel.querySelector('form').addEventListener('submit',e=>{e.preventDefault();const q=input.value.trim();const id=videoId(q);if(id){error.textContent='';play(id);return;}if(!q){query='';load();return;}query=q;load();});
panel.querySelectorAll('[data-q]').forEach(b=>b.addEventListener('click',()=>{query=b.dataset.q;input.value=query;showSuggestions(b.textContent);load();}));
more.addEventListener('click',()=>{if(nextPageToken)load(true);});

})();
