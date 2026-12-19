package com.alatta.nativeapp

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.AudioAttributes
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * منسّق تشغيل فيديوهات الموجز/الملف الشخصي على طراز فيسبوك:
 * الفيديو الأكثر ظهورًا (60% فأكثر) يشتغل وحده صامتًا، ويقف عند
 * خروجه من الشاشة، ولا يعمل فيديوان معًا أبدًا. زر السماعة يبدّل
 * الصوت لكل فيديوهات الموجز، والموضع يُحفظ لكل رابط حتى يكمل
 * التوسيع/التصغير من نفس النقطة بدل البدء من الصفر.
 */
internal object FeedVideoCoordinator {
    private val fractions = mutableStateMapOf<String, Float>()
    var muted by mutableStateOf(true)
    /** عارض ملء الشاشة مفتوح: يقف التشغيل الداخلي حتى لا يتضاعف الصوت. */
    var viewerOpen by mutableStateOf(false)
    val positions = mutableMapOf<String, Long>()

    fun report(key: String, fraction: Float) {
        if (fraction <= 0.01f) fractions.remove(key) else fractions[key] = fraction
    }

    fun remove(key: String) {
        fractions.remove(key)
    }

    /** يُقرأ أثناء التركيب فيتتبع تغيّر النسب تلقائيًا. */
    fun isActive(key: String): Boolean {
        val best = fractions.entries.filter { it.value >= 0.6f }
            .maxByOrNull { it.value }?.key
        return best == key
    }
}

/** يبلّغ المنسّق بنسبة ظهور العنصر داخل نافذة الشاشة أثناء التمرير. */
@Composable
internal fun Modifier.feedVideoVisibility(key: String): Modifier {
    DisposableEffect(key) {
        onDispose { FeedVideoCoordinator.remove(key) }
    }
    return this.onGloballyPositioned { coords ->
        val rootHeight = coords.findRootCoordinates().size.height.toFloat()
        val height = coords.size.height.toFloat()
        if (rootHeight <= 0f || height <= 0f) return@onGloballyPositioned
        val top = coords.positionInWindow().y
        val visible = (minOf(top + height, rootHeight) - maxOf(top, 0f))
            .coerceIn(0f, height)
        FeedVideoCoordinator.report(key, visible / height)
    }
}

/** زر سماعة دائري: ضغطة تفتح الصوت وضغطة تكتم، في الموجز والعارض. */
@Composable
internal fun FeedMuteButton(modifier: Modifier = Modifier) {
    val muted = FeedVideoCoordinator.muted
    Box(
        modifier.size(38.dp).background(Color(0x99000000), CircleShape)
            .clickable { FeedVideoCoordinator.muted = !muted },
        contentAlignment = Alignment.Center
    ) {
        SiteIcon(
            if (muted) "volume-off" else "volume", size = 21.dp, tint = Color.White,
            contentDescription = if (muted) "تشغيل الصوت" else "كتم الصوت"
        )
    }
}

/**
 * مشغّل داخلي لفيديو مرفوع داخل بطاقة المنشور نفسه: عنصر واحد،
 * الصورة المصغرة تحته تختفي عند أول إطار، ولا صورة فوق الفيديو.
 * يشتغل فقط وهو [active] وغير موقوف يدويًا، ويحفظ موضعه عند
 * الإيقاف/الخروج حتى يستأنف التوسيع من نفس النقطة.
 */
@Composable
internal fun InlineFeedVideo(
    url: String,
    active: Boolean,
    userPaused: Boolean,
    onFirstFrame: () -> Unit,
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val shouldPlay = active && !userPaused && !FeedVideoCoordinator.viewerOpen
    var started by remember(url) { mutableStateOf(false) }
    LaunchedEffect(shouldPlay) { if (shouldPlay) started = true }
    if (!started) return
    val source by produceState<androidx.media3.datasource.DataSource.Factory?>(
        null, context, url
    ) {
        value = try {
            withContext(Dispatchers.IO) { VideoTransport.factory(context, false, emptyMap()) }
        } catch (_: Exception) {
            null
        }
    }
    val player = remember(context, source, url) {
        source?.let {
            ExoPlayer.Builder(context)
                .setMediaSourceFactory(DefaultMediaSourceFactory(it))
                .setLoadControl(VideoTransport.loadControl(false))
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(C.USAGE_MEDIA)
                        .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
                        .build(), true
                )
                .build().apply {
                    repeatMode = Player.REPEAT_MODE_ONE
                    volume = if (FeedVideoCoordinator.muted) 0f else 1f
                    setMediaItem(MediaItem.fromUri(url))
                    val saved = FeedVideoCoordinator.positions[url] ?: 0L
                    if (saved > 0L) seekTo(saved)
                    prepare()
                }
        }
    }
    val muted = FeedVideoCoordinator.muted
    LaunchedEffect(player, muted) {
        player?.volume = if (muted) 0f else 1f
    }
    LaunchedEffect(player, shouldPlay) {
        val current = player ?: return@LaunchedEffect
        if (shouldPlay) {
            // العودة من عارض ملء الشاشة: أكمل من موضعه لا من موضع البطاقة.
            val saved = FeedVideoCoordinator.positions[url] ?: 0L
            if (saved > 0L && kotlin.math.abs(saved - current.currentPosition) > 1000L)
                current.seekTo(saved)
            current.playWhenReady = true
            current.play()
        } else {
            FeedVideoCoordinator.positions[url] =
                current.currentPosition.coerceAtLeast(0L)
            current.pause()
        }
    }
    DisposableEffect(player, url) {
        val listener = object : Player.Listener {
            override fun onRenderedFirstFrame() {
                onFirstFrame()
            }
        }
        player?.addListener(listener)
        onDispose {
            player?.let {
                FeedVideoCoordinator.positions[url] =
                    it.currentPosition.coerceAtLeast(0L)
                it.removeListener(listener)
                it.release()
            }
        }
    }
    if (player != null) {
        AndroidView(
            factory = { ctx ->
                PlayerView(ctx).apply {
                    this.player = player
                    useController = false
                    resizeMode = AspectRatioFrameLayout.RESIZE_MODE_ZOOM
                }
            },
            update = { it.player = player },
            modifier = modifier.fillMaxSize()
        )
    }
}
