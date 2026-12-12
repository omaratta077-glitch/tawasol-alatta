package com.alatta.nativeapp

import android.view.WindowManager
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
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
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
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
    var controls by remember(reel.key){mutableStateOf(true)}
    var error by remember(reel.key){mutableStateOf("")}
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
            .build().apply{repeatMode=Player.REPEAT_MODE_ONE} }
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
                controls=true
            }
        }
        player?.addListener(listener)
        val activity=context.mediaActivity()
        // Pause in background, but resume on return if it was playing;
        // previously the reel stayed paused with hidden controls.
        var resumeOnStart=false
        val lifecycle=LifecycleEventObserver{_,event->
            when(event){
                Lifecycle.Event.ON_STOP->{
                    resumeOnStart=player?.isPlaying==true
                    player?.pause()
                }
                Lifecycle.Event.ON_START->if(resumeOnStart){
                    resumeOnStart=false
                    player?.play()
                }
                else->{}
            }
        }
        activity?.lifecycle?.addObserver(lifecycle)
        onDispose{
            activity?.lifecycle?.removeObserver(lifecycle)
            player?.removeListener(listener)
            player?.release()
        }
    }
    var youtubeAutoplaySent by remember(reel.key){mutableStateOf(false)}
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
            if(!scrubbing)progress=if(duration>0)(player.currentPosition.toFloat()/duration).coerceIn(0f,1f)else 0f
            delay(400)
        }
    }
    // Auto-hide only while actually playing; hiding controls over a paused
    // reel left no visible way to resume except a blind tap.
    LaunchedEffect(controls,reel.key,sheet,shareMenu,playing,isUploaded){
        if(controls&&sheet==null&&!shareMenu&&(!isUploaded||playing)){
            delay(3200);controls=false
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
        player?.let{
            if(it.isPlaying)it.pause() else{
                if(it.playbackState==Player.STATE_ENDED)it.seekTo(0)
                if(it.playerError!=null){error="";it.prepare()}
                it.play()
            }
            controls=true
        }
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
                    controls=true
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
        Column(Modifier.fillMaxSize().background(Color.Black).padding(bottom=bottomSafe)){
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
                val author=post.optJSONObject("authorInfo")
                val name=author?.optString("fullName").orEmpty()
                    .ifBlank{author?.optString("displayName").orEmpty()}
                    .ifBlank{post.optString("author")}
                val authorUsername=author?.optString("username").orEmpty()
                    .ifBlank{post.optString("author")}
                val caption=visibleYoutubePostText(post.optString("text")).trim()
                // Fixed bottom offset: the caption used to jump up/down when
                // controls auto-hid. It sits above the thin seek track.
                Column(Modifier.align(Alignment.BottomStart).fillMaxWidth(.76f)
                    .padding(start=14.dp,bottom=56.dp),
                    verticalArrangement=Arrangement.spacedBy(6.dp)){
                    if(name.isNotBlank())Text(name,color=Color.White,fontSize=17.sp,
                        fontWeight=FontWeight.Bold,maxLines=1,overflow=TextOverflow.Ellipsis,
                        modifier=if(authorUsername.isNotBlank())
                            Modifier.clickable{dismiss();onOpenProfile(authorUsername)}
                        else Modifier)
                    if(caption.isNotBlank())Text(caption,color=Color.White,fontSize=14.sp,
                        maxLines=if(captionExpanded)12 else 2,overflow=TextOverflow.Ellipsis,
                        modifier=Modifier.clickable{captionExpanded=!captionExpanded})
                }
                if(isUploaded && player!=null && buffering && !playing){
                    CircularProgressIndicator(Modifier.align(Alignment.Center).size(46.dp),
                        color=Color.White,strokeWidth=3.dp)
                }else if(isUploaded && player!=null && (controls || !playing)){
                    // Always visible while paused, so resume is discoverable.
                    Box(Modifier.align(Alignment.Center).size(64.dp)
                        .background(Color(0xA8000000),CircleShape)
                        .border(1.dp,Color.White,CircleShape)
                        .clickable{togglePlayback()},contentAlignment=Alignment.Center){
                        SiteIcon(if(playing)"pause" else "play",size=31.dp,tint=Color.White)
                    }
                }
                IconButton(onClick=dismiss,modifier=Modifier.align(AbsoluteAlignment.TopLeft)
                    .padding(10.dp).background(Color(0x99000000),CircleShape)){
                    SiteIcon("x",size=23.dp,tint=Color.White)
                }
                // Facebook-style action rail: bottom-right above the caption,
                // not floating at mid-height. Counts stay below their icons.
                Column(Modifier.align(AbsoluteAlignment.BottomRight)
                    .padding(end=10.dp,bottom=64.dp),
                    verticalArrangement=Arrangement.spacedBy(12.dp),
                    horizontalAlignment=Alignment.CenterHorizontally){
                    if(sendReaction!=null){
                        Column(horizontalAlignment=Alignment.CenterHorizontally,
                            verticalArrangement=Arrangement.spacedBy(0.dp)){
                            IconButton(onClick=react,enabled=!reactBusy,
                                modifier=Modifier.size(42.dp)
                                    .background(Color(0xAA070707),CircleShape)){
                                SiteIcon("heart",size=27.dp,
                                    tint=if(myReaction=="like")Color(0xFF1877F2) else Color.White)
                            }
                            Text("$reactions",color=Color.White,fontSize=12.sp,
                                lineHeight=15.sp,maxLines=1)
                        }
                    }
                    if(loadInteractions!=null && sendComment!=null){
                        Column(horizontalAlignment=Alignment.CenterHorizontally,
                            verticalArrangement=Arrangement.spacedBy(0.dp)){
                            IconButton(onClick={sheet="comments"},
                                modifier=Modifier.size(42.dp)
                                    .background(Color(0xAA070707),CircleShape)){
                                SiteIcon("message-circle",size=26.dp,tint=Color.White)
                            }
                            Text("$comments",color=Color.White,fontSize=12.sp,
                                lineHeight=15.sp,maxLines=1)
                        }
                    }
                    if(onShare!=null || externalShareLink!=null){
                        Column(horizontalAlignment=Alignment.CenterHorizontally,
                            verticalArrangement=Arrangement.spacedBy(0.dp)){
                            IconButton(onClick={shareMenu=true},modifier=Modifier.size(42.dp)
                                .background(Color(0xAA070707),CircleShape)){
                                SiteIcon("send",size=26.dp,tint=Color.White)
                            }
                            val shareCount=post.optInt("shareCount",0)
                            if(shareCount>0)Text("$shareCount",color=Color.White,fontSize=12.sp,
                                lineHeight=15.sp,maxLines=1)
                        }
                    }
                }
                if(reelsLoading)CircularProgressIndicator(modifier=Modifier.align(Alignment.TopCenter)
                    .padding(top=22.dp).size(23.dp),color=Color.White)
                if(error.isNotBlank()){
                    Column(Modifier.align(Alignment.BottomCenter).padding(bottom=150.dp),
                        horizontalAlignment=Alignment.CenterHorizontally){
                        Text(error,color=Color(0xFFFFAAAA),fontSize=12.sp)
                        if(isUploaded&&player!=null)TextButton(onClick={error="";player.prepare();player.play()}){
                            Text(AttaLocale.tr("إعادة المحاولة"),color=Color(0xFF1877F2))
                        }
                    }
                }
                if(isUploaded && player!=null && duration>0L && (controls||!playing||scrubbing)){
                    Canvas(Modifier.align(Alignment.BottomCenter).fillMaxWidth()
                        .padding(start=17.dp,end=17.dp,bottom=6.dp).height(36.dp)
                        .pointerInput(player,duration){
                            detectTapGestures { position ->
                                val fraction=(position.x/size.width.coerceAtLeast(1)).coerceIn(0f,1f)
                                progress=fraction
                                player.seekTo((duration*fraction).toLong())
                            }
                        }
                        .pointerInput(player,duration){
                            detectHorizontalDragGestures(
                                onDragStart={ pos ->
                                    scrubbing=true
                                    progress=(pos.x/size.width.coerceAtLeast(1)).coerceIn(0f,1f)
                                },
                                onDragCancel={scrubbing=false},
                                onDragEnd={
                                    player.seekTo((duration*progress).toLong())
                                    scrubbing=false
                                },
                                onHorizontalDrag={change,_ ->
                                    progress=(change.position.x/size.width.coerceAtLeast(1)).coerceIn(0f,1f)
                                    change.consume()
                                }
                            )
                        }){
                        val y=size.height/2f
                        val filled=size.width*progress.coerceIn(0f,1f)
                        drawLine(Color(0xFF545762),Offset(0f,y),Offset(size.width,y),
                            strokeWidth=2.5.dp.toPx(),cap=StrokeCap.Round)
                        drawLine(Color(0xFF1877F2),Offset(0f,y),Offset(filled,y),
                            strokeWidth=2.5.dp.toPx(),cap=StrokeCap.Round)
                        drawCircle(Color.White,radius=3.dp.toPx(),center=Offset(filled,y))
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
                                catch(_:Exception){error="تعذّرت مشاركة المنشور.";controls=true}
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
                                controls=true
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
