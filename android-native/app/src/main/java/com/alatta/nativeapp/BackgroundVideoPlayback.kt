package com.alatta.nativeapp

import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.PictureInPictureParams
import android.app.RemoteAction
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.os.Build
import android.os.IBinder
import android.util.Rational
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.lang.ref.WeakReference

/**
 * تشغيل الفيديو في الخلفية (بطلب عمر: كل الفيديوهات تستمر عند تصغير
 * التطبيق أو الخروج منه).
 *
 * - الفيديو المرفوع (Media3): لا إيقاف عند ON_STOP، وخدمة مقدمة
 *   mediaPlayback بإشعار تحكم (تشغيل/إيقاف/إغلاق) تُبقي العملية حية
 *   مع قفل الشاشة، وPiP تلقائي عند الخروج أثناء التشغيل + زر واضح.
 * - يوتيوب (WebView/IFrame رسمي): PiP + عدم إيقاف WebView عند
 *   ON_STOP قدر ما يسمح به يوتيوب؛ لا خدمة مقدمة له لأنه لا يملك
 *   تحكمًا موثوقًا من خارج الصفحة، وقفل الشاشة يوقفه عادةً (حدّ
 *   منصة/يوتيوب لا يمكن تجاوزه بلا كسر شروط التضمين).
 *
 * جلسة واحدة «حالية» هي الأعلى أولوية (العارض فوق المشغّل المصغّر)؛
 * إغلاق العارض أو تبديل الفيديو يوقف القديم كالمعتاد من مالكه.
 */
internal class BackgroundVideoSession(
    val priority: Int,
    val title: () -> String,
    val aspect: () -> Float,
    val isPlaying: () -> Boolean,
    val toggle: () -> Unit,
    val pause: () -> Unit,
    val play: () -> Unit,
    val stop: () -> Unit,
    /** خدمة مقدمة بإشعار تحكم: للمرفوع فقط، لا ليوتيوب. */
    val foregroundService: Boolean
)

internal object BackgroundVideo {
    const val ACTION_TOGGLE = "com.alatta.nativeapp.BG_VIDEO_TOGGLE"
    const val ACTION_STOP = "com.alatta.nativeapp.BG_VIDEO_STOP"

    private val sessions = mutableListOf<BackgroundVideoSession>()
    private var activityRef: WeakReference<Activity>? = null
    private var pausedForCall: BackgroundVideoSession? = null

    @Synchronized
    fun register(activity: Activity?, session: BackgroundVideoSession) {
        if (activity != null) activityRef = WeakReference(activity)
        sessions.remove(session)
        sessions.add(session)
    }

    @Synchronized
    fun unregister(session: BackgroundVideoSession) {
        sessions.remove(session)
        if (pausedForCall === session) pausedForCall = null
    }

    /** الأعلى أولوية، والأحدث تسجيلًا عند التساوي. */
    @Synchronized
    fun current(): BackgroundVideoSession? =
        sessions.withIndex().maxWithOrNull(
            compareBy<IndexedValue<BackgroundVideoSession>> { it.value.priority }
                .thenBy { it.index }
        )?.value

    fun isPlaying(): Boolean = runCatching { current()?.isPlaying() == true }.getOrDefault(false)

    /** أي تبديل صريح من المستخدم يلغي استئناف ما بعد المكالمة. */
    fun noteUserToggle() { pausedForCall = null }

    fun toggleCurrent() {
        noteUserToggle()
        runCatching { current()?.toggle() }
        refreshPipParams()
    }

    fun stopCurrent() {
        noteUserToggle()
        runCatching { current()?.stop() }
    }

    /** مكالمة واردة/جارية توقف الفيديو مؤقتًا ويُستأنف بعد انتهائها. */
    fun pauseForCall() {
        val session = current() ?: return
        if (runCatching { session.isPlaying() }.getOrDefault(false)) {
            pausedForCall = session
            runCatching { session.pause() }
        }
    }

    fun resumeAfterCall() {
        val session = pausedForCall ?: return
        pausedForCall = null
        if (current() === session) runCatching { session.play() }
    }

    fun pipSupported(activity: Activity): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            activity.packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)

    private fun params(activity: Activity, session: BackgroundVideoSession?): PictureInPictureParams {
        val playing = runCatching { session?.isPlaying() == true }.getOrDefault(false)
        val builder = PictureInPictureParams.Builder()
            .setAspectRatio(pipAspectRatio(runCatching { session?.aspect() }.getOrNull() ?: (16f / 9f)))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setAutoEnterEnabled(playing)
            builder.setSeamlessResizeEnabled(true)
        }
        // أزرار تحكم داخل نافذة PiP نفسها: تشغيل/إيقاف وإغلاق.
        fun action(code: Int, icon: Int, title: String, actionName: String): RemoteAction {
            val intent = PendingIntent.getBroadcast(
                activity, code,
                Intent(actionName).setPackage(activity.packageName),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            return RemoteAction(Icon.createWithResource(activity, icon), title, title, intent)
        }
        builder.setActions(listOf(
            action(48201, if (playing) R.drawable.atta_ic_pause else R.drawable.atta_ic_play,
                if (playing) "إيقاف" else "تشغيل", ACTION_TOGGLE),
            action(48202, R.drawable.atta_ic_x, "إغلاق", ACTION_STOP)
        ))
        return builder.build()
    }

    /** حدّث autoEnter/الأيقونات بعد تغيّر حالة التشغيل أو الفيديو. */
    fun refreshPipParams(activity: Activity? = activityRef?.get()) {
        if (activity == null || !pipSupported(activity)) return
        activityRef = WeakReference(activity)
        runCatching { activity.setPictureInPictureParams(params(activity, current())) }
    }

    /**
     * ادخل PiP الآن. [force] لزر المستخدم الواضح (حتى لو متوقف)،
     * وبدونه للدخول التلقائي عند الخروج أثناء التشغيل فقط.
     */
    fun enterPip(activity: Activity, force: Boolean = false): Boolean {
        if (!pipSupported(activity) || activity.isInPictureInPictureMode) return false
        val session = current() ?: return false
        if (!force && !isPlaying()) return false
        activityRef = WeakReference(activity)
        return runCatching { activity.enterPictureInPictureMode(params(activity, session)) }
            .getOrDefault(false)
    }
}

/** أبعاد PiP المسموحة من أندرويد بين 1:2.39 و2.39:1. */
internal fun pipAspectClamped(aspect: Float): Float {
    val safe = if (aspect.isFinite() && aspect > 0f) aspect else 16f / 9f
    return safe.coerceIn(1f / 2.39f, 2.39f)
}

internal fun pipAspectRatio(aspect: Float): Rational =
    Rational((pipAspectClamped(aspect) * 1000f).toInt().coerceAtLeast(1), 1000)

/** أزرار PiP (تشغيل/إيقاف/إغلاق) تصل هنا وتُوجَّه للجلسة الحالية. */
class BackgroundVideoReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            BackgroundVideo.ACTION_TOGGLE -> BackgroundVideo.toggleCurrent()
            BackgroundVideo.ACTION_STOP -> BackgroundVideo.stopCurrent()
        }
    }
}

/**
 * خدمة مقدمة mediaPlayback للفيديو المرفوع فقط: تُبقي التشغيل حيًا
 * في الخلفية وقفل الشاشة وتعرض إشعار تحكم. تبدأ دائمًا والتطبيق في
 * المقدمة (عند فتح العارض) التزامًا بقيود بدء FGS من الخلفية،
 * ولا تملك المشغّل نفسه؛ العارض يملكه ويوقفها عند إغلاقه.
 * إذن FOREGROUND_SERVICE_MEDIA_PLAYBACK موجود أصلًا في المانيفست،
 * ولا أذونات جديدة. رفض إشعارات المستخدم يخفي الإشعار ولا يقتلها.
 */
class BackgroundVideoService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        running = true
        when (intent?.action) {
            ACTION_TOGGLE -> BackgroundVideo.toggleCurrent()
            ACTION_STOP -> {
                BackgroundVideo.stopCurrent()
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
        }
        val session = BackgroundVideo.current()
        if (session == null || !session.foregroundService) {
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        val playing = runCatching { session.isPlaying() }.getOrDefault(false)
        val title = intent?.getStringExtra("title")?.takeIf { it.isNotBlank() }
            ?: runCatching { session.title() }.getOrNull()?.takeIf { it.isNotBlank() }
            ?: "فيديو AL-ATTA"
        try {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL, "تشغيل الفيديو في الخلفية",
                    NotificationManager.IMPORTANCE_LOW)
                    .apply { description = "التحكم في فيديو AL-ATTA أثناء تشغيله في الخلفية" }
            )
            val open = PendingIntent.getActivity(
                this, 48210,
                Intent(this, MainActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            fun serviceAction(code: Int, actionName: String) = PendingIntent.getService(
                this, code,
                Intent(this, BackgroundVideoService::class.java).setAction(actionName),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val notification = NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.atta_notification_icon)
                .setContentTitle(title)
                .setContentText(if (playing) "يُشغَّل في الخلفية • اضغط للعودة"
                    else "متوقف مؤقتًا • اضغط للعودة")
                .setContentIntent(open)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setCategory(NotificationCompat.CATEGORY_TRANSPORT)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .addAction(
                    if (playing) R.drawable.atta_ic_pause else R.drawable.atta_ic_play,
                    if (playing) "إيقاف" else "تشغيل",
                    serviceAction(48211, ACTION_TOGGLE)
                )
                .addAction(R.drawable.atta_ic_x, "إغلاق", serviceAction(48212, ACTION_STOP))
                .build()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION, notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
            } else {
                startForeground(NOTIFICATION, notification)
            }
        } catch (_: Exception) {
            // قيود النظام لا يجب أن تقتل الفيديو؛ PiP/الصوت يستمران بلا إشعار.
            stopSelf()
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        running = false
        stopForeground(STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }

    companion object {
        @Volatile private var running = false
        private const val ACTION_TOGGLE = "com.alatta.nativeapp.BG_VIDEO_SERVICE_TOGGLE"
        private const val ACTION_STOP = "com.alatta.nativeapp.BG_VIDEO_SERVICE_STOP"
        private const val CHANNEL = "alatta_background_video"
        private const val NOTIFICATION = 48210

        /** ابدأ/حدّث الإشعار؛ يُستدعى والتطبيق في المقدمة فقط. */
        fun startOrUpdate(context: Context, title: String) {
            runCatching {
                val intent = Intent(context, BackgroundVideoService::class.java)
                    .putExtra("title", title)
                // وهي تعمل أصلًا يكفي startService؛ بدء FGS من الخلفية
                // (مثلًا بعد تشغيل من الإشعار) مقيد في أندرويد 12+.
                if (running) context.startService(intent)
                else ContextCompat.startForegroundService(context, intent)
            }
        }

        fun stop(context: Context) {
            runCatching { context.stopService(Intent(context, BackgroundVideoService::class.java)) }
        }
    }
}
