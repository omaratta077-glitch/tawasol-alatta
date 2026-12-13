package com.alatta.nativeapp

import android.app.Notification
import android.app.PendingIntent
import android.content.Context
import android.view.View
import android.widget.RemoteViews
import androidx.core.app.NotificationCompat

/**
 * إشعار مكالمة واردة بهوية الكرت الموحّدة الأسود/الذهبي: حرف المتصل في دائرة
 * بإطار ذهبي (وشعار صغير)، اسم كبير، نوع المكالمة بأيقونة، وزرا رد/رفض
 * متساويان بارتفاع 52dp في التخطيط الموسّع، إضافة إلى إجراءات قياسية
 * addAction رد/رفض ليتعرف عليها النظام وقارئات الشاشة.
 */
internal fun incomingCallNotification(context: Context, call: PushCall, view: PendingIntent,
    accept: PendingIntent, reject: PendingIntent, silent: Boolean): Notification {
    val name = call.displayName.ifBlank { "مستخدم" }
    val kind = if (call.type == "video") "مكالمة فيديو واردة" else "مكالمة صوتية واردة"
    fun layout(resource: Int) = RemoteViews(context.packageName, resource).apply {
        setTextViewText(R.id.call_name, name)
        setTextViewText(R.id.call_kind, kind)
        setTextViewText(R.id.call_initial, name.trim().take(1))
        setImageViewResource(R.id.call_kind_icon,
            if (call.type == "video") R.drawable.atta_ic_video else R.drawable.atta_ic_phone)
        setViewVisibility(R.id.call_initial,
            if (call.displayName.isNotBlank()) View.VISIBLE else View.GONE)
        setViewVisibility(R.id.call_logo,
            if (call.displayName.isNotBlank()) View.GONE else View.VISIBLE)
        setImageViewBitmap(R.id.call_logo, attaBlueLogoBitmap())
        setImageViewBitmap(R.id.call_brand_logo, attaBlueLogoBitmap())
        setOnClickPendingIntent(R.id.call_avatar, view)
        setOnClickPendingIntent(R.id.call_name, view)
        if (resource == R.layout.atta_call_expanded) {
            setOnClickPendingIntent(R.id.call_answer, accept)
            setOnClickPendingIntent(R.id.call_reject, reject)
        }
    }
    return NotificationCompat.Builder(context, AttaPush.CHANNEL)
        .setSmallIcon(R.drawable.atta_notification_icon)
        // تتضمن التخطيطات المخصصة حرف المتصل/الشعار بالفعل؛ لذا ستكرر الأيقونة الكبيرة الشعار.
        .setColor(0xFF1877F2.toInt())
        .setContentTitle(name)
        .setContentText(kind)
        .setCustomContentView(layout(R.layout.atta_call_compact))
        .setCustomBigContentView(layout(R.layout.atta_call_expanded))
        .setCustomHeadsUpContentView(layout(R.layout.atta_call_expanded))
        .setFullScreenIntent(view, true)
        .setStyle(NotificationCompat.DecoratedCustomViewStyle())
        .addAction(R.drawable.atta_ic_phone, "رد", accept)
        .addAction(R.drawable.atta_ic_phone_off, "رفض", reject)
        .setSilent(silent).setOnlyAlertOnce(true).setShowWhen(false)
        .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
        .setCategory(NotificationCompat.CATEGORY_CALL).setPriority(NotificationCompat.PRIORITY_MAX)
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC).setOngoing(true)
        .setContentIntent(view).setTimeoutAfter(remainingIncomingCallMillis(call.createdAt).coerceAtLeast(1L)).build()
}

/**
 * المدة المتبقية من مهلة 45 ثانية، مقصوصة دائمًا بين 0 و45 ثانية: createdAt
 * في المستقبل (انحراف ساعة حتى 120 ثانية) لا يمدّ الرنين فوق 45 ثانية.
 */
internal fun remainingIncomingCallMillis(createdAt: Long, now: Long = System.currentTimeMillis()): Long =
    (INCOMING_CALL_MAX_AGE_MS - (now - createdAt).coerceAtLeast(0L)).coerceIn(0L, INCOMING_CALL_MAX_AGE_MS)
