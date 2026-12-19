package com.alatta.nativeapp

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioManager
import android.media.Ringtone
import android.media.RingtoneManager
import android.media.ToneGenerator
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.LifecycleOwner
import org.webrtc.RendererCommon
import org.webrtc.SurfaceViewRenderer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

internal class IncomingCallAlert(private val context: Context) {
    private val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private var ringtone: Ringtone? = null
    private var vibrator: Vibrator? = null
    private var started = false

    @Suppress("DEPRECATION")
    fun start() {
        if (started) return
        started = true
        val mode = audio.ringerMode
        if (mode == AudioManager.RINGER_MODE_NORMAL) {
            try {
                ringtone = RingtoneManager.getRingtone(context, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE))
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) ringtone?.isLooping = true
                ringtone?.play()
            } catch (_: Exception) {}
        }
        val vibrate = mode == AudioManager.RINGER_MODE_VIBRATE ||
            (mode == AudioManager.RINGER_MODE_NORMAL && audio.shouldVibrate(AudioManager.VIBRATE_TYPE_RINGER))
        if (vibrate) try {
            vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S)
                (context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager).defaultVibrator
            else context.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
            if (vibrator?.hasVibrator() == true)
                vibrator?.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 700, 1000, 700, 2400), 0))
        } catch (_: Exception) {}
    }
    fun stop() {
        started = false
        runCatching { ringtone?.stop() }
        runCatching { vibrator?.cancel() }
        ringtone = null
        vibrator = null
    }
}

/**
 * رنين واجهة موحّد: لا يستبدل دعوة موثّقة محفوظة ولا يمدد مهلتها
 * (invitedAt الحقيقي يأتي من MainActivity)، وعند مغادرة الواجهة أثناء
 * الرنين يعيد نشر إشعار المكالمة رنّانًا حتى لا يموت الرنين في الخلفية.
 */
@Composable
internal fun IncomingCallRingtone(call: PushCall) {
    val context = LocalContext.current
    val lifecycleOwner = context as? LifecycleOwner
    val callId = call.callId
    DisposableEffect(context, lifecycleOwner, callId) {
        // احتفظ بالأقدم/الموثّق: إعادة إنشاء الحوار لا تمدد مهلة الرنين
        // ولا تستبدل دعوة أكّدها الخادم بنسخة غير موثّقة.
        val existing = AttaPush.pendingIncoming(context)?.takeIf { it.callId == callId }
        val effective = when {
            existing == null -> call
            existing.verified && !call.verified ->
                existing.copy(displayName = call.displayName.ifBlank { existing.displayName })
            else -> call.copy(
                createdAt = listOf(existing.createdAt, call.createdAt)
                    .filter { it > 0L }.minOrNull() ?: call.createdAt,
                verified = existing.verified || call.verified)
        }
        AttaPush.foregroundRingCallId = callId
        AttaPush.rememberIncoming(context, effective)
        val alert = IncomingCallAlert(context.applicationContext)
        fun startVisibleAlert() {
            // انتقل من إشعار النظام في الخلفية قبل تشغيل الصوت المحلي.
            AttaPush.dismiss(context, callId, ended = false)
            alert.start()
        }
        fun stopAndRepostRinging() {
            alert.stop()
            if (AttaPush.foregroundRingCallId == callId) AttaPush.foregroundRingCallId = ""
            // ما زالت الدعوة حية وغير مقبولة؟ أعد نشرها رنّانة في الخلفية
            // بنفس مهلتها الأصلية حتى لا يموت الرنين بمغادرة الواجهة.
            if (AttaPush.activeCallId != callId &&
                AttaPush.pendingIncoming(context)?.callId == callId &&
                remainingIncomingCallMillis(effective.createdAt) > 0L) {
                AttaPush.postStandardIncoming(context, effective, CallAlertDecision.RING)
            }
        }
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_START -> startVisibleAlert()
                Lifecycle.Event.ON_STOP -> stopAndRepostRinging()
                Lifecycle.Event.ON_DESTROY -> alert.stop()
                else -> Unit
            }
        }
        lifecycleOwner?.lifecycle?.addObserver(observer)
        if (lifecycleOwner == null || lifecycleOwner.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) startVisibleAlert()
        onDispose {
            lifecycleOwner?.lifecycle?.removeObserver(observer)
            alert.stop()
            if (AttaPush.foregroundRingCallId == callId) AttaPush.foregroundRingCallId = ""
        }
    }
}

private class OutgoingRingback {
    private val handler = Handler(Looper.getMainLooper())
    private var tone: ToneGenerator? = null
    private var playing = false
    private val pulse = object : Runnable {
        override fun run() {
            if (!playing) return
            runCatching { tone?.startTone(ToneGenerator.TONE_PROP_BEEP, 180) }
            handler.postDelayed(this, 3100L)
        }
    }
    fun start() {
        if (playing) return
        runCatching {
            tone = ToneGenerator(AudioManager.STREAM_MUSIC, 78)
            playing = true
            handler.post(pulse)
        }
    }
    fun stop() {
        playing = false
        handler.removeCallbacks(pulse)
        runCatching { tone?.stopTone() }
        runCatching { tone?.release() }
        tone = null
    }
}

/** هوية المكالمة وتنسيق الإشارات نفسيهما المستخدمان في الموقع. */
internal data class NativeCallSession(
    val peer: String,
    val type: String,
    val callId: String,
    val incoming: Boolean,
    val displayName: String = "",
    val invitedAt: Long = 0L,
    // أكّد الخادم هذه الدعوة (AttaPush.verifyCall)؛ لا تُضبط من Intent.
    val verified: Boolean = false
)

// هوية التطبيق الحالية: أبيض/أزرق فيسبوك بدل الأسود/الذهبي القديم.
private val CallBlue = Color(0xFF1877F2)
private val CallBackground = Color(0xFFF0F2F5)
private val CallPanel = Color(0xFFFFFFFF)
private val CallText = Color(0xFF050505)
private val CallMuted = Color(0xFF65676B)

@Composable
internal fun NativeCallScreen(
    session: NativeCallSession,
    token: String,
    myUsername: String,
    minimized: Boolean = false,
    modifier: Modifier = Modifier.fillMaxSize(),
    onMinimize: () -> Unit = {},
    onRestore: () -> Unit = {},
    onClose: () -> Unit
) {
    val context = LocalContext.current
    val latestClose by rememberUpdatedState(onClose)
    val videoCall = session.type == "video"
    var callStatus by remember(session.callId) { mutableStateOf("جارٍ بدء المكالمة...") }
    var peerDisplayName by remember(session.peer) {
        mutableStateOf(session.displayName.trim().ifBlank { session.peer })
    }
    var peerAvatar by remember(session.peer) { mutableStateOf("") }
    LaunchedEffect(session.peer, token) {
        try {
            val result = withContext(Dispatchers.IO) {
                val addr = "https://tawasol-alatta.omaratta077-4fd.workers.dev/api/profile-public?username=${URLEncoder.encode(session.peer, "UTF-8")}"
                val conn = URL(addr).openConnection() as HttpURLConnection
                conn.setRequestProperty("Authorization", "Bearer $token")
                conn.setRequestProperty("X-App-Version", appVersionHeader())
                try {
                    conn.connectTimeout = 7000
                    conn.readTimeout = 7000
                    if (conn.responseCode in 200..299) JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
                    else JSONObject()
                } finally { conn.disconnect() }
            }
            val user = result.optJSONObject("user") ?: result
            val name = listOf("fullName", "displayName", "name")
                .map { user.optString(it).trim() }
                .firstOrNull { it.isNotBlank() && it != "null" }
            if (!name.isNullOrBlank()) peerDisplayName = name
            peerAvatar = user.optString("avatar")
        } catch (_: Exception) { /* Keep the friendly fallback, never reveal an internal username. */ }
    }
    var localReady by remember(session.callId) { mutableStateOf(false) }
    var remoteReady by remember(session.callId) { mutableStateOf(false) }
    var connectedAt by remember(session.callId) { mutableLongStateOf(0L) }
    var elapsed by remember(session.callId) { mutableIntStateOf(0) }
    var muted by remember(session.callId) { mutableStateOf(false) }
    var cameraOff by remember(session.callId) { mutableStateOf(false) }
    var speakerOn by remember(session.callId) { mutableStateOf(videoCall) }
    var bluetoothConnected by remember(session.callId) { mutableStateOf(false) }
    var hangingUp by remember(session.callId) { mutableStateOf(false) }
    // يخفي المتصل والمجيب تسميات الفيديو الوسطى فور اتصال الوسائط؛ ويؤكد وصول
    // إطار مستلم الاتصال أيضًا على الأجهزة التي تتأخر فيها إشعارات CONNECTED.
    val videoEstablished = connectedAt > 0L || remoteReady

    // يتولى هذه الجلسة مصنع PeerConnectionFactory أصلي واحد، والتقاط كاميرا أصلي،
    // وعروض SurfaceViewRenderer أصلية. أُزيلت صفحة مكالمة HTML القديمة
    // وطبقات Canvas/WebView الخاصة بها بدلًا من إنشاء نسخة مكررة.
    val engine = remember(session.callId, token) {
        NativeRtcCall(
            context.applicationContext, session, token, myUsername,
            report = { callStatus = it },
            localFrame = { localReady = true },
            remoteFrame = { remoteReady = true },
            connected = { if (connectedAt == 0L) connectedAt = System.currentTimeMillis() },
            audioRouteChanged = { speakerOn = it },
            bluetoothAvailabilityChanged = { bluetoothConnected = it },
            finished = { latestClose() }
        )
    }

    val bluetoothPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted -> if (granted) engine.refreshAudioRoute() }
    // إذن البلوتوث لا يُطلب فوق الرنين/الرد: يؤجل لما بعد الاتصال
    // (أو أول حاجة فعلية كضغط زر السماعة)، ثم يعاد تقييم توجيه الصوت.
    fun requestBluetoothIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_CONNECT) !=
            PackageManager.PERMISSION_GRANTED) {
            bluetoothPermissionLauncher.launch(Manifest.permission.BLUETOOTH_CONNECT)
        }
    }
    LaunchedEffect(connectedAt) {
        if (connectedAt > 0L) {
            kotlinx.coroutines.delay(1500L)
            requestBluetoothIfNeeded()
        }
    }

    val localRenderer = remember(engine) { SurfaceViewRenderer(context) }
    val remoteRenderer = remember(engine) { SurfaceViewRenderer(context) }
    // يملك SurfaceViewRenderer سطح EGL خاصًا به؛ هيّئه مرة واحدة خارج
    // مصنع عروض Compose حتى لا يؤدي التصغير إلى قطع اتصال الوسائط.
    DisposableEffect(engine) {
        remoteRenderer.init(engine.eglContext(), null)
        remoteRenderer.setScalingType(RendererCommon.ScalingType.SCALE_ASPECT_FILL)
        remoteRenderer.setEnableHardwareScaler(true)
        localRenderer.init(engine.eglContext(), null)
        localRenderer.setMirror(true)
        localRenderer.setScalingType(RendererCommon.ScalingType.SCALE_ASPECT_FILL)
        localRenderer.setZOrderMediaOverlay(true)
        localRenderer.setEnableHardwareScaler(true)
        engine.attachRenderers(localRenderer, remoteRenderer)
        engine.start()
        onDispose {
            engine.stop()
            runCatching { localRenderer.release() }
            runCatching { remoteRenderer.release() }
            engine.disposeEgl()
        }
    }
    LaunchedEffect(connectedAt) {
        while (connectedAt > 0L) {
            elapsed = ((System.currentTimeMillis() - connectedAt) / 1000L).toInt().coerceAtLeast(0)
            kotlinx.coroutines.delay(1000L)
        }
    }
    DisposableEffect(session.callId, callStatus, connectedAt, hangingUp) {
        val ring = if (!session.incoming && !hangingUp && connectedAt == 0L && callStatus == "يرن الآن...")
            OutgoingRingback().also { it.start() } else null
        onDispose { ring?.stop() }
    }
    fun endCall() {
        if (hangingUp) return
        hangingUp = true
        engine.hangup()
    }

    BackHandler(enabled = !minimized) { onMinimize() }
    Box(modifier.clip(if (minimized) CircleShape else RoundedCornerShape(0.dp))
        .background(Brush.verticalGradient(listOf(Color(0xFFE7F3FF), CallBackground, Color.White)))) {
        if (videoCall) {
            // العرض الكبير هو الإطارات البعيدة المفكوكة، وليس iframe أو WebView.
            AndroidView(factory = { remoteRenderer }, modifier = Modifier.fillMaxSize())
            Box(
                Modifier.align(Alignment.TopEnd)
                    .padding(top = if (minimized) 2.dp else 40.dp, end = 13.dp)
                    .size(width = if (minimized) 1.dp else 96.dp, height = if (minimized) 1.dp else 128.dp)
                    .clip(RoundedCornerShape(13.dp))
                    .background(CallPanel)
                    .border(2.dp, CallBlue.copy(alpha = .85f), RoundedCornerShape(13.dp))
            ) {
                AndroidView(factory = { localRenderer }, modifier = Modifier.fillMaxSize())
                if (cameraOff) {
                    // طبقة واضحة بدل السواد عند إيقاف الكاميرا محليًا.
                    Column(Modifier.fillMaxSize().background(CallPanel),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center) {
                        SiteIcon("camera-off", tint = CallBlue, size = 26.dp)
                        Spacer(Modifier.height(4.dp))
                        Text(AttaLocale.tr("الكاميرا متوقفة"), color = CallText,
                            fontSize = 11.sp, textAlign = TextAlign.Center)
                    }
                } else if (!localReady) {
                    Text(AttaLocale.tr("جارٍ تشغيل كاميرتك..."), modifier = Modifier.align(Alignment.Center)
                        .padding(5.dp), textAlign = TextAlign.Center,
                        color = CallBlue, fontSize = 10.sp)
                }
                Box(Modifier.align(Alignment.TopEnd).padding(2.dp).size(48.dp)
                    .clip(CircleShape).background(Color(0xE6FFFFFF))
                    .semantics {
                        contentDescription = "تبديل الكاميرا"
                        role = Role.Button
                    }
                    .clickable { engine.switchCamera { front -> localRenderer.post { localRenderer.setMirror(front) } } },
                    contentAlignment = Alignment.Center) {
                    SiteIcon("repeat", tint = CallBlue, size = 24.dp)
                }
                Text(AttaLocale.tr("أنت"), color = Color.White, fontSize = 11.sp,
                    modifier = Modifier.align(Alignment.BottomStart)
                        .background(Color(0xE6FFFFFF)).padding(horizontal = 8.dp, vertical = 2.dp))
            }
        }

        // كبسولة حالة صغيرة أعلى الشاشة: ظاهرة عند إعادة الاتصال/الضعف/
        // الفشل حتى أثناء الفيديو القائم، ومعها مدة المكالمة دائمًا.
        if (!minimized && (isCallAlertStatus(callStatus) ||
                (videoCall && videoEstablished && connectedAt > 0L))) {
            val capsuleText = when {
                isCallAlertStatus(callStatus) && connectedAt > 0L ->
                    "$callStatus • ${formatCallDuration(elapsed)}"
                isCallAlertStatus(callStatus) -> callStatus
                else -> formatCallDuration(elapsed)
            }
            Box(Modifier.align(Alignment.TopCenter)
                .padding(top = 52.dp, start = 12.dp, end = 12.dp)
                .widthIn(max = 260.dp)
                .clip(RoundedCornerShape(50))
                .background(Color(0xF2FFFFFF))
                .border(1.dp, CallBlue.copy(alpha = .55f), RoundedCornerShape(50))
                .semantics { contentDescription = "حالة المكالمة: $capsuleText" }
                .padding(horizontal = 14.dp, vertical = 6.dp),
                contentAlignment = Alignment.Center) {
                Text(capsuleText, color = CallText, fontSize = 13.sp,
                    textAlign = TextAlign.Center, maxLines = 2,
                    overflow = TextOverflow.Ellipsis)
            }
        }

        if (minimized) {
            Box(Modifier.fillMaxSize().background(CallPanel, CircleShape).border(2.dp, CallBlue, CircleShape)
                .semantics {
                    contentDescription = "العودة لمكالمة $peerDisplayName؛ اسحب لتحريكها"
                    role = Role.Button
                }
                .clickable { onRestore() }, contentAlignment = Alignment.Center) {
                if (peerAvatar.isNotBlank()) ProfileMediaImage(peerAvatar, peerDisplayName, Modifier.fillMaxSize().clip(CircleShape), profile = true)
                else Text(peerDisplayName.take(1), color = CallBlue, fontSize = 27.sp)
                Box(Modifier.align(Alignment.BottomCenter).size(22.dp).clip(CircleShape).background(CallBlue), contentAlignment = Alignment.Center) {
                    SiteIcon(if (videoCall) "video" else "phone", tint = Color.White, size = 13.dp)
                }
            }
        } else {
            // تتوسط هوية المكالمة الصوتية وحالتها الحية مساحة متوازنة واحدة.
            // ويبقي الفيديو الإطارات البعيدة المفكوكة خلف طبقة تحكم مدمجة.
            Column(Modifier.fillMaxSize()) {
                Row(Modifier.fillMaxWidth().height(46.dp).padding(horizontal = 12.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    TextButton(onClick = onMinimize,
                        modifier = Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                            .semantics { contentDescription = "تصغير المكالمة" }) {
                        SiteIcon("chevron-left", tint = CallBlue, size = 23.dp)
                    }
                }
                Column(
                    Modifier.fillMaxWidth().weight(1f).padding(horizontal = 18.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center
                ) {
                    if (!videoCall || !remoteReady) {
                        Box(Modifier.size(126.dp).offset(y = if (videoCall && !remoteReady) 12.dp else 0.dp)
                            .border(2.dp, CallBlue, CircleShape)
                            .background(Color(0xFFE7F3FF), CircleShape),
                            contentAlignment = Alignment.Center) {
                            if (peerAvatar.isNotBlank()) {
                                ProfileMediaImage(peerAvatar, peerDisplayName,
                                    Modifier.fillMaxSize().clip(CircleShape), profile = true)
                            } else {
                                SiteIcon("user", tint = CallBlue, size = 80.dp)
                            }
                        }
                        Spacer(Modifier.height(18.dp))
                    }
                    // أثناء مكالمة فيديو قائمة، اترك صورة الطرف الآخر بلا حجب.
                    // وتحتفظ مكالمات الصوت بواجهة الهوية الحالية.
                    if (!videoCall || !videoEstablished) {
                        Text(peerDisplayName, fontSize = 24.sp,
                            fontWeight = FontWeight.Bold, color = CallText,
                            textAlign = TextAlign.Center, maxLines = 1)
                        Spacer(Modifier.height(6.dp))
                        Text(if (videoCall) "مكالمة فيديو" else "مكالمة صوتية",
                            color = CallMuted, fontSize = 16.sp, textAlign = TextAlign.Center)
                        Spacer(Modifier.height(30.dp))
                    }
                    // موجة صوتية زخرفية غير تفاعلية؛ ولا تحل محل WebRTC.
                    if (!videoCall) {
                        Row(horizontalArrangement = Arrangement.spacedBy(5.dp),
                            verticalAlignment = Alignment.CenterVertically) {
                            listOf(6, 12, 18, 12, 25, 43, 22, 12, 7).forEach { height ->
                                Box(Modifier.width(4.dp).height(height.dp)
                                    .background(CallBlue, CircleShape))
                            }
                        }
                        Spacer(Modifier.height(30.dp))
                    }
                    if (!videoCall || !videoEstablished) {
                        Text(
                            if (isCallAlertStatus(callStatus)) callStatus
                            else if (connectedAt > 0L) formatCallDuration(elapsed)
                            else callStatus,
                            color = CallBlue,
                            fontSize = 17.sp, textAlign = TextAlign.Center, maxLines = 2
                        )
                    }
                }
                // ضعها في الثلث السفلي بدلًا من التداخل مع شريط تنقل Android.
                Row(Modifier.fillMaxWidth().height(92.dp)
                    .padding(horizontal = 12.dp),
                    horizontalArrangement = Arrangement.spacedBy(if (videoCall) 12.dp else 20.dp, Alignment.CenterHorizontally),
                    verticalAlignment = Alignment.CenterVertically) {
                    // صف RTL: يظهر العنصر الأول عند أقصى اليمين في المكالمات الصوتية والمرئية.
                    CallControl("phone", "إنهاء", danger = true,
                        description = "إنهاء المكالمة") { endCall() }
                    CallControl(if (muted) "mic-off" else "mic", "الميكروفون", active = muted,
                        description = if (muted) "إلغاء كتم الميكروفون" else "كتم الميكروفون",
                        state = if (muted) "الميكروفون مكتوم" else "الميكروفون يعمل") {
                        muted = engine.toggleMute()
                    }
                    if (videoCall) {
                        CallControl(if (cameraOff) "camera-off" else "video", "الكاميرا", active = cameraOff,
                            description = if (cameraOff) "تشغيل الكاميرا" else "إيقاف الكاميرا",
                            state = if (cameraOff) "الكاميرا متوقفة" else "الكاميرا تعمل") {
                            cameraOff = engine.toggleCamera()
                        }
                    }
                    CallControl("volume", "السماعة", active = speakerOn,
                        description = if (speakerOn) "إيقاف السماعة الخارجية" else "تشغيل السماعة الخارجية",
                        state = when {
                            bluetoothConnected -> "الصوت على البلوتوث"
                            speakerOn -> "السماعة الخارجية تعمل"
                            else -> "سماعة الأذن تعمل"
                        }) {
                        // أول حاجة فعلية لأجهزة البلوتوث: اطلب الإذن عندها فقط.
                        requestBluetoothIfNeeded()
                        speakerOn = engine.toggleSpeaker()
                    }
                }
                Spacer(Modifier.height(44.dp))
            }
        }
    }
}

@Composable
private fun CallControl(
    icon: String,
    label: String,
    active: Boolean = false,
    danger: Boolean = false,
    description: String = label,
    state: String = "",
    onClick: () -> Unit
) {
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(
            Modifier.size(if (danger) 64.dp else 59.dp).shadow(if (danger) 6.dp else 0.dp, CircleShape).clip(CircleShape)
                .background(if (danger) Color(0xFFE41E3F) else if (active) CallBlue else CallPanel)
                .border(BorderStroke(1.dp, if (danger || active) Color.Transparent else Color(0xFFD8DADF)), CircleShape)
                .semantics {
                    contentDescription = description
                    if (state.isNotBlank()) stateDescription = state
                    role = Role.Button
                }
                .clickable(onClick = onClick),
            contentAlignment = Alignment.Center
        ) {
            SiteIcon(icon, modifier = if (danger) Modifier.rotate(135f) else Modifier, tint = if (danger || active) Color.White else CallBlue, size = if (danger) 30.dp else 27.dp)
        }
        Text(label, color = CallText, fontSize = 10.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}
