package com.alatta.nativeapp

import android.view.WindowManager
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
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
    youtubeShortContent: (@Composable (String, Int, Boolean, (Boolean) -> Unit, (Float, Float) -> Unit, Boolean) -> Unit)? = null,
    rejectedShortIds: Set<String> = emptySet(),
    nextReelsCursor: String? = null,
    onLoadMoreReels: (() -> Unit)? = null,
    onRefreshReels: (() -> Unit)? = null,
    reelsLoading: Boolean = false
) {
    val context=LocalContext.current
    val scope=rememberCoroutineScope()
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
    // Controls/interactions live in a permanent panel below the video;
    // nothing auto-hides (Omar: no visible control over the reel).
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
    var youtubeCommand by remember(reel.key){mutableIntStateOf(0)}
    var youtubeCommandPlay by remember(reel.key){mutableStateOf(true)}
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
    var youtubeAutoplaySent by remember(reel.key){mutableStateOf(false)}
    // يوتيوب داخل الريلز: لا أمر إيقاف عند الخلفية أيضًا؛ PiP يُبقيه
    // ظاهرًا، وقفل الشاشة قد يوقفه من جهة يوتيوب/WebView (حدّ منصة).
    LaunchedEffect(reel.key,player){
        error=""
        youtubePlaying=false
        // The embedded YouTube player starts paused (autoplay=0) and only
        // obeys explicit commands, so send play once when the reel opens;
        // without this every YouTube reel waited for a manual tap.
        if(youtubeId!=null && !youtubeAutoplaySent){
            youtubeAutoplaySent=true
            youtubeCommandPlay=true
            youtubeCommand++
        }
        if(isUploaded && player!=null){
            player.pause()
            player.setMediaItem(MediaItem.fromUri(reel.videoUrl))
            player.prepare()
            player.playWhenReady=true
            player.play()
        }else{player?.pause();player?.clearMediaItems()}
        if(loadInteractions!=null)try{
            val stats=loadInteractions(id,"reactions",0)
            reactions=stats.optInt("reactionCount",reactions)
            comments=stats.optInt("commentCount",comments)
            myReaction=stats.optString("myReaction",myReaction)
            onStats(id,stats)
        }catch(cancelled:CancellationException){throw cancelled}catch(_:Exception){}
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
                player?.pause()
                if(youtubeId!=null){youtubeCommandPlay=false;youtubeCommand++}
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
        player?.pause()
        if(youtubeId!=null){youtubeCommandPlay=false;youtubeCommand++}
        onDismiss()
    }
    val togglePlayback:()->Unit={
        BackgroundVideo.noteUserToggle()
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
        youtubeCommandPlay=!youtubePlaying
        youtubeCommand++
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
            pause={if(isUploaded)player?.pause()
                else if(currentYoutubePlaying){youtubeCommandPlay=false;youtubeCommand++}},
            play={if(isUploaded)player?.play()
                else if(!currentYoutubePlaying){youtubeCommandPlay=true;youtubeCommand++}},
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
    Dialog(onDismissRequest={if(sheet!=null)sheet=null else dismiss()},
        properties=DialogProperties(usePlatformDefaultWidth=false,decorFitsSystemWindows=false,dismissOnClickOutside=true)){
        val view=LocalView.current
        val window=(view.parent as? DialogWindowProvider)?.window
        val density=LocalDensity.current
        // Honor/gesture navigation can report zero Compose inset in an edge-to-edge Dialog.
        // Use the actual dialog-window navigation inset, with a small safe fallback.
        val platformBottom=window?.decorView?.let { decor ->
            androidx.core.view.ViewCompat.getRootWindowInsets(decor)
                ?.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.navigationBars())?.bottom
        } ?: 0
        val bottomPx=maxOf(platformBottom,WindowInsets.navigationBars.getBottom(density))
        val bottomSafe=with(density){bottomPx.toDp()}.coerceAtLeast(28.dp)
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
        // Reserve the whole navigation area; the footer must not be cut in half.
        Column(Modifier.fillMaxSize().background(Color.Black).padding(bottom=if(pipMode)0.dp else bottomSafe)){
            Box(Modifier.weight(1f).fillMaxWidth()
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
                        BoxWithConstraints(Modifier.fillMaxSize(),contentAlignment=Alignment.Center){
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
                        BoxWithConstraints(Modifier.fillMaxSize(),contentAlignment=Alignment.Center){
                            val short=reel.youtubeIsShort
                            // Shorts fill the whole screen; horizontal clips
                            // keep their full 16/9 width, centred, uncropped.
                            val h=if(short)maxHeight else maxWidth*9f/16f
                            Box(Modifier.fillMaxWidth().height(h).background(Color.Black)){
                                // Keep the Compose player mounted when switching YouTube clips.
                                youtubeShortContent(youtubeId,youtubeCommand,youtubeCommandPlay,
                                    {youtubePlaying=it},onWebDrag,short)
                            }
                        }
                    }
                    social!=null -> key(reel.key){
                        SocialVideoPostEmbed(social,Modifier.fillMaxSize(),portrait=true,onSwipe=onWebDrag)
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
                    CircularProgressIndicator(Modifier.align(Alignment.Center).size(46.dp),
                        color=Color.White,strokeWidth=3.dp)
                }else if(isUploaded && player!=null && !playing){
                    // Paused affordance on the video itself; the permanent
                    // control bar below the video is the primary control.
                    Box(Modifier.align(Alignment.Center).size(64.dp)
                        .background(Color(0xA8000000),CircleShape)
                        .border(1.dp,Color.White,CircleShape)
                        .clickable{togglePlayback()},contentAlignment=Alignment.Center){
                        SiteIcon("play",size=31.dp,tint=Color.White)
                    }
                }
                if(!pipMode)IconButton(onClick=dismiss,modifier=Modifier.align(AbsoluteAlignment.TopLeft)
                    .padding(10.dp).background(Color(0x99000000),CircleShape)){
                    SiteIcon("x",size=23.dp,tint=Color.White)
                }
                if(reelsLoading)CircularProgressIndicator(modifier=Modifier.align(Alignment.TopCenter)
                    .padding(top=22.dp).size(23.dp),color=Color.White)
            }
            // Permanent panel below the video stage: author, caption,
            // interactions and playback control never overlay the video
            // (the old right rail overlapped the author name) and never
            // auto-hide.
            val author=post.optJSONObject("authorInfo")
            val name=author?.optString("fullName").orEmpty()
                .ifBlank{author?.optString("displayName").orEmpty()}
                .ifBlank{post.optString("author")}
            val authorUsername=author?.optString("username").orEmpty()
                .ifBlank{post.optString("author")}
            val caption=visibleYoutubePostText(post.optString("text")).trim()
            if(!pipMode)Column(Modifier.fillMaxWidth().background(Color(0xFF101010))
                .padding(horizontal=14.dp,vertical=8.dp),
                verticalArrangement=Arrangement.spacedBy(4.dp)){
                if(isUploaded && player!=null){
                    Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically){
                        IconButton(onClick=togglePlayback,modifier=Modifier.size(44.dp)){
                            SiteIcon(if(playing)"pause" else "play",size=27.dp,tint=Color.White)
                        }
                        Text(reelTimeLabel(if(scrubbing)reelSeekTargetMs(progress,duration)
                            else positionMs),
                            color=Color.White,fontSize=12.sp,maxLines=1)
                        Slider(value=progress.coerceIn(0f,1f),
                            onValueChange={scrubbing=true;progress=it.coerceIn(0f,1f)},
                            onValueChangeFinished={
                                player.seekTo(reelSeekTargetMs(progress,duration))
                                scrubbing=false
                            },
                            enabled=duration>0L,
                            colors=SliderDefaults.colors(thumbColor=Color.White,
                                activeTrackColor=Color(0xFF1877F2),
                                inactiveTrackColor=Color(0xFF545762)),
                            modifier=Modifier.weight(1f))
                        Text(reelTimeLabel(duration),color=Color.White,
                            fontSize=12.sp,maxLines=1)
                        IconButton(onClick={muted=!muted},modifier=Modifier.size(44.dp)){
                            SiteIcon(if(muted)"volume-off" else "volume",
                                size=25.dp,tint=Color.White)
                        }
                        IconButton(onClick=enterPip,modifier=Modifier.size(44.dp)){
                            SiteIcon("pip",size=25.dp,tint=Color.White,
                                contentDescription="تشغيل في نافذة عائمة")
                        }
                    }
                }else if(youtubeId!=null && youtubeShortContent!=null){
                    // YouTube seek/mute stay inside its own player; only
                    // play/pause is driven from here via the existing
                    // command channel, without touching that player.
                    Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically){
                        IconButton(onClick=toggleYoutube,modifier=Modifier.size(44.dp)){
                            SiteIcon(if(youtubePlaying)"pause" else "play",
                                size=27.dp,tint=Color.White)
                        }
                        Text(AttaLocale.tr(if(youtubePlaying)"إيقاف" else "تشغيل"),
                            color=Color.White,fontSize=14.sp,maxLines=1,
                            modifier=Modifier.weight(1f))
                        IconButton(onClick=enterPip,modifier=Modifier.size(44.dp)){
                            SiteIcon("pip",size=25.dp,tint=Color.White,
                                contentDescription="تشغيل في نافذة عائمة")
                        }
                    }
                }
                if(error.isNotBlank()){
                    Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically){
                        Text(error,color=Color(0xFFFFAAAA),fontSize=13.sp,
                            modifier=Modifier.weight(1f))
                        if(playbackError && isUploaded && player!=null)
                            TextButton(onClick={error="";playbackError=false
                                player.prepare();player.play()}){
                                Text(AttaLocale.tr("إعادة المحاولة"),
                                    color=Color(0xFF1877F2),fontSize=14.sp)
                            }
                    }
                }
                if(name.isNotBlank())Text(name,color=Color.White,fontSize=17.sp,
                    fontWeight=FontWeight.Bold,maxLines=1,overflow=TextOverflow.Ellipsis,
                    modifier=if(authorUsername.isNotBlank())
                        Modifier.clickable{dismiss();onOpenProfile(authorUsername)}
                    else Modifier)
                if(caption.isNotBlank())Text(caption,color=Color.White,fontSize=14.sp,
                    maxLines=if(captionExpanded)12 else 2,overflow=TextOverflow.Ellipsis,
                    modifier=Modifier.clickable{captionExpanded=!captionExpanded})
                Row(Modifier.fillMaxWidth(),
                    horizontalArrangement=Arrangement.spacedBy(20.dp),
                    verticalAlignment=Alignment.CenterVertically){
                    if(sendReaction!=null){
                        Row(verticalAlignment=Alignment.CenterVertically){
                            IconButton(onClick=react,enabled=!reactBusy,
                                modifier=Modifier.size(44.dp)){
                                SiteIcon("heart",size=27.dp,
                                    tint=if(myReaction=="like")Color(0xFF1877F2)
                                        else Color.White)
                            }
                            Text("$reactions",color=Color.White,fontSize=13.sp,maxLines=1)
                        }
                    }
                    if(loadInteractions!=null && sendComment!=null){
                        Row(verticalAlignment=Alignment.CenterVertically){
                            IconButton(onClick={sheet="comments"},
                                modifier=Modifier.size(44.dp)){
                                SiteIcon("message-circle",size=26.dp,tint=Color.White)
                            }
                            Text("$comments",color=Color.White,fontSize=13.sp,maxLines=1)
                        }
                    }
                    if(onShare!=null || externalShareLink!=null){
                        Row(verticalAlignment=Alignment.CenterVertically){
                            IconButton(onClick={shareMenu=true},
                                modifier=Modifier.size(44.dp)){
                                SiteIcon("send",size=26.dp,tint=Color.White)
                            }
                            val shareCount=post.optInt("shareCount",0)
                            if(shareCount>0)Text("$shareCount",color=Color.White,
                                fontSize=13.sp,maxLines=1)
                        }
                    }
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
