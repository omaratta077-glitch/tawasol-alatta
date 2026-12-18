package com.alatta.nativeapp

import android.Manifest
import android.app.Application
import android.app.Activity
import android.os.Bundle
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

// معرّفات Firebase لأندرويد إعدادات عامة وليست بيانات اعتماد لحساب خدمة.
// تبقى بيانات اعتماد حساب الخدمة على الخادم سرًا في Cloudflare.
class AttaApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        registerActivityLifecycleCallbacks(object : Application.ActivityLifecycleCallbacks {
            private var started = 0
            override fun onActivityCreated(activity: Activity, state: Bundle?) {}
            override fun onActivityStarted(activity: Activity) { started++; AttaPush.appVisible = started > 0 }
            override fun onActivityResumed(activity: Activity) {}
            override fun onActivityPaused(activity: Activity) {}
            override fun onActivityStopped(activity: Activity) {
                started = (started - 1).coerceAtLeast(0)
                AttaPush.appVisible = started > 0
            }
            override fun onActivitySaveInstanceState(activity: Activity, state: Bundle) {}
            override fun onActivityDestroyed(activity: Activity) {}
        })
        AttaPush.createChannel(this)
        if (AttaPrivacy.accepted(this)) AttaPush.initialize(this)
    }
}

internal data class PushCall(
    val from: String, val to: String, val callId: String, val type: String,
    val createdAt: Long, val action: String, val displayName: String = "",
    // True only after the server confirmed this call (see AttaPush.verifyCall).
    // Never set from Intent extras: MainActivity is exported, so any app can
    // forge those. Persisted with the pending call so the lock-screen and
    // overlay paths can tell a confirmed call from a mere wake-up hint.
    val verified: Boolean = false
) {
    companion object {
        fun fromIntent(intent: Intent): PushCall? {
            val from = intent.getStringExtra("atta_call_from")?.trim()?.lowercase().orEmpty()
            val to = intent.getStringExtra("atta_call_to")?.trim()?.lowercase().orEmpty()
            val callId = intent.getStringExtra("atta_call_id")?.trim().orEmpty()
            if (from.isBlank() || to.isBlank() || callId.length !in 8..128) return null
            return PushCall(from, to, callId,
                if (intent.getStringExtra("atta_call_type") == "video") "video" else "audio",
                intent.getLongExtra("atta_call_created", 0L),
                intent.getStringExtra("atta_call_action") ?: AttaPush.ACTION_VIEW,
                // لا يُعتمد اسم العرض من Intent أبدًا: MainActivity مُصدَّرة وأي تطبيق
                // يستطيع تزوير الإضافات. الاسم الموثوق يأتي فقط من pending المخزّنة
                // على الجهاز أو من fromName في Push الخادم (انظر verifyCall/receive).
                "")
        }
    }
}

internal object AttaPush {
    @Volatile var appVisible = false
    // يصدر مربع الاتصال الوارد الظاهر رنينه بنفسه؛ أوقف هذا الإشعار وحده،
    // ولا توقف كل الإشعارات لمجرد أن Activity في حالة STARTED.
    @Volatile var foregroundRingCallId = ""
    // يجب ألا يؤدي تكرار متأخر لدعوة FCM قُبلت بالفعل إلى رنين جديد.
    @Volatile var activeCallId = ""

    /**
     * آخر callId انتهت مكالمته (إلغاء/رفض/انتهاء/مشغول) على هذا الجهاز.
     * عقد للواجهة: تراقبه MainActivity لاحقًا لإغلاق حوار المكالمة الواردة فور
     * وصول Push الإلغاء بدل انتظار انتهاء المهلة. يجب مقارنة القيمة بمعرّف
     * المكالمة المعروضة قبل الإغلاق، لأن رفض مكالمة واردة بسبب busy يسجّل
     * معرّفها هي هنا ولا يمسّ المكالمة القائمة. لا يُضبط عند dismiss(ended=false)
     * (تسليم الواجهة الأمامية). بعد معالجته يمكن تصفيره بـ[acknowledgeEndedCall].
     */
    private val _endedCallId = MutableStateFlow("")
    val endedCallId: StateFlow<String> = _endedCallId.asStateFlow()

    fun acknowledgeEndedCall(callId: String) {
        if (_endedCallId.value == callId) _endedCallId.value = ""
    }

    /**
     * تلميح مكالمة واردة والتطبيق مفتوح: الحوار داخل التطبيق هو الواجهة
     * الوحيدة، فلا يُنشر إشعار نظام heads-up فوقه (ازدواج رآه عمر عند فتح
     * الشاشة). تراقبه MainActivity وتسلّمه لمسار التحقق/الحوار المعتاد.
     */
    private val _incomingHint = MutableStateFlow<PushCall?>(null)
    val incomingHint: StateFlow<PushCall?> = _incomingHint.asStateFlow()
    fun clearIncomingHint(callId: String) {
        if (_incomingHint.value?.callId == callId) _incomingHint.value = null
    }

    // يحمي قراءة/تعديل مجموعات المعرّفات وpending من خيوط Push والواجهة معًا.
    private val callStateLock = Any()
    const val ACTION_OPEN_CALL = "com.alatta.nativeapp.OPEN_CALL"
    const val ACTION_REJECT = "com.alatta.nativeapp.REJECT_CALL"
    const val ACTION_ACCEPT = "accept"
    const val ACTION_VIEW = "view"
    private const val BASE = "https://tawasol-alatta.omaratta077-4fd.workers.dev"
    internal const val CHANNEL = "alatta_incoming_call_v3"
    internal const val QUIET_CHANNEL = "alatta_incoming_call_quiet_v1"
    private const val CHAT_CHANNEL = "alatta_messages_v1"
    private const val SOCIAL_CHANNEL = "alatta_social_v1"
    const val ACTION_OPEN_NOTIFICATION = "com.alatta.nativeapp.OPEN_NOTIFICATION"
    private val io = Executors.newSingleThreadExecutor()

    fun configured() = BuildConfig.PUSH_APP_ID.isNotBlank() &&
        BuildConfig.PUSH_SENDER_ID.isNotBlank() && BuildConfig.PUSH_PROJECT_ID.isNotBlank() &&
        BuildConfig.PUSH_API_KEY.isNotBlank()

    fun googleAvailable(context: Context): Boolean = runCatching {
        com.google.android.gms.common.GoogleApiAvailability.getInstance()
            .isGooglePlayServicesAvailable(context) == com.google.android.gms.common.ConnectionResult.SUCCESS
    }.getOrDefault(false)

    fun huaweiAvailable(context: Context): Boolean = runCatching {
        com.huawei.hms.api.HuaweiApiAvailability.getInstance().isHuaweiMobileServicesAvailable(context) == 0
    }.getOrDefault(false)
    fun provider(context: Context) = choosePushProvider(BuildConfig.IS_APPGALLERY && BuildConfig.HMS_CONFIGURED, googleAvailable(context), huaweiAvailable(context))
    fun ready(context: Context) = when (provider(context)) { "fcm" -> configured(); "hms" -> BuildConfig.HMS_CONFIGURED; else -> false }
    fun canNotify(context: Context) = AttaPrivacy.accepted(context) && AttaPrivacy.notifications(context) &&
        (Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)

    fun initialize(context: Context) {
        if (!canNotify(context) || provider(context) != "fcm" || !configured()) return
        try {
            val options = FirebaseOptions.Builder().setApplicationId(BuildConfig.PUSH_APP_ID)
                .setGcmSenderId(BuildConfig.PUSH_SENDER_ID).setProjectId(BuildConfig.PUSH_PROJECT_ID)
                .setApiKey(BuildConfig.PUSH_API_KEY).build()
            if (FirebaseApp.getApps(context).isEmpty()) FirebaseApp.initializeApp(context, options)
            FirebaseMessaging.getInstance().apply {
                // تفويض الإشعار للنظام: في الخلفية يعرض Android إشعار
                // المكالمة ويرنّ حتى لو قُتلت عملية التطبيق، وفي الواجهة
                // تصل البيانات لخدمتنا فتعرض البطاقة نفسها بلا تكرار.
                setNotificationDelegationEnabled(true)
                isAutoInitEnabled = true
            }
        } catch (error: Exception) { android.util.Log.w("AttaPush", "Push initialization unavailable", error) }
    }

    fun createChannel(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val attrs = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
        val channel = NotificationChannel(CHANNEL, "مكالمات AL-ATTA الواردة", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "تنبيهات صوتية وفيديو عند وصول المكالمة"
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 400, 200, 400, 200, 400)
            setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE), attrs)
            lockscreenVisibility = android.app.Notification.VISIBILITY_PUBLIC
        }
        manager.createNotificationChannel(channel)
        // قناة حاملة صامتة لخدمة تراكب المكالمة: لا heads-up ولا صوت ولا
        // اهتزاز ولا ظهور على شاشة القفل؛ البطاقة الكاملة هي الواجهة الوحيدة.
        manager.createNotificationChannel(NotificationChannel(
            QUIET_CHANNEL, "مكالمة واردة جارية", NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "إشعار خدمة صامت أثناء عرض بطاقة المكالمة الواردة"
            setSound(null, null); enableVibration(false)
            lockscreenVisibility = android.app.Notification.VISIBILITY_SECRET
        })
        // تتيح القنوات المخصصة للمستخدم اختيار نغمات منفصلة للرسائل والتنبيهات الاجتماعية.
        manager.createNotificationChannel(NotificationChannel(
            CHAT_CHANNEL, "رسائل AL-ATTA", NotificationManager.IMPORTANCE_HIGH
        ).apply { description = "رسائل جديدة في المحادثات"; enableVibration(true) })
        manager.createNotificationChannel(NotificationChannel(
            SOCIAL_CHANNEL, "تفاعلات وطلبات الصداقة", NotificationManager.IMPORTANCE_DEFAULT
        ).apply { description = "طلبات الصداقة والإعجابات والتعليقات" })
    }

    private fun prefs(context: Context) = context.getSharedPreferences("alatta_native", 0)
    private fun validSession(context: Context, call: PushCall): Boolean =
        accountMatches(context, call.to) && SessionStore.read(context).isNotBlank() &&
            callAgeValid(call.createdAt, System.currentTimeMillis())

    private fun accountMatches(context: Context, to: String): Boolean =
        to.isNotBlank() && prefs(context).getString("username", "")?.lowercase() == to.lowercase()

    /**
     * مجموعات محدودة (آخر 20 مع الوقت) للمعرّفات المنتهية/المنبّهة بدل قيمة
     * مفردة، فلا يرنّ تكرار متأخر لأي مكالمة منتهية حديثًا. تُرحَّل القيمة
     * المفردة القديمة عند أول قراءة، ويستمر كتابة المفتاح القديم بأحدث معرّف
     * توافقًا مع أي قارئ سابق.
     */
    private fun callIdSet(context: Context, key: String, legacyKey: String): Map<String, Long> {
        val values = prefs(context)
        val now = System.currentTimeMillis()
        var ids = decodeCallIds(values.getString(key, ""))
        val legacy = values.getString(legacyKey, "").orEmpty()
        if (legacy.isNotBlank() && legacy !in ids) ids = ids + (legacy to now)
        val pruned = pruneCallIds(ids, now)
        if (pruned != ids || values.getString(key, "").isNullOrBlank() && pruned.isNotEmpty()) {
            values.edit().putString(key, encodeCallIds(pruned)).apply()
        }
        return pruned
    }

    private fun recordCallId(context: Context, key: String, legacyKey: String, callId: String) {
        if (callId.isBlank()) return
        synchronized(callStateLock) {
            val ids = rememberCallId(callIdSet(context, key, legacyKey), callId, System.currentTimeMillis())
            prefs(context).edit().putString(key, encodeCallIds(ids))
                .putString(legacyKey, callId).apply()
        }
    }

    private fun endedCallIds(context: Context): Set<String> =
        callIdSet(context, "ended_call_alert_ids", "ended_call_alert_id").keys

    private fun alertedCallIds(context: Context): Set<String> =
        callIdSet(context, "alerted_call_ids", "last_call_alert_id").keys

    internal fun isCallEnded(context: Context, callId: String): Boolean =
        callId.isNotBlank() && callId in endedCallIds(context)

    /** pending المخزّنة كما هي بلا فحص عمر/انتهاء؛ للرفض المتأخر واسم العرض الموثوق. */
    internal fun rawPendingIncoming(context: Context): PushCall? = runCatching {
        val data = JSONObject(prefs(context).getString("pending_incoming_call", "").orEmpty())
        PushCall(data.getString("from"), data.getString("to"), data.getString("id"), data.getString("type"),
            data.getLong("created"), ACTION_VIEW, data.optString("name"),
            data.optBoolean("verified", false))
    }.getOrNull()

    /** هل يسمح النظام فعليًا بنشر إشعار الآن (إذن + تفعيل)؟ */
    internal fun notificationsAllowed(context: Context): Boolean =
        AttaPrivacy.notifications(context) &&
        (Build.VERSION.SDK_INT < 33 ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED) &&
            NotificationManagerCompat.from(context).areNotificationsEnabled()

    // يُرسل رمز تسجيل الدخول إلى واجهة التطبيق المصادق عليها فقط، ولا يُرسل إلى FCM.
    private fun post(context: Context, path: String, body: JSONObject) {
        val url = URL(BASE + path)
        val connection = url.openConnection() as HttpURLConnection
        try {
            connection.requestMethod = "POST"
            connection.connectTimeout = 7000
            connection.readTimeout = 7000
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", "application/json")
            connection.setRequestProperty("X-App-Version", appVersionHeader())
            body.optString("token").takeIf { it.isNotBlank() }?.let {
                connection.setRequestProperty("Authorization", "Bearer $it")
            }
            connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val code = connection.responseCode
            if (code !in 200..299) throw IllegalStateException("API response $code ($path)")
        } finally { connection.disconnect() }
    }

    fun register(context: Context, session: String, user: String) {
        if (!canNotify(context) || session.isBlank() || user.isBlank()) return
        val provider = provider(context)
        if (provider == "hms") { AttaHuaweiPush.register(context, session, user); return }
        if (provider != "fcm") return
        if (!configured()) return
        initialize(context)
        try {
            FirebaseMessaging.getInstance().token.addOnSuccessListener { deviceToken ->
                registerDevice(context, session, user, deviceToken, "fcm")
            }.addOnFailureListener { android.util.Log.w("AttaPush", "FCM token unavailable", it) }
        } catch (error: Exception) { android.util.Log.w("AttaPush", "FCM unavailable", error) }
    }

    fun registerDevice(context: Context, session: String, user: String, deviceToken: String, provider: String) {
        if (!canNotify(context) || session.isBlank() || SessionStore.read(context) != session || AttaPush.provider(context) != provider) return
        val oldDevice = prefs(context).getString("push_device_token", "").orEmpty()
        val oldProvider = prefs(context).getString("push_provider", "fcm").orEmpty()
        prefs(context).edit().putString("push_device_token", deviceToken).putString("push_provider", provider).apply()
                io.execute {
                    runCatching {
                        if (!canNotify(context) || SessionStore.read(context) != session) return@execute
                        if (oldDevice.isNotBlank() && (oldDevice != deviceToken || oldProvider != provider)) {
                            post(context, "/api/push/unregister", JSONObject().put("token", session)
                                .put("deviceToken", oldDevice).put("provider", oldProvider))
                        }
                        post(context, "/api/push/register", JSONObject()
                            .put("token", session).put("deviceToken", deviceToken).put("provider", provider)
                                .put("callWindow", CallWindow.enabled(context)))
                        prefs(context).edit().putLong("push_registered_at", System.currentTimeMillis())
                            .putString("push_registered_user", user.lowercase()).apply()
                    }.onFailure { android.util.Log.w("AttaPush", "Registration failed", it) }
                }
    }

    fun unregister(context: Context, session: String) {
        val device = prefs(context).getString("push_device_token", "").orEmpty()
        val provider = prefs(context).getString("push_provider", "fcm").orEmpty()
        runCatching { if (googleAvailable(context) && FirebaseApp.getApps(context).isNotEmpty()) {
            FirebaseMessaging.getInstance().isAutoInitEnabled = false
            FirebaseMessaging.getInstance().deleteToken()
        } }
        if (provider == "hms") AttaHuaweiPush.stop(context)
        pendingIncoming(context)?.let { dismiss(context, it.callId) }
        (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancelAll()
        prefs(context).edit().remove("push_device_token").remove("push_registered_at").remove("push_registered_user").remove("pending_incoming_call")
            .remove("ended_call_alert_ids").remove("ended_call_alert_id").remove("alerted_call_ids").remove("last_call_alert_id").apply()
        if (session.isBlank() || device.isBlank()) return
        io.execute {
            runCatching { post(context, "/api/push/unregister", JSONObject()
                .put("token", session).put("deviceToken", device).put("provider", provider)) }
        }
    }

    fun cancelMessage(context: Context, id: String) {
        if (id.isNotBlank()) (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(id.hashCode())
    }

    internal data class CallVerification(val status: String, val call: PushCall? = null)

    /**
     * Ask the server, with this device's session, whether a real call-request
     * from [call.from] to this account is still ringing. Synchronous: callers
     * must be off the main thread (push services, or Dispatchers.IO).
     * status: "verified" (server record matches), "rejected" (server says no
     * such live call: forged or already ended), "unavailable" (network error
     * or a server too old to know /api/call-verify).
     */
    fun verifyCall(context: Context, call: PushCall): CallVerification =
        verifyCall(context, call, trustedDisplayName = "")

    /**
     * [trustedDisplayName] هو fromName القادم في Push الخادم فقط (مسار receive).
     * اسم العرض في [call] نفسه لا يُعتمد أبدًا لأنه قد يأتي من Intent مُزوَّرة؛
     * الاسم المعتمد: pending المخزّنة لنفس المكالمة، ثم [trustedDisplayName].
     */
    fun verifyCall(context: Context, call: PushCall, trustedDisplayName: String): CallVerification {
        val session = SessionStore.read(context)
        if (session.isBlank() || !validSession(context, call))
            return CallVerification("rejected")
        return try {
            val body = JSONObject().put("token", session)
                .put("callId", call.callId).put("from", call.from)
            val connection = URL(BASE + "/api/call-verify").openConnection() as HttpURLConnection
            try {
                connection.requestMethod = "POST"
                connection.connectTimeout = 2500
                connection.readTimeout = 2500
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                connection.setRequestProperty("Authorization", "Bearer $session")
                connection.setRequestProperty("X-App-Version", appVersionHeader())
                connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
                val code = connection.responseCode
                val text = (if (code in 200..299) connection.inputStream else connection.errorStream)
                    ?.bufferedReader()?.use { it.readText() }.orEmpty()
                val result = runCatching { JSONObject(text) }.getOrNull()
                when {
                    code in 200..299 && result?.optBoolean("verified") == true -> {
                        val server = result.optJSONObject("call")
                        // التأكيد يجب أن يخص هذه الدعوة بعينها: أي اختلاف في
                        // from/to (أو callId إن أرسله الخادم) عن التلميح = رفض.
                        if (server == null || server.optString("state") != "ringing" ||
                            !serverCallMatchesHint(server.optString("from"), server.optString("to"),
                                call.from, call.to) ||
                            (server.has("callId") && server.optString("callId") != call.callId))
                            CallVerification("rejected")
                        else {
                            val stored = rawPendingIncoming(context)
                                ?.takeIf { it.callId == call.callId }
                            val serverCreated = server.optLong("createdAt", call.createdAt)
                            CallVerification(
                                "verified",
                                call.copy(
                                    from = server.optString("from").trim().lowercase(),
                                    to = server.optString("to").trim().lowercase(),
                                    type = if (server.optString("callType") == "video") "video" else "audio",
                                    createdAt = if (callAgeValid(serverCreated, System.currentTimeMillis()))
                                        serverCreated else call.createdAt,
                                    displayName = stored?.displayName?.ifBlank { trustedDisplayName }
                                        ?: trustedDisplayName,
                                    verified = true
                                )
                            )
                        }
                    }
                    // Explicit verified:false = forged or ended. A bare 404
                    // without the field is an old server that predates the
                    // endpoint, which is "unavailable", not a rejection.
                    result?.has("verified") == true -> CallVerification("rejected")
                    else -> CallVerification("unavailable")
                }
            } finally { connection.disconnect() }
        } catch (_: Exception) {
            CallVerification("unavailable")
        }
    }

    fun receive(context: Context, d: Map<String, String>) {
        val type = d["type"] ?: return
        if (type == "chat-deleted") {
            if (!canNotify(context)) return
            val local = prefs(context)
            if (d["to"].orEmpty().equals(local.getString("username", ""), ignoreCase = true) && SessionStore.read(context).isNotBlank())
                cancelMessage(context, d["messageId"].orEmpty())
            return
        }
        if (type !in setOf("call-request", "hangup", "call-reject")) {
            if (canNotify(context)) notifyActivity(context, d)
            return
        }
        // مكالمات: لا بوابة canNotify هنا. rememberIncoming يحدث قبل فحوص إذن
        // الإشعارات/تفعيلها، فتظهر المكالمة عند فتح التطبيق خلال مهلتها حتى لو
        // الإشعار ممنوع؛ والبوابة تُطبق فقط عند نشر التنبيه فعليًا في incoming.
        val id = d["callId"] ?: return
        if (type == "hangup" || type == "call-reject") {
            // إلغاء لحساب آخر على نفس الجهاز لا يمسّ مكالمات هذا الحساب.
            val to = d["to"].orEmpty().trim().lowercase()
            if (to.isBlank() || accountMatches(context, to)) dismiss(context, id)
            return
        }
        val from = (d["sender"] ?: d["from"]).orEmpty().trim().lowercase()
        val to = d["to"].orEmpty().trim().lowercase()
        val created = d["createdAt"]?.toLongOrNull() ?: return
        if (from.isBlank() || to.isBlank() || id.length !in 8..128) return
        // تكرار متأخر لمكالمة منتهية، أو دعوة تملكها الواجهة/مكالمة نشطة أصلًا:
        // لا تحقق ولا رنين، حتى لا يُلغي رفض الخادم (state=answered) مكالمة قائمة.
        if (id == activeCallId || id == foregroundRingCallId || isCallEnded(context, id)) return
        try {
            val hint = PushCall(from, to, id, if (d["callType"] == "video") "video" else "audio", created, ACTION_VIEW, d["fromName"].orEmpty())
            // Push data is server-originated, but confirm anyway: an explicit
            // server rejection means the call already ended (or never existed)
            // and must not ring. If verification is unavailable we still ring
            // the notification from the trusted push, but the call stays
            // unverified, so accepting it re-verifies before opening the mic.
            // fromName هنا موثوق لأنه من Push الخادم، لا من Intent.
            val verification = verifyCall(context, hint, trustedDisplayName = d["fromName"].orEmpty())
            when (verification.status) {
                "verified" -> incoming(context, verification.call ?: hint.copy(verified = true))
                "rejected" -> dismiss(context, id)
                else -> incoming(context, hint)
            }
        } catch (failure: RuntimeException) { android.util.Log.e("AttaPush", "Call notification unavailable", failure) }
    }

    internal fun rememberIncoming(context: Context, call: PushCall) {
        if (!validSession(context, call) || isCallEnded(context, call.callId)) return
        synchronized(callStateLock) {
            // تكرار لنفس المكالمة لا يُنزّل verified ولا يمحو الاسم الموثوق المخزّن.
            val stored = rawPendingIncoming(context)?.takeIf { it.callId == call.callId }
            val merged = call.copy(
                displayName = call.displayName.ifBlank { stored?.displayName.orEmpty() },
                verified = call.verified || stored?.verified == true
            )
            val data = JSONObject().put("from", merged.from).put("to", merged.to).put("id", merged.callId)
                .put("type", merged.type).put("created", merged.createdAt).put("name", merged.displayName)
                .put("verified", merged.verified)
            prefs(context).edit().putString("pending_incoming_call", data.toString()).apply()
        }
    }
    fun pendingIncoming(context: Context): PushCall? {
        val call = rawPendingIncoming(context)
        if (call != null && validSession(context, call) && call.callId != activeCallId &&
            !isCallEnded(context, call.callId)) return call
        if (call != null) prefs(context).edit().remove("pending_incoming_call").apply()
        return null
    }
    fun markCallAlerted(context: Context, callId: String) {
        recordCallId(context, "alerted_call_ids", "last_call_alert_id", callId)
    }

    fun dismiss(context: Context, callId: String, ended: Boolean = true) {
        IncomingCallOverlayService.dismiss(callId)
        if (ended) {
            synchronized(callStateLock) {
                val pendingId = rawPendingIncoming(context)?.callId.orEmpty()
                if (pendingId == callId)
                    prefs(context).edit().remove("pending_incoming_call").apply()
            }
            recordCallId(context, "ended_call_alert_ids", "ended_call_alert_id", callId)
            // إبلاغ الواجهة فورًا (Push إلغاء/رفض/انتهاء) بدل انتظار المهلة.
            _endedCallId.value = callId
        }
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        // دعوة بيانات تُنشأ محليًا في الواجهة الأمامية.
        manager.cancel(callId.hashCode())
        // إشعار ودعوة بيانات ينشرهما نظام التشغيل في الخلفية.
        // يستخدم FCM قيمة notification.tag كمعرّف للإشعار داخل NotificationManager، وهو 0.
        manager.cancel("alatta-call-$callId", 0)
    }

    internal fun intentFor(context: Context, call: PushCall, action: String): Intent =
        Intent(context, MainActivity::class.java).apply {
            this.action = ACTION_OPEN_CALL
            data = Uri.parse("alatta://call/${Uri.encode(call.callId)}/$action")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            putExtra("atta_call_id", call.callId)
            putExtra("atta_call_from", call.from)
            putExtra("atta_call_to", call.to)
            putExtra("atta_call_type", call.type)
            putExtra("atta_call_created", call.createdAt)
            putExtra("atta_call_action", action)
            putExtra("atta_call_name", call.displayName)
        }

    // هذه الملخصات عامة عمدًا؛ لا تُرسل نصوص الرسائل الخاصة ضمن
    // بيانات الدفع ولا تظهر على شاشة القفل. يتحقق هذا الجهاز من المرسل
    // والوجهة اللذين أنشأهما الخادم بمقارنتهما بالحساب المسجل دخوله.
    fun notifyActivity(context: Context, data: Map<String, String>) {
        val type = data["type"].orEmpty()
        val account = prefs(context)
        val recipient = data["to"].orEmpty().lowercase()
        val sender = data["fromName"].orEmpty().trim().take(120).ifBlank { "أحد المستخدمين" }
        val eventId = data["eventId"].orEmpty()
        val allowed = setOf("chat", "friend-request", "friend-accepted", "like",
            "reaction", "comment", "comment-reply", "follow", "share", "new-post", "push-test")
        if (type !in allowed || eventId.length !in 8..128 || recipient.isBlank() ||
            recipient != account.getString("username", "")?.lowercase() ||
            SessionStore.read(context).isBlank()) return
        // تتوفر الواجهة الأمامية بالفعل على WebSocket وتدفق الإشعارات داخل التطبيق.
        if (appVisible && type != "push-test" && type != "new-post") return
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) return
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return
        createChannel(context)
        val title = when (type) {
            "push-test" -> "اختبار إشعارات AL-ATTA"
            "chat" -> "رسالة جديدة"
            "new-post" -> "منشور جديد"
            "friend-request" -> "طلب صداقة جديد"
            "friend-accepted" -> "تم قبول طلب الصداقة"
            "like" -> "إعجاب جديد"
            "reaction" -> "تفاعل جديد"
            "comment", "comment-reply" -> "تعليق جديد"
            "follow" -> "متابع جديد"
            else -> "مشاركة جديدة"
        }
        val message = if (type == "push-test") "وصل إشعار Firebase إلى جهازك بنجاح"
            else if (type == "new-post") "نشر $sender منشورًا جديدًا • AL-ATTA"
            else if (sender.isNotBlank()) "من $sender على AL-ATTA" else "لديك إشعار جديد في AL-ATTA"
        val tab = if (type == "chat") "الرسائل" else if (type == "friend-request" ||
            type == "friend-accepted") "الأصدقاء" else "الإشعارات"
        val intent = Intent(context, MainActivity::class.java).apply {
            action = ACTION_OPEN_NOTIFICATION
            this.data = Uri.parse("alatta://notification/${Uri.encode(eventId)}")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            putExtra("atta_notification_tab", tab)
            putExtra("atta_notification_event", eventId)
        }
        val pending = PendingIntent.getActivity(context, eventId.hashCode(), intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val notice = NotificationCompat.Builder(context,
                if (type == "chat") CHAT_CHANNEL else SOCIAL_CHANNEL)
            .setSmallIcon(R.drawable.atta_notification_icon)
            .setLargeIcon(attaBlueLogoBitmap())
            .setOnlyAlertOnce(true)
            .setContentTitle(title).setContentText(message)
            .setStyle(NotificationCompat.BigTextStyle().bigText(message))
            .setCategory(if (type == "chat") NotificationCompat.CATEGORY_MESSAGE else NotificationCompat.CATEGORY_SOCIAL)
            .setPriority(if (type == "chat") NotificationCompat.PRIORITY_HIGH else NotificationCompat.PRIORITY_DEFAULT)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setAutoCancel(true).setContentIntent(pending)
        // استخدم المعرّف الثابت للحدث لمنع عرضه مرتين بعد إعادة المحاولة.
        NotificationManagerCompat.from(context).notify(eventId.hashCode(), notice.build())
    }

    @Synchronized
    fun incoming(context: Context, call: PushCall): Boolean {
        if (!validSession(context, call)) return true
        if (isCallEnded(context, call.callId)) return true // تكرار متأخر لمكالمة منتهية: لا رنين.
        if (IncomingCallOverlayService.owns(call.callId)) return true
        if (activeCallId == call.callId) return true // Same accepted call, not another incoming call.
        // للمكالمات في الواجهة الأمامية مربع حوار أصلي ونغمة عبر
        // WebSocket/HTTP المصادق عليهما؛ لا ترنّ على الجهاز نفسه مرتين.
        if (foregroundRingCallId == call.callId) return true
        // مكالمة جديدة أثناء رنين/نشاط/تعليق مكالمة مختلفة: رفض تلقائي busy عبر
        // مسار الرفض نفسه، من دون إزعاج المكالمة القائمة أو الكتابة فوق pending.
        val pendingId = pendingIncoming(context)?.callId
        if (isBusyWithDifferentCall(call.callId, foregroundRingCallId, activeCallId, pendingId)) {
            // سجّل الانتهاء فورًا حتى لا يرنّ تكرار، ثم أرسل عبر مسار الرفض
            // الحالي نفسه (مع إعادة محاولته) خارج الخيط الحالي.
            dismiss(context, call.callId)
            io.execute {
                runCatching { reject(context, call, "busy") }
                    .onFailure { android.util.Log.w("AttaPush", "Busy reject failed", it) }
            }
            return true
        }
        // الحفظ قبل أي فحص إذن/تفعيل إشعارات: تظهر المكالمة عند فتح التطبيق
        // خلال مهلتها حتى لو الإشعار ممنوع، ولا call-ringing بلا تنبيه فعلي.
        rememberIncoming(context, call)
        // التطبيق مفتوح: الحوار الداخلي وحده، بلا إشعار نظام فوقه.
        if (appVisible) {
            _incomingHint.value = call
            markCallAlerted(context, call.callId)
            acknowledgeIncoming(context, call)
            return true
        }
        if (!notificationsAllowed(context)) return true
        createChannel(context)
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val present = manager.activeNotifications.any {
            (it.tag == "alatta-call-${call.callId}" && it.id == 0) || it.id == call.callId.hashCode()
        }
        val decision = callAlertDecision(call.callId, alertedCallIds(context), endedCallIds(context), present)
        if (decision == CallAlertDecision.IGNORE || decision == CallAlertDecision.KEEP) return true
        // واجهة واحدة فقط: مع إذن التراكب تعرض خدمة المقدمة بطاقة المكالمة
        // الكاملة (ونشاط شاشة القفل عند القفل) وترنّ بنفسها، وإشعارها حامل
        // صامت منخفض الأولوية لا يظهر heads-up. من غير الإذن يبقى إشعار
        // النظام وحده هو الواجهة (بأزرار الكرت فقط، بلا إجراءات مكررة).
        if (decision == CallAlertDecision.RING && CallWindow.enabled(context) && CallWindow.start(context, call)) {
            markCallAlerted(context, call.callId)
            return true
        }
        return postStandardIncoming(context, call, decision)
    }

    internal fun postStandardIncoming(context: Context, call: PushCall,
        decision: CallAlertDecision = CallAlertDecision.RING): Boolean {
        // لا نشر ولا call-ringing إذا سُحب الإذن/عُطّلت الإشعارات في هذه الأثناء؛
        // تبقى pending محفوظة لتظهر عند فتح التطبيق.
        if (!notificationsAllowed(context)) return false
        val code = call.callId.hashCode()
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val view = PendingIntent.getActivity(context, code, intentFor(context, call, ACTION_VIEW)
            .setClass(context, IncomingCallLockActivity::class.java), flags)
        val accept = PendingIntent.getActivity(context, code + 1, intentFor(context, call, ACTION_ACCEPT), flags)
        val rejectIntent = Intent(context, AttaCallRejectReceiver::class.java).apply {
            action = ACTION_REJECT
            data = Uri.parse("alatta://reject/${Uri.encode(call.callId)}")
            putExtra("atta_call_id", call.callId)
            putExtra("atta_call_from", call.from)
            putExtra("atta_call_to", call.to)
            putExtra("atta_call_created", call.createdAt)
        }
        val reject = PendingIntent.getBroadcast(context, code + 2, rejectIntent, flags)
        try {
            val notification = incomingCallNotification(context, call, view, accept, reject, decision == CallAlertDecision.SILENT)
            if (decision == CallAlertDecision.RING) notification.flags = notification.flags or android.app.Notification.FLAG_INSISTENT
            NotificationManagerCompat.from(context).notify("alatta-call-${call.callId}", 0, notification)
        } catch (failure: RuntimeException) {
            android.util.Log.e("AttaPush", "Incoming notification could not be displayed", failure)
            return false
        }
        markCallAlerted(context, call.callId)
        acknowledgeIncoming(context, call)
        return true
    }

    /**
     * call-ringing للمتصل. لا تُستدعى إلا بعد نشر تنبيه فعلي (إشعار مسموح نُشر
     * في postStandardIncoming/خدمة التراكب) أو حوار ظاهر يملكه مسار الواجهة.
     */
    internal fun acknowledgeIncoming(context: Context, call: PushCall) {
        val session = SessionStore.read(context)
        if (session.isBlank()) return
        io.execute {
            runCatching { post(context, "/api/call-signal", JSONObject()
                .put("token", session).put("to", call.from)
                .put("signal", JSONObject().put("type", "call-ringing").put("callId", call.callId))) }
        }
    }

    /** إرسال call-reject مع إعادة محاولة واحدة عند الفشل. متزامن: خارج الخيط الرئيسي. */
    private fun sendCallReject(context: Context, session: String, call: PushCall, reason: String) {
        val body = JSONObject()
            .put("token", session).put("to", call.from)
            .put("signal", JSONObject().put("type", "call-reject")
                .put("reason", reason).put("callId", call.callId))
        try {
            post(context, "/api/call-signal", body)
        } catch (failure: Exception) {
            Thread.sleep(400)
            post(context, "/api/call-signal", body)
        }
    }

    /**
     * رفض مكالمة واردة (من الإشعار أو busy). يُقبل حتى بعد تجاوز 45 ثانية بقليل
     * (حتى 90 ثانية) ما دامت تطابق pending المخزّنة والحساب والجلسة، لأن ضغطة
     * الرفض قد تتأخر عن مهلة الرنين. متزامن: خارج الخيط الرئيسي.
     */
    fun reject(context: Context, call: PushCall, reason: String = "rejected"): Boolean {
        val stored = rawPendingIncoming(context)?.takeIf { it.callId == call.callId }
        // pending المخزّنة هي المرجع للطرفين ووقت الإنشاء، لا إضافات Intent.
        val target = stored ?: call
        dismiss(context, call.callId)
        val session = SessionStore.read(context)
        val eligible = session.isNotBlank() && accountMatches(context, target.to) &&
            (validSession(context, target) ||
                (stored != null && stored.from == call.from && stored.to == call.to &&
                    callAgeValid(stored.createdAt, System.currentTimeMillis(), CALL_REJECT_MAX_AGE_MS)))
        if (!eligible) return false
        sendCallReject(context, session, target, reason)
        return true
    }

    /** إنهاء مكالمة جارية من إشعار الخدمة المقدمة. متزامن: خارج الخيط الرئيسي. */
    fun hangupActive(context: Context, peer: String, callId: String) {
        val session = SessionStore.read(context)
        if (session.isBlank() || peer.isBlank() || callId.isBlank()) return
        val body = JSONObject()
            .put("token", session).put("to", peer.lowercase())
            .put("signal", JSONObject().put("type", "hangup").put("callId", callId))
        try { post(context, "/api/call-signal", body) }
        catch (_: Exception) { Thread.sleep(400); post(context, "/api/call-signal", body) }
    }
}

class AttaCallRejectReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != AttaPush.ACTION_REJECT) return
        val from = intent.getStringExtra("atta_call_from").orEmpty()
        val to = intent.getStringExtra("atta_call_to").orEmpty()
        val id = intent.getStringExtra("atta_call_id").orEmpty()
        if (id.isBlank()) return
        // pending المخزّنة لنفس المكالمة هي المرجع؛ إضافات Intent مجرد تلميح،
        // ويُقبل الرفض المتأخر حتى 90 ثانية ما دام يطابقها (انظر AttaPush.reject).
        val stored = AttaPush.rawPendingIncoming(context)?.takeIf { it.callId == id }
        if (stored == null && (from.isBlank() || to.isBlank())) return
        val call = stored ?: PushCall(from, to, id, "audio",
            intent.getLongExtra("atta_call_created", 0L), "reject")
        val pending = goAsync()
        Thread {
            try { AttaPush.reject(context.applicationContext, call) }
            catch (error: Exception) { android.util.Log.w("AttaPush", "Reject failed", error) }
            finally { pending.finish() }
        }.start()
    }
}

/**
 * لا تحذف مفاتيح إشعار FCM: حذفها كان يجعل رسالة المكالمة بيانات فقط،
 * فإذا قتل النظام/Honor عملية التطبيق في الخلفية لا يستيقظ ولا يرنّ أبدًا.
 * بإبقائها يعرض النظام الإشعار ويرنّ في الخلفية/القفل، وفي الواجهة تصل
 * البيانات إلى onMessageReceived فتعرض البطاقة الموحدة بنفس الوسم بلا تكرار.
 */
internal fun brandedIncomingCallIntent(intent: Intent): Intent {
    // Keep system ringing for invitations. Cancellation packets must reach the callback.
    if (intent.action != "com.google.android.c2dm.intent.RECEIVE" ||
        intent.getStringExtra("type") !in setOf("hangup", "call-reject")) return intent
    val keys = intent.extras?.keySet()?.filter {
        it.startsWith("gcm.n.") || it.startsWith("gcm.notification.")
    }.orEmpty()
    if (keys.isEmpty()) return intent
    return Intent(intent).apply { keys.forEach { removeExtra(it) } }
}

open class AttaFirebaseMessagingService : FirebaseMessagingService() {
    override fun handleIntent(intent: Intent) {
        super.handleIntent(brandedIncomingCallIntent(intent))
    }

    override fun onNewToken(deviceToken: String) {
        super.onNewToken(deviceToken)
        if (!AttaPush.canNotify(this)) return
        val values = getSharedPreferences("alatta_native", 0)
        AttaPush.registerDevice(applicationContext, SessionStore.read(applicationContext),
            values.getString("username", "").orEmpty(), deviceToken, "fcm")
    }

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        AttaPush.receive(this, message.data)
    }
}
