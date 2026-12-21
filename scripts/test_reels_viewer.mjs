import fs from 'node:fs';
import assert from 'node:assert/strict';

// عارض الريلز على طراز Facebook Reels + دخول منشورات YouTube قائمته.
// تأكيدات مصدر تمنع رجوع اللوحة السفلية البيضاء أو خروج يوتيوب من الريلز.
const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const app = read('cloudflare-site/public/app.js');
const style = read('cloudflare-site/public/style.css');
const fbLite = read('cloudflare-site/public/fb-lite.css');
const check = (label, value) => { assert.ok(value, label); console.log('PASS ' + label); };

// لا لوحة سفلية ولا شريط تفاعل أفقي ولا زر إغلاق مخفي للقارئ فقط
for (const [name, src] of [['app.js', app], ['style.css', style], ['fb-lite.css', fbLite]]) {
  for (const dead of ['post-media-bottom', 'post-media-actions', 'post-media-toggle', 'post-media-accessible-close', 'post-media-controls']) {
    check(`${name} has no ${dead}`, !src.includes(dead));
  }
}
check('fb-lite has no white bottom panel', !/post-media[^{]*\{[^}]*background:#ffffff/.test(fbLite));

// شكل الريلز: شريط عمودي يسارًا، مؤلف/كابشن أسفل، تحكم علوي، تقدم رفيع
check('rail markup with react/people/comments/share/save, no duplicated author avatar',
  app.includes('post-media-rail') && app.includes('data-media-react') && app.includes('data-media-people') &&
  app.includes('data-media-comments') && app.includes('data-media-external-share') && app.includes('data-media-save') &&
  !app.includes('post-media-rail-avatar') && !style.includes('post-media-rail-avatar'));
// رأس فيسبوك (لقطة عمر): «ريلز» أعلى اليمين، بحث/كاميرا/بروفايلي أعلى
// اليسار مربوطة بصفحات حقيقية، والمؤلف بصورته أسفل اليمين، و«المزيد»
// للكابشن الطويل فقط.
check('reels title top-right, search/camera/profile top-left wired to real pages',
  app.includes('post-media-reels-title">ريلز<') &&
  app.includes('data-media-search') && app.includes('data-media-create') &&
  app.includes('data-media-my-profile') &&
  app.includes('showPage("searchPage")') && app.includes('$("exploreSearchInput")?.focus()') &&
  app.includes('showPage("homePage")') && app.includes('$("postText")?.focus()') &&
  app.includes('viewedProfileUsername=me?.username||"";showPage("profilePage")'));
check('header extras hidden for images and without a signed-in profile',
  app.includes('root.querySelector(".post-media-reels-title").hidden=!isVideo') &&
  app.includes('myProfileBtn.hidden=!isVideo||!me?.username'));
check('author avatar+name bottom meta, caption المزيد only when long',
  app.includes('post-media-meta-author') && app.includes('post-media-avatar') &&
  app.includes('data-media-caption-more') &&
  app.includes('captionMore.hidden=!caption||!(caption.length>90') &&
  style.includes('.post-media-caption.expanded{-webkit-line-clamp:12}'));
check('visible top close/mute/pip', app.includes('post-media-close') && app.includes('post-media-mute') && app.includes('post-media-pip'));
check('rail is on the physical left (RTL Facebook)', /\.post-media-rail\{[^}]*left:/.test(style));
check('meta width avoids the rail', style.includes('width:min(74%,calc(100% - 88px))'));
check('rail lowered below header, vertical (Omar)', /\.post-media-rail\{[^}]*top:calc\(116px/.test(style) && style.includes('flex-direction:column'));
check('seek control bar above bottom (Omar)', style.includes('bottom:calc(12px + env(safe-area-inset-bottom));height:44px'));
// زرا تقديم/تأخير 10 ثوانٍ واضحان حول شريط التقدم القابل للسحب،
// للمرفوع ويوتيوب معًا وبنفس شكل الأندرويد (طلب عمر).
check('seek -10/+10 buttons flank draggable progress',
  app.includes('data-media-seek="-10"') && app.includes('data-media-seek="10"') &&
  app.includes('aria-label="تأخير 10 ثوانٍ"') && app.includes('aria-label="تقديم 10 ثوانٍ"') &&
  style.includes('.post-media-seek-btn{') && style.includes('.post-media-progress{-webkit-appearance:none;appearance:none;flex:1'));
check('seek buttons work for uploaded and youtube, clamped',
  app.includes('function seekViewerBy(delta)') &&
  app.includes('ytCommand("seekTo",[target,true])') &&
  app.includes('video.currentTime=target') &&
  app.includes('seekViewerBy(Number(btn.dataset.mediaSeek)||0)') &&
  app.includes('seekViewerBy(e.key==="ArrowRight"?10:-10)'));
check('bottom shade gradient', style.includes('post-media-shade-bottom') && style.includes('linear-gradient(to top'));
check('thin progress stuck to bottom with time bubble',
  style.includes('.post-media-progress-wrap{position:absolute') && app.includes('post-media-time'));
check('tap flash icon', app.includes('post-media-flash') && app.includes('showFlash("pause")'));
check('blue identity kept', style.includes('#1877F2') && fbLite.includes('#1877F2'));

// الحفظ بنفس API الموقع وحالة savedByMe
check('save uses /api/post-save', app.includes('api("/api/post-save"'));
check('save state from savedByMe', app.includes('post.savedByMe') && app.includes('syncMediaSaveState'));

// يوتيوب داخل الريلز: يدخل القائمة، النقر يفتح العارض، الإطار يُزال عند الإغلاق
check('youtube posts count as viewer videos',
  app.includes('function postMediaIsVideo(post){return !!post?.video||!!youtubePostInfo(post?.text).id;}'));
check('playlist includes youtube posts', app.includes('posts.filter(p=>kind==="video"?postMediaIsVideo(p):p[kind])'));
check('youtube thumbnail opens reels, not inline player',
  app.includes("el.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();openPostMedia(el.dataset.youtubePostPlay,\"video\",posts);});"));
check('youtube uses shared embed creator', app.includes('window.AttaYouTubeEmbed.create(ytId'));
check('youtube iframe removed on close/change',
  (app.match(/post-media-youtube"\)\?\.replaceChildren\(\)/g) || []).length >= 1 && app.includes('ytBox.replaceChildren()'));
check('youtube mute/play/seek via postMessage commands',
  app.includes('ytCommand(postMediaUI.ytMuted?"mute":"unMute")') &&
  app.includes('ytCommand("seekTo"') && app.includes('"https://www.youtube-nocookie.com"'));
check('youtube swipe edge + nav buttons exist (iframe swallows center touch)',
  app.includes('post-media-swipe-edge') && app.includes('data-media-prev') && app.includes('data-media-next'));
check('youtube external share is watch URL', app.includes('https://www.youtube.com/watch?v='));

// ما يجب أن يبقى: سحب، مفاتيح، خلفية/Media Session/PiP، خطأ/إعادة، تعليقات/متفاعلون
check('vertical swipe to next kept', app.includes('changePostVideo(dy<0?1:-1)'));
check('keyboard shortcuts kept', app.includes('ArrowUp') && app.includes('e.key.toLowerCase()==="m"'));
check('background playback + media session kept',
  app.includes('resumeViewerIfWanted') && app.includes('updateViewerMediaSession') && app.includes('enterpictureinpicture'));
check('error + retry kept', app.includes('post-media-retry') && app.includes('showMediaError'));
check('comments/people panels kept',
  app.includes('openPostPanel(currentMediaPost().id,"comments")') &&
  app.includes('openPostPanel(currentMediaPost().id,"reactions")'));
check('image pinch zoom kept', app.includes('postMediaUI.zoom') && app.includes('image.ondblclick'));

// عمر: فيديو المنشور 85%+10px، ويوتيوب بنسبة طبيعية 16/9 بلا تمديد، والريلز ملء الشاشة
check('website post video stage is 85%+10px height full width',
  style.includes('.post-media-stage>video{position:absolute;left:0;top:calc(7.5% - 5px);width:100%;height:calc(85% + 10px)'));
check('website post youtube stage is natural 16/9 centered, no stretch',
  style.includes('.post-media-youtube{position:absolute;left:0;right:0;top:50%;transform:translateY(-50%);width:100%;aspect-ratio:16/9'));
const reelsKt = read('android-native/app/src/main/java/com/alatta/nativeapp/AttaFreshReelsViewer.kt');
const mainKt = read('android-native/app/src/main/java/com/alatta/nativeapp/MainActivity.kt');
const expandableKt = read('android-native/app/src/main/java/com/alatta/nativeapp/AttaExpandableVideo.kt');
check('app post viewer 85% param defaults off (reels fullscreen)',
  reelsKt.includes('postVideo85: Boolean = false') &&
  (reelsKt.match(/fillMaxHeight\(\.8625f\)/g) || []).length >= 3);
check('app feed post and attachment open at 85%',
  mainKt.includes('postVideo85 = true') && expandableKt.includes('postVideo85 = true'));
// رأس فيسبوك في التطبيق: عنوان ريلز يمينًا (وضع الريلز فقط)، أزرار
// يسارًا اختيارية الرد فلا أزرار وهمية، مربوطة في MainActivity بوظائف
// حقيقية، والمؤلف بصورته أسفل اليمين و«المزيد» للكابشن الطويل.
check('app reels header title right, optional wired buttons left',
  reelsKt.includes('if(!postVideo85)Text(AttaLocale.tr("ريلز")') &&
  reelsKt.includes('onSearch: (() -> Unit)? = null') &&
  reelsKt.includes('if(onSearch!=null)') && reelsKt.includes('if(onCreate!=null)') &&
  reelsKt.includes('if(onMyProfile!=null)') &&
  reelsKt.includes('SiteIcon("search"') && reelsKt.includes('SiteIcon("camera"') &&
  (mainKt.match(/onSearch = \{ navigate\("استكشاف"\) \}/g) || []).length >= 2 &&
  (mainKt.match(/onCreate = \{ openHomeComposer\(\) \}/g) || []).length >= 2 &&
  (mainKt.match(/onMyProfile = \{ navigate\("الملف"\) \}/g) || []).length >= 2);
check('app author avatar bottom-right, caption المزيد, share label fallback',
  reelsKt.includes('profileMedia(authorAvatar)') &&
  !reelsKt.includes('SiteIcon("plus"') &&
  reelsKt.includes('caption.length>90') && reelsKt.includes('"المزيد"') &&
  reelsKt.includes('label="مشاركة"'));
check('app rail stays vertical left raised, FB 32dp icons, seek raised draggable',
  reelsKt.includes('Modifier.size(AttaSizes.reelsRailButton)') &&
  reelsKt.includes('size=AttaSizes.iconReelsRail') &&
  reelsKt.includes('.absolutePadding(left=12.dp,top=116.dp)') &&
  reelsKt.includes('detectHorizontalDragGestures') &&
  reelsKt.includes('padding(bottom=28.dp)'));

// ملء شاشة مثل يوتيوب (لقطة عمر: الزر كان خارج الشريط/غير موجود)
const ytPlayerKt = read('android-native/app/src/main/java/com/alatta/nativeapp/AttaFreshYouTubePlayer.kt');
const ytSection = read('cloudflare-site/public/youtube-section.js');
check('android youtube bar fits: compact buttons, seek can shrink, fullscreen icon',
  ytPlayerKt.includes('#seek{flex:none;width:100%') &&
  ytPlayerKt.includes('aria-label="ملء الشاشة"') &&
  ytPlayerKt.includes('controls-visible') &&
  ytPlayerKt.includes('hide(WindowInsetsCompat.Type.systemBars())'));
check('android uploaded viewer fullscreen + mute, same player position kept',
  expandableKt.includes('setFullscreen(!fullscreen)') &&
  expandableKt.includes('SCREEN_ORIENTATION_LANDSCAPE') &&
  expandableKt.includes('player.volume = if (muted) 0f else 1f'));
check('website viewer fullscreen button, landscape lock, exit keeps viewer',
  app.includes('post-media-fullscreen-btn') &&
  app.includes('root.requestFullscreen()') &&
  app.includes('screen.orientation?.lock?.("landscape")') &&
  !app.includes('if(postMediaUI.wasFullscreen){postMediaUI.wasFullscreen=false;if(postMediaUI.viewerOpen)postMediaBack();}') &&
  style.includes('.post-media-viewer:fullscreen .post-media-stage>video{top:0;height:100%}') &&
  style.includes('.post-media-viewer.controls-hidden .post-media-progress-wrap'));
check('website youtube swipe fullscreen button',
  ytSection.includes('atta-yt-swipe-fullscreen') && ytSection.includes('root.requestFullscreen()'));

check('android youtube controls: progress above buttons, dark round seek, time visible, no malformed css',
  ytPlayerKt.includes('<div id="controls"><input id="seek"') &&
  ytPlayerKt.includes('#controlsRow{display:flex') &&
  ytPlayerKt.includes('.seekBtn{position:relative;flex:none;width:34px;height:34px;border:0;border-radius:50%;background:rgba(0,0,0,.55)') &&
  !ytPlayerKt.includes('right:14px}border-radius') &&
  ytPlayerKt.includes('currentlyLandscape'));
check('website viewer dark seek buttons and always-visible time',
  style.includes('.post-media-seek-btn{position:relative;flex:none;width:34px;height:34px;border:0;border-radius:50%;background:rgba(0,0,0,.55)!important') &&
  style.includes('.post-media-time{flex:none;'));

console.log('reels viewer source checks passed');
