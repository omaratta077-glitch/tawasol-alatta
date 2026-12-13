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
check('rail markup with avatar/react/people/comments/share/save',
  app.includes('post-media-rail') && app.includes('data-media-react') && app.includes('data-media-people') &&
  app.includes('data-media-comments') && app.includes('data-media-external-share') && app.includes('data-media-save'));
check('visible top close/mute/pip', app.includes('post-media-close') && app.includes('post-media-mute') && app.includes('post-media-pip'));
check('rail is on the physical left (RTL Facebook)', /\.post-media-rail\{[^}]*left:/.test(style));
check('meta width avoids the rail', style.includes('width:min(74%,calc(100% - 88px))'));
check('rail raised to top-left, vertical (Omar)', /\.post-media-rail\{[^}]*top:calc\(64px/.test(style) && style.includes('flex-direction:column'));
check('seek bar raised above bottom (Omar)', style.includes('bottom:calc(24px + env(safe-area-inset-bottom));height:24px'));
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

// عمر: 85% لكل فيديوهات المنشورات ويوتيوب في عارض المنشور (موقع + تطبيق)، والريلز ملء الشاشة
check('website post video stage is 85% height full width',
  style.includes('.post-media-stage>video{position:absolute;left:0;top:7.5%;width:100%;height:85%'));
check('website post youtube stage is 85% height',
  style.includes('.post-media-youtube{position:absolute;left:0;right:0;top:7.5%;height:85%'));
const reelsKt = read('android-native/app/src/main/java/com/alatta/nativeapp/AttaFreshReelsViewer.kt');
const mainKt = read('android-native/app/src/main/java/com/alatta/nativeapp/MainActivity.kt');
const expandableKt = read('android-native/app/src/main/java/com/alatta/nativeapp/AttaExpandableVideo.kt');
check('app post viewer 85% param defaults off (reels fullscreen)',
  reelsKt.includes('postVideo85: Boolean = false') &&
  (reelsKt.match(/fillMaxHeight\(\.85f\)/g) || []).length >= 3);
check('app feed post and attachment open at 85%',
  mainKt.includes('postVideo85 = true') && expandableKt.includes('postVideo85 = true'));

console.log('reels viewer source checks passed');
