package com.alatta.nativeapp

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

/**
 * خدمة مقدمة خفيفة للمكالمة الجارية: تُبقي الميكروفون/الكاميرا مسموحين
 * في الخلفية وإطفاء الشاشة، وتعرض إشعار «مكالمة جارية» بزر إنهاء.
 * المحرك نفسه يبقى مملوكًا لشاشة المكالمة؛ هذه الخدمة لا تملك وسائط.
 */
class ActiveCallService : Service() {
    private var callId = ""
    private var peer = ""

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_END) {
            val id = intent.getStringExtra("callId").orEmpty()
            val other = intent.getStringExtra("peer").orEmpty()
            if (id.isNotBlank() && id == callId) {
                Thread {
                    runCatching { AttaPush.hangupActive(applicationContext, other, id) }
                }.start()
                AttaPush.dismiss(this, id)
            }
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        callId = intent?.getStringExtra("callId").orEmpty()
        peer = intent?.getStringExtra("peer").orEmpty()
        val video = intent?.getBooleanExtra("video", false) == true
        val name = intent?.getStringExtra("name").orEmpty().ifBlank { "مكالمة جارية" }
        if (callId.isBlank() || peer.isBlank() ||
            ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) !=
            PackageManager.PERMISSION_GRANTED) {
            stopSelf()
            return START_NOT_STICKY
        }
        try {
            val manager = getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(
                NotificationChannel(CHANNEL, "مكالمة جارية", NotificationManager.IMPORTANCE_LOW)
                    .apply { description = "مكالمة صوتية أو مرئية جارية في تواصل العطا" }
            )
            val open = PendingIntent.getActivity(
                this, 48190,
                Intent(this, MainActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val end = PendingIntent.getService(
                this, 48191,
                Intent(this, ActiveCallService::class.java).setAction(ACTION_END)
                    .putExtra("callId", callId).putExtra("peer", peer),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val notification = NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.atta_notification_icon)
                .setColor(0xFFE6B94E.toInt())
                .setContentTitle(name)
                .setContentText(if (video) "مكالمة فيديو جارية • اضغط للعودة" else "مكالمة صوتية جارية • اضغط للعودة")
                .setContentIntent(open)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .addAction(R.drawable.atta_ic_phone_off, "إنهاء", end)
                .build()
            val cameraGranted = ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) ==
                PackageManager.PERMISSION_GRANTED
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                var type = ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                if (video && cameraGranted) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
                startForeground(NOTIFICATION, notification, type)
            } else {
                startForeground(NOTIFICATION, notification)
            }
        } catch (_: Exception) {
            // قيود النظام لا يجب أن تقتل المكالمة نفسها؛ الشاشة تبقى مالكة الوسائط.
            stopSelf()
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        stopForeground(STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }

    companion object {
        private const val ACTION_END = "com.alatta.nativeapp.ACTIVE_CALL_END"
        private const val CHANNEL = "alatta_active_call"
        private const val NOTIFICATION = 48190

        fun start(context: Context, callId: String, peer: String, name: String, video: Boolean) {
            runCatching {
                ContextCompat.startForegroundService(
                    context,
                    Intent(context, ActiveCallService::class.java)
                        .putExtra("callId", callId).putExtra("peer", peer)
                        .putExtra("name", name).putExtra("video", video)
                )
            }
        }

        fun stop(context: Context) {
            runCatching { context.stopService(Intent(context, ActiveCallService::class.java)) }
        }
    }
}
