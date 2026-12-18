package com.alatta.nativeapp

import android.app.*
import android.content.*
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.*
import android.provider.Settings
import android.view.*
import android.widget.*
import androidx.core.content.ContextCompat

/** بطاقة اتصال فُعّلت صراحةً؛ ولا تستمر بعد الموعد النهائي للدعوة الأصلية. */
internal object CallWindow {
    fun enabled(context: Context) = Settings.canDrawOverlays(context)
    fun settings(context: Context) = Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
        android.net.Uri.parse("package:" + context.packageName))
    fun start(context: Context, call: PushCall): Boolean = runCatching {
        ContextCompat.startForegroundService(context, AttaPush.intentFor(context, call, AttaPush.ACTION_VIEW)
            .setClass(context, IncomingCallOverlayService::class.java))
        true
    }.getOrDefault(false)
}

/**
 * كرت الاتصال الموحّد الأسود/الذهبي (#050709/#E6B94E) للتراكب وشاشة القفل،
 * مطابق لحوار التطبيق وتخطيط الإشعار: حرف المتصل في دائرة بإطار ذهبي، اسم
 * كبير، نوع المكالمة بأيقونة، وزرا رد/رفض متساويان بارتفاع 56dp.
 */
internal fun callWindowCard(context: Context, call: PushCall, answer: () -> Unit, reject: () -> Unit): View {
    fun dp(n: Int) = (n * context.resources.displayMetrics.density).toInt()
    fun shape(color: Int, radius: Int, strokeColor: Int? = null, strokeDp: Int = 1) = GradientDrawable().apply {
        setColor(color)
        cornerRadius = dp(radius).toFloat()
        if (strokeColor != null) setStroke(dp(strokeDp), strokeColor)
    }
    val gold = 0xFFE6B94E.toInt()
    val name = call.displayName.ifBlank { "مستخدم" }
    return LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        layoutDirection = View.LAYOUT_DIRECTION_RTL
        gravity = Gravity.CENTER_HORIZONTAL
        setPadding(dp(18), dp(18), dp(18), dp(18))
        background = shape(0xFF050709.toInt(), 24, gold)
        elevation = dp(10).toFloat()
        if (call.displayName.isNotBlank()) {
            addView(ImageView(context).apply {
                setImageBitmap(attaBlueLogoBitmap())
                contentDescription = "AL-ATTA"
                scaleType = ImageView.ScaleType.FIT_CENTER
            }, LinearLayout.LayoutParams(dp(30), dp(30)).apply { bottomMargin = dp(4) })
        }
        // دائرة حرف المتصل بإطار ذهبي (أو الشعار عند غياب الاسم).
        addView(FrameLayout(context).apply {
            background = GradientDrawable().apply {
                this.shape = GradientDrawable.OVAL
                setColor(0xFF10151C.toInt())
                setStroke(dp(2), gold)
            }
            if (call.displayName.isNotBlank()) {
                addView(TextView(context).apply {
                    text = call.displayName.trim().take(1)
                    textSize = 32f; setTextColor(gold); gravity = Gravity.CENTER
                    setTypeface(typeface, Typeface.BOLD)
                    contentDescription = name
                }, FrameLayout.LayoutParams(-1, -1))
            } else {
                addView(ImageView(context).apply {
                    setImageBitmap(attaBlueLogoBitmap()); contentDescription = "AL-ATTA"
                    scaleType = ImageView.ScaleType.FIT_CENTER
                    val pad = dp(14); setPadding(pad, pad, pad, pad)
                }, FrameLayout.LayoutParams(-1, -1))
            }
        }, LinearLayout.LayoutParams(dp(80), dp(80)))
        addView(TextView(context).apply {
            text = name; textSize = 23f; setTextColor(Color.WHITE)
            gravity = Gravity.CENTER; setTypeface(typeface, Typeface.BOLD)
            maxLines = 2; ellipsize = android.text.TextUtils.TruncateAt.END
        }, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(10) })
        addView(LinearLayout(context).apply {
            gravity = Gravity.CENTER
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            addView(ImageView(context).apply {
                setImageResource(if (call.type == "video") R.drawable.atta_ic_video else R.drawable.atta_ic_phone)
                setColorFilter(gold); contentDescription = null
            }, LinearLayout.LayoutParams(dp(19), dp(19)))
            addView(TextView(context).apply {
                text = if (call.type == "video") "مكالمة فيديو واردة" else "مكالمة صوتية واردة"
                textSize = 14f; setTextColor(gold)
            }, LinearLayout.LayoutParams(-2, -2).apply { marginStart = dp(6) })
        }, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(4) })
        addView(LinearLayout(context).apply {
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            fun action(label: String, icon: Int, color: Int, click: () -> Unit) = LinearLayout(context).apply {
                gravity = Gravity.CENTER
                layoutDirection = View.LAYOUT_DIRECTION_RTL
                minimumHeight = dp(56)
                isClickable = true; isFocusable = true
                contentDescription = label
                background = shape(color, 16)
                setOnClickListener { click() }
                addView(ImageView(context).apply {
                    setImageResource(icon); setColorFilter(Color.WHITE); contentDescription = null
                }, LinearLayout.LayoutParams(dp(22), dp(22)))
                addView(TextView(context).apply {
                    text = label; textSize = 16f; setTextColor(Color.WHITE)
                    gravity = Gravity.CENTER; setTypeface(typeface, Typeface.BOLD)
                    isClickable = true; setOnClickListener { click() }
                }, LinearLayout.LayoutParams(-2, -2).apply { marginStart = dp(8) })
            }
            addView(action("رد", R.drawable.atta_ic_phone, 0xFF1E9E57.toInt(), answer),
                LinearLayout.LayoutParams(0, dp(56), 1f))
            addView(Space(context), LinearLayout.LayoutParams(dp(12), 1))
            addView(action("رفض", R.drawable.atta_ic_phone_off, 0xFFD32F2F.toInt(), reject),
                LinearLayout.LayoutParams(0, dp(56), 1f))
        }, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(16) })
    }
}

class IncomingCallOverlayService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private var card: View? = null
    @Volatile private var call: PushCall? = null
    private var lockScreenShown = false
    private var alert: IncomingCallAlert? = null
    private val refresh = object : Runnable {
        override fun run() {
            val invitation = call ?: return
            if (AttaPush.appVisible ||
                AttaPush.pendingIncoming(this@IncomingCallOverlayService)?.callId != invitation.callId ||
                !AttaPush.canNotify(this@IncomingCallOverlayService)) {
                removeCard(); stopForeground(STOP_FOREGROUND_REMOVE); stopSelf(); return
            }
            val locked = (getSystemService(KEYGUARD_SERVICE) as KeyguardManager).isKeyguardLocked
            if (locked) {
                removeCard()
                if (!lockScreenShown && CallWindow.enabled(this@IncomingCallOverlayService)) {
                    lockScreenShown = true
                    runCatching { startActivity(AttaPush.intentFor(this@IncomingCallOverlayService, invitation, AttaPush.ACTION_VIEW)
                        .setClass(this@IncomingCallOverlayService, IncomingCallLockActivity::class.java)) }
                }
            } else {
                lockScreenShown = false
                if (card == null) showOverlay(invitation)
            }
            handler.postDelayed(this, 500)
        }
    }
    private val expire = Runnable { call?.let { AttaPush.dismiss(this, it.callId) }; stopSelf() }
    companion object {
        @Volatile private var current: IncomingCallOverlayService? = null
        fun owns(id: String) = current?.call?.callId == id
        fun dismiss(id: String) { current?.let { service -> service.handler.post {
            if (service.call?.callId == id) { service.removeCard(); service.stopForeground(STOP_FOREGROUND_REMOVE); service.stopSelf() }
        } } }
    }
    override fun onBind(intent: Intent?) = null
    override fun onCreate() { super.onCreate(); current = this }
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val hint = intent?.let(PushCall::fromIntent)
        // pending المخزّنة هي المرجع للاسم والنوع؛ إضافات Intent مجرد تلميح.
        val invitation = hint?.let { AttaPush.pendingIncoming(this)?.takeIf { stored -> stored.callId == it.callId } }
        if (invitation == null || !AttaPush.canNotify(this)) {
            stopSelf(); return START_NOT_STICKY
        }
        // التطبيق المفتوح يملك نافذة الرد/الرفض. لا تُنشئ بطاقة عائمة ثانية.
        if (AttaPush.appVisible) { removeCard(); stopSelf(); return START_NOT_STICKY }
        if (call?.callId == invitation.callId) return START_NOT_STICKY
        removeCard(); call = invitation
        val code = invitation.callId.hashCode()
        val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val view = PendingIntent.getActivity(this, code, AttaPush.intentFor(this, invitation, AttaPush.ACTION_VIEW)
            .setClass(this, IncomingCallLockActivity::class.java), pendingFlags)
        val accept = PendingIntent.getActivity(this, code + 1, AttaPush.intentFor(this, invitation, AttaPush.ACTION_ACCEPT), pendingFlags)
        val reject = PendingIntent.getBroadcast(this, code + 2, AttaPush.intentFor(this, invitation, "reject")
            .setClass(this, AttaCallRejectReceiver::class.java).setAction(AttaPush.ACTION_REJECT), pendingFlags)
        // إشعار حامل صامت فقط: البطاقة الكاملة هي الواجهة الوحيدة، فلا
        // heads-up فوقها ولا أزرار مكررة؛ الرنين تشغّله الخدمة نفسها.
        AttaPush.createChannel(this)
        val notice = incomingCallNotification(this, invitation, view, accept, reject,
            silent = true, quiet = true)
        try {
            if (Build.VERSION.SDK_INT >= 34) startForeground(8162, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE)
            else startForeground(8162, notice)
        } catch (error: RuntimeException) {
            // يجب ألا تمنع قيود الصلاحيات أو النظام استخدام إشعار الاتصال العادي.
            AttaPush.postStandardIncoming(this, invitation)
            stopSelf(); return START_NOT_STICKY
        }
        alert?.stop(); alert = IncomingCallAlert(applicationContext).also { it.start() }
        AttaPush.acknowledgeIncoming(this, invitation)
        handler.removeCallbacks(refresh); handler.post(refresh)
        handler.removeCallbacks(expire)
        handler.postDelayed(expire, remainingIncomingCallMillis(invitation.createdAt).coerceAtLeast(1L))
        return START_NOT_STICKY
    }
    private fun showOverlay(invitation: PushCall) {
        if (CallWindow.enabled(this)) {
            val wm = getSystemService(WINDOW_SERVICE) as WindowManager
            val candidate = callWindowCard(this, invitation,
                { runCatching { startActivity(AttaPush.intentFor(this, invitation, AttaPush.ACTION_ACCEPT)) } }, { sendBroadcast(AttaPush.intentFor(this, invitation, "reject")
                    .setClass(this, AttaCallRejectReceiver::class.java).setAction(AttaPush.ACTION_REJECT)) })
            val width = (resources.displayMetrics.widthPixels - 32 * resources.displayMetrics.density).toInt()
                .coerceAtMost((420 * resources.displayMetrics.density).toInt())
            val params = WindowManager.LayoutParams(width, WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
                PixelFormat.TRANSLUCENT).apply { gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL; y = (12 * resources.displayMetrics.density).toInt() }
            runCatching { wm.addView(candidate, params); card = candidate }
        }
    }
    private fun removeCard() { card?.let { runCatching { (getSystemService(WINDOW_SERVICE) as WindowManager).removeViewImmediate(it) } }; card = null }
    override fun onTimeout(startId: Int) { call?.let { AttaPush.dismiss(this, it.callId) }; stopForeground(STOP_FOREGROUND_REMOVE); stopSelf() }
    override fun onDestroy() { handler.removeCallbacksAndMessages(null); alert?.stop(); alert = null; removeCard(); if (current === this) current = null; super.onDestroy() }
}

/** بطاقة عامة لشاشة القفل؛ ويبدأ الرد مسار المكالمة المعتاد داخل التطبيق المصادق عليه. */
class IncomingCallLockActivity : Activity() {
    private val handler = Handler(Looper.getMainLooper())
    private var call: PushCall? = null
    private val check = object : Runnable {
        override fun run() {
            val invitation = call
            when {
                invitation == null ||
                    AttaPush.pendingIncoming(this@IncomingCallLockActivity)?.callId != invitation.callId ->
                    finish()
                // زال القفل والمكالمة ما زالت معلّقة: افتح التطبيق على المكالمة
                // بدل الاختفاء الصامت حتى لا تضيع الدعوة.
                !(getSystemService(KEYGUARD_SERVICE) as KeyguardManager).isKeyguardLocked -> {
                    startActivity(AttaPush.intentFor(this@IncomingCallLockActivity, invitation, AttaPush.ACTION_VIEW))
                    finish()
                }
                else -> handler.postDelayed(this, 300)
            }
        }
    }
    override fun onCreate(state: Bundle?) { super.onCreate(state); show(intent) }
    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); setIntent(intent); show(intent) }
    private fun show(intent: Intent) {
        val hint = PushCall.fromIntent(intent)
        // pending المخزّنة هي المرجع للاسم والنوع؛ إضافات Intent مجرد تلميح.
        val invitation = hint?.let { AttaPush.pendingIncoming(this)?.takeIf { stored -> stored.callId == it.callId } }
        if (invitation == null) { finish(); return }
        call = invitation
        if (!(getSystemService(KEYGUARD_SERVICE) as KeyguardManager).isKeyguardLocked) {
            startActivity(AttaPush.intentFor(this, invitation, AttaPush.ACTION_VIEW)); finish(); return
        }
        if (Build.VERSION.SDK_INT >= 27) { setShowWhenLocked(true); setTurnScreenOn(true) }
        window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
        window.setLayout(-1, -2); window.setGravity(Gravity.TOP)
        val frame = FrameLayout(this).apply { val gap = (16 * resources.displayMetrics.density).toInt(); setPadding(gap, gap, gap, gap) }
        frame.addView(callWindowCard(this, invitation, {
            startActivity(AttaPush.intentFor(this, invitation, AttaPush.ACTION_ACCEPT)); finish()
        }, {
            sendBroadcast(AttaPush.intentFor(this, invitation, "reject").setClass(this, AttaCallRejectReceiver::class.java).setAction(AttaPush.ACTION_REJECT))
            finish()
        }))
        setContentView(frame); handler.removeCallbacks(check); handler.post(check)
    }
    override fun onDestroy() { handler.removeCallbacksAndMessages(null); super.onDestroy() }
}
