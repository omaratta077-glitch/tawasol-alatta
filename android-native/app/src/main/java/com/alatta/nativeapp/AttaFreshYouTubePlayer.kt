package com.alatta.nativeapp

import android.graphics.Color as AndroidColor
import android.os.PowerManager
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
import androidx.compose.foundation.shape.CircleShape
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
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.window.DialogWindowProvider
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver

/** مشغّل مستقل يستخدم YouTube IFrame API الرسمي فقط. لا يفتح صفحة العطا أو جسر YouTube القديم. */
internal object AttaFreshYouTubeHtml {
    fun create(id: String, autoPlay: Boolean = false): String {
        require(Regex("[A-Za-z0-9_-]{11}").matches(id))
        // Stable app-owned origin, independent from the Cloudflare website.
        val origin = "https://appassets.androidplatform.net"
        val autoPlayFlag = if (autoPlay) 1 else 0
        return """
<!doctype html><html lang="ar" dir="rtl"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<meta name="referrer" content="strict-origin-when-cross-origin">
<style>
html,body,#player{margin:0;width:100%;height:100%;background:#000;overflow:hidden}
iframe{width:100%!important;height:100%!important;display:block;border:0}
</style></head><body><div id="player"></div>
<script>
'use strict';
(function(){
 const emit=function(event){console.log('ALATTA_YT:'+event)};
 window.__attaPlayer=null;
 window.__attaCurrentId='$id';
 window.__attaPendingId=null;
 window.attaSwitchVideo=function(nextId){
   if(!/^[A-Za-z0-9_-]{11}$/.test(nextId) || nextId===window.__attaCurrentId)return;
   window.__attaCurrentId=nextId;
   const player=window.__attaPlayer;
   if(!player){window.__attaPendingId=nextId;return;}
   try{player.loadVideoById(nextId)}catch(_){emit('ERROR:PLAYER_SWITCH')}
 };
 window.attaCommand=function(cmd){
   const p=window.__attaPlayer;
   if(!p)return;
   try{if(cmd==='play')p.playVideo();if(cmd==='pause')p.pauseVideo()}catch(_){}
 };
 window.onYouTubeIframeAPIReady=function(){
   try {
     window.__attaPlayer=new YT.Player('player',{
       videoId:'$id',
       width:'100%',height:'100%',
       playerVars:{playsinline:1,controls:1,rel:0,autoplay:$autoPlayFlag,fs:1,origin:'$origin',enablejsapi:1},
       events:{
         onReady:function(){emit('FRAME_LOADED');if($autoPlayFlag===1){try{window.__attaPlayer.playVideo()}catch(_){}}if(window.__attaPendingId){const next=window.__attaPendingId;window.__attaPendingId=null;try{window.__attaPlayer.loadVideoById(next)}catch(_){emit('ERROR:PLAYER_SWITCH')}}},
         onStateChange:function(e){
           if(e.data===YT.PlayerState.PLAYING)emit('PLAYING');
           else if(e.data===YT.PlayerState.PAUSED)emit('PAUSED');
           else if(e.data===YT.PlayerState.ENDED)emit('ENDED');
         },
         onError:function(e){emit('PLAYER_ERROR:'+String(e.data))}
       }
     });
   }catch(e){emit('ERROR:PLAYER_INIT')}
 };
 var script=document.createElement('script');
 script.src='https://www.youtube.com/iframe_api';script.async=true;
 script.onerror=function(){emit('ERROR:API_LOAD')};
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
    videoIsShort: Boolean = false,
    playbackCommand: Int = 0,
    commandShouldPlay: Boolean = true,
    onPlaybackChanged: ((Boolean) -> Unit)? = null,
    // قسم يوتيوب مثل الموقع: الضغطة تفتح المشغّل ويبدأ التشغيل فورًا،
    // والسحب الرأسي فوق الفيديو يتنقل بين الفيديوهات دون حجب سحب شريط التقدم الأفقي.
    autoPlay: Boolean = false,
    verticalSwipeDrag: Boolean = false
) {
    val safeId = id.takeIf { Regex("[A-Za-z0-9_-]{11}").matches(it) } ?: return
    val context = LocalContext.current
    val composeView = LocalView.current
    var ready by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    var reload by remember { mutableIntStateOf(0) }
    val changed by rememberUpdatedState(onPlaybackChanged)
    val chrome = remember(context, composeView) {
        AttaYoutubeFullscreenChrome(context, hostWindow = {
            (composeView.parent as? DialogWindowProvider)?.window
        }) { event ->
            when {
                event == "FRAME_LOADED" -> { ready = true; error = "" }
                event == "PLAYING" -> changed?.invoke(true)
                event == "PAUSED" || event == "ENDED" -> changed?.invoke(false)
                event.startsWith("PLAYER_ERROR:") -> {
                    ready = true
                    val code = event.substringAfter(':')
                    error = when(code) {
                        "101", "150" -> "صاحب الفيديو يمنع تضمينه داخل التطبيقات."
                        "153" -> "تعذّر التحقق من مصدر YouTube. جرّب مرة أخرى."
                        else -> "فشل YouTube في تشغيل المقطع ($code)."
                    }
                }
                event == "ERROR:API_LOAD" || event == "ERROR:PLAYER_INIT" || event == "ERROR:PLAYER_SWITCH" -> error = "تعذّر تجهيز مشغّل YouTube الرسمي."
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
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.setSupportZoom(false)
            android.webkit.CookieManager.getInstance().setAcceptThirdPartyCookies(this,true)
            webChromeClient = chrome
            webViewClient = object : WebViewClient() {
                override fun onReceivedError(view: WebView?, request: WebResourceRequest?, issue: WebResourceError?) {
                    if (request?.isForMainFrame == true) error = "تعذّر تحميل مشغّل YouTube."
                }
            }
        }
    }
    val host = remember(context) {
        MiniPlayerTouchHost(context).apply {
            verticalOnlyDrag = portrait || verticalSwipeDrag
            addView(web, FrameLayout.LayoutParams(-1,-1))
        }
    }
    var loadedVideoId by remember(web) { mutableStateOf(safeId) }
    // Initialise the IFrame once. Later reel swipes use loadVideoById instead of a network reload.
    LaunchedEffect(web, reload) {
        loadedVideoId = safeId
        ready = false; error = ""
        web.loadDataWithBaseURL("https://appassets.androidplatform.net/", AttaFreshYouTubeHtml.create(safeId, autoPlay), "text/html", "UTF-8", null)
        kotlinx.coroutines.delay(18000)
        if (!ready && error.isBlank()) error = "استغرق تجهيز YouTube وقتًا أطول من المعتاد."
    }
    LaunchedEffect(web, safeId, ready) {
        if (ready && loadedVideoId != safeId) {
            loadedVideoId = safeId
            web.evaluateJavascript("window.attaSwitchVideo('$safeId');", null)
        }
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
    DisposableEffect(web,chrome) {
        val activity=context.mediaActivity()
        val observer=LifecycleEventObserver { _,event ->
            when(event){
                Lifecycle.Event.ON_STOP -> {
                    val native = activity as? MainActivity
                    val pip = native?.isInPictureInPictureMode == true &&
                        activity.getSystemService(PowerManager::class.java)?.isInteractive == true
                    if(!pip){
                        web.evaluateJavascript("window.attaCommand('pause');",null)
                        web.onPause()
                    }
                }
                Lifecycle.Event.ON_START -> web.onResume()
                else -> Unit
            }
        }
        activity?.lifecycle?.addObserver(observer)
        onDispose {
            activity?.lifecycle?.removeObserver(observer)
            chrome.release()
            (host.parent as? ViewGroup)?.removeView(host)
            (web.parent as? ViewGroup)?.removeView(web)
            web.stopLoading()
            web.destroy()
        }
    }
    val compact=LocalConfiguration.current.screenHeightDp < 480
    BoxWithConstraints(if(portrait)Modifier.fillMaxSize() else Modifier.fillMaxWidth()){
        // مشغّل السحب: 16:9 بالضبط بعرض الشاشة كاملًا دون قصّ، حتى في الوضع الأفقي.
        val surface = when {
            portrait -> Modifier.fillMaxSize()
            autoPlay -> Modifier.fillMaxWidth().height(maxWidth * 9f/16f)
            else -> Modifier.fillMaxWidth().height(if(compact)200.dp else (maxWidth * 9f/16f).coerceAtLeast(200.dp))
        }
        Box(surface.background(Color.Black),contentAlignment=Alignment.Center){
            AndroidView(
                factory={ (host.parent as? ViewGroup)?.removeView(host);host },
                update={ it.verticalOnlyDrag=portrait || verticalSwipeDrag; it.onDrag=onMiniDrag },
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
                        Text("جاري تجهيز YouTube",color=Color.White,fontSize=13.sp)
                    }else{
                        Text(error,color=Color(0xFFFFB0B0),textAlign=TextAlign.Center,fontSize=13.sp)
                        Spacer(Modifier.height(12.dp))
                        OutlinedButton(onClick={reload++},border=BorderStroke(1.dp,Color(0xFF1877F2)),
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
 * الضغطة على نتيجة تفتح هذا المشغّل بملء الشاشة ويبدأ التشغيل فورًا،
 * الفيديو في المنتصف بعرض الشاشة كاملًا بنسبة 16:9 دون قصّ فتظهر لوحة
 * تحكم يوتيوب والفيديو كله، وخلفه صورة مصغّرة مموّهة معتمة تملأ الفراغ
 * فوق الفيديو وتحته، والعنوان والقناة أسفل الشاشة، وزر × أعلى الشاشة.
 * السحب لأعلى ينتقل للفيديو التالي ولأسفل للسابق (مثل تمرير الموقع
 * scroll-snap)، سواء بدأ السحب فوق الفيديو نفسه أو فوق الخلفية المموّهة.
 * الإغلاق (× أو زر الرجوع) يعود للقائمة في نفس موضعها.
 *
 * يبقى المشغّل نفسه مركّبًا في نفس الموضع عند التصغير لمشغّل عائم أو
 * الدخول في PiP، فلا تنقطع إعادة التشغيل؛ [player] يستقبل معالج السحب
 * المناسب للوضع الحالي.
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
    player: @Composable ((Float, Float) -> Unit) -> Unit
) {
    val index = videos.indexOfFirst { it.id == currentId }.coerceAtLeast(0)
    val current = videos.getOrNull(index)
    val threshold = with(LocalDensity.current) { 84.dp.toPx() }
    var dragY by remember { mutableFloatStateOf(0f) }
    var dragOffset by remember { mutableFloatStateOf(0f) }
    var lastDragAt by remember { mutableLongStateOf(0L) }
    var swipeLockUntil by remember { mutableLongStateOf(0L) }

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

    if (swipeActive) BackHandler { onClose() }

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
        if (swipeActive && current != null && current.thumbnail.isNotBlank()) {
            // خلفية الموقع: blur(28px) brightness(.55) scale(1.2)
            AsyncImage(
                model = current.thumbnail,
                contentDescription = null,
                modifier = Modifier.fillMaxSize().graphicsLayer(scaleX = 1.2f, scaleY = 1.2f).blur(28.dp),
                contentScale = ContentScale.Crop
            )
            Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = .45f)))
        }
        // الفيديو بعرض الشاشة كاملًا 16:9 في المنتصف دون قصّ؛ وفي الوضع
        // الأفقي يُصغَّر العرض بقدر ما يحفظ ظهور الفيديو ولوحة التحكم كاملة.
        val videoWidth = minOf(maxWidth, maxHeight * 16f / 9f)
        Box(
            when {
                swipeActive -> Modifier.align(Alignment.Center).width(videoWidth)
                    .offset { IntOffset(0, dragOffset.roundToInt()) }
                pipMode -> Modifier.align(Alignment.Center).fillMaxSize()
                else -> Modifier.fillMaxWidth().padding(top = 28.dp)
            }
        ) {
            player(if (swipeActive) onWebDrag else containerDrag ?: { _, _ -> })
        }
        if (swipeActive) {
            Box(Modifier.fillMaxSize().safeDrawingPadding()) {
                Box(
                    Modifier.align(Alignment.TopStart).padding(start = 14.dp, top = 12.dp)
                        .size(42.dp).clip(CircleShape)
                        .background(Color.White.copy(alpha = .22f))
                        .clickable { onClose() }
                        .semantics { contentDescription = "إغلاق" },
                    contentAlignment = Alignment.Center
                ) {
                    Text("×", color = Color.White, fontSize = 26.sp, lineHeight = 26.sp)
                }
                if (current != null) {
                    Column(
                        Modifier.align(Alignment.BottomStart).fillMaxWidth()
                            .offset { IntOffset(0, dragOffset.roundToInt()) }
                            .padding(horizontal = 16.dp, vertical = 28.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        Text(
                            current.title.ifBlank { "فيديو" }, color = Color.White,
                            fontSize = 16.sp, lineHeight = 24.sp, fontWeight = FontWeight.Bold,
                            maxLines = 2, overflow = TextOverflow.Ellipsis
                        )
                        if (current.channel.isNotBlank()) {
                            Text(
                                current.channel, color = Color.White, fontSize = 13.sp,
                                maxLines = 1, overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                }
            }
        } else if (!pipMode) {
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
