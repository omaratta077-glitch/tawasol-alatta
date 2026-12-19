package com.alatta.nativeapp

import android.view.WindowManager
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import androidx.media3.ui.AspectRatioFrameLayout
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * Reels v2: renderer rebuilt independently from the media viewer used by live sports.
 * A single Media3 session is retained for uploaded video, and the official YouTube player
 * is supplied by the app, never reconstructed by this viewer.
 */
@Composable
internal fun AttaFreshReelsViewer(
    posts: List<JSONObject>,
    startId: String,
    onDismiss: () -> Unit,
    loadInteractions: PostInteractionsLoader? = null,
    sendReaction: PostReactionSender? = null,
    sendComment: PostCommentSender? = null,
    onShare: (suspend (String) -> Unit)? = null,
    onStats: (String, JSONObject) -> Unit = { _, _ -> },
    onOpenProfile: (String) -> Unit = {},
    youtubeShortContent: (@Composable (String, Int, Boolean, (Boolean) -> Unit, (Float, Float) -> Unit, Boolean, Boolean) -> Unit)? = null,
    rejectedShortIds: Set<String> = emptySet(),
    nextReelsCursor: String? = null,
    onLoadMoreReels: (() -> Unit)? = null,
    onRefreshReels: (() -> Unit)? = null,
    reelsLoading: Boolean = false,
    // عمر: 85% لكل فيديوهات المنشورات ويوتيوب عند الفتح من منشور،
    // والريلز (تبويب الريلز) يبقى ملء الشاشة كما هو.
    postVideo85: Boolean = false,
    // أزرار رأس الريلز على طراز فيسبوك (بحث/كاميرا-إنشاء/بروفايلي أعلى
    // اليسار). كلها اختيارية: من لا يمرّر ردًّا حقيقيًّا لا يرى الزر أصلًا،
    // فلا توجد أزرار وهمية في أي عارض.
    onSearch: (() -> Unit)? = null,
    onCreate: (() -> Unit)? = null,
    onMyProfile: (() -> Unit)? = null,
    myAvatar: String = "",
    myName: String = ""
) {
    val context=LocalContext.current
    val scope=rememberCoroutineScope()
    DisposableEffect(Unit){
        FeedVideoCoordinator.viewerOpen=true
        onDispose{FeedVideoCoordinator.viewerOpen=false}
    }
    // Never page onto a YouTube reel this call site cannot render (the feed
    // fullscreen entry passes no youtubeShortContent): it would sit on the
    // loading text forever instead of playing.
    val reels=remember(posts,rejectedShortIds,youtubeShortContent==null){
        uploadedPostReels(posts,rejectedShortIds)
            .filter{it.youtubeId==null || youtubeShortContent!=null}
    }
    if(reels.isEmpty())return
    var activeKey by remember(startId) {
        mutableStateOf(reels.firstOrNull { it.post.optString("id")==startId }?.key ?: reels.first().key)
    }
    // Refresh/rejection can remove the active reel without changing startId;
    // resync instead of silently showing index 0 under a stale key.
    LaunchedEffect(reels,activeKey){
        if(reels.none{it.key==activeKey})
            activeKey=reels.firstOrNull{it.post.optString("id")==startId}?.key ?: reels.first().key
    }
    val found=reels.indexOfFirst{it.key==activeKey}
    val index=found.coerceAtLeast(0)
    val reel=reels[index]
    val post=reel.post
    val id=post.optString("id")
    val isUploaded=reel.videoUrl.isNotBlank()
    val youtubeId=reel.youtubeId
    val social=reel.social
    // Facebook-style reels (Omar: «عايز شريط التفاعل زي بتاع فيسبوك»):
    // full-screen video, vertical action rail on the physical left,
    // author/caption over a bottom gradient, no panel below the video.
    var muted by remember{mutableStateOf(false)}
    var error by remember(reel.key){mutableStateOf("")}
    var playbackError by remember(reel.key){mutableStateOf(false)}
    var sheet by remember(reel.key){mutableStateOf<String?>(null)}
    var shareMenu by remember(reel.key){mutableStateOf(false)}
    val externalShareLink = remember(reel.key){externalReelShareUrl(reel)}
    var reactBusy by remember(reel.key){mutableStateOf(false)}
    var reactions by remember(reel.key){mutableIntStateOf(
        post.optInt("reactionCount",post.optInt("likesCount",post.optInt("likeCount",0))))}
    var comments by remember(reel.key){mutableIntStateOf(post.optInt("commentCount",0))}
    var myReaction by remember(reel.key){mutableStateOf(
        post.optString("myReaction").ifBlank{if(post.optBoolean("likedByMe"))"like" else ""})}
    var captionExpanded by remember(reel.key){mutableStateOf(false)}
    var youtubePlaying by remember(reel.key){mutableStateOf(false)}
    // The command counter must stay monotonic across reels: resetting it
    // per reel (0 -> 1 every swipe) made the player effect see the same
    // value again and could drop the play command after a swipe.
    var youtubeCommand by remember{mutableIntStateOf(0)}
    var youtubeCommandPlay by remember{mutableStateOf(true)}
    var flashIcon by remember(reel.key){mutableStateOf<String?>(null)}
    var flashNonce by remember(reel.key){mutableIntStateOf(0)}
    var progress by remember(reel.key){mutableFloatStateOf(0f)}
    var scrubbing by remember(reel.key){mutableStateOf(false)}
    var duration by remember(reel.key){mutableLongStateOf(0L)}
    var positionMs by remember(reel.key){mutableLongStateOf(0L)}
    var playing by remember{mutableStateOf(false)}
    var buffering by remember{mutableStateOf(false)}
    // Reels are vertical first: defaulting to 16/9 made every clip start
    // letterboxed, then jump to full-bleed once its real size arrived.
    var aspect by remember(reel.key){mutableFloatStateOf(9f/16f)}
    // One retained Media3 session for the whole viewer. Keying the player on
    // isUploaded destroyed and rebuilt ExoPlayer (plus transport setup) on
    // every uploaded <-> YouTube/social swipe, causing a black rebuffer.
    val hasUploaded=remember(reels){reels.any{it.videoUrl.isNotBlank()}}
    var sourceRetry by remember{mutableIntStateOf(0)}
    var sourceFailed by remember{mutableStateOf(false)}
    val source by produceState<androidx.media3.datasource.DataSource.Factory?>(
        null,context,hasUploaded,sourceRetry){
        value=if(hasUploaded) try{
            withContext(Dispatchers.IO){VideoTransport.factory(context,false,emptyMap())}
                .also{sourceFailed=false}
        }catch(e:Exception){sourceFailed=true;null} else null
    }
    val player=remember(context,source){
        source?.let { ExoPlayer.Builder(context)
            .setMediaSourceFactory(DefaultMediaSourceFactory(it))
            .setLoadControl(VideoTransport.loadControl(false))
            // تركيز صوتي: مكالمة هاتف/تطبيق آخر توقف أو تخفض الصوت تلقائيًا.
            .setAudioAttributes(AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
                .build(),true)
            .build().apply{
                repeatMode=Player.REPEAT_MODE_ONE
                // يستمر الصوت/البث مع قفل الشاشة (WAKE_LOCK موجود أصلًا).
                setWakeMode(C.WAKE_MODE_NETWORK)
            } }
    }
    DisposableEffect(player){
        val listener=object:Player.Listener{
            override fun onIsPlayingChanged(value:Boolean){playing=value}
            override fun onPlaybackStateChanged(state:Int){
                buffering=state==Player.STATE_BUFFERING
            }
            override fun onVideoSizeChanged(size:androidx.media3.common.VideoSize){
                if(size.width>0&&size.height>0)aspect=(size.width*size.pixelWidthHeightRatio/size.height).coerceIn(.4f,2.5f)
            }
            override fun onPlayerError(failure:androidx.media3.common.PlaybackException){
                error="تعذّر تشغيل الفيديو. اضغط إعادة المحاولة."
                playbackError=true
            }
        }
        player?.addListener(listener)
        // بطلب عمر: لا إيقاف عند تصغير التطبيق/قفل الشاشة؛ يستمر
        // الفيديو المرفوع في الخلفية (PiP + خدمة مقدمة بإشعار تحكم)،
        // ولا يتوقف إلا بإغلاق العارض صراحة أو تبديل الفيديو أو مكالمة.
        onDispose{
            player?.removeListener(listener)
            player?.release()
        }
    }
    LaunchedEffect(player,muted){player?.volume=if(muted)0f else 1f}
    // يوتيوب داخل الريلز: لا أمر إيقاف عند الخلفية أيضًا؛ PiP يُبقيه
    // ظاهرًا، وقفل الشاشة قد يوقفه من جهة يوتيوب/WebView (حدّ منصة).
    // Autoplay + stats run once per reel. They must not be keyed on the
    // Media3 player identity: when the uploaded-video source finished
    // loading and the player appeared, this effect used to re-run and
    // reset youtubePlaying=false under a playing YouTube reel, so the
    // next tap/PiP toggle sent "play" instead of "pause".
    LaunchedEffect(reel.key){
        error=""
        if(youtubeId!=null){
            // The embedded player only obeys explicit commands; send play
            // once when the reel opens or is swiped to. The command is
            // delivered when the WebView reports ready (the player effect
            // is keyed on ready), and the JS side remembers the intent
            // even if it arrives before the IFrame player exists.
            youtubePlaying=true
            youtubeCommandPlay=true
            youtubeCommand++
        }
        if(loadInteractions!=null)try{
            val stats=loadInteractions(id,"reactions",0)
            reactions=stats.optInt("reactionCount",reactions)
            comments=stats.optInt("commentCount",comments)
            myReaction=stats.optString("myReaction",myReaction)
            onStats(id,stats)
        }catch(cancelled:CancellationException){throw cancelled}catch(_:Exception){}
    }
    LaunchedEffect(reel.key,player){
        if(isUploaded && player!=null){
            player.pause()
            player.setMediaItem(MediaItem.fromUri(reel.videoUrl))
            // التوسيع من البطاقة يكمل من موضع التشغيل الداخلي نفسه.
            val savedPosition=FeedVideoCoordinator.positions[reel.videoUrl] ?: 0L
            if(savedPosition>0L)player.seekTo(savedPosition)
            player.prepare()
            player.playWhenReady=true
            player.play()
        }else{player?.pause();player?.clearMediaItems()}
    }
    LaunchedEffect(flashNonce){
        if(flashIcon!=null){delay(650);flashIcon=null}
    }
    LaunchedEffect(player,reel.key){
        if(player==null || !isUploaded)return@LaunchedEffect
        while(true){
            duration=player.duration.coerceAtLeast(0L)
            positionMs=player.currentPosition.coerceAtLeast(0L)
            if(!scrubbing)progress=if(duration>0)(positionMs.toFloat()/duration).coerceIn(0f,1f)else 0f
            delay(250)
        }
    }
    LaunchedEffect(index,reels.size,reelsLoading,nextReelsCursor){
        if(!reelsLoading && nextReelsCursor!=null && index >= reels.lastIndex-1)onLoadMoreReels?.invoke()
    }
    val change:(Int)->Unit={delta->
        if(sheet==null && !shareMenu){
            val next=index+delta
            if(next in reels.indices){
                if(isUploaded)player?.let{FeedVideoCoordinator.positions[reel.videoUrl]=it.currentPosition.coerceAtLeast(0L)}
                player?.pause()
                // Leaving YouTube for an uploaded/social reel: pause it.
                // Swiping YouTube -> YouTube must not send pause: the
                // player switches via loadVideoById and the new reel's
                // autoplay command follows; a pause racing the switch
                // could land on the new video and leave it stuck paused.
                if(youtubeId!=null && reels[next].youtubeId==null){
                    youtubeCommandPlay=false;youtubeCommand++
                }
                activeKey=reels[next].key
            }else if(!reelsLoading){
                // Refresh only from the first reel, load-more only from the
                // last; boundary swipes elsewhere must not refetch.
                if(delta<0 && index==0)onRefreshReels?.invoke()
                else if(delta>0 && index==reels.lastIndex && nextReelsCursor!=null)
                    onLoadMoreReels?.invoke()
            }
        }
    }
    // Website pages at >80px vertical-dominant; 84dp here felt stuck.
    val threshold=with(LocalDensity.current){56.dp.toPx()}
    var dragY by remember(reel.key){mutableFloatStateOf(0f)}
    var dragOffset by remember(reel.key){mutableFloatStateOf(0f)}
    var swipeConsumed by remember(reel.key){mutableStateOf(false)}
    val onWebDrag:(Float,Float)->Unit={_,dy->
        if(!swipeConsumed){
            dragY+=dy
            // Follow the finger like Facebook instead of a dead screen that
            // jumps only on release.
            dragOffset=dragY.coerceIn(-threshold*2.5f,threshold*2.5f)
            if(abs(dragY)>threshold){
                swipeConsumed=true
                change(if(dragY<0f)1 else -1)
                dragOffset=0f
            }
        }
    }
    val dismiss:()->Unit={
        if(isUploaded)player?.let{FeedVideoCoordinator.positions[reel.videoUrl]=it.currentPosition.coerceAtLeast(0L)}
        player?.pause()
        if(youtubeId!=null){
            youtubePlaying=false
            youtubeCommandPlay=false;youtubeCommand++
        }
        onDismiss()
    }
    val togglePlayback:()->Unit={
        BackgroundVideo.noteUserToggle()
        flashIcon=if(player?.isPlaying==true)"pause" else "play"
        flashNonce++
        player?.let{
            if(it.isPlaying)it.pause() else{
                if(it.playbackState==Player.STATE_ENDED)it.seekTo(0)
                if(it.playerError!=null){error="";playbackError=false;it.prepare()}
                it.play()
            }
        }
    }
    val toggleYoutube:()->Unit={
        BackgroundVideo.noteUserToggle()
        // Optimistic state: a second tap (or PiP toggle) before the
        // PLAYING/PAUSED event returns must still reverse the command.
        youtubePlaying=!youtubePlaying
        youtubeCommandPlay=youtubePlaying
        youtubeCommand++
        flashIcon=if(youtubePlaying)"play" else "pause"
        flashNonce++
    }
    // جلسة الخلفية الحالية (أولوية العارض فوق أي مشغّل مصغّر): PiP
    // التلقائي/الزر وإشعار التحكم وأزرار PiP كلها توجَّه من هنا.
    val pipMode=(context.mediaActivity() as? MainActivity)?.youtubePipMode==true
    val currentToggle by rememberUpdatedState(if(isUploaded)togglePlayback else toggleYoutube)
    val currentYoutubePlaying by rememberUpdatedState(youtubePlaying)
    val currentDismiss by rememberUpdatedState(dismiss)
    val currentAspect by rememberUpdatedState(
        if(isUploaded)aspect else if(reel.youtubeIsShort)9f/16f else 16f/9f)
    val currentTitle by rememberUpdatedState(
        post.optJSONObject("authorInfo")?.optString("fullName").orEmpty()
            .ifBlank{post.optString("author")}.ifBlank{"فيديو AL-ATTA"})
    val backgroundSession=remember(reel.key,player){
        BackgroundVideoSession(
            priority=2,
            title={currentTitle},
            aspect={currentAspect},
            isPlaying={if(isUploaded)player?.playWhenReady==true &&
                player.playbackState!=Player.STATE_ENDED else currentYoutubePlaying},
            toggle={currentToggle()},
            // Play/pause are idempotent on the JS side; never guard them
            // on the mirrored youtubePlaying flag, or a stale flag turns
            // a PiP/notification "play" into a silent no-op.
            pause={if(isUploaded)player?.pause()
                else{youtubePlaying=false;youtubeCommandPlay=false;youtubeCommand++}},
            play={if(isUploaded)player?.play()
                else{youtubePlaying=true;youtubeCommandPlay=true;youtubeCommand++}},
            stop={currentDismiss()},
            foregroundService=isUploaded
        )
    }
    DisposableEffect(backgroundSession){
        BackgroundVideo.register(context.mediaActivity(),backgroundSession)
        BackgroundVideo.refreshPipParams(context.mediaActivity())
        onDispose{
            BackgroundVideo.unregister(backgroundSession)
            BackgroundVideo.refreshPipParams(context.mediaActivity())
            // إغلاق العارض يوقف إشعار الخلفية؛ تبديل الفيديو يعيد
            // تشغيله من الأثر التالي إن كان الجديد مرفوعًا.
            if(BackgroundVideo.current()?.foregroundService!=true)
                BackgroundVideoService.stop(context)
        }
    }
    // خدمة مقدمة للمرفوع فقط، تبدأ والتطبيق في المقدمة وتُحدَّث مع
    // كل تشغيل/إيقاف/تبديل؛ يوتيوب بلا خدمة (PiP فقط).
    LaunchedEffect(isUploaded,player,playing,reel.key){
        if(isUploaded && player!=null)
            BackgroundVideoService.startOrUpdate(context,currentTitle)
        else BackgroundVideoService.stop(context)
        BackgroundVideo.refreshPipParams(context.mediaActivity())
    }
    LaunchedEffect(youtubePlaying,reel.key){
        BackgroundVideo.refreshPipParams(context.mediaActivity())
    }
    val enterPip:()->Unit={
        val activity=context.mediaActivity()
        if(activity==null || !BackgroundVideo.enterPip(activity,force=true))
            error=if(isUploaded)
                "النافذة العائمة غير متاحة على هذا الجهاز؛ سيستمر الفيديو في الخلفية."
            else "النافذة العائمة غير متاحة على هذا الجهاز."
    }
    val react:()->Unit={
        if(sendReaction!=null && !reactBusy){
            scope.launch{
                reactBusy=true
                val previousReaction=myReaction
                val previousCount=reactions
                try{
                    val remove=myReaction=="like"
                    // Optimistic like Facebook: the heart/count respond on
                    // tap, then the server count (when available) wins.
                    myReaction=if(remove)"" else "like"
                    reactions=(reactions+if(remove)-1 else 1).coerceAtLeast(0)
                    sendReaction(id,"like",remove)
                    val data=loadInteractions?.invoke(id,"reactions",0)
                    if(data!=null){
                        reactions=data.optInt("reactionCount",reactions)
                        comments=data.optInt("commentCount",comments)
                        myReaction=data.optString("myReaction",myReaction)
                        onStats(id,data)
                    }
                }catch(cancelled:CancellationException){throw cancelled}
                catch(_:Exception){
                    myReaction=previousReaction
                    reactions=previousCount
                    error="تعذّر تسجيل التفاعل."
                }
                finally{reactBusy=false}
            }
        }
    }
    @Composable fun viewerContent(){
        val view=LocalView.current
        val window=(view.parent as? DialogWindowProvider)?.window
        val density=LocalDensity.current
        // Honor/gesture navigation can report zero Compose inset in an edge-to-edge Dialog.
        // Use the actual dialog-window navigation inset; the fallback must cover a
        // three-button navigation bar (~48dp) so author/caption/seek are never clipped.
        val platformBottom=window?.decorView?.let { decor ->
            androidx.core.view.ViewCompat.getRootWindowInsets(decor)
                ?.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.navigationBars())?.bottom
        } ?: 0
        val bottomPx=maxOf(platformBottom,WindowInsets.navigationBars.getBottom(density))
        val bottomSafe=with(density){bottomPx.toDp()}.coerceAtLeast(52.dp)
        DisposableEffect(window){
            window?.let{
                WindowCompat.setDecorFitsSystemWindows(it,false)
                it.setLayout(WindowManager.LayoutParams.MATCH_PARENT,WindowManager.LayoutParams.MATCH_PARENT)
                WindowCompat.getInsetsController(it,view).apply{
                    systemBarsBehavior=WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                    hide(WindowInsetsCompat.Type.statusBars())
                    show(WindowInsetsCompat.Type.navigationBars())
                }
                it.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
            onDispose{window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)}
        }
        BackHandler{if(sheet!=null)sheet=null else dismiss()}
        val author=post.optJSONObject("authorInfo")
        val name=author?.optString("fullName").orEmpty()
            .ifBlank{author?.optString("displayName").orEmpty()}
            .ifBlank{post.optString("author")}
        val authorUsername=author?.optString("username").orEmpty()
            .ifBlank{post.optString("author")}
        val authorAvatar=author?.optString("avatar").orEmpty()
        val caption=visibleYoutubePostText(post.optString("text")).trim()
        val openProfile:()->Unit={dismiss();onOpenProfile(authorUsername)}
        // Facebook-style stage: the video fills the screen to the bottom
        // (only the navigation-bar safe area is reserved, no panel), and
        // every control floats over it. In PiP all chrome disappears.
        Box(Modifier.fillMaxSize().background(Color.Black)
            .padding(bottom=if(pipMode)0.dp else bottomSafe)){
            Box(Modifier.fillMaxSize()
                .pointerInput(reel.key,reels.size){
                    var movement=0f
                    detectVerticalDragGestures(
                        onDragStart={movement=0f},
                        onDragCancel={movement=0f;dragOffset=0f},
                        onDragEnd={
                            // A seek scrub must never page to another reel.
                            if(!scrubbing && abs(movement)>threshold)
                                change(if(movement<0)1 else -1)
                            movement=0f;dragOffset=0f
                        },
                        onVerticalDrag={event,amount->
                            if(!scrubbing){
                                event.consume();movement+=amount
                                dragOffset=movement.coerceIn(-threshold*2.5f,threshold*2.5f)
                            }
                        })
                }){
                // Only the video stage follows the swipe; the action rail,
                // caption and close button stay put like Facebook.
                Box(Modifier.fillMaxSize()
                    .offset{IntOffset(0,dragOffset.roundToInt())}){
                when{
                    isUploaded && player!=null -> {
                        BoxWithConstraints(
                            if(postVideo85)Modifier.fillMaxWidth().fillMaxHeight(.8625f)
                                .align(Alignment.Center)
                            else Modifier.fillMaxSize(),
                            contentAlignment=Alignment.Center){
                            val screenAspect=maxWidth.value/maxHeight.value.coerceAtLeast(1f)
                            // Standard reel fill only when the crop stays
                            // modest (9/16 on a tall phone). Squarer uploads
                            // (4/5, 3/4) fit whole like the website's
                            // object-fit:contain instead of losing their sides.
                            val fill=aspect<1f && aspect/screenAspect<=1.4f
                            AndroidView(factory={ctx->PlayerView(ctx).apply{
                                this.player=player;useController=false
                            }},update={
                                it.player=player
                                it.resizeMode=if(fill)AspectRatioFrameLayout.RESIZE_MODE_ZOOM
                                  else AspectRatioFrameLayout.RESIZE_MODE_FIT
                            },modifier=Modifier.fillMaxSize())
                        }
                        // Tap toggles play/pause like Facebook; it used to
                        // only toggle controls, so pausing took two taps.
                        Box(Modifier.fillMaxSize().clickable{togglePlayback()})
                    }
                    youtubeId!=null && youtubeShortContent!=null -> {
                        BoxWithConstraints(
                            if(postVideo85)Modifier.fillMaxWidth().fillMaxHeight(.8625f)
                                .align(Alignment.Center)
                            else Modifier.fillMaxSize(),
                            contentAlignment=Alignment.Center){
                            val short=reel.youtubeIsShort
                            // Shorts fill the whole screen; horizontal clips
                            // keep their full 16/9 width, centred, uncropped.
                            val h=if(short)maxHeight else maxWidth*9f/16f
                            Box(Modifier.fillMaxWidth().height(h).background(Color.Black)){
                                // Keep the Compose player mounted when switching YouTube clips.
                                youtubeShortContent(youtubeId,youtubeCommand,youtubeCommandPlay,
                                    {youtubePlaying=it},onWebDrag,short,muted)
                            }
                        }
                    }
                    social!=null -> key(reel.key){
                        SocialVideoPostEmbed(social,
                            if(postVideo85)Modifier.fillMaxWidth().fillMaxHeight(.8625f)
                                .align(Alignment.Center)
                            else Modifier.fillMaxSize(),
                            portrait=true,onSwipe=onWebDrag)
                    }
                    isUploaded && sourceFailed -> Column(
                        Modifier.align(Alignment.Center),
                        horizontalAlignment=Alignment.CenterHorizontally){
                        Text(AttaLocale.tr("تعذّر تجهيز تشغيل الفيديو."),color=Color.White)
                        TextButton(onClick={sourceFailed=false;sourceRetry++}){
                            Text(AttaLocale.tr("إعادة المحاولة"),color=Color(0xFF1877F2))
                        }
                    }
                    else -> Column(Modifier.align(Alignment.Center),
                        horizontalAlignment=Alignment.CenterHorizontally,
                        verticalArrangement=Arrangement.spacedBy(12.dp)){
                        CircularProgressIndicator(color=Color.White,modifier=Modifier.size(34.dp))
                        Text(AttaLocale.tr("جاري تحميل الفيديو..."),color=Color.White)
                    }
                }
                }
                // Tap toggles YouTube through the existing command
                // channel, like Facebook; the centre stays uncovered so
                // the player's own tap/retry button remains reachable.
                if(youtubeId!=null && youtubeShortContent!=null && !pipMode)
                    ReelYoutubeTapLayer{toggleYoutube()}
                // The YouTube iframe consumes touch events. These empty side rails
                // give users a swipe surface outside the video on either side.
                if(youtubeId!=null){
                    val edgeSwipe = Modifier.fillMaxHeight(.72f).width(44.dp)
                        .pointerInput(reel.key,reels.size){
                            var movement=0f
                            detectVerticalDragGestures(
                                onDragStart={movement=0f},
                                onDragCancel={movement=0f;dragOffset=0f},
                                onDragEnd={
                                    if(abs(movement)>threshold)
                                        change(if(movement<0f)1 else -1)
                                    movement=0f;dragOffset=0f
                                },
                                onVerticalDrag={event,dy->
                                    event.consume();movement+=dy
                                    dragOffset=movement.coerceIn(-threshold*2.5f,threshold*2.5f)
                                }
                            )
                        }
                    Box(edgeSwipe.align(Alignment.CenterStart))
                    Box(edgeSwipe.align(Alignment.CenterEnd))
                }
                if(isUploaded && player!=null && buffering && !playing){
                    CircularProgressIndicator(Modifier.align(Alignment.Center).size(40.dp),
                        color=Color.White,strokeWidth=3.dp)
                }else if(isUploaded && player!=null && !playing && flashIcon==null){
                    // Paused affordance on the video itself.
                    Box(Modifier.align(Alignment.Center).size(56.dp)
                        .background(Color(0xA8000000),CircleShape)
                        .border(1.dp,Color.White,CircleShape)
                        .clickable{togglePlayback()},contentAlignment=Alignment.Center){
                        SiteIcon("play",size=27.dp,tint=Color.White)
                    }
                }
            }
            if(!pipMode){
                // Bottom shadow gradient behind author/caption/rail.
                Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(180.dp)
                    .background(Brush.verticalGradient(
                        listOf(Color.Transparent,Color(0xB3000000)))))
                // Author + caption over the gradient. The left padding
                // keeps the text clear of the action rail (physical left
                // in Arabic RTL Facebook), so name and buttons never meet.
                Column(Modifier.align(AbsoluteAlignment.BottomLeft).fillMaxWidth()
                    .absolutePadding(left=72.dp,right=14.dp,bottom=72.dp),
                    verticalArrangement=Arrangement.spacedBy(3.dp)){
                    // صورة المؤلف واسمها أسفل اليمين كما في لقطة فيسبوك:
                    // الصورة في أقصى اليمين (أول عنصر في صف RTL) والاسم بجانبها.
                    if(name.isNotBlank() || authorUsername.isNotBlank())Row(
                        horizontalArrangement=Arrangement.spacedBy(8.dp),
                        verticalAlignment=Alignment.CenterVertically){
                        Box(Modifier.size(AttaSizes.avatarReelsAuthor).clip(CircleShape)
                            .background(Color(0xFF1877F2))
                            .border(1.5.dp,Color.White,CircleShape)
                            .then(if(authorUsername.isNotBlank())
                                Modifier.clickable{openProfile()} else Modifier),
                            contentAlignment=Alignment.Center){
                            if(profileMedia(authorAvatar).isNotBlank())
                                ProfileMediaImage(authorAvatar,name,
                                    Modifier.fillMaxSize().clip(CircleShape),
                                    profile=true)
                            else Text(name.ifBlank{authorUsername}.take(1),
                                color=Color.White,fontSize=16.sp,
                                fontWeight=FontWeight.Bold)
                        }
                        Text(name.ifBlank{authorUsername},color=Color.White,fontSize=15.sp,
                            fontWeight=FontWeight.Bold,maxLines=1,
                            overflow=TextOverflow.Ellipsis,
                            style=TextStyle(shadow=Shadow(Color.Black,Offset(0f,1f),4f)),
                            modifier=if(authorUsername.isNotBlank())
                                Modifier.clickable{openProfile()} else Modifier)
                        if(authorUsername.isNotBlank() &&
                            !authorUsername.equals(name,ignoreCase=true))
                            Text("@$authorUsername",color=Color.White.copy(alpha=.82f),
                                fontSize=12.sp,maxLines=1,
                                overflow=TextOverflow.Ellipsis,
                                style=TextStyle(shadow=Shadow(Color.Black,Offset(0f,1f),4f)))
                    }
                    if(caption.isNotBlank()){
                        Text(caption,color=Color.White,fontSize=13.sp,
                            lineHeight=18.sp,
                            maxLines=if(captionExpanded)12 else 2,
                            overflow=TextOverflow.Ellipsis,
                            style=TextStyle(shadow=Shadow(Color.Black,Offset(0f,1f),4f)),
                            modifier=Modifier.clickable{captionExpanded=!captionExpanded})
                        // «المزيد» عند طول الكابشن فقط، كما في فيسبوك.
                        if(caption.length>90 || caption.count{it=='\n'}>=2)
                            Text(AttaLocale.tr(if(captionExpanded)"عرض أقل" else "المزيد"),
                                color=Color.White.copy(alpha=.85f),fontSize=13.sp,
                                fontWeight=FontWeight.Bold,
                                style=TextStyle(shadow=Shadow(Color.Black,Offset(0f,1f),4f)),
                                modifier=Modifier.clickable{captionExpanded=!captionExpanded}
                                    .padding(vertical=2.dp))
                    }
                }
                // Vertical action rail (like/comment/share, AttaSizes.reelsRailButton circles, counts
                // underneath) at the top-left by Omar's explicit
                // request («خلي الشريط فوق على اليسار»): AbsoluteAlignment
                // so RTL never flips it, below the close button.
                Column(Modifier.align(AbsoluteAlignment.TopLeft)
                    .absolutePadding(left=12.dp,top=116.dp),
                    verticalArrangement=Arrangement.spacedBy(11.dp),
                    horizontalAlignment=Alignment.CenterHorizontally){
                    if(sendReaction!=null)ReelRailAction(
                        icon="heart",count=reactions,
                        tint=if(myReaction=="like")Color(0xFF1877F2) else Color.White,
                        description="إعجاب",enabled=!reactBusy,onClick=react)
                    if(loadInteractions!=null && sendComment!=null)ReelRailAction(
                        icon="message-circle",count=comments,tint=Color.White,
                        description="التعليقات",onClick={sheet="comments"})
                    if(onShare!=null || externalShareLink!=null)ReelRailAction(
                        icon="send",
                        count=post.optInt("shareCount",0).takeIf{it>0},
                        label="مشاركة",
                        tint=Color.White,description="مشاركة",
                        onClick={shareMenu=true})
                    // No save button: this viewer has no save callback/API
                    // of its own, and inventing one is out of scope here.
                }
                // رأس الريلز على طراز فيسبوك (لقطة عمر): عنوان «ريلز»
                // أعلى اليمين، وبحث/كاميرا-إنشاء/بروفايلي أعلى اليسار،
                // مع بقاء الإغلاق والكتم وPiP ظاهرة كما طلب سابقًا.
                // العنوان يظهر في وضع الريلز فقط؛ عارض منشور 85% بلا عنوان.
                Row(Modifier.align(AbsoluteAlignment.TopLeft)
                    .absolutePadding(left=64.dp,top=12.dp),
                    horizontalArrangement=Arrangement.spacedBy(6.dp),
                    verticalAlignment=Alignment.CenterVertically){
                    // صف RTL: أول عنصر في أقصى اليمين من الصف، فالترتيب
                    // هنا معكوس بصريًّا: بحث ثم كاميرا ثم بروفايلي ثم إغلاق
                    // في أقصى اليسار.
                    if(onSearch!=null)IconButton(
                        onClick={dismiss();onSearch()},
                        modifier=Modifier.size(AttaSizes.circleButton).background(Color(0x66000000),CircleShape)){
                        SiteIcon("search",size=AttaSizes.iconReelsTop,tint=Color.White,
                            contentDescription="بحث")
                    }
                    if(onCreate!=null)IconButton(
                        onClick={dismiss();onCreate()},
                        modifier=Modifier.size(AttaSizes.circleButton).background(Color(0x66000000),CircleShape)){
                        SiteIcon("camera",size=AttaSizes.iconReelsTop,tint=Color.White,
                            contentDescription="إنشاء منشور أو ريلز")
                    }
                }
                // عمود واحد على اليسار بطلب عمر: X فوق صورة البروفايل،
                // وفي نفس محاذاة عمود أدوات التفاعل أسفلها.
                Column(Modifier.align(AbsoluteAlignment.TopLeft)
                    .absolutePadding(left=12.dp,top=12.dp),
                    verticalArrangement=Arrangement.spacedBy(8.dp),
                    horizontalAlignment=Alignment.CenterHorizontally){
                    IconButton(onClick=dismiss,
                        modifier=Modifier.size(AttaSizes.circleButton).background(Color(0x66000000),CircleShape)){
                        SiteIcon("x",size=AttaSizes.iconReelsTop,tint=Color.White,
                            contentDescription="إغلاق")
                    }
                    if(onMyProfile!=null)Box(
                        Modifier.size(AttaSizes.circleButton).clip(CircleShape)
                            .background(Color(0x66000000))
                            .border(1.5.dp,Color.White,CircleShape)
                            .clickable{dismiss();onMyProfile()},
                        contentAlignment=Alignment.Center){
                        if(profileMedia(myAvatar).isNotBlank())
                            ProfileMediaImage(myAvatar,myName,
                                Modifier.fillMaxSize().clip(CircleShape),
                                profile=true)
                        else SiteIcon("user",size=AttaSizes.iconReelsTop,tint=Color.White,
                            contentDescription="بروفايلي")
                    }
                }
                Row(Modifier.align(AbsoluteAlignment.TopRight)
                    .absolutePadding(top=12.dp,right=12.dp),
                    horizontalArrangement=Arrangement.spacedBy(6.dp),
                    verticalAlignment=Alignment.CenterVertically){
                    // العنوان أول عنصر في صف RTL = أقصى اليمين، والكتم
                    // وPiP إلى يساره.
                    if(!postVideo85)Text(AttaLocale.tr("ريلز"),color=Color.White,
                        fontSize=AttaSizes.reelsTitleFont,fontWeight=FontWeight.Bold,maxLines=1,
                        style=TextStyle(shadow=Shadow(Color.Black,Offset(0f,1f),4f)),
                        modifier=Modifier.padding(start=4.dp))
                    if(isUploaded || youtubeId!=null)
                        IconButton(onClick=enterPip,
                            modifier=Modifier.size(AttaSizes.circleButton).background(Color(0x66000000),CircleShape)){
                            SiteIcon("pip",size=AttaSizes.iconReelsTop,tint=Color.White,
                                contentDescription="تشغيل في نافذة عائمة")
                        }
                    if((isUploaded && player!=null) || youtubeId!=null)
                        IconButton(onClick={muted=!muted;FeedVideoCoordinator.muted=muted},
                            modifier=Modifier.size(AttaSizes.circleButton).background(Color(0x66000000),CircleShape)){
                            SiteIcon(if(muted)"volume-off" else "volume",
                                size=AttaSizes.iconReelsTop,tint=Color.White,
                                contentDescription=if(muted)"تشغيل الصوت" else "كتم الصوت")
                        }
                }
                if(error.isNotBlank())Row(
                    Modifier.align(Alignment.TopCenter)
                        .padding(top=64.dp,start=16.dp,end=16.dp)
                        .background(Color(0xCC000000),RoundedCornerShape(12.dp))
                        .padding(horizontal=12.dp,vertical=6.dp),
                    verticalAlignment=Alignment.CenterVertically){
                    Text(error,color=Color(0xFFFFAAAA),fontSize=13.sp)
                    if(playbackError && isUploaded && player!=null)
                        TextButton(onClick={error="";playbackError=false
                            player.prepare();player.play()}){
                            Text(AttaLocale.tr("إعادة المحاولة"),
                                color=Color(0xFF1877F2),fontSize=14.sp)
                        }
                }
                if(reelsLoading)CircularProgressIndicator(
                    modifier=Modifier.align(Alignment.TopCenter)
                        .padding(top=20.dp).size(20.dp),color=Color.White)
                // Momentary centre flash on tap play/pause, Facebook-style.
                flashIcon?.let{icon->
                    Box(Modifier.align(Alignment.Center).size(60.dp)
                        .background(Color(0x73000000),CircleShape),
                        contentAlignment=Alignment.Center){
                        SiteIcon(icon,size=30.dp,tint=Color.White)
                    }
                }
                if(isUploaded && player!=null){
                    if(scrubbing)Box(Modifier.align(Alignment.BottomCenter)
                        .padding(bottom=84.dp)
                        .background(Color(0xB3000000),RoundedCornerShape(10.dp))
                        .padding(horizontal=10.dp,vertical=4.dp)){
                        Text(reelTimeLabel(reelSeekTargetMs(progress,duration))+
                            " / "+reelTimeLabel(duration),
                            color=Color.White,fontSize=13.sp,maxLines=1)
                    }
                    ReelSeekBar(progress=progress,enabled=duration>0L,
                        scrubbing=scrubbing,
                        onScrub={scrubbing=true;progress=it},
                        onSeek={fraction->
                            player.seekTo(reelSeekTargetMs(fraction,duration))
                            scrubbing=false
                        },
                        onScrubCancel={scrubbing=false},
                        modifier=Modifier.align(Alignment.BottomCenter).padding(bottom=28.dp))
                }
            }
        }
        if(shareMenu){
            AlertDialog(
                onDismissRequest={shareMenu=false},
                title={Text(AttaLocale.tr("مشاركة الريلز"))},
                text={
                    Column(verticalArrangement=Arrangement.spacedBy(6.dp)){
                        if(onShare!=null) TextButton(onClick={
                            shareMenu=false
                            scope.launch {
                                try { onShare(id) }
                                catch(cancelled:CancellationException){throw cancelled}
                                catch(_:Exception){error="تعذّرت مشاركة المنشور."}
                            }
                        }){Text(AttaLocale.tr("مشاركة كمنشور داخل العطا"))}
                        if(externalShareLink!=null) TextButton(onClick={
                            shareMenu=false
                            try{
                                val intent=android.content.Intent(android.content.Intent.ACTION_SEND).apply {
                                    type="text/plain"
                                    putExtra(android.content.Intent.EXTRA_TEXT,externalShareLink)
                                }
                                context.startActivity(android.content.Intent.createChooser(
                                    intent,AttaLocale.tr("مشاركة خارج التطبيق")))
                            }catch(_:Exception){
                                error="تعذّرت المشاركة الخارجية."
                            }
                        }){Text(AttaLocale.tr("مشاركة خارج التطبيق"))}
                    }
                },
                confirmButton={
                    TextButton(onClick={shareMenu=false}){Text(AttaLocale.tr("إلغاء"))}
                },
                containerColor=Color.White,
                titleContentColor=Color(0xFF050505),
                textContentColor=Color(0xFF050505)
            )
        }
        if(sheet!=null && loadInteractions!=null && sendComment!=null)key(id,sheet){
            PostInteractionsSheet(id,sheet!!,loadInteractions,sendComment,
                onStats={postId,data->
                    reactions=data.optInt("reactionCount",reactions)
                    comments=data.optInt("commentCount",comments)
                    onStats(postId,data)
                },
                onOpenProfile={username->dismiss();onOpenProfile(username)},
                onDismiss={sheet=null})
        }
    }
    // PiP يعرض نافذة النشاط لا نافذة الحوار؛ ففي التصغير يُعرض
    // المحتوى نفسه مباشرة بنفس المشغّل والموضع، بدل نافذة فارغة
    // وانقطاع الفيديو عند تصغير الشاشة.
    if(pipMode)viewerContent()
    else Dialog(onDismissRequest={if(sheet!=null)sheet=null else dismiss()},
        properties=DialogProperties(usePlatformDefaultWidth=false,decorFitsSystemWindows=false,dismissOnClickOutside=true)){
        viewerContent()
    }
}

/** mm:ss (h:mm:ss past an hour) for the reels control bar. */
internal fun reelTimeLabel(ms:Long):String{
    val total=(ms.coerceAtLeast(0L)/1000L)
    val seconds=total%60
    val minutes=(total/60)%60
    val hours=total/3600
    return if(hours>0)"$hours:${minutes.toString().padStart(2,'0')}:"+
        seconds.toString().padStart(2,'0')
    else "$minutes:${seconds.toString().padStart(2,'0')}"
}

/** Seek target for a slider fraction, clamped to the known duration. */
internal fun reelSeekTargetMs(fraction:Float,durationMs:Long):Long=
    if(durationMs<=0L)0L
    else (durationMs*fraction.coerceIn(0f,1f)).toLong().coerceIn(0L,durationMs)

/** One Facebook-rail action: translucent dark circle, count underneath. */
@Composable
private fun ReelRailAction(icon:String,count:Int?,tint:Color,description:String,
    enabled:Boolean=true,label:String?=null,onClick:()->Unit){
    Column(horizontalAlignment=Alignment.CenterHorizontally,
        verticalArrangement=Arrangement.spacedBy(2.dp)){
        // أيقونة فيسبوك كبيرة بلا دائرة ضخمة؛ الصندوق هدف لمس فقط.
        Box(Modifier.size(AttaSizes.reelsRailButton)
            .then(if(enabled)Modifier.clickable{onClick()} else Modifier.alpha(.5f)),
            contentAlignment=Alignment.Center){
            SiteIcon(icon,size=AttaSizes.iconReelsRail,tint=tint,contentDescription=description)
        }
        // العدّاد تحت الأيقونة دائمًا؛ وعند غياب عدّاد (مشاركة بلا رقم)
        // تظهر التسمية بدل فراغ.
        if(count!=null || label!=null)Text(count?.toString() ?: label.orEmpty(),
            color=Color.White,fontSize=AttaSizes.reelsCountFont,
            fontWeight=FontWeight.Bold,maxLines=1,
            style=TextStyle(shadow=Shadow(Color.Black,Offset(0f,1f),4f)))
    }
}

/**
 * Tap-to-toggle layer over a YouTube reel, routed through the viewer's
 * command channel. The centre 190dp square is left uncovered so the
 * player's own tap target and its error/retry button stay reachable;
 * the side swipe rails are composed above this layer.
 */
@Composable
private fun ReelYoutubeTapLayer(onTap:()->Unit){
    Column(Modifier.fillMaxSize()){
        Box(Modifier.fillMaxWidth().weight(1f).clickable{onTap()})
        Row(Modifier.fillMaxWidth().height(190.dp)){
            Box(Modifier.weight(1f).fillMaxHeight().clickable{onTap()})
            Spacer(Modifier.width(190.dp))
            Box(Modifier.weight(1f).fillMaxHeight().clickable{onTap()})
        }
        Box(Modifier.fillMaxWidth().weight(1f).clickable{onTap()})
    }
}

/** Fraction along the seek bar for a touch x, always left-to-right. */
internal fun reelSeekFraction(x:Float,widthPx:Int):Float=
    if(widthPx<=0)0f else (x/widthPx).coerceIn(0f,1f)

/**
 * Facebook's hairline progress bar glued to the very bottom: 3dp track,
 * drag or tap to seek, no time labels except while scrubbing (shown by
 * the caller above the bar).
 */
@Composable
private fun ReelSeekBar(progress:Float,enabled:Boolean,scrubbing:Boolean,
    onScrub:(Float)->Unit,onSeek:(Float)->Unit,onScrubCancel:()->Unit,
    modifier:Modifier=Modifier){
    // Latest scrub fraction, read on drag end: the gesture lambda must
    // not capture the progress value from first composition.
    var scrubFraction by remember{mutableFloatStateOf(progress)}
    Box(modifier.fillMaxWidth().height(28.dp)
        .pointerInput(enabled){
            if(enabled)detectTapGestures{offset->
                onSeek(reelSeekFraction(offset.x,size.width))
            }
        }
        .pointerInput(enabled){
            if(enabled)detectHorizontalDragGestures(
                onDragStart={offset->scrubFraction=reelSeekFraction(offset.x,size.width);onScrub(scrubFraction)},
                onDragEnd={onSeek(scrubFraction)},
                onDragCancel=onScrubCancel,
                onHorizontalDrag={change,_->
                    change.consume()
                    scrubFraction=reelSeekFraction(change.position.x,size.width)
                    onScrub(scrubFraction)
                })
        },
        contentAlignment=AbsoluteAlignment.BottomLeft){
        Box(Modifier.fillMaxWidth().height(4.dp)
            .background(Color.White.copy(alpha=.35f)))
        Box(Modifier.fillMaxWidth(progress.coerceIn(0f,1f)).height(4.dp)
            .background(Color(0xFF1877F2)))
        if(scrubbing)Box(Modifier.fillMaxWidth(progress.coerceIn(0f,1f))
            .height(12.dp),contentAlignment=Alignment.CenterEnd){
            Box(Modifier.size(12.dp).clip(CircleShape).background(Color.White))
        }
    }
}
