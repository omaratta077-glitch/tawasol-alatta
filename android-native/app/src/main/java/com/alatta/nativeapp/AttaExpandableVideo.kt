package com.alatta.nativeapp

import android.content.Context
import android.content.ContextWrapper
import android.content.pm.ActivityInfo
import android.graphics.Bitmap
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.blur
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.C
import androidx.media3.common.Tracks
import androidx.media3.common.PlaybackException
import androidx.media3.exoplayer.analytics.AnalyticsListener
import androidx.media3.exoplayer.source.LoadEventInfo
import androidx.media3.exoplayer.source.MediaLoadData
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.launch
import org.json.JSONObject
import kotlin.math.abs

internal fun Context.mediaActivity(): ComponentActivity? = when (this) {
    is ComponentActivity -> this
    is ContextWrapper -> baseContext.mediaActivity()
    else -> null
}

@Composable
internal fun AttaExpandableVideo(url: String, posterUrl: String? = null, onOpen: (() -> Unit)? = null) {
    val context = LocalContext.current
    var expanded by remember(url) { mutableStateOf(false) }
    var posterFailed by remember(url, posterUrl) { mutableStateOf(false) }
    var retry by remember(url) { mutableIntStateOf(0) }
    val needsFrame = posterUrl.isNullOrBlank() || posterFailed
    var loading by remember(url) { mutableStateOf(false) }
    val preview by produceState<Bitmap?>(initialValue = null, url, needsFrame, retry) {
        if (needsFrame) {
            loading = true
            try { value = VideoPostPreview.remote(context, url) } finally { loading = false }
        }
    }
    var posterAspect by remember(url, posterUrl) { mutableFloatStateOf(0f) }
    // A vertical reel used to sit tiny and letterboxed inside a fixed 16/9
    // feed card. Match the card to the real frame (clamped to reel/feed
    // bounds) so the entry looks like the fullscreen viewer it opens.
    val frameAspect = preview?.takeIf { it.height > 0 }
        ?.let { (it.width.toFloat() / it.height).coerceIn(9f / 16f, 16f / 9f) }
        ?: posterAspect.takeIf { it > 0f }?.coerceIn(9f / 16f, 16f / 9f)
        ?: (16f / 9f)
    // تشغيل تلقائي داخلي مثل فيسبوك: الأكثر ظهورًا يشتغل وحده صامتًا
    // داخل البطاقة نفسها، والنقر يوقف/يشغّل، وزر التوسعة يفتح العارض.
    val feedKey = remember(url) { "uploaded:" + url + ":" + java.util.UUID.randomUUID() }
    val feedActive = FeedVideoCoordinator.isActive(feedKey)
    var userPaused by remember(url) { mutableStateOf(false) }
    var firstFrame by remember(url) { mutableStateOf(false) }
    LaunchedEffect(feedActive) { if (!feedActive) userPaused = false }
    val inlinePlaying = feedActive && !userPaused && !FeedVideoCoordinator.viewerOpen
    Box(Modifier.fillMaxWidth().aspectRatio(frameAspect).clip(RoundedCornerShape(12.dp))
        .background(Color.Black).feedVideoVisibility(feedKey)
        .clickable {
            if (feedActive || firstFrame) userPaused = !userPaused
            else if (onOpen != null) onOpen() else expanded = true
        },
        contentAlignment = Alignment.Center) {
        // الصورة المصغرة أسفل المشغّل داخل العنصر نفسه وتختفي عند
        // أول إطار، فلا تظهر صورة فوق الفيديو ولا عنصران متراكبان.
        if (!firstFrame) preview?.let { frame ->
            Image(frame.asImageBitmap(), contentDescription = "معاينة الفيديو",
                modifier = Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        }
        if (!firstFrame && !posterUrl.isNullOrBlank() && !posterFailed) {
            coil.compose.AsyncImage(model = remember(posterUrl) { coil.request.ImageRequest.Builder(context).data(posterUrl).allowHardware(false).build() }, contentDescription = "صورة معاينة الفيديو",
                modifier = Modifier.fillMaxSize(), contentScale = ContentScale.Crop,
                onError = { posterFailed = true }, onSuccess = { state ->
                    // قد تكون صورة الغلاف في الإصدار v120 إطارًا أول أسود تم تحميله بنجاح.
                    val bitmap = (state.result.drawable as? android.graphics.drawable.BitmapDrawable)?.bitmap
                    if (bitmap != null && bitmap.height > 0)
                        posterAspect = bitmap.width.toFloat() / bitmap.height
                    if (bitmap != null && bitmap.config != Bitmap.Config.HARDWARE && VideoPostPreview.mostlyBlack(bitmap)) posterFailed = true
                })
        }
        InlineFeedVideo(url, feedActive, userPaused, onFirstFrame = { firstFrame = true })
        if (needsFrame && preview == null && !firstFrame) TextButton(onClick = { retry++ },
            modifier = Modifier.align(Alignment.BottomCenter)) {
            Text(if (loading) "جارٍ تحميل صورة الفيديو…" else "إعادة تحميل صورة الفيديو", color = Color.White, fontSize = 11.sp)
        }
        if (!inlinePlaying) Surface(color = Color(0xBB101418), shape = RoundedCornerShape(50),
            border = androidx.compose.foundation.BorderStroke(2.dp, Color.White)) {
            SiteIcon("play", size = 35.dp, tint = Color.White, modifier = Modifier.padding(13.dp))
        }
        FeedMuteButton(Modifier.align(Alignment.BottomStart).padding(10.dp))
        Box(Modifier.align(Alignment.BottomEnd).padding(10.dp).size(38.dp)
            .background(Color(0x99000000), androidx.compose.foundation.shape.CircleShape)
            .clickable { if (onOpen != null) onOpen() else expanded = true },
            contentAlignment = Alignment.Center) {
            SiteIcon("pip", size = 20.dp, tint = Color.White,
                contentDescription = "تكبير الفيديو")
        }
    }
    if (expanded) AttaFreshReelsViewer(
        posts = listOf(JSONObject().put("id", "attachment").put("video", url)),
        startId = "attachment", onDismiss = { expanded = false },
        postVideo85 = true
    )
}

/** عنصر واحد في ريلز العطا: إمّا ملف فيديو أو فيديو YouTube مرفق بمنشور.
 * تُحفظ هويّة المنشور الحقيقية للتعليقات والتفاعل؛ المفتاح الخاص يمنع ضياع فيديو إن وُجد النوعان بمنشور واحد.
 */
internal data class AttaReelEntry(val post: JSONObject, val key: String,
    val videoUrl: String = "", val youtubeId: String? = null, val social: SocialVideoLink? = null,
    val youtubeIsShort: Boolean = false)

/** Return a publicly shareable HTTPS reel link, never a local data URI or a signed/private URL. */
internal fun externalReelShareUrl(entry: AttaReelEntry): String? {
    val url = if (entry.youtubeId != null) {
        val videoId = entry.youtubeId.takeIf { it.matches(Regex("[A-Za-z0-9_-]{11}")) } ?: return null
        "https://www.youtube.com/watch?v=$videoId"
    } else entry.social?.url ?: entry.videoUrl
    val uri = runCatching { android.net.Uri.parse(url.trim()) }.getOrNull() ?: return null
    if (uri.scheme != "https" || uri.host.isNullOrBlank() || uri.userInfo != null) return null
    val sensitive = setOf("token", "access_token", "auth", "signature", "sig", "key")
    if (uri.queryParameterNames.any { it.lowercase() in sensitive }) return null
    return url.trim()
}

/** ريلز العطا تعرض الفيديوهات المرفوعة وروابط YouTube وMeta العامة من المنشورات. */
internal fun uploadedPostReels(
    posts: List<JSONObject>,
    rejectedShortIds: Set<String> = emptySet()
): List<AttaReelEntry> = buildList {
    for (post in posts) {
        val postId = post.optString("id")
        val url = media(post.optString("video"))
        if (url.isNotBlank()) add(AttaReelEntry(post, "$postId:video", videoUrl = url))
        // Keep every available video type: uploaded video and public video links
        // can coexist in a single post, without silently dropping either.
        val youtube = youtubePostId(post.optString("text"))
        if (youtube != null && youtube !in rejectedShortIds) {
            add(AttaReelEntry(post, "$postId:youtube:$youtube", youtubeId = youtube,
                youtubeIsShort = post.optString("text").contains("alatta-youtube-short:", ignoreCase = true) ||
                    post.optString("text").contains("youtube.com/shorts/", ignoreCase = true)))
        }
        socialVideoInPost(post.optString("text"))?.let { social ->
            add(AttaReelEntry(post, "$postId:social:${social.url}", social = social))
        }
    }
}.distinctBy { it.key }

/** مشغّل ملء شاشة واحد ومشغّل Media3 واحد طوال قائمة الفيديوهات كلها. */
internal data class MediaPlaybackSnapshot(val stage: String, val state: Int = Player.STATE_IDLE,
    val playWhenReady: Boolean = false, val isLoading: Boolean = false, val isPlaying: Boolean = false,
    val suppressionReason: Int = 0, val width: Int = 0, val height: Int = 0)

private fun mediaPlaybackSnapshot(stage: String, player: Player) = MediaPlaybackSnapshot(stage,
    player.playbackState, player.playWhenReady, player.isLoading, player.isPlaying,
    player.playbackSuppressionReason, player.videoSize.width, player.videoSize.height)

/** هدف تقديم/تأخير الفيديو المرفوع محصورًا بين صفر والمدة إن عُرفت. */
internal fun attaSeekTargetMs(currentMs: Long, durationMs: Long, deltaMs: Long): Long {
    val target = (currentMs + deltaMs).coerceAtLeast(0L)
    return if (durationMs > 0L) target.coerceAtMost(durationMs) else target
}

/**
 * زر تقديم/تأخير 10 ثوانٍ بنفس شكل شريط يوتيوب والموقع: دائرة
 * شفافة بسهم دائري ورقم 10 في المنتصف. الاتجاه بصري ثابت (لا
 * ينعكس مع RTL) حتى يطابق شريط التقدم من اليسار لليمين.
 */
@Composable
private fun AttaSeekTenButton(forward: Boolean, enabled: Boolean = true, onClick: () -> Unit) {
    IconButton(onClick = onClick, enabled = enabled,
        modifier = Modifier.size(44.dp)
            .semantics { contentDescription = if (forward) "تقديم 10 ثوانٍ" else "تأخير 10 ثوانٍ" }
            .background(Color(0x73000000), RoundedCornerShape(50))
            .border(1.dp, Color.White.copy(alpha = .35f), RoundedCornerShape(50))) {
        Box(Modifier.size(30.dp), contentAlignment = Alignment.Center) {
            Canvas(Modifier.fillMaxSize()) {
                val stroke = 2.dp.toPx()
                val inset = stroke
                // قوس مفتوح من الأعلى؛ رأس السهم عند طرف الفتحة في
                // جهة الاتجاه (يمين للتقديم ويسار للتأخير).
                drawArc(color = Color.White, startAngle = if (forward) -55f else 235f,
                    sweepAngle = if (forward) 290f else -290f, useCenter = false,
                    topLeft = Offset(inset, inset),
                    size = androidx.compose.ui.geometry.Size(size.width - inset * 2, size.height - inset * 2),
                    style = Stroke(width = stroke, cap = StrokeCap.Round))
                val cx = size.width / 2f
                val cy = size.height / 2f
                val r = (size.width - inset * 2) / 2f
                val tipAngle = Math.toRadians(if (forward) -55.0 else 235.0)
                val tip = Offset(cx + r * kotlin.math.cos(tipAngle).toFloat(),
                    cy + r * kotlin.math.sin(tipAngle).toFloat())
                val head = 6.dp.toPx()
                // خطا رأس السهم خلف الطرف: واحد أفقي للداخل وواحد
                // رأسي للأعلى، معكوسين أفقيًا بين التقديم والتأخير.
                val inward = if (forward) -head else head
                drawLine(Color.White, tip, Offset(tip.x + inward, tip.y), stroke, StrokeCap.Round)
                drawLine(Color.White, tip, Offset(tip.x, tip.y - head), stroke, StrokeCap.Round)
            }
            Text("10", color = Color.White, fontSize = 9.sp, fontWeight = FontWeight.Bold,
                lineHeight = 9.sp, modifier = Modifier.padding(top = 2.dp))
        }
    }
}

@Composable
internal fun AttaPostMediaViewer(
    posts: List<JSONObject>, startId: String, kind: String,
    onDismiss: () -> Unit,
    loadInteractions: PostInteractionsLoader? = null,
    sendReaction: PostReactionSender? = null,
    sendComment: PostCommentSender? = null,
    onShare: (suspend (String) -> Unit)? = null,
    onStats: (String, JSONObject) -> Unit = { _, _ -> },
    onOpenProfile: (String) -> Unit = {},
    live: LivePlayback? = null,
    sourceMimeType: String? = null,
    requestHeaders: Map<String, String> = emptyMap(),
    playbackErrorMessage: String? = null,
    onPlaybackFailure: ((PlaybackException) -> Unit)? = null,
    onPlaybackStarted: (() -> Unit)? = null,
    onPlaybackSnapshot: ((MediaPlaybackSnapshot) -> Unit)? = null,
    onPlaybackLoadEvent: ((MediaLoadTrace) -> Unit)? = null,
    onViewerDismissReason: ((String) -> Unit)? = null,
    diagnosticReport: (() -> String)? = null,
    stopPlayback: Boolean = false,
    dataSourceFactory: androidx.media3.datasource.DataSource.Factory? = null,
    playbackKey: Any? = null,
    validatedChannelUrl: String? = null,
    reelsOnly: Boolean = false,
    youtubeShortContent: (@Composable (String, Int, Boolean, (Boolean) -> Unit, (Float, Float) -> Unit, Boolean, Boolean) -> Unit)? = null,
    rejectedShortIds: Set<String> = emptySet(),
    nextReelsCursor: String? = null,
    onLoadMoreReels: (() -> Unit)? = null,
    onRefreshReels: (() -> Unit)? = null,
    onReelsNavigate: ((String) -> Unit)? = null,
    reelsLoading: Boolean = false
) {
    // The old mixed reels branch is retired. Live sports/non-reels keep the stable viewer.
    if (reelsOnly && kind == "video" && live == null && validatedChannelUrl == null) {
        AttaFreshReelsViewer(
            posts = posts, startId = startId, onDismiss = onDismiss,
            loadInteractions = loadInteractions, sendReaction = sendReaction,
            sendComment = sendComment, onShare = onShare, onStats = onStats,
            onOpenProfile = onOpenProfile, youtubeShortContent = youtubeShortContent,
            rejectedShortIds = rejectedShortIds, nextReelsCursor = nextReelsCursor,
            onLoadMoreReels = onLoadMoreReels, onRefreshReels = onRefreshReels,
            reelsLoading = reelsLoading
        )
        return
    }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val isVideo = kind == "video"
    // Reels are edge-to-edge; channels and ordinary media viewers keep their original FIT layout.
    val reelsMode = reelsOnly && live == null
    // عارض Media3 للملفات المرفوعة فقط. YouTube لا يدخل مسار العرض الرأسي.
    val items = remember(posts, kind, validatedChannelUrl, reelsOnly, rejectedShortIds) {
        if (reelsOnly && isVideo && validatedChannelUrl == null) uploadedPostReels(posts, rejectedShortIds)
        else posts.filter { (validatedChannelUrl ?: media(it.optString(kind))).isNotBlank() }
            .distinctBy { it.optString("id") }
            .map { AttaReelEntry(it, it.optString("id"), validatedChannelUrl ?: media(it.optString(kind))) }
    }
    if (items.isEmpty()) return
    var index by remember(startId, kind, reelsOnly) {
        mutableIntStateOf(items.indexOfFirst { it.post.optString("id") == startId }.coerceAtLeast(0))
    }
    // عند اقتراب نهاية الريلز، استكمل منشورات الخادم الأقدم بدل إظهار قائمة فارغة.
    LaunchedEffect(reelsOnly, index, items.size, nextReelsCursor, reelsLoading) {
        if (reelsOnly && !reelsLoading && nextReelsCursor != null && index >= items.size - 2) {
            onLoadMoreReels?.invoke()
        }
    }
    val reel = items[index.coerceIn(items.indices)]
    val current = reel.post
    val id = current.optString("id")
    val url = reel.videoUrl
    val youtubeId = reel.youtubeId
    val social = reel.social
    val nativeVideo = isVideo && youtubeId == null && social == null
    val stateKey = playbackKey ?: reel.key
    var youtubePlaying by remember(stateKey) { mutableStateOf(false) }
    var youtubeStarted by remember(stateKey) { mutableStateOf(false) }
    var youtubeCommand by remember(stateKey) { mutableIntStateOf(0) }
    var youtubeCommandPlay by remember(stateKey) { mutableStateOf(true) }
    var sheet by remember(stateKey) { mutableStateOf<String?>(null) }
    var controls by remember(stateKey) { mutableStateOf(true) }
    var playing by remember(playbackKey) { mutableStateOf(false) }
    var buffering by remember(playbackKey) { mutableStateOf(isVideo) }
    var failed by remember(stateKey) { mutableStateOf("") }
    var progress by remember(stateKey) { mutableFloatStateOf(0f) }
    var duration by remember(stateKey) { mutableStateOf(0L) }
    var reactions by remember(stateKey) { mutableIntStateOf(postReactionCount(current)) }
    var comments by remember(stateKey) { mutableIntStateOf(current.optInt("commentCount", current.optJSONArray("comments")?.length() ?: 0)) }
    var selected by remember(stateKey) { mutableStateOf(current.optString("myReaction").ifBlank { if (current.optBoolean("likedByMe")) "like" else "" }) }
    var reacting by remember(stateKey) { mutableStateOf(false) }
    var videoHeights by remember(playbackKey) { mutableStateOf(emptyList<Int>()) }
    // أبعاد الفيديو الفعلية تمنع تكبير الريلز الذي كان يقصّ جانبي الصورة.
    var videoAspectRatio by remember(playbackKey) { mutableFloatStateOf(16f / 9f) }
    var qualityCap by remember(stateKey) { mutableIntStateOf(0) }
    var qualityMenu by remember(stateKey) { mutableStateOf(false) }
    // ملء شاشة مثل يوتيوب للفيديو المرفوع: أفقي + إخفاء أشرطة النظام،
    // ونفس المشغّل يبقى مركّبًا فالخروج يرجع لنفس الموضع والوقت.
    var fullscreen by remember(stateKey) { mutableStateOf(false) }
    var muted by remember(stateKey) { mutableStateOf(false) }
    val currentPlaybackErrorMessage by rememberUpdatedState(playbackErrorMessage)
    val currentDiagnosticReport by rememberUpdatedState(diagnosticReport)
    var playbackEverStarted by remember(url, playbackKey) { mutableStateOf(false) }
    var sources by remember(nativeVideo, live != null, requestHeaders, dataSourceFactory, playbackKey) { mutableStateOf<androidx.media3.datasource.DataSource.Factory?>(null) }
    LaunchedEffect(nativeVideo, live != null, requestHeaders, dataSourceFactory, playbackKey) {
        if (nativeVideo) {
            onPlaybackSnapshot?.invoke(MediaPlaybackSnapshot("transport_initializing"))
            try {
                sources = withContext(Dispatchers.IO) { dataSourceFactory ?: VideoTransport.factory(context, live != null, requestHeaders) }
                onPlaybackSnapshot?.invoke(MediaPlaybackSnapshot("transport_ready"))
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) {
                failed = "تعذر تجهيز اتصال الفيديو."; controls = true
                onPlaybackFailure?.invoke(PlaybackException("Transport setup failed", null, PlaybackException.ERROR_CODE_IO_UNSPECIFIED))
            }
        }
    }
    // خلفية هادئة من إطار معاينة الفيديو نفسه (مخزّن مسبقًا إن وُجد).
    // ليست مشغّل فيديو إضافيًا ولا تغيّر سرعة أو نسبة عرض الفيديو الأصلي.
    val reelBackdrop by produceState<Bitmap?>(initialValue = null, url, reelsOnly) {
        value = if (reelsOnly && url.isNotBlank())
            runCatching { VideoPostPreview.remote(context, url) }.getOrNull()
        else null
    }
    val player = remember(nativeVideo, sources, playbackKey) {
        if (nativeVideo && sources != null) ExoPlayer.Builder(context)
            .setMediaSourceFactory(androidx.media3.exoplayer.source.DefaultMediaSourceFactory(requireNotNull(sources)))
            .setLoadControl(VideoTransport.loadControl(live != null))
            .setAudioAttributes(androidx.media3.common.AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA)
                .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true)
            .build().apply { setWakeMode(C.WAKE_MODE_NETWORK) } else null
    }
    val updateStats: (String, JSONObject) -> Unit = { postId, data ->
        if (postId == id) {
            reactions = data.optInt("reactionCount", reactions)
            comments = data.optInt("commentCount", comments)
            selected = data.optString("myReaction", selected)
        }
        onStats(postId, data)
    }
    DisposableEffect(player, playbackKey) {
        val snapshotCallback = onPlaybackSnapshot
        val startedCallback = onPlaybackStarted
        val failureCallback = onPlaybackFailure
        val loadCallback = onPlaybackLoadEvent
        val listener = object : Player.Listener {
            override fun onEvents(player: Player, events: Player.Events) {
                snapshotCallback?.invoke(mediaPlaybackSnapshot("player_event", player))
            }
            override fun onIsPlayingChanged(value: Boolean) {
                playing = value
                if (value) failed = ""
                if (value && !playbackEverStarted) { playbackEverStarted = true; startedCallback?.invoke() }
            }
            override fun onPlaybackStateChanged(state: Int) { buffering = state == Player.STATE_BUFFERING }
            override fun onVideoSizeChanged(videoSize: androidx.media3.common.VideoSize) {
                if (videoSize.width > 0 && videoSize.height > 0) {
                    videoAspectRatio = (videoSize.width.toFloat() *
                        videoSize.pixelWidthHeightRatio / videoSize.height.toFloat()).coerceIn(.35f, 2.5f)
                }
            }
            override fun onPlayerError(error: PlaybackException) {
                failed = currentPlaybackErrorMessage ?: "تعذر تشغيل الفيديو. أعد المحاولة أو تحقق من الاتصال."; controls = true
                failureCallback?.invoke(error)
            }
            override fun onTracksChanged(tracks: Tracks) {
                videoHeights = tracks.groups.filter { it.type == C.TRACK_TYPE_VIDEO }.flatMap { group ->
                    (0 until group.length).filter { group.isTrackSupported(it) }.map { group.getTrackFormat(it).height }
                }.filter { it > 0 }.distinct().sorted()
            }
        }
        // تشخيص الشبكة فقط: لا تنسخ روابط البث أو رموز الاستعلام أو قيم الترويسات.
        val loadListener = object : AnalyticsListener {
            override fun onLoadStarted(eventTime: AnalyticsListener.EventTime, loadEventInfo: LoadEventInfo,
                mediaLoadData: MediaLoadData) {
                loadCallback?.invoke(MediaLoadTrace("load_started", mediaLoadData.dataType, loadEventInfo.bytesLoaded, loadEventInfo.loadDurationMs,
                    requestHost = loadEventInfo.uri.host))
            }
            override fun onLoadCompleted(eventTime: AnalyticsListener.EventTime, loadEventInfo: LoadEventInfo,
                mediaLoadData: MediaLoadData) {
                loadCallback?.invoke(MediaLoadTrace("load_completed", mediaLoadData.dataType, loadEventInfo.bytesLoaded, loadEventInfo.loadDurationMs,
                    requestHost = loadEventInfo.uri.host))
            }
            override fun onLoadError(eventTime: AnalyticsListener.EventTime, loadEventInfo: LoadEventInfo,
                mediaLoadData: MediaLoadData, error: java.io.IOException, wasCanceled: Boolean) {
                loadCallback?.invoke(MediaLoadTrace("load_error", mediaLoadData.dataType,
                    loadEventInfo.bytesLoaded, loadEventInfo.loadDurationMs, wasCanceled, safeMediaFailure(error), loadEventInfo.uri.host))
            }
        }
        player?.addListener(listener)
        player?.addAnalyticsListener(loadListener)
        player?.let { snapshotCallback?.invoke(mediaPlaybackSnapshot("player_created", it)) }
        // بطلب عمر: لا إيقاف عند الخلفية لأي فيديو (قنوات/بث/منشورات)؛
        // PiP التلقائي + خدمة مقدمة بإشعار تحكم، والإيقاف عند الإغلاق فقط.
        onDispose { player?.removeListener(listener); player?.removeAnalyticsListener(loadListener); player?.release() }
    }
    // يبدأ التشغيل عند فتح مشغّل Media3 الوحيد بملء الشاشة؛ وتبدّل
    // حركات السحب الرأسية المقاطع من دون إنشاء مشغّل فيديو ثانٍ.
    var continuePlayback by remember(isVideo, playbackKey) { mutableStateOf(isVideo) }
    LaunchedEffect(player, stopPlayback) {
        if (stopPlayback) { player?.stop(); failed = currentPlaybackErrorMessage ?: "انتهت محاولة التشغيل."; controls = true }
    }
    LaunchedEffect(player, reel.key, url, live?.mimeType, sourceMimeType, playbackKey) {
        videoHeights = emptyList()
        videoAspectRatio = 16f / 9f
        player?.takeUnless { stopPlayback }?.apply {
            val item = MediaItem.Builder().setUri(url).apply { (sourceMimeType ?: live?.mimeType)?.takeIf { it.isNotBlank() }?.let { setMimeType(it) } }.build()
            pause(); clearMediaItems(); setMediaItem(item); prepare()
            playWhenReady = continuePlayback
            if (continuePlayback) play()
            continuePlayback = false
            onPlaybackSnapshot?.invoke(mediaPlaybackSnapshot("prepared", this))
        }
        if (loadInteractions != null) {
            try { updateStats(id, loadInteractions(id, "reactions", 0)) }
            catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { /* Reading media remains available during an API outage. */ }
        }
    }
    LaunchedEffect(player, reel.key, qualityCap) {
        if (live != null && player != null) player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
            .setMaxVideoSize(Int.MAX_VALUE, if (qualityCap == 0) Int.MAX_VALUE else qualityCap).build()
    }
    LaunchedEffect(player, reel.key) {
        while (player != null) {
            duration = player.duration.coerceAtLeast(0)
            progress = if (duration > 0) (player.currentPosition.toFloat() / duration).coerceIn(0f, 1f) else 0f
            delay(350)
        }
    }
    LaunchedEffect(playing, controls, sheet, qualityMenu, reelsOnly, youtubeStarted, stateKey) {
        // لا تخفِ شريط التنقل قبل اكتمال بدء فيديو يوتيوب؛
        // اترك للمستخدم فرصة رؤية نفس شريط التطبيق والتفاعل معه.
        if (controls && sheet == null && !qualityMenu && (reelsOnly || playing) &&
            (!reelsOnly || youtubeId == null || youtubeStarted)) {
            delay(if (reelsOnly) 3200L else 2500L)
            controls = false
        }
    }
    // زر وسط الفيديو بدل التشغيل/الإيقاف المكرر في أسفل الريلز.
    val toggleReelPlayback: () -> Unit = {
        if (youtubeId != null) {
            youtubeCommandPlay = !youtubePlaying
            youtubeCommand += 1
        } else if (player != null && !stopPlayback) {
            if (playing) player.pause() else {
                if (player.playbackState == Player.STATE_ENDED) player.seekTo(0)
                if (player.playerError != null) { failed = ""; player.prepare() }
                player.play()
            }
        }
        controls = true
    }
    // تقديم/تأخير 10 ثوانٍ للفيديو المرفوع (طلب عمر)؛ شريط التقدم
    // فوقه قابل للسحب والنقر أصلًا، والهدف محصور داخل المدة.
    val seekByMs: (Long) -> Unit = { deltaMs ->
        if (player != null && !stopPlayback) {
            val target = attaSeekTargetMs(player.currentPosition, duration, deltaMs)
            player.seekTo(target)
            if (duration > 0) progress = (target.toFloat() / duration).coerceIn(0f, 1f)
            controls = true
        }
    }
    val changeVideo: (Int) -> Unit = { delta ->
        val next = index + delta
        if (next in items.indices) {
            // Switching from a YouTube/social reel has no Media3 player; the
            // next uploaded video must still start on swipe.
            continuePlayback = if (youtubeId != null || social != null) true else player?.playWhenReady == true
            player?.pause()
            index = next
            failed = ""
            controls = true
        } else if (reelsOnly && !reelsLoading) {
            // السحب للأسفل عند أول فيديو يحدث الموجز، وللأعلى عند الأخير يجلب الأقدم.
            if (delta < 0 && index == 0) onRefreshReels?.invoke()
            if (delta > 0 && index == items.lastIndex && nextReelsCursor != null)
                onLoadMoreReels?.invoke()
        }
    }
    // رصد سحب الشورت داخل WebView الأصلي؛ لا نعطّل نقر زر تشغيل YouTube الرسمي.
    val shortSwipeThreshold = with(LocalDensity.current) { 88.dp.toPx() }
    var shortDragX by remember(stateKey) { mutableFloatStateOf(0f) }
    var shortDragY by remember(stateKey) { mutableFloatStateOf(0f) }
    var shortDragHandled by remember(stateKey) { mutableStateOf(false) }
    val onShortDrag: (Float, Float) -> Unit = { dx, dy ->
        if (!shortDragHandled) {
            shortDragX += dx
            shortDragY += dy
            if (abs(shortDragY) >= shortSwipeThreshold &&
                abs(shortDragY) > abs(shortDragX) * 1.5f) {
                shortDragHandled = true
                changeVideo(if (shortDragY < 0f) 1 else -1)
            }
        }
    }
    val react: (String) -> Unit = { choice ->
        if (!reacting && sendReaction != null && loadInteractions != null) scope.launch {
            reacting = true; failed = ""
            try { sendReaction(id, choice, selected == choice); updateStats(id, loadInteractions(id, "reactions", 0)) }
            catch (cancelled: CancellationException) { throw cancelled }
            catch (e: Exception) { failed = e.message ?: "تعذر تسجيل التفاعل"; controls = true }
            finally { reacting = false }
        }
    }
    fun setFullscreen(enabled: Boolean) {
        fullscreen = enabled
        controls = true
        context.mediaActivity()?.requestedOrientation =
            if (enabled) ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
            else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
    }
    fun dismissViewer(reason: String) {
        if (fullscreen) setFullscreen(false)
        onViewerDismissReason?.invoke(reason); onDismiss()
    }
    val currentDismissViewer by rememberUpdatedState(::dismissViewer)
    val currentVideoAspect by rememberUpdatedState(videoAspectRatio)
    val backgroundSession = remember(player, reel.key) {
        player?.let { exo ->
            BackgroundVideoSession(
                priority = 2,
                title = { live?.title?.takeIf { it.isNotBlank() }
                    ?: current.optString("author").ifBlank { "فيديو AL-ATTA" } },
                aspect = { currentVideoAspect },
                isPlaying = { exo.playWhenReady &&
                    exo.playbackState != Player.STATE_ENDED },
                toggle = {
                    BackgroundVideo.noteUserToggle()
                    if (exo.isPlaying) exo.pause() else exo.play()
                },
                pause = { exo.pause() },
                play = { exo.play() },
                stop = { exo.pause(); currentDismissViewer("background_stop") },
                foregroundService = true
            )
        }
    }
    DisposableEffect(backgroundSession) {
        backgroundSession?.let {
            BackgroundVideo.register(context.mediaActivity(), it)
            BackgroundVideo.refreshPipParams(context.mediaActivity())
        }
        onDispose {
            backgroundSession?.let { BackgroundVideo.unregister(it) }
            BackgroundVideo.refreshPipParams(context.mediaActivity())
            if (BackgroundVideo.current()?.foregroundService != true)
                BackgroundVideoService.stop(context)
        }
    }
    LaunchedEffect(backgroundSession, playing) {
        if (backgroundSession != null)
            BackgroundVideoService.startOrUpdate(context,
                live?.title?.takeIf { it.isNotBlank() } ?: "فيديو AL-ATTA")
        BackgroundVideo.refreshPipParams(context.mediaActivity())
    }
    Dialog(onDismissRequest = { if (sheet != null) sheet = null else dismissViewer("dialog_dismiss") },
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = reelsMode,
            dismissOnClickOutside = live == null)) {
        val view = LocalView.current
        val window = (view.parent as? DialogWindowProvider)?.window
        DisposableEffect(window) {
            window?.let {
                WindowCompat.setDecorFitsSystemWindows(it, reelsMode)
                it.setLayout(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT)
                WindowCompat.getInsetsController(it, view).apply {
                    systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                    hide(WindowInsetsCompat.Type.statusBars())
                    show(WindowInsetsCompat.Type.navigationBars())
                }
                it.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
            onDispose { window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
        }
        // في ملء الشاشة تختفي أشرطة النظام كلها؛ الخروج يعيد شريط
        // التنقل كما كان في العارض (الحالة تبقى مخفية كما صُمم).
        LaunchedEffect(window, fullscreen) {
            window?.let {
                WindowCompat.getInsetsController(it, view).apply {
                    systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                    if (fullscreen) hide(WindowInsetsCompat.Type.systemBars())
                    else {
                        hide(WindowInsetsCompat.Type.statusBars())
                        show(WindowInsetsCompat.Type.navigationBars())
                    }
                }
            }
        }
        BackHandler {
            when {
                sheet != null -> sheet = null
                fullscreen -> setFullscreen(false)
                else -> dismissViewer("system_back")
            }
        }
        // يشغل الفيديو كامل المساحة الآمنة، وتظهر التفاعلات الاجتماعية في شريط واحد.
        Column(Modifier.fillMaxSize().background(Color.Black)
            .then(if (reelsMode) Modifier else Modifier.safeDrawingPadding())) {
            Box(Modifier.weight(1f).fillMaxWidth().clipToBounds()
                .pointerInput(reel.key) {
                    if (reelsMode && youtubeId == null && social == null) {
                        var drag = 0f
                        detectVerticalDragGestures(
                            onDragStart = { drag = 0f },
                            onDragCancel = { drag = 0f },
                            onDragEnd = { if (abs(drag) > 80.dp.toPx()) changeVideo(if (drag < 0) 1 else -1) },
                            onVerticalDrag = { change, amount -> change.consume(); drag += amount }
                        )
                    }
                }) {
                if (reelsOnly) {
                    // خلفية ثابتة فقط، لا تستخدم مشغّلًا آخر لتعبئة الشاشة.
                    if (youtubeId != null) {
                        coil.compose.AsyncImage(model = "https://i.ytimg.com/vi/$youtubeId/hqdefault.jpg",
                            contentDescription = null, modifier = Modifier.fillMaxSize().blur(30.dp),
                            contentScale = ContentScale.Crop)
                    } else reelBackdrop?.let { frame ->
                        Image(frame.asImageBitmap(), contentDescription = null,
                            modifier = Modifier.fillMaxSize().blur(30.dp),
                            contentScale = ContentScale.Crop)
                    }
                    Box(Modifier.fillMaxSize().background(
                        Brush.verticalGradient(listOf(Color(0x99000000),
                            Color(0xB8000000), Color(0xD5000000)))))
                }
                if (player != null) {
                    if (reelsOnly) {
                        // وضع الفيديو نفسه في منتصف المساحة مع الحفاظ على نسبة الطول والعرض.
                        BoxWithConstraints(Modifier.fillMaxSize()) {
                            val displayHeight = (maxWidth / videoAspectRatio.coerceAtLeast(.35f))
                                .coerceAtMost(maxHeight)
                            AndroidView(factory = { ctx -> PlayerView(ctx).apply {
                                this.player = player
                                useController = false
                                resizeMode = AspectRatioFrameLayout.RESIZE_MODE_ZOOM
                            } }, update = {
                                it.player = player
                                it.resizeMode = AspectRatioFrameLayout.RESIZE_MODE_ZOOM
                            }, modifier = Modifier.align(Alignment.Center)
                                .fillMaxWidth().height(displayHeight))
                        }
                    } else {
                        // الفيديوهات العادية والبث المباشر لا تتغير أبعادها.
                        AndroidView(factory = { ctx -> PlayerView(ctx).apply {
                            this.player = player
                            useController = false
                            resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
                        } }, update = { it.player = player },
                            modifier = if (live != null) Modifier.align(Alignment.Center).fillMaxWidth().aspectRatio(16f / 9f)
                                else Modifier.fillMaxSize())
                    }
                    Box(Modifier.fillMaxSize().clickable {
                        if (reelsOnly) toggleReelPlayback() else controls = !controls
                    })
                } else if (youtubeId != null && youtubeShortContent != null && reelsOnly) {
                    // نفس YouTubePlayer الرسمي الذي يستخدمه التطبيق، لكن في مساحة 9:16.
                    // لا نحجب زر بدء YouTube الأصلي قبل التشغيل الأول.
                    key(reel.key) {
                        // لا تكبّر فيديو 16:9 داخل إطار رأسي 9:16 فتُقطع أطرافه.
                        // الريلز المعلّمة Shorts تستخدم حجمًا رأسيًا مصغرًا،
                        // وبقية فيديوهات YouTube تحافظ على كامل أبعادها الأفقية.
                        BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                            val shortFormat = reel.youtubeIsShort
                            val videoHeight = minOf(maxHeight * .68f,
                                if (shortFormat) maxWidth * 16f / 9f else maxWidth * 9f / 16f)
                            val videoWidth = minOf(maxWidth,
                                if (shortFormat) videoHeight * 9f / 16f else videoHeight * 16f / 9f)
                            Box(Modifier.width(videoWidth).height(videoHeight).background(Color.Black)) {
                                youtubeShortContent(youtubeId, youtubeCommand, youtubeCommandPlay,
                                    { active ->
                                        youtubePlaying = active
                                        if (active) youtubeStarted = true
                                    }, onShortDrag, shortFormat, false)
                            }
                        }
                    }
                    // YouTube يعرض زر التشغيل الأصلي في المنتصف؛ لا نضع فوقه زرًا ثانيًا.
                    // تبقى المساحة حرة لسحب الشورت ولمس أدوات YouTube المضمّنة.
                } else if (social != null && reelsOnly) {
                    key(reel.key) {
                        SocialVideoPostEmbed(social, Modifier.fillMaxSize(),
                            portrait = true, onSwipe = onShortDrag)
                    }
                } else if (!isVideo) AttaZoomableImage(url, "صورة المنشور", onTap = { controls = !controls })
                if (reelsOnly && controls && player != null) {
                    Box(Modifier.align(Alignment.Center).size(66.dp)
                        .clip(RoundedCornerShape(50))
                        .background(Color(0xA5000000))
                        .border(1.2.dp, Color.White, RoundedCornerShape(50))
                        .clickable { toggleReelPlayback() }, contentAlignment = Alignment.Center) {
                        SiteIcon(if (if (youtubeId != null) youtubePlaying else playing) "pause" else "play",
                            size = 30.dp, tint = Color.White)
                    }
                }
                if (live != null && controls) Row(Modifier.align(Alignment.TopCenter).fillMaxWidth()
                    .background(Color(0xBB000000)).padding(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(live.title, color = Color(0xFFF6D776), fontSize = 16.sp, fontWeight = FontWeight.Bold)
                        Text(live.provider, color = Color.White, fontSize = 12.sp)
                    }
                    IconButton(onClick = { dismissViewer("close_button") }) { SiteIcon("x", tint = Color.White, size = 22.dp) }
                }
                if (reelsMode && live == null) {
                    val authorInfo = current.optJSONObject("authorInfo")
                    val authorName = authorInfo?.optString("fullName").orEmpty()
                        .ifBlank { authorInfo?.optString("displayName").orEmpty() }
                        .ifBlank { current.optString("author") }
                    val caption = visibleYoutubePostText(current.optString("text")).trim()
                    // الاسم والوصف فوق منطقة الإيماءات وشريط تشغيل الفيديو؛ لا يختفيان أسفل الشاشة.
                    Column(Modifier.align(Alignment.BottomStart).fillMaxWidth(.77f)
                        .padding(start = 16.dp,
                            bottom = if (youtubeId != null) 94.dp
                                else if (reelsOnly) (if (controls && player != null) 122.dp else 60.dp)
                                else 56.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(authorName, color = Color.White, fontWeight = FontWeight.Bold,
                            fontSize = 19.sp, lineHeight = 24.sp,
                            modifier = Modifier.background(Color(0x77000000), RoundedCornerShape(6.dp))
                                .padding(horizontal = 5.dp, vertical = 2.dp))
                        if (caption.isNotBlank()) Text(caption, color = Color.White, fontSize = 15.sp,
                            lineHeight = 20.sp,
                            maxLines = 2, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                    }
                    // Reels have swipe navigation; only the close control stays in the upper corner.
                    IconButton(onClick = { dismissViewer("close_button") },
                        modifier = Modifier.align(AbsoluteAlignment.TopLeft).padding(8.dp)
                            .background(Color(0x77000000), RoundedCornerShape(50))) {
                        SiteIcon("x", tint = Color.White, size = 23.dp)
                    }
                }
                // ثبّت الشريط الاجتماعي الرأسي عند الحافة اليمنى الفعلية في تخطيطي RTL وLTR.
                if ((player != null || youtubeId != null || social != null) && (sendReaction != null || onShare != null)) {
                    // أبعد أدوات العطا عن عنوان وأزرار YouTube الأصلية أعلى الشورت.
                    Column(Modifier.align(AbsoluteAlignment.TopRight)
                        .absolutePadding(top = if (youtubeId != null) 122.dp else 12.dp,
                            right = 14.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                        horizontalAlignment = Alignment.CenterHorizontally) {
                        if (sendReaction != null && loadInteractions != null) {
                            PremiumReactionAction(reactions, selected == "like", selected,
                                onLike = { react("like") }, onReact = react,
                                onShowPeople = { sheet = "reactions" }, vertical = true)
                        }
                        if (loadInteractions != null && sendComment != null) {
                            Column(horizontalAlignment = Alignment.CenterHorizontally,
                                modifier = Modifier.clickable { sheet = "comments" }) {
                                Box(Modifier.size(AttaSizes.reelsRailButton),
                                    contentAlignment = Alignment.Center) {
                                    SiteIcon("message-circle", size = AttaSizes.iconReelsRail, tint = Color.White)
                                }
                                Text(comments.toString(), color = Color.White, fontSize = AttaSizes.reelsCountFont,
                                    fontWeight = FontWeight.SemiBold)
                            }
                        }
                        if (onShare != null) {
                            Box(Modifier.size(AttaSizes.reelsRailButton)
                                .clickable {
                                    scope.launch {
                                        try { onShare(id) }
                                        catch (cancelled: CancellationException) { throw cancelled }
                                        catch (e: Exception) {
                                            failed = e.message ?: "تعذر مشاركة المنشور"; controls = true
                                        }
                                    }
                                }, contentAlignment = Alignment.Center) {
                                SiteIcon("send", size = AttaSizes.iconReelsRail, tint = Color.White)
                            }
                        }
                    }
                }
                if (reelsOnly && reelsLoading) {
                    Box(Modifier.align(Alignment.TopCenter).padding(top = 22.dp)
                        .clip(RoundedCornerShape(40.dp)).background(Color(0x990B0B0B))
                        .padding(horizontal = 12.dp, vertical = 7.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            CircularProgressIndicator(color = Color.White,
                                strokeWidth = 2.dp, modifier = Modifier.size(16.dp))
                            Text(AttaLocale.tr("تحديث الريلز..."), color = Color.White, fontSize = 12.sp)
                        }
                    }
                }
                // تختفي عناصر التحكم في التشغيل تلقائيًا؛ ويبقى الشريط الاجتماعي الرأسي ظاهرًا.
                if ((player != null || diagnosticReport != null) && controls) Column(
                    Modifier.align(Alignment.BottomCenter).fillMaxWidth()
                        .padding(bottom = if (live != null) 20.dp else if (reelsOnly) 37.dp else 72.dp) // ارفع خط التقدم الذهبي قليلًا دون تغيير مكان الفيديو أو قصّه.
                        .background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xAA000000))))
                        .padding(start = 16.dp, top = 6.dp, end = 16.dp, bottom = 14.dp),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    if (failed.isNotBlank()) {
                        Text(playbackErrorMessage ?: failed, color = Color(0xFFFFB5B5), fontSize = 13.sp)
                        if (player != null && player.playerError != null && !stopPlayback) TextButton(onClick = {
                            failed = ""; player.prepare(); player.play()
                        }) { Text(AttaLocale.tr("إعادة المحاولة"), color = Color(0xFFE6B94E)) }
                    }
                    if (diagnosticReport != null) TextButton(onClick = {
                        val clipboard = context.getSystemService(android.content.Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
                        clipboard.setPrimaryClip(android.content.ClipData.newPlainText("تقرير تشغيل القناة", currentDiagnosticReport?.invoke().orEmpty()))
                        android.widget.Toast.makeText(context, "تم نسخ تقرير التشغيل", android.widget.Toast.LENGTH_SHORT).show()
                    }) { Text(AttaLocale.tr("نسخ نتيجة التجربة"), color = Color(0xFFE6B94E)) }
                    if (player != null && duration > 0 && live == null) {
                        // خط بحث رفيع واحد. احتفظ بمساحة لمس شفافة مريحة بارتفاع 24dp،
                        // مع رسم مسار بارتفاع 3dp ومؤشر ذهبي صغير فقط.
                        Canvas(Modifier.fillMaxWidth().height(24.dp)
                            .pointerInput(player, duration) {
                                detectTapGestures { position ->
                                    val fraction = (position.x / size.width.coerceAtLeast(1)).coerceIn(0f, 1f)
                                    progress = fraction
                                    player.seekTo((duration * fraction).toLong())
                                }
                            }
                            .pointerInput(player, duration) {
                                detectDragGestures(
                                    onDragStart = { position ->
                                        val fraction = (position.x / size.width.coerceAtLeast(1)).coerceIn(0f, 1f)
                                        progress = fraction
                                        player.seekTo((duration * fraction).toLong())
                                    },
                                    onDrag = { change, _ ->
                                        val fraction = (change.position.x / size.width.coerceAtLeast(1)).coerceIn(0f, 1f)
                                        progress = fraction
                                        player.seekTo((duration * fraction).toLong())
                                        change.consume()
                                    }
                                )
                            }
                        ) {
                            val y = size.height / 2f
                            val filled = size.width * progress.coerceIn(0f, 1f)
                            drawLine(Color(0xFF60636A), Offset(0f, y), Offset(size.width, y),
                                strokeWidth = 3.dp.toPx(), cap = StrokeCap.Round)
                            if (filled > 0f) drawLine(Color(0xFFE6B94E), Offset(0f, y),
                                Offset(filled, y), strokeWidth = 3.dp.toPx(), cap = StrokeCap.Round)
                            drawCircle(Color(0xFFF6D776), radius = 4.dp.toPx(),
                                center = Offset(filled, y))
                        }
                        val currentSeconds = player.currentPosition.coerceAtLeast(0) / 1000
                        val totalSeconds = duration / 1000
                        Text("%02d:%02d / %02d:%02d".format(currentSeconds / 60,
                            currentSeconds % 60, totalSeconds / 60, totalSeconds % 60),
                            color = Color.White, fontSize = 11.sp,
                            fontWeight = FontWeight.Light, lineHeight = 13.sp)
                    }
                    if (player != null && !reelsOnly) Row(Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceEvenly,
                        verticalAlignment = Alignment.CenterVertically) {
                        if (live != null) TextButton(enabled = !stopPlayback, onClick = { player.seekToDefaultPosition(); player.play() }) {
                            Text(AttaLocale.tr("للمباشر"), color = Color(0xFFF6D776), fontSize = 12.sp)
                        } else if (!reelsOnly) IconButton(onClick = {
                            changeVideo(-1)
                        }) { SiteIcon("skip-back", size = 20.dp, tint = Color.White) }
                        if (live == null) AttaSeekTenButton(forward = false,
                            enabled = !stopPlayback) { seekByMs(-10_000L) }
                        IconButton(enabled = !stopPlayback, onClick = {
                            if (playing) player.pause() else {
                                if (player.playbackState == Player.STATE_ENDED) {
                                    if (live != null) player.seekToDefaultPosition() else player.seekTo(0)
                                }
                                if (player.playerError != null) { failed = ""; player.prepare() }
                                player.play()
                            }
                        }, modifier = Modifier.size(48.dp)
                            .border(1.dp, Color(0xFFE6B94E), RoundedCornerShape(50))) {
                            if (buffering) CircularProgressIndicator(color = Color(0xFFE6B94E),
                                modifier = Modifier.size(23.dp))
                            else SiteIcon(if (playing) "pause" else "play", size = 26.dp,
                                tint = Color.White)
                        }
                        if (live == null) AttaSeekTenButton(forward = true,
                            enabled = !stopPlayback) { seekByMs(10_000L) }
                        if (live != null) Box {
                            TextButton(onClick = { qualityMenu = true }, enabled = videoHeights.isNotEmpty()) {
                                Text(if (qualityCap == 0) "الجودة: تلقائي" else "حتى ${qualityCap}p", color = Color(0xFFF6D776), fontSize = 12.sp)
                            }
                            DropdownMenu(qualityMenu, onDismissRequest = { qualityMenu = false }) {
                                DropdownMenuItem(text = { Text(AttaLocale.tr("تلقائي حسب الاتصال")) }, onClick = { qualityCap = 0; qualityMenu = false })
                                videoHeights.forEach { height -> DropdownMenuItem(text = { Text(AttaLocale.tr("حتى ${height}p")) }, onClick = { qualityCap = height; qualityMenu = false }) }
                            }
                        } else if (!reelsOnly) IconButton(onClick = {
                            changeVideo(1)
                        }) { SiteIcon("skip-forward", size = 20.dp, tint = Color.White) }
                        if (!reelsOnly) IconButton(onClick = {
                            muted = !muted
                            player.volume = if (muted) 0f else 1f
                            controls = true
                        }) {
                            SiteIcon(if (muted) "volume-off" else "volume",
                                size = 20.dp, tint = Color.White,
                                contentDescription = if (muted) "تشغيل الصوت" else "كتم الصوت")
                        }
                        if (!reelsOnly) IconButton(onClick = { setFullscreen(!fullscreen) }) {
                            SiteIcon(if (fullscreen) "minimize" else "maximize",
                                size = 20.dp, tint = Color.White,
                                contentDescription = if (fullscreen) "الخروج من ملء الشاشة" else "ملء الشاشة")
                        }
                    }
                }
            }
            // نفس PremiumBottomNav الموجود في باقي أقسام التطبيق؛ داخل العمود
            // بعد مساحة الفيديو مباشرة، فلا يمكن أن يظهر أعلى نافذة الريلز.
        // شريط التنقل الحقيقي خارج مساحة الفيديو المقصوصة، وفي حدود منطقة
        // العرض الآمنة أعلى أزرار أندرويد. لا يُقص أسفل الريلز مهما كان حجم الشاشة.
        if (reelsMode && onReelsNavigate != null) {
            if (controls) PremiumBottomNav("ريلز", onReelsNavigate)
            else Box(Modifier.fillMaxWidth().height(24.dp)
                .clickable { controls = true }, contentAlignment = Alignment.Center) {
                Box(Modifier.width(38.dp).height(3.dp)
                    .background(Color.White, RoundedCornerShape(50)))
            }
        }
        } // نهاية عمود الفيديو وشريط التنقل، قبل طبقة التعليقات المنفصلة.
        if (sheet != null && loadInteractions != null && sendComment != null) key(id, sheet) {
            PostInteractionsSheet(id, sheet!!, loadInteractions, sendComment, updateStats,
                onOpenProfile = { username -> onDismiss(); onOpenProfile(username) }, onDismiss = { sheet = null })
        }
    }
}

/** معالجات التفاعل الحقيقية اختيارية؛ لا تختلق تفاعلات للمنشور داخل مشغّل الوسائط. */
internal typealias PostInteractionsLoader = suspend (postId: String, category: String, offset: Int) -> JSONObject
internal typealias PostReactionSender = suspend (postId: String, reaction: String, remove: Boolean) -> Unit
internal typealias PostCommentSender = suspend (postId: String, message: String) -> JSONObject

private fun postReactionCount(post: JSONObject): Int =
    post.optInt("reactionCount", post.optInt("likesCount", post.optJSONArray("reactions")?.length() ?: 0))

/** أعد استخدام محمّل الصور الموجود لدعم التكبير بالقرص من دون مشغّل مكرر. */
@Composable
private fun AttaZoomableImage(url: String, description: String, onTap: () -> Unit) {
    var zoom by remember(url) { mutableFloatStateOf(1f) }
    var shift by remember(url) { mutableStateOf(Offset.Zero) }
    ProfileMediaImage(url, description,
        Modifier.fillMaxSize()
            .pointerInput(url) {
                detectTransformGestures { _, pan, scale, _ ->
                    zoom = (zoom * scale).coerceIn(1f, 4f)
                    shift = if (zoom > 1f) shift + pan else Offset.Zero
                }
            }
            .graphicsLayer(scaleX = zoom, scaleY = zoom, translationX = shift.x, translationY = shift.y)
            .clickable(onClick = onTap),
        contentScale = ContentScale.Fit)
}

/** اعرض التعليقات والتفاعلات فقط عند توفر معالجات خادم عاملة. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PostInteractionsSheet(
    postId: String, tab: String,
    loadInteractions: PostInteractionsLoader,
    sendComment: PostCommentSender,
    onStats: (String, JSONObject) -> Unit,
    onOpenProfile: (String) -> Unit,
    onDismiss: () -> Unit
) {
    val scope = rememberCoroutineScope()
    var payload by remember(postId, tab) { mutableStateOf<JSONObject?>(null) }
    var failure by remember(postId, tab) { mutableStateOf<String?>(null) }
    var content by remember(postId) { mutableStateOf("") }
    var sending by remember { mutableStateOf(false) }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    LaunchedEffect(postId, tab) {
        try { payload = loadInteractions(postId, tab, 0) }
        catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { failure = "تعذّر تحميل البيانات" }
    }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheetState,
        containerColor = Color.White) {
        // قِس قائمة التمرير بعد حجز مساحة العنوان ومربع الكتابة؛
        // تقلّص لوحة المفاتيح القائمة بدلًا من دفع زر الإرسال خارج الشاشة.
        val bottomClearance = attaCommentBottomClearance()
        Column(Modifier.fillMaxWidth().fillMaxHeight(.85f).imePadding()
            .padding(horizontal = 16.dp, vertical = 12.dp).padding(bottom = bottomClearance)) {
            Text(if (tab == "comments") "التعليقات" else "التفاعلات", color = Color(0xFF050505), fontWeight = androidx.compose.ui.text.font.FontWeight.Bold)
            failure?.let { Text(it, color = Color(0xFFB3261E)) }
            val records = payload?.optJSONArray("items")
                ?: payload?.optJSONArray(if (tab == "comments") "comments" else "reactions")
                ?: payload?.optJSONArray("users")
            if (records == null && failure == null) CircularProgressIndicator(color = PremiumGold)
            if (records != null) LazyColumn(Modifier.weight(1f).fillMaxWidth()) {
                items(records.length()) { position ->
                    val item = records.optJSONObject(position)
                    if (item != null) {
                        val username = item.optString("username", item.optString("user"))
                        val displayName = item.optString("displayName", username)
                        val message = item.optString("text", item.optString("comment"))
                        Column(Modifier.fillMaxWidth()
                            .clickable { if (username.isNotBlank()) onOpenProfile(username) }
                            .padding(vertical = 9.dp)) {
                            Text(displayName, color = Color(0xFF050505), fontWeight = androidx.compose.ui.text.font.FontWeight.Bold)
                            if (message.isNotBlank()) Text(message, color = Color(0xFF050505))
                        }
                    }
                }
            } else Spacer(Modifier.weight(1f))
            if (tab == "comments") Row(Modifier.fillMaxWidth().padding(top = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(value = content, onValueChange = { content = it },
                    label = { Text(AttaLocale.tr("اكتب تعليقًا"), color = Color(0xFF65676B)) },
                    modifier = Modifier.weight(1f), maxLines = 4,
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedTextColor = Color(0xFF050505), unfocusedTextColor = Color(0xFF050505),
                        cursorColor = PremiumGold, focusedBorderColor = PremiumGold))
                TextButton(onClick = {
                    if (content.isNotBlank() && !sending) scope.launch {
                        sending = true
                        try {
                            val response = sendComment(postId, content.trim())
                            onStats(postId, response)
                            content = ""
                            payload = loadInteractions(postId, "comments", 0)
                        } catch (cancelled: CancellationException) { throw cancelled }
                        catch (_: Exception) { failure = "تعذّر إرسال التعليق" }
                        finally { sending = false }
                    }
                }, enabled = content.isNotBlank() && !sending,
                    modifier = Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp)) {
                    Text(AttaLocale.tr("إرسال"), color = PremiumGold)
                }
            }
        }
    }
}
