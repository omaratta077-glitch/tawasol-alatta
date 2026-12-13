package com.alatta.nativeapp

import android.app.Application
import android.content.Context
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import android.app.KeyguardManager
import android.graphics.drawable.GradientDrawable
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.time.Duration

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = Application::class)
class CallWindowTest {
    private val context get() = RuntimeEnvironment.getApplication()
    private fun call() = PushCall("caller", "receiver", "call-window-162", "audio", System.currentTimeMillis(), "view", "عمر عطا")
    @Before fun setup() {
        context.getSharedPreferences("alatta_native", Context.MODE_PRIVATE).edit().clear()
            .putString("username", "receiver").putString("token", "session").commit()
        AttaPrivacy.accept(context)
        AttaPush.appVisible = false; AttaPush.foregroundRingCallId = ""; AttaPush.activeCallId = ""
        AttaPush.createChannel(context)
    }
    private fun texts(view: View): List<TextView> = (if (view is TextView) listOf(view) else emptyList()) +
        (if (view is ViewGroup) (0 until view.childCount).flatMap { texts(view.getChildAt(it)) } else emptyList())
    @Test fun cardShowsRealNameAndBothActionsOnNarrowPhone() {
        var answered = 0; var rejected = 0
        val card = callWindowCard(context, call(), { answered++ }, { rejected++ })
        card.measure(View.MeasureSpec.makeMeasureSpec(280, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED))
        card.layout(0, 0, card.measuredWidth, card.measuredHeight)
        val labels = texts(card)
        assertTrue(labels.any { it.text.toString() == "عمر عطا" })
        val answer = labels.single { it.text.toString() == "رد" }
        val reject = labels.single { it.text.toString() == "رفض" }
        // زرا رد/رفض متساويان وكبيران (>=52dp) داخل حاويتين قابلتين للضغط.
        val answerBox = answer.parent as View
        val rejectBox = reject.parent as View
        assertEquals(answerBox.width, rejectBox.width)
        assertTrue(answerBox.width > 0)
        val min52 = (52 * context.resources.displayMetrics.density).toInt()
        assertTrue(answerBox.height >= min52)
        assertTrue(rejectBox.height >= min52)
        assertTrue(labels.any { it.text.toString() == "ع" })
        assertTrue(labels.any { it.text.toString() == "مكالمة صوتية واردة" })
        assertTrue(card.background is GradientDrawable)
        answer.performClick(); reject.performClick()
        assertEquals(1, answered); assertEquals(1, rejected)
    }
    @Test fun serviceUsesOriginalDeadlineAndDoesNotRestartExpiredCall() {
        // 43s old: 2s of margin before the 45s deadline at service start
        // (a loaded CI runner must not expire it early), then idle past it.
        val incoming = call().copy(createdAt = System.currentTimeMillis() - 43_000)
        AttaPush.rememberIncoming(context, incoming)
        val controller = Robolectric.buildService(IncomingCallOverlayService::class.java,
            AttaPush.intentFor(context, incoming, "view"))
        controller.create().startCommand(0, 1)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(3))
        assertNull(AttaPush.pendingIncoming(context))
        assertEquals(incoming.callId, context.getSharedPreferences("alatta_native", 0).getString("ended_call_alert_id", ""))
        controller.destroy()
    }
    @Test fun explicitDismissRemovesServiceWhenForegroundTakesOverWithoutEndingInvitation() {
        val incoming = call()
        AttaPush.rememberIncoming(context, incoming)
        val controller = Robolectric.buildService(IncomingCallOverlayService::class.java,
            AttaPush.intentFor(context, incoming, "view"))
        controller.create().startCommand(0, 1)
        AttaPush.dismiss(context, incoming.callId, ended = false)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(incoming.callId, AttaPush.pendingIncoming(context)?.callId)
        assertTrue(shadowOf(controller.get()).isStoppedBySelf)
        controller.destroy()
    }
    @Test fun lockActivityOpensAppWhenUnlockedWhileCallStillPending() {
        val incoming = call()
        AttaPush.rememberIncoming(context, incoming)
        shadowOf(context.getSystemService(KeyguardManager::class.java)).setKeyguardLocked(false)
        val controller = Robolectric.buildActivity(IncomingCallLockActivity::class.java,
            AttaPush.intentFor(context, incoming, AttaPush.ACTION_VIEW)
                .setClass(context, IncomingCallLockActivity::class.java))
        controller.create()
        val next = shadowOf(controller.get()).nextStartedActivity
        assertEquals(MainActivity::class.java.name, next?.component?.className)
        assertEquals(AttaPush.ACTION_OPEN_CALL, next?.action)
        assertTrue(controller.get().isFinishing)
        // المكالمة ما زالت معلّقة لتظهر في التطبيق بدل الاختفاء الصامت.
        assertEquals(incoming.callId, AttaPush.pendingIncoming(context)?.callId)
        controller.destroy()
    }
}
