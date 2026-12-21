package com.alatta.nativeapp

import android.content.pm.ActivityInfo
import android.graphics.Color as AndroidColor
import android.view.ViewGroup
import android.widget.FrameLayout
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceError
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.foundation.BorderStroke
import coil.compose.AsyncImage
import kotlin.math.abs
import kotlin.math.roundToInt
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.window.DialogWindowProvider
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

/**
 * عامل التمديد الرأسي لفيديو 16:9 على شاشة طولية من دون قصّ الجوانب:
 * يغطي الفيديو 85% من ارتفاع الشاشة بطلب عمر الأخير (نهائيًا)
 * بعرض كامل، وتظهر الخلفية المموّهة في الشريطين فوقه وتحته.
 * شاشة 16:9 أو أعرض تعطي 1 (لا تمديد ولا انكماش)، و1080x2340 تعطي
 * نحو 3.27. في أي شاشة طولية فعلية (الارتفاع أكبر من العرض) العامل
 * أكبر من 1.51 دائمًا، فلا يقل عن 1 إلا في الأفقي حيث لا تمديد أصلًا.
 */
internal fun attaYouTubeStretchFactor(width: Float, height: Float): Float {
    if (width <= 0f || height <= 0f) return 1f
    return (height * 0.85f / (width * 9f / 16f)).coerceAtLeast(1f)
}

/**
 * زر تدوير الشاشة في شريط التحكم السفلي: من الطولي يفرض الأفقي،
 * ومن الأفقي يفرض الطولي، حتى يقدر عمر يرجع من العرض بالزر نفسه.
 * تُستعاد الاتجاهات الطبيعية (UNSPECIFIED) عند الإغلاق/التصغير/PiP.
 */
internal fun attaRotateTargetOrientation(isLandscape: Boolean): Int =
    if (isLandscape) ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
    else ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE

/**
 * مهلة جاهزية المشغّل لكل محاولة. داخل HTML نفسه مهل أقصر: 8 ثوانٍ
 * لـIFrame API ثم بديل تضمين مباشر حتى 12 ثانية، فهذه المهلة شبكة
 * أمان أخيرة إن لم يعمل JS أصلًا، وبعدها إعادة محاولة تلقائية واحدة
 * قبل إظهار أي رسالة خطأ (كانت 18 ثانية بلا بديل ولا إعادة، فأي
 * تعليق في تحميل iframe_api كان شاشة سوداء ثم رسالة).
 */
internal const val ATTA_YOUTUBE_READY_TIMEOUT_MS = 25_000L

/**
 * مشغّل مستقل يستخدم YouTube IFrame API الرسمي، وإن فشل تحميله أو
 * تأخرت جاهزيته يبدّل تلقائيًا لتضمين iframe رسمي مباشر
 * (youtube-nocookie) بنفس واجهة JS والتحكم. لا يفتح صفحة العطا أو
 * جسر YouTube القديم.
 */
internal object AttaFreshYouTubeHtml {
    fun create(id: String, autoPlay: Boolean = false, stretchToFill: Boolean = false,
        showControls: Boolean = false): String {
        require(Regex("[A-Za-z0-9_-]{11}").matches(id))
        // Stable app-owned origin, independent from the Cloudflare website.
        val origin = "https://appassets.androidplatform.net"
        val autoPlayFlag = if (autoPlay) 1 else 0
        val stretchFlag = if (stretchToFill) 1 else 0
        val controlsFlag = if (showControls) 1 else 0
        return """
<!doctype html><html lang="ar" dir="rtl"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<meta name="referrer" content="strict-origin-when-cross-origin">
<style>
html,body{margin:0;width:100%;height:100%;background:#000;overflow:hidden}
#stage{position:absolute;inset:0}
/* تصغير واجهة يوتيوب نفسها بدل حجب الفيديو: منفذ iframe أكبر بثلاث
   مرات (300% عرضًا وارتفاعًا) ثم يُصغَّر بصريًا بـ scale(1/3) من
   الزاوية العلوية اليسرى، فيبقى مقاسه البصري مطابقًا تمامًا لمقاس
   #stage (عرض الشاشة و16:9 قبل تمديد scaleY لـ85%) بينما عناصر
   واجهة يوتيوب الداخلية تظهر بنحو ثلث حجمها ولا تتمدد ضخمة.
   يعمل في كل الأوضاع: طولي ممدد، أفقي، مصغر، PiP، بلا قصّ
   جوانب وبلا إزاحة وبلا إعادة تحميل عند التدوير/التصغير. */
/* YT.Player يستبدل div#player بـ iframe بنفس id، لذا القاعدة على
   iframe#player نفسه بـ !important حتى لا تتغلب قاعدة iframe عامة
   على 300% فيبقى scale وحده ويصغّر الفيديو لثلثه (كسر 1.0.306). */
#player,iframe#player{position:absolute;left:0;top:0;width:300%!important;height:300%!important;transform:scale(0.333333);transform-origin:top left;display:block;border:0}
/* تمديد رأسي بطلب عمر: عنصر 16:9 بعرض الشاشة كاملًا في المنتصف
   يُمدَّد بـ scaleY حتى يغطي 85% من الارتفاع من دون قصّ الجوانب،
   وتظهر الخلفية المموّهة فوقه وتحته. أيقونات ونصوص يوتيوب مخفية
   (controls:0) حتى لا تتشوه مع التمديد؛ التحكم المخصص أسفل الصفحة
   خارج #stage فلا يتمدد أبدًا، ويُرفع الفيديو قليلًا عند ظهوره
   حتى لا يتداخل الشريط السفلي مع أسفل الفيديو الأطول. */
body.stretch #stage{inset:auto;left:0;top:50%;width:100%;height:56.25vw;transform-origin:center center}
#tap{position:absolute;inset:0;z-index:3;background:transparent}
/* بطلب عمر 2026-12-18: شريط التقديم والتأخير أسفل الفيديو لا فوقه:
   عند ظهور التحكم يُحجز 56px تحت منطقة الفيديو للشريط وحده، فلا
   يغطي الشريط أسفل الصورة، ومنطقة اللمس تنتهي فوق الشريط. */
body.controls:not(.stretch) #stage{bottom:74px}
body.controls #tap{bottom:74px}
#controls{display:none;position:absolute;left:8px;right:8px;bottom:6px;box-sizing:border-box;z-index:4;direction:ltr;flex-direction:column;gap:2px;padding:6px 10px 7px;border-radius:12px;background:rgba(0,0,0,.45);color:#fff;font:12px system-ui,sans-serif;transition:opacity .25s,transform .25s}
#controlsRow{display:flex;align-items:center;gap:4px}
/* ملء شاشة مثل يوتيوب: التحكم فوق الفيديو يظهر بالضغط ويختفي
   تلقائيًا أثناء التشغيل، وفي الأفقي لا يُحجز شريط أسفل الفيديو. */
body.controls:not(.controls-visible) #controls{opacity:0;pointer-events:none;transform:translateY(8px)}
body.landscape.controls #stage{bottom:0}
body.landscape #tap{bottom:0}
body.landscape #controls{bottom:10px;left:14px;right:14px}
/* زرا تقديم/تأخير 10 ثوانٍ واضحان حول شريط التقدم (طلب عمر): سهم
   دائري ورقم 10 في المنتصف، بنفس شكل الموقع والفيديو المرفوع. */
.seekBtn{position:relative;flex:none;width:34px;height:34px;border:0;border-radius:50%;background:rgba(0,0,0,.55);color:#fff;padding:0;display:flex;align-items:center;justify-content:center;cursor:pointer}
.seekBtn svg{width:22px;height:22px;fill:none;stroke:#fff;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.seekBtn span{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:8.5px;font-weight:700;line-height:1;padding-top:2px}
/* شريط التحكم السفلي يظهر في شاشة السحب طوليًا وأفقيًا معًا حتى
   يبقى زر التدوير ظاهرًا في العرض للرجوع للطولي؛ لا يظهر في
   المصغّر/PiP/منشورات الموجز. */
body.controls #controls{display:flex}
#playBtn{flex:none;width:34px;height:34px;border:0;border-radius:50%;background:rgba(0,0,0,.55);cursor:pointer;color:#fff;font-size:12px;line-height:1}
#rotateBtn{flex:none;width:34px;height:34px;cursor:pointer;border:0;border-radius:50%;background:rgba(24,119,242,.85);color:#fff;display:flex;align-items:center;justify-content:center;padding:0}
#rotateBtn svg{width:18px;height:18px;fill:none;stroke:#fff;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
#muteBtn{flex:none;width:34px;height:34px;border:0;border-radius:50%;background:rgba(0,0,0,.55);cursor:pointer;color:#fff;font-size:14px;line-height:1;padding:0}
#pipBtn{flex:none;width:34px;height:34px;border:0;border-radius:50%;background:rgba(0,0,0,.55);cursor:pointer;color:#fff;display:flex;align-items:center;justify-content:center;padding:0}
#pipBtn svg{width:18px;height:18px;fill:none;stroke:#fff;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
#pipBtn svg rect:last-child{fill:#fff;stroke:none}
#seek{flex:none;width:100%;min-width:0;height:18px;margin:0;accent-color:#f03;cursor:pointer}
#controlsSpacer{flex:1;min-width:4px}
#time{flex:none;font-size:12px;font-weight:600;color:#fff;text-shadow:0 1px 3px rgba(0,0,0,.8);font-variant-numeric:tabular-nums;white-space:nowrap;padding:0 4px}
</style></head><body><div id="stage"><div id="player"></div></div><div id="tap"></div>
<div id="controls"><input id="seek" type="range" min="0" max="0" step="0.1" value="0" aria-label="تقديم الفيديو"><div id="controlsRow"><button id="playBtn" type="button" aria-label="تشغيل أو إيقاف">▶</button><button id="backBtn" class="seekBtn" type="button" aria-label="تأخير 10 ثوانٍ" title="تأخير 10 ثوانٍ"><svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg><span>10</span></button><button id="fwdBtn" class="seekBtn" type="button" aria-label="تقديم 10 ثوانٍ" title="تقديم 10 ثوانٍ"><svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg><span>10</span></button><span id="time">0:00 / 0:00</span><span id="controlsSpacer"></span><button id="muteBtn" type="button" aria-label="كتم الصوت أو تشغيله" title="الصوت">🔊</button><button id="pipBtn" type="button" aria-label="تشغيل في نافذة عائمة" title="تشغيل في نافذة عائمة"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="12" width="7" height="5"/></svg></button><button id="rotateBtn" type="button" aria-label="ملء الشاشة" title="ملء الشاشة"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M16 3h3a2 2 0 0 1 2 2v3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/><path d="M8 21H5a2 2 0 0 1-2-2v-3"/></svg></button></div></div>
<script>
'use strict';
(function(){
 const emit=function(event){console.log('ALATTA_YT:'+event)};
 window.__attaPlayer=null;
 window.__attaCurrentId='$id';
 window.__attaPendingId=null;
 window.__attaPlaying=false;
 window.__attaWantPlay=$autoPlayFlag===1;
 window.__attaMuted=false;
 window.attaSetMuted=function(muted){window.__attaMuted=!!muted;const btn=document.getElementById('muteBtn');if(btn)btn.textContent=window.__attaMuted?'🔇':'🔊';const p=window.__attaPlayer;if(!p)return;try{if(window.__attaMuted){if(p.mute)p.mute()}else if(p.unMute)p.unMute()}catch(_){}};
 window.__attaScrubbing=false;
 // وضع المشغّل: 'api' للمسار الأساسي و'embed' لبديل التضمين المباشر.
 // frameLoaded تُرسل مرة واحدة فقط مهما كان المسار الذي جهّز أولًا.
 window.__attaMode='api';
 window.__attaFrameLoaded=false;
 window.__attaApiTimer=null;
 window.__attaEmbedFrame=null;
 window.__attaEmbedReady=false;
 window.__attaEmbedLoaded=false;
 window.__attaEmbedTime=0;
 window.__attaEmbedDuration=0;
 window.__attaEmbedState=null;
 const fmt=function(sec){sec=Math.max(0,Math.floor(sec||0));const h=Math.floor(sec/3600),m=Math.floor(sec%3600/60),x=sec%60;const mm=h?String(m).padStart(2,'0'):String(m);return (h?h+':':'')+mm+':'+String(x).padStart(2,'0')};
 const refreshControls=function(){
   const btn=document.getElementById('playBtn'),seek=document.getElementById('seek'),time=document.getElementById('time');
   if(!btn||!seek||!time)return;
   btn.textContent=window.__attaPlaying?'❚❚':'▶';
   if(!window.__attaPlaying)document.body.classList.add('controls-visible');
   const p=window.__attaPlayer;let cur=0,dur=0;
   if(p){try{cur=p.getCurrentTime()||0;dur=p.getDuration()||0}catch(_){}}
   // بعد ضغطة ±10 قد يتأخر getCurrentTime لحظيًا؛ اعرض الهدف
   // المطلوب حتى يلحق المشغّل فلا يقفز الشريط للخلف ثم للأمام.
   if(window.__attaSeekHoldUntil&&Date.now()<window.__attaSeekHoldUntil)
     cur=window.__attaSeekTarget||cur;
   if(!window.__attaScrubbing){seek.max=dur;seek.value=Math.min(cur,dur||cur)}
   time.textContent=fmt(window.__attaScrubbing?Number(seek.value):cur)+' / '+fmt(dur);
 };
 const markFrameLoaded=function(){
   if(window.__attaFrameLoaded)return;
   window.__attaFrameLoaded=true;
   if(window.__attaApiTimer){window.clearTimeout(window.__attaApiTimer);window.__attaApiTimer=null}
   emit('FRAME_LOADED');
 };
 // أوامر بديل التضمين المباشر عبر postMessage الرسمي لـenablejsapi؛
 // نفس أسماء دوال YT.Player حتى تبقى attaCommand/attaToggle/
 // attaSwitchVideo وشريط التقدم كما هي في الوضعين.
 const embedCommand=function(func,args){
   const frame=window.__attaEmbedFrame;
   if(frame&&frame.contentWindow){
     try{frame.contentWindow.postMessage(JSON.stringify({event:'command',func:func,args:args||[]}),'*')}catch(_){}
   }
 };
 const embedPing=function(){
   const frame=window.__attaEmbedFrame;
   if(frame&&frame.contentWindow){
     try{frame.contentWindow.postMessage(JSON.stringify({event:'listening',id:1,channel:'widget'}),'*')}catch(_){}
   }
 };
 const handleEmbedState=function(state){
   if(typeof state!=='number'||state===window.__attaEmbedState)return;
   window.__attaEmbedState=state;
   if(state===1){window.__attaPlaying=true;markFrameLoaded();emit('PLAYING')}
   else if(state===2){window.__attaPlaying=false;emit('PAUSED')}
   else if(state===0){window.__attaPlaying=false;window.__attaWantPlay=false;emit('ENDED')}
   else if((state===5||state===-1)&&window.__attaWantPlay)embedCommand('playVideo',[]);
   refreshControls();
 };
 window.addEventListener('message',function(e){
   if(window.__attaMode!=='embed')return;
   if(!/^https:\/\/(www\.)?youtube(-nocookie)?\.com$/.test(e.origin||''))return;
   let data=e.data;
   if(typeof data==='string'){try{data=JSON.parse(data)}catch(_){return}}
   if(!data||typeof data!=='object')return;
   if(data.event==='onReady'){
     window.__attaEmbedReady=true;
     markFrameLoaded();
     if(window.__attaPendingId){
       const next=window.__attaPendingId;window.__attaPendingId=null;window.__attaWantPlay=true;
       embedCommand('loadVideoById',[next,0]);
     }else if(window.__attaWantPlay)embedCommand('playVideo',[]);
   }else if(data.event==='onStateChange'){
     handleEmbedState(data.info);
   }else if(data.event==='infoDelivery'&&data.info){
     if(typeof data.info.currentTime==='number')window.__attaEmbedTime=data.info.currentTime;
     if(typeof data.info.duration==='number')window.__attaEmbedDuration=data.info.duration;
     if(typeof data.info.playerState==='number')handleEmbedState(data.info.playerState);
     refreshControls();
   }else if(data.event==='onError'){
     window.__attaWantPlay=false;
     emit('PLAYER_ERROR:'+String(data.info));
   }
 });
 // بديل التضمين المباشر: iframe رسمي من youtube-nocookie بنفس
 // #player حتى تنطبق عليه قواعد 300%/scale(1/3) والتمديد 85% كما
 // هي، وبلا بوستر. يُستدعى عند فشل سكربت iframe_api أو تأخر
 // onReady أو خطأ مشغّل API، بدل الشاشة السوداء حتى مهلة Kotlin.
 window.__attaStartEmbedFallback=function(){
   if(window.__attaMode==='embed')return;
   window.__attaMode='embed';
   if(window.__attaApiTimer){window.clearTimeout(window.__attaApiTimer);window.__attaApiTimer=null}
   const stage=document.getElementById('stage');
   if(!stage){emit('ERROR:API_LOAD');return}
   let startAt=0;
   const previous=window.__attaPlayer;
   if(previous&&window.__attaFrameLoaded){
     try{startAt=Math.floor(previous.getCurrentTime()||0)}catch(_){}
   }
   const old=document.getElementById('player');
   if(old&&old.parentNode)old.parentNode.removeChild(old);
   const startId=window.__attaPendingId||window.__attaCurrentId;
   if(window.__attaPendingId){
     window.__attaCurrentId=startId;window.__attaPendingId=null;window.__attaWantPlay=true;
   }
   const frame=document.createElement('iframe');
   frame.id='player';
   frame.title='YouTube';
   frame.setAttribute('allow','autoplay; encrypted-media; picture-in-picture');
   frame.setAttribute('referrerpolicy','strict-origin-when-cross-origin');
   frame.src='https://www.youtube-nocookie.com/embed/'+startId+
     '?autoplay='+(window.__attaWantPlay?1:0)+
     '&playsinline=1&controls=0&rel=0&modestbranding=1&enablejsapi=1'+
     '&origin=$origin&iv_load_policy=3&fs=0&disablekb=1'+
     (startAt>0?'&start='+startAt:'');
   window.__attaEmbedFrame=frame;
   window.__attaEmbedReady=false;
   window.__attaEmbedLoaded=false;
   window.__attaEmbedTime=startAt;
   window.__attaEmbedDuration=0;
   window.__attaEmbedState=null;
   window.__attaPlayer={
     playVideo:function(){embedCommand('playVideo',[])},
     pauseVideo:function(){embedCommand('pauseVideo',[])},
     loadVideoById:function(nextId){window.__attaEmbedTime=0;window.__attaEmbedState=null;embedCommand('loadVideoById',[nextId,0])},
     seekTo:function(sec){window.__attaEmbedTime=sec;embedCommand('seekTo',[sec,true])},
     mute:function(){embedCommand('mute',[])},
     unMute:function(){embedCommand('unMute',[])},
     getCurrentTime:function(){return window.__attaEmbedTime||0},
     getDuration:function(){return window.__attaEmbedDuration||0}
   };
   frame.addEventListener('load',function(){
     window.__attaEmbedLoaded=true;
     embedPing();
     // حمّل iframe لكن لم تصل مصافحة onReady: المشغّل ظاهر فعليًا،
     // فلا نبقي شاشة التحميل السوداء فوقه؛ الأوامر تستمر عبر
     // postMessage وping الاستماع حتى تصل المصافحة إن وصلت.
     window.setTimeout(function(){
       if(window.__attaMode==='embed'&&!window.__attaEmbedReady){
         window.__attaEmbedReady=true;
         markFrameLoaded();
         if(window.__attaWantPlay)embedCommand('playVideo',[]);
       }
     },5000);
   });
   stage.appendChild(frame);
   embedPing();
   let pings=0;
   const pingTimer=window.setInterval(function(){
     pings+=1;
     if(window.__attaEmbedReady&&window.__attaEmbedState!==null||pings>40){
       window.clearInterval(pingTimer);return;
     }
     embedPing();
   },500);
   // لا iframe حمّل ولا مصافحة خلال 12 ثانية: فشل حقيقي في البديل،
   // فيعيد Kotlin المحاولة مرة واحدة قبل إظهار رسالة الخطأ.
   window.setTimeout(function(){
     if(window.__attaMode==='embed'&&!window.__attaEmbedReady&&!window.__attaEmbedLoaded){
       emit('ERROR:EMBED_TIMEOUT');
     }
   },12000);
   refreshControls();
 };
 window.attaToggle=function(){
   window.attaShowControlsTemp();
   window.__attaWantPlay=!window.__attaPlaying;
   const p=window.__attaPlayer;if(!p)return;
   try{if(window.__attaPlaying)p.pauseVideo();else p.playVideo()}catch(_){}
 };
 window.attaSwitchVideo=function(nextId){
   if(!/^[A-Za-z0-9_-]{11}$/.test(nextId) || nextId===window.__attaCurrentId)return;
   window.__attaCurrentId=nextId;
   // A swipe to a new clip always wants playback (loadVideoById intent);
   // remember it so a play command racing the load is not lost.
   window.__attaWantPlay=true;
   window.__attaPlaying=false;refreshControls();
   const player=window.__attaPlayer;
   if(!player){window.__attaPendingId=nextId;return;}
   try{player.loadVideoById(nextId)}catch(_){emit('ERROR:PLAYER_SWITCH')}
 };
 window.attaCommand=function(cmd){
   // Remember the intent even before the IFrame player exists: the
   // first autoplay command used to be dropped here when it arrived
   // before onReady, leaving the reel paused forever.
   if(cmd==='play')window.__attaWantPlay=true;
   if(cmd==='pause')window.__attaWantPlay=false;
   const p=window.__attaPlayer;
   if(!p)return;
   try{
     if(cmd==='play')p.playVideo();
     if(cmd==='pause')p.pauseVideo();
   }catch(_){}
 };
 window.__attaStretch=$stretchFlag===1;
 window.__attaControls=$controlsFlag===1;
 window.__attaHideTimer=null;
 window.attaShowControlsTemp=function(){
   document.body.classList.add('controls-visible');
   if(window.__attaHideTimer)window.clearTimeout(window.__attaHideTimer);
   if(window.__attaPlaying){
     window.__attaHideTimer=window.setTimeout(function(){
       if(window.__attaPlaying)document.body.classList.remove('controls-visible');
     },3000);
   }
 };
 window.attaSetControls=function(enabled){
   window.__attaControls=!!enabled;
   document.body.classList.toggle('controls',window.__attaControls);
   if(window.__attaControls)window.attaShowControlsTemp();
   if(window.attaApplyStretch)window.attaApplyStretch();
 };
 window.attaSetControls(window.__attaControls);
 window.attaApplyStretch=function(){
   const stage=document.getElementById('stage');
   if(!stage)return;
   if(window.__attaStretch && window.innerHeight>window.innerWidth){
     const factor=Math.max(1,window.innerHeight*0.85/(window.innerWidth*9/16));
     document.body.classList.add('stretch');
     /* 85% متمركزًا يترك 7.5% فقط تحت الفيديو؛ عند ظهور شريط التحكم
        السفلي ارفع الفيديو بمقدار ما ينقص لحجز 72px للشريط حتى لا
        يتداخل مع أسفل الفيديو. بلا تحكم يبقى متمركزًا تمامًا. */
     const shift=window.__attaControls
       ? Math.max(0,72-window.innerHeight*0.075) : 0;
     stage.style.transform='translateY(calc(-50% - '+shift+'px)) scaleY('+factor+')';
   }else{
     document.body.classList.remove('stretch');
     stage.style.transform='';
   }
   const landscape=window.innerWidth>window.innerHeight;
   document.body.classList.toggle('landscape',landscape);
   const rotateBtn=document.getElementById('rotateBtn');
   if(rotateBtn){
     const label=landscape?'الخروج من ملء الشاشة':'ملء الشاشة';
     rotateBtn.setAttribute('aria-label',label);
     rotateBtn.setAttribute('title',label);
   }
 };
 window.attaSetStretch=function(enabled){
   window.__attaStretch=!!enabled;
   window.attaApplyStretch();
 };
 window.addEventListener('resize',window.attaApplyStretch);
 window.attaApplyStretch();
 document.getElementById('tap').addEventListener('click',function(){
   // مثل يوتيوب: الضغطة والتحكم مخفي تُظهره فقط، والضغطة التالية
   // (أو زر التشغيل) تبدّل التشغيل/الإيقاف.
   if(window.__attaControls&&!document.body.classList.contains('controls-visible')){
     window.attaShowControlsTemp();return;
   }
   window.attaToggle();
 });
 document.getElementById('playBtn').addEventListener('click',window.attaToggle);
 document.getElementById('rotateBtn').addEventListener('click',function(){window.attaShowControlsTemp();emit('ROTATE')});
 document.getElementById('pipBtn').addEventListener('click',function(){window.attaShowControlsTemp();emit('PIP')});
 document.getElementById('muteBtn').addEventListener('click',function(){window.attaSetMuted(!window.__attaMuted);emit(window.__attaMuted?'MUTED':'UNMUTED')});
 // تقديم/تأخير 10 ثوانٍ عبر seekTo الرسمي؛ يعمل في وضع API ووضع
 // التضمين المباشر معًا لأن البديل يعرّف seekTo بنفس الاسم عبر
 // postMessage. الضغطات المتتالية تتراكم على الهدف المطلوب لا على
 // وقت المشغّل المتأخر، ويُحصر الهدف بين صفر والمدة إن عُرفت.
 window.attaSeekBy=function(delta){
   window.attaShowControlsTemp();
   const p=window.__attaPlayer;if(!p)return;
   let cur=0,dur=0;
   try{cur=p.getCurrentTime()||0;dur=p.getDuration()||0}catch(_){}
   if(window.__attaSeekHoldUntil&&Date.now()<window.__attaSeekHoldUntil)
     cur=window.__attaSeekTarget||cur;
   let target=Math.max(0,cur+delta);
   if(dur>0)target=Math.min(target,dur);
   window.__attaSeekTarget=target;
   window.__attaSeekHoldUntil=Date.now()+900;
   try{p.seekTo(target,true)}catch(_){}
   refreshControls();
 };
 document.getElementById('backBtn').addEventListener('click',function(){window.attaSeekBy(-10)});
 document.getElementById('fwdBtn').addEventListener('click',function(){window.attaSeekBy(10)});
 const seekEl=document.getElementById('seek');
 seekEl.addEventListener('input',function(){window.__attaScrubbing=true;refreshControls()});
 seekEl.addEventListener('change',function(){
   const p=window.__attaPlayer,target=Number(seekEl.value);
   window.__attaScrubbing=false;window.__attaSeekHoldUntil=0;
   if(p){try{p.seekTo(target,true)}catch(_){}}
   refreshControls();
 });
 window.setInterval(refreshControls,500);
 refreshControls();
 window.onYouTubeIframeAPIReady=function(){
   // وصلت API بعد بدء بديل التضمين: لا نستبدل iframe العامل بمشغّل
   // ثانٍ ولا نعيد التحميل؛ البديل يكمل بنفس واجهة JS.
   if(window.__attaMode==='embed')return;
   try {
     window.__attaPlayer=new YT.Player('player',{
       videoId:'$id',
       width:'100%',height:'100%',
       playerVars:{playsinline:1,controls:0,showinfo:0,modestbranding:1,rel:0,iv_load_policy:3,autoplay:$autoPlayFlag,fs:0,disablekb:1,origin:'$origin',enablejsapi:1},
       events:{
         onReady:function(){window.attaSetMuted(window.__attaMuted);emit('FRAME_LOADED');window.__attaFrameLoaded=true;if(window.__attaApiTimer){window.clearTimeout(window.__attaApiTimer);window.__attaApiTimer=null}if(window.__attaPendingId){const next=window.__attaPendingId;window.__attaPendingId=null;window.__attaWantPlay=true;try{window.__attaPlayer.loadVideoById(next)}catch(_){emit('ERROR:PLAYER_SWITCH')}}else if(window.__attaWantPlay){try{window.__attaPlayer.playVideo()}catch(_){}}},
         onStateChange:function(e){
           if(window.__attaMode==='embed')return;
           if(e.data===YT.PlayerState.PLAYING){window.__attaPlaying=true;markFrameLoaded();emit('PLAYING')}
           else if(e.data===YT.PlayerState.PAUSED){window.__attaPlaying=false;emit('PAUSED')}
           else if(e.data===YT.PlayerState.ENDED){window.__attaPlaying=false;window.__attaWantPlay=false;emit('ENDED')}
           // لا إعادة تشغيل قسرية عند CUED/UNSTARTED (أضيفت في
           // 1.0.310): autoplay في playerVars وplay عند onReady
           // وloadVideoById عند السحب تكفي كما في 1.0.308، وإعادة
           // playVideo مع كل تغيّر حالة قد تقاتل إيقافًا مشروعًا أو
           // تعيد تحميل مقطع محجوب التشغيل التلقائي بلا نهاية.
           refreshControls();
         },
         onError:function(e){
           if(window.__attaMode==='embed')return;
           // خطأ مشغّل API (منه 153 تحقق المصدر) لا يعني أن التضمين
           // المباشر سيفشل؛ جرّبه أولًا، وإن فشل هو أيضًا يصل
           // PLAYER_ERROR منه إلى Kotlin فتظهر الرسالة بعد إعادة
           // المحاولة التلقائية الواحدة.
           window.__attaStartEmbedFallback();
         }
       }
     });
   }catch(e){window.__attaStartEmbedFallback()}
 };
 var script=document.createElement('script');
 script.src='https://www.youtube.com/iframe_api';script.async=true;
 // onerror لا يصل عند تعليق التحميل (شبكة بطيئة/محجوبة بلا رد)،
 // وهو حال الشاشة السوداء على جهاز عمر: لا onReady ولا خطأ. لذا
 // مهلة جاهزية داخلية 8 ثوانٍ تنقل لبديل التضمين المباشر، وفشل
 // تحميل السكربت الصريح ينقل له فورًا بدل رسالة خطأ مباشرة.
 script.onerror=function(){window.__attaStartEmbedFallback()};
 window.__attaApiTimer=window.setTimeout(function(){
   if(!window.__attaFrameLoaded)window.__attaStartEmbedFallback();
 },8000);
 document.head.appendChild(script);
})();
</script></body></html>
""".trimIndent()
    }
}

@Composable
internal fun AttaFreshYouTubePlayer(
    id: String,
    onMiniDrag: ((Float, Float) -> Unit)? = null,
    portrait: Boolean = false,
    // أبعاد PiP يملكها عارض الريلز بعد رجوع جلسة خلفية المشغّل؛
    // يبقى المعامل لتوافق المستدعين دون استعمال هنا.
    @Suppress("UNUSED_PARAMETER") videoIsShort: Boolean = false,
    playbackCommand: Int = 0,
    commandShouldPlay: Boolean = true,
    onPlaybackChanged: ((Boolean) -> Unit)? = null,
    // قسم يوتيوب مثل الموقع: الضغطة تفتح المشغّل ويبدأ التشغيل فورًا،
    // والسحب الرأسي فوق الفيديو يتنقل بين الفيديوهات دون حجب سحب شريط التقدم الأفقي.
    autoPlay: Boolean = false,
    verticalSwipeDrag: Boolean = false,
    // تمديد رأسي لـ85% من الشاشة الطولية بلا قصّ (شاشة السحب فقط، بطلب عمر).
    stretchToFill: Boolean = false,
    // شريط التحكم السفلي (تشغيل/تقدم/وقت/تدوير) في شاشة السحب فقط،
    // طوليًا وأفقيًا؛ زر التدوير يطلب تبديل الاتجاه من المضيف.
    showControls: Boolean = false,
    onRotateRequest: (() -> Unit)? = null,
    // كتم خارجي (تشغيل الموجز التلقائي صامت وزر السماعة يبدّله)
    // ومرور تمرير الموجز فوق المشغّل الداخلي بلا ابتلاع السحب.
    muted: Boolean = false,
    feedScrollThrough: Boolean = false,
    onMutedChanged: ((Boolean) -> Unit)? = null
) {
    val safeId = id.takeIf { Regex("[A-Za-z0-9_-]{11}").matches(it) } ?: return
    val context = LocalContext.current
    val composeView = LocalView.current
    var ready by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    var reload by remember { mutableIntStateOf(0) }
    // إعادة محاولة تلقائية واحدة قبل أي رسالة خطأ: فشل التجهيز الأول
    // (مهلة، بديل تضمين لم يحمّل، خطأ عابر) يعيد تحميل المشغّل مرة
    // بصمت مع بقاء مؤشر التحميل، والرسالة لا تظهر إلا بعد فشل
    // المحاولة الثانية أيضًا أو خطأ نهائي كمنع التضمين 101/150.
    var autoRetried by remember { mutableStateOf(false) }
    var autoRetrying by remember { mutableStateOf(false) }
    fun failOrRetry(message: String) {
        if (!ready && !autoRetried) {
            autoRetried = true
            autoRetrying = true
            reload++
        } else {
            autoRetrying = false
            error = message
        }
    }
    val changed by rememberUpdatedState(onPlaybackChanged)
    val rotateRequested by rememberUpdatedState(onRotateRequest)
    val chrome = remember(context, composeView) {
        AttaYoutubeFullscreenChrome(context, hostWindow = {
            (composeView.parent as? DialogWindowProvider)?.window
        }) { event ->
            when {
                event == "FRAME_LOADED" -> { ready = true; error = ""; autoRetrying = false }
                event == "ROTATE" -> {
                    val handler = rotateRequested
                    if (handler != null) handler()
                    else context.mediaActivity()?.let { activity ->
                        // احتياطي: لو لم يمرّر المضيف معالج تدوير، دوّر
                        // النشاط مباشرة وأخفِ أشرطة النظام في الأفقي.
                        val landscape = activity.resources.configuration.orientation ==
                            android.content.res.Configuration.ORIENTATION_LANDSCAPE
                        activity.requestedOrientation = attaRotateTargetOrientation(landscape)
                        val controller = WindowCompat.getInsetsController(
                            activity.window, activity.window.decorView)
                        if (!landscape) {
                            controller.systemBarsBehavior =
                                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                            controller.hide(WindowInsetsCompat.Type.systemBars())
                        } else controller.show(WindowInsetsCompat.Type.systemBars())
                    }
                }
                event == "PIP" -> context.mediaActivity()?.let {
                    BackgroundVideo.enterPip(it, force = true)
                }
                event == "MUTED" -> onMutedChanged?.invoke(true)
                event == "UNMUTED" -> onMutedChanged?.invoke(false)
                event == "PLAYING" -> changed?.invoke(true)
                event == "PAUSED" || event == "ENDED" -> changed?.invoke(false)
                event.startsWith("PLAYER_ERROR:") -> {
                    val code = event.substringAfter(':')
                    val message = when(code) {
                        "101", "150" -> "صاحب الفيديو يمنع تضمينه داخل التطبيقات."
                        "153" -> "تعذّر التحقق من مصدر YouTube. جرّب مرة أخرى."
                        else -> "فشل YouTube في تشغيل المقطع ($code)."
                    }
                    // منع التضمين نهائي فلا إعادة محاولة عبثية؛ غيره
                    // عابر محتمل فيمر بإعادة المحاولة التلقائية الواحدة
                    // إن لم يكن المشغّل قد جهّز بعد.
                    if (code == "101" || code == "150") {
                        autoRetrying = false
                        error = message
                    } else failOrRetry(message)
                }
                event == "ERROR:API_LOAD" || event == "ERROR:PLAYER_INIT" ||
                    event == "ERROR:PLAYER_SWITCH" || event == "ERROR:EMBED_TIMEOUT" ->
                    failOrRetry("تعذّر تجهيز مشغّل YouTube الرسمي.")
            }
        }
    }
    // Preserve the same WebView across consecutive YouTube reels to avoid recreating its engine.
    val web = remember(context) {
        WebView(context).apply {
            setBackgroundColor(AndroidColor.BLACK)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = !autoPlay
            settings.javaScriptCanOpenWindowsAutomatically = false
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true
            hardenWebView()
            settings.setSupportZoom(false)
            android.webkit.CookieManager.getInstance().setAcceptThirdPartyCookies(this,true)
            webChromeClient = chrome
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    if (!request.isForMainFrame) return false
                    return !webNavigationAllowed(request.url.toString(),
                        setOf("youtube.com", "youtube-nocookie.com", "appassets.androidplatform.net"))
                }
                override fun onReceivedError(view: WebView?, request: WebResourceRequest?, issue: WebResourceError?) {
                    if (request?.isForMainFrame == true) failOrRetry("تعذّر تحميل مشغّل YouTube.")
                }
            }
        }
    }
    val host = remember(context) {
        MiniPlayerTouchHost(context).apply {
            verticalOnlyDrag = portrait || verticalSwipeDrag
            this.feedScrollThrough = feedScrollThrough
            addView(web, FrameLayout.LayoutParams(-1,-1))
        }
    }
    var loadedVideoId by remember(web) { mutableStateOf(safeId) }
    // Initialise the IFrame once. Later reel swipes use loadVideoById instead of a network reload.
    LaunchedEffect(web, reload) {
        loadedVideoId = safeId
        ready = false; error = ""
        web.loadDataWithBaseURL("https://appassets.androidplatform.net/", AttaFreshYouTubeHtml.create(safeId, autoPlay, stretchToFill, showControls), "text/html", "UTF-8", null)
        // مهلة أطول من 18 ثانية السابقة وتغطي مسار JS الداخلي كله
        // (8 ثوانٍ API + 12 ثانية بديل تضمين) بهامش، وبعدها إعادة
        // محاولة تلقائية واحدة قبل رسالة الخطأ لا رسالة فورية.
        kotlinx.coroutines.delay(ATTA_YOUTUBE_READY_TIMEOUT_MS)
        if (!ready && error.isBlank()) {
            failOrRetry("استغرق تجهيز YouTube وقتًا أطول من المعتاد.")
        }
    }
    LaunchedEffect(web, safeId, ready) {
        if (ready && loadedVideoId != safeId) {
            loadedVideoId = safeId
            web.evaluateJavascript("window.attaSwitchVideo('$safeId');", null)
        }
    }
    // تبديل التمديد عند التصغير/PiP/التدوير من دون إعادة تحميل WebView،
    // فلا تنقطع إعادة التشغيل؛ نفس المشغّل يبقى مركّبًا.
    LaunchedEffect(web, stretchToFill, ready) {
        web.evaluateJavascript("window.attaSetStretch(${if (stretchToFill) "true" else "false"});", null)
    }
    // إظهار/إخفاء شريط التحكم السفلي عند التصغير/PiP من دون إعادة تحميل،
    // فلا تنقطع إعادة التشغيل ولا يتغير عامل تصغير واجهة يوتيوب.
    LaunchedEffect(web, showControls, ready) {
        web.evaluateJavascript("window.attaSetControls(${if (showControls) "true" else "false"});", null)
    }
    LaunchedEffect(web, muted, ready) {
        web.evaluateJavascript("window.attaSetMuted(${if (muted) "true" else "false"});", null)
    }
    LaunchedEffect(web, autoPlay, ready) {
        web.settings.mediaPlaybackRequiresUserGesture = !autoPlay
        if (autoPlay && ready) web.evaluateJavascript("window.attaCommand('play');", null)
    }
    LaunchedEffect(web, portrait, playbackCommand, ready) {
        if (portrait && playbackCommand > 0 && ready) {
            val method = if (commandShouldPlay) "play" else "pause"
            web.evaluateJavascript("window.attaCommand('$method');",null)
        }
    }
    // رجوع عن توصيلات الخلفية/PiP التي أضيفت للمشغّل نفسه في
    // 1.0.309 (جلسة BackgroundVideo بأولوية 1، refreshPipParams عند
    // كل تغيّر تشغيل، مراقب دورة حياة ON_START/web.onResume): يوتيوب
    // كان يعمل في 1.0.308 قبلها ثم توقف عن الجاهزية/التشغيل، فمسار
    // بدء التشغيل يعود بسيطًا كما كان — لا جلسة ولا لمس لمعاملات PiP
    // ولا لدورة حياة WebView من هنا. PiP الريلز تملكه جلسة العارض
    // (أولوية 2) وزر PiP في شريط التحكم يوجَّه لها، وخروج قسم يوتيوب
    // يغطيه مسار youtubePlaybackActive في MainActivity كما قبل 309.
    val currentChrome by rememberUpdatedState(chrome)
    // chrome مربوط بـ(context, composeView) بينما web مربوط بـcontext
    // فقط: لو تغيّر composeView (نافذة/حوار/PiP) كان DisposableEffect
    // القديم بمفتاح (web, chrome) يدمّر WebView ثم يعاد استعماله
    // مدمّرًا بلا إعادة تحميل (أثر التحميل مربوط بـweb/reload فقط)
    // فشاشة سوداء بلا FRAME_LOADED حتى المهلة. الآن نحدّث العميل فقط
    // والتدمير عند إزالة التركيب فعليًا لا عند تغيّر chrome.
    SideEffect {
        if (web.webChromeClient !== chrome) web.webChromeClient = chrome
    }
    DisposableEffect(web) {
        onDispose {
            currentChrome.release()
            (host.parent as? ViewGroup)?.removeView(host)
            (web.parent as? ViewGroup)?.removeView(web)
            web.stopLoading()
            web.destroy()
        }
    }
    val compact=LocalConfiguration.current.screenHeightDp < 480
    BoxWithConstraints(if(portrait || stretchToFill)Modifier.fillMaxSize() else Modifier.fillMaxWidth()){
        // مشغّل السحب الطولي: سطح بملء الشاشة والفيديو ممدَّد رأسيًا
        // داخل HTML ليغطي 85% من الارتفاع بعرض كامل دون قصّ الجوانب.
        // بطلب عمر 2026-12-18: الشريط أسفل الفيديو والشاشة أكبر حاجة
        // بسيطة: سطح أطول بـ66dp عند ظهور التحكم (56dp محجوزة للشريط
        // تحت الفيديو + 10dp تكبير بسيط لمنطقة العرض)، بلا قصّ ولا
        // تمديد؛ إن ضاق الارتفاع المتاح (أفقي) تُقلَّص الزيادة حتى لا
        // يخرج الشريط عن الشاشة.
        val controlsExtra = if (showControls) {
            minOf(66.dp, (maxHeight - maxWidth * 9f / 16f).coerceAtLeast(0.dp))
        } else 0.dp
        val surface = when {
            stretchToFill -> Modifier.fillMaxSize()
            portrait -> Modifier.fillMaxSize()
            autoPlay -> Modifier.fillMaxWidth().height(maxWidth * 9f/16f + controlsExtra)
            else -> Modifier.fillMaxWidth().height(if(compact)200.dp else (maxWidth * 9f/16f).coerceAtLeast(200.dp))
        }
        Box(surface.background(Color.Black),contentAlignment=Alignment.Center){
            AndroidView(
                factory={ (host.parent as? ViewGroup)?.removeView(host);host },
                update={ it.verticalOnlyDrag=portrait || verticalSwipeDrag; it.feedScrollThrough=feedScrollThrough; it.onDrag=onMiniDrag },
                modifier=Modifier.fillMaxSize())
            if(!ready || error.isNotBlank()){
                Column(
                    Modifier.fillMaxSize().background(Color.Black).padding(16.dp),
                    verticalArrangement=Arrangement.Center,
                    horizontalAlignment=Alignment.CenterHorizontally
                ){
                    if(error.isBlank()){
                        CircularProgressIndicator(color=Color(0xFF1877F2),modifier=Modifier.size(26.dp))
                        Spacer(Modifier.height(10.dp))
                        Text(if(autoRetrying) "جاري إعادة المحاولة تلقائيًا" else "جاري تجهيز YouTube",
                            color=Color.White,fontSize=13.sp)
                    }else{
                        Text(error,color=Color(0xFFFFB0B0),textAlign=TextAlign.Center,fontSize=13.sp)
                        Spacer(Modifier.height(12.dp))
                        OutlinedButton(onClick={autoRetried=false;autoRetrying=false;reload++},
                            border=BorderStroke(1.dp,Color(0xFF1877F2)),
                            shape=RoundedCornerShape(12.dp)){
                            Text("إعادة المحاولة",color=Color(0xFF1877F2))
                        }
                    }
                }
            }
        }
    }
}

/** فيديو واحد في قائمة قسم يوتيوب، كما تعيده /api/youtube. */
internal data class AttaYouTubeSwipeVideo(
    val id: String,
    val title: String,
    val channel: String,
    val thumbnail: String
)

/** نفس استخراج الموقع لمعرّف الفيديو من رابط يوتيوب ملصوق في البحث. */
internal fun attaYouTubeVideoIdFromUrl(value: String): String? {
    val uri = runCatching { android.net.Uri.parse(value.trim()) }.getOrNull() ?: return null
    val host = uri.host?.lowercase() ?: return null
    val segments = uri.pathSegments ?: emptyList()
    val id = when {
        host == "youtu.be" || host == "www.youtu.be" -> segments.getOrNull(0).orEmpty()
        host in setOf("youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com",
            "youtube-nocookie.com", "www.youtube-nocookie.com") -> when {
            uri.path == "/watch" -> uri.getQueryParameter("v").orEmpty()
            segments.firstOrNull() in setOf("shorts", "embed", "live") -> segments.getOrNull(1).orEmpty()
            else -> ""
        }
        else -> ""
    }
    return id.takeIf { Regex("[A-Za-z0-9_-]{11}").matches(it) }
}

/**
 * مشغّل قسم يوتيوب مثل الموقع (openSwipePlayer في youtube-section.js):
 * الضغطة على نتيجة تفتح هذا المشغّل بملء الشاشة ويبدأ التشغيل فورًا.
 * بطلب عمر: في الوضع الطولي يتمدد الفيديو رأسيًا ليغطي 85% من
 * ارتفاع الشاشة متمركزًا، بعرض كامل دون قصّ الجوانب، وخلفه صورة
 * مصغّرة مموّهة تظهر في الشريطين فوقه وتحته وأثناء سحب التنقل.
 * أيقونات ونصوص يوتيوب مخفية، والتحكم بسيط غير ممدد أسفل الشاشة
 * وفيه زر تدوير الشاشة بالعرض بجانب التشغيل وشريط التقدم والوقت
 * (ظاهر طوليًا وأفقيًا للرجوع للطولي)، ولا عنوان ولا اسم قناة من
 * التطبيق، ولا أي زر فوق الفيديو بطلب عمر؛ الخروج بزر الرجوع.
 * في الوضع الأفقي لا
 * تمديد: 16:9 في المنتصف فوق الخلفية المموّهة كما كان.
 * السحب لأعلى ينتقل للفيديو التالي ولأسفل للسابق (مثل تمرير الموقع
 * scroll-snap)، سواء بدأ السحب فوق الفيديو نفسه أو فوق الخلفية المموّهة.
 * الإغلاق بزر الرجوع يعود للقائمة في نفس موضعها.
 *
 * يبقى المشغّل نفسه مركّبًا في نفس الموضع عند التصغير لمشغّل عائم أو
 * الدخول في PiP، فلا تنقطع إعادة التشغيل؛ [player] يستقبل معالج السحب
 * المناسب للوضع الحالي وعلم التمديد (طولي + سحب فقط، لا عائم ولا PiP).
 */
@Composable
internal fun AttaYouTubeSwipeStage(
    videos: List<AttaYouTubeSwipeVideo>,
    currentId: String,
    swipeActive: Boolean,
    pipMode: Boolean,
    hostModifier: Modifier,
    containerDrag: ((Float, Float) -> Unit)?,
    onSelect: (AttaYouTubeSwipeVideo) -> Unit,
    onClose: () -> Unit,
    onExpand: () -> Unit,
    player: @Composable (onDrag: (Float, Float) -> Unit, stretchToFill: Boolean,
        showControls: Boolean, onRotate: () -> Unit) -> Unit
) {
    val index = videos.indexOfFirst { it.id == currentId }.coerceAtLeast(0)
    val current = videos.getOrNull(index)
    val threshold = with(LocalDensity.current) { 84.dp.toPx() }
    var dragY by remember { mutableFloatStateOf(0f) }
    var dragOffset by remember { mutableFloatStateOf(0f) }
    var lastDragAt by remember { mutableLongStateOf(0L) }
    var swipeLockUntil by remember { mutableLongStateOf(0L) }
    val context = LocalContext.current
    // زر التدوير في شريط التحكم السفلي لا فوق الفيديو بطلب عمر؛
    // يبدّل فعليًا بين الطولي والأفقي، وتُستعاد الاتجاهات الطبيعية
    // عند الإغلاق أو التصغير أو PiP حتى لا يعلق التطبيق أفقيًا أبدًا.
    var forcedOrientation by remember { mutableStateOf<Int?>(null) }
    val isLandscapeNow = LocalConfiguration.current.orientation ==
        android.content.res.Configuration.ORIENTATION_LANDSCAPE
    fun restoreOrientation() {
        if (forcedOrientation != null) {
            context.mediaActivity()?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            forcedOrientation = null
        }
    }
    fun toggleOrientation() {
        // اعتمد على الاتجاه المفروض الحالي لا على إعدادات الشاشة التي
        // قد تتأخر لحظة بعد الضغط، حتى لا تعيد الضغطة الثانية نفس
        // الاتجاه. أخفِ/أظهر أشرطة النظام فورًا مع الضغطة نفسها.
        val currentlyLandscape = forcedOrientation ==
            ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE || isLandscapeNow
        val target = attaRotateTargetOrientation(currentlyLandscape)
        forcedOrientation = target
        context.mediaActivity()?.let { activity ->
            activity.requestedOrientation = target
            val controller = WindowCompat.getInsetsController(
                activity.window, activity.window.decorView)
            if (target == ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE) {
                controller.systemBarsBehavior =
                    WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                controller.hide(WindowInsetsCompat.Type.systemBars())
            } else controller.show(WindowInsetsCompat.Type.systemBars())
        }
    }
    LaunchedEffect(swipeActive, pipMode) {
        if (!swipeActive || pipMode) restoreOrientation()
    }
    // ملء شاشة حقيقي مثل يوتيوب: في الأفقي تختفي أشرطة النظام كلها
    // فيملأ الفيديو الشاشة، وتعود عند الخروج/التصغير/الإغلاق. نفس
    // WebView والمشغّل يبقيان مركّبين فلا يتغير الوقت ولا يعاد التشغيل.
    val stageView = LocalView.current
    LaunchedEffect(swipeActive, isLandscapeNow, pipMode) {
        val activity = context.mediaActivity() ?: return@LaunchedEffect
        val controller = WindowCompat.getInsetsController(activity.window, stageView)
        if (swipeActive && isLandscapeNow && !pipMode) {
            controller.systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            controller.hide(WindowInsetsCompat.Type.systemBars())
        } else {
            controller.show(WindowInsetsCompat.Type.systemBars())
        }
    }
    DisposableEffect(Unit) {
        onDispose {
            context.mediaActivity()?.let { activity ->
                activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                WindowCompat.getInsetsController(activity.window, stageView)
                    .show(WindowInsetsCompat.Type.systemBars())
            }
        }
    }

    fun select(delta: Int) {
        val next = videos.getOrNull(index + delta) ?: return
        dragY = 0f
        dragOffset = 0f
        swipeLockUntil = android.os.SystemClock.uptimeMillis() + 500L
        onSelect(next)
    }

    // سحب يبدأ فوق الفيديو: MiniPlayerTouchHost يعترض السحب الرأسي الحقيقي
    // فقط ويترك النقرات وسحب شريط التقدم الأفقي تصل إلى WebView.
    // لا توجد إشارة انتهاء سحب، فتُصفَّر المسافة بعد فجوة زمنية، ويُقفل
    // التنقل نصف ثانية بعد كل انتقال حتى لا تتخطى السحبة الواحدة فيديوهين.
    val onWebDrag: (Float, Float) -> Unit = { _, dy ->
        val now = android.os.SystemClock.uptimeMillis()
        if (now >= swipeLockUntil) {
            if (now - lastDragAt > 350L) dragY = 0f
            lastDragAt = now
            dragY += dy
            dragOffset = dragY
            if (abs(dragY) > threshold) select(if (dragY < 0f) 1 else -1)
        }
    }
    // إن توقف السحب فوق الفيديو دون بلوغ الحد، أعد الفيديو لمكانه.
    LaunchedEffect(lastDragAt) {
        if (lastDragAt != 0L) {
            kotlinx.coroutines.delay(400)
            dragY = 0f
            dragOffset = 0f
        }
    }

    if (swipeActive) BackHandler { restoreOrientation(); onClose() }

    BoxWithConstraints(
        if (swipeActive) {
            Modifier.fillMaxSize().background(Color.Black)
                .pointerInput(currentId, videos.size) {
                    // سحب يبدأ فوق الخلفية المموّهة فوق الفيديو أو تحته.
                    var movement = 0f
                    detectVerticalDragGestures(
                        onDragStart = { movement = 0f },
                        onDragCancel = { movement = 0f; dragOffset = 0f },
                        onDragEnd = {
                            if (abs(movement) > threshold) select(if (movement < 0f) 1 else -1)
                            movement = 0f
                            dragOffset = 0f
                        },
                        onVerticalDrag = { change, amount ->
                            change.consume()
                            movement += amount
                            dragOffset = movement
                        }
                    )
                }
        } else {
            hostModifier
                .clip(if (pipMode) androidx.compose.ui.graphics.RectangleShape else RoundedCornerShape(10.dp))
                .background(Color.Black)
                .then(if (pipMode) Modifier else Modifier.border(.7.dp, Color(0xFFCED0D4), RoundedCornerShape(10.dp)))
        }
    ) {
        // التمديد للوضع الطولي في شاشة السحب فقط؛ الأفقي والعائم وPiP بلا تمديد.
        // صورة يوتيوب طبيعية بنسبة أبعادها الأصلية بلا تمديد ولا قصّ
        // (طلب عمر 2026-12-18): لا تمديد رأسي في أي وضع.
        val stretchToFill = false
        if (swipeActive && current != null && current.thumbnail.isNotBlank()) {
            // خلفية الموقع: blur(28px) brightness(.55) scale(1.2).
            // تظهر في الشريطين فوق الفيديو (85% ارتفاع) وتحته وأثناء سحب التنقل.
            AsyncImage(
                model = current.thumbnail,
                contentDescription = null,
                modifier = Modifier.fillMaxSize().graphicsLayer(scaleX = 1.2f, scaleY = 1.2f).blur(28.dp),
                contentScale = ContentScale.Crop
            )
            Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = .45f)))
        }
        // طولي: حاوية بملء الشاشة والتمديد الرأسي داخل HTML المشغّل.
        // أفقي: الفيديو 16:9 في المنتصف بعرض لا يتجاوز ما يحفظ ظهوره كاملًا.
        val videoWidth = minOf(maxWidth, maxHeight * 16f / 9f)
        Box(
            when {
                swipeActive -> Modifier.align(Alignment.Center).width(videoWidth)
                    .offset { IntOffset(0, dragOffset.roundToInt()) }
                pipMode -> Modifier.align(Alignment.Center).fillMaxSize()
                else -> Modifier.fillMaxWidth().padding(top = 28.dp)
            }
        ) {
            player(if (swipeActive) onWebDrag else containerDrag ?: { _, _ -> }, stretchToFill,
                swipeActive && !pipMode, ::toggleOrientation)
        }
        if (!swipeActive && !pipMode) {
            Row(
                Modifier.fillMaxWidth().height(28.dp).padding(horizontal = 5.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    AttaLocale.tr("يوتيوب"), color = Color.White, fontSize = 10.sp,
                    modifier = Modifier.weight(1f).clickable { onExpand() }
                )
                if (containerDrag != null) {
                    Box(
                        Modifier.size(width = 42.dp, height = 28.dp)
                            .pointerInput(Unit) {
                                detectDragGestures { change, dragAmount ->
                                    change.consume()
                                    containerDrag(dragAmount.x, dragAmount.y)
                                }
                            },
                        contentAlignment = Alignment.Center
                    ) {
                        Text("⠿", color = Color.White, fontSize = 18.sp, lineHeight = 20.sp)
                    }
                }
                IconButton(onClick = onClose, modifier = Modifier.size(28.dp)) {
                    SiteIcon("x", size = 16.dp)
                }
            }
        }
    }
}
