package com.alatta.nativeapp
import android.app.Application
import android.app.PendingIntent
import android.content.Intent
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.TextView
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 31], application = Application::class)
class CallNotificationStyleTest {
    @Test fun incomingCallHasSmallLogoRealNameAndTwoBoundedColoredControlsWithoutBigPicture() {
        val context = RuntimeEnvironment.getApplication()
        val accept = PendingIntent.getActivity(context, 1, Intent(context, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val reject = PendingIntent.getBroadcast(context, 2, Intent("test.reject").setPackage(context.packageName), PendingIntent.FLAG_IMMUTABLE)
        val call = PushCall("caller", "receiver", "test-call-155", "audio", System.currentTimeMillis(), "", "عمر عطا")
        val answerIntent = AttaPush.intentFor(context, call, AttaPush.ACTION_ACCEPT)
        val viewIntent = AttaPush.intentFor(context, call, AttaPush.ACTION_VIEW)
        assertNotEquals(answerIntent.data, viewIntent.data)
        assertEquals(AttaPush.ACTION_ACCEPT, PushCall.fromIntent(answerIntent)?.action)
        // اسم العرض لا يُعتمد من Intent أبدًا؛ يأتي من pending المخزّنة أو Push الخادم.
        assertEquals("", PushCall.fromIntent(answerIntent)?.displayName)
        val notification = incomingCallNotification(context, call, accept, accept, reject, false)
        assertEquals("عمر عطا", notification.extras.getCharSequence("android.title").toString())
        assertFalse(notification.extras.containsKey("android.picture"))
        assertEquals(android.app.Notification.VISIBILITY_PUBLIC, notification.visibility)
        assertNotNull(notification.fullScreenIntent)
        assertEquals(android.app.Notification.CATEGORY_CALL, notification.category)
        assertEquals(R.drawable.atta_notification_icon, notification.smallIcon.resId)
        assertNull("Keep the app logo only inside the call card; do not reserve a second thumbnail slot", notification.getLargeIcon())
        assertEquals(0xFFE6B94E.toInt(), notification.color)
        val compact = notification.contentView.apply(context, FrameLayout(context))
        val headsUp = notification.headsUpContentView.apply(context, FrameLayout(context))
        assertEquals(android.util.TypedValue.applyDimension(android.util.TypedValue.COMPLEX_UNIT_DIP, 64f, context.resources.displayMetrics).toInt(), compact.layoutParams.height)
        assertEquals(android.util.TypedValue.applyDimension(android.util.TypedValue.COMPLEX_UNIT_DIP, 122f, context.resources.displayMetrics).toInt(), headsUp.layoutParams.height)
        assertEquals("ع", headsUp.findViewById<TextView>(R.id.call_initial).text.toString())
        val expanded = notification.bigContentView.apply(context, FrameLayout(context))
        assertEquals("عمر عطا", expanded.findViewById<TextView>(R.id.call_name).text.toString())
        assertEquals("ع", expanded.findViewById<TextView>(R.id.call_initial).text.toString())
        assertEquals(android.view.View.GONE, expanded.findViewById<ImageView>(R.id.call_logo).visibility)
        assertEquals("مكالمة صوتية واردة", expanded.findViewById<TextView>(R.id.call_kind).text.toString())
        // إجراءات قياسية رد/رفض بجانب التخطيط المخصص.
        assertEquals(listOf("رد", "رفض"), notification.actions.map { it.title.toString() })
        assertEquals("رد", expanded.findViewById<TextView>(R.id.call_answer).text.toString())
        assertEquals("رفض", expanded.findViewById<TextView>(R.id.call_reject).text.toString())
        assertNotNull(expanded.findViewById<TextView>(R.id.call_answer).compoundDrawablesRelative[0])
        assertNotNull(expanded.findViewById<TextView>(R.id.call_reject).compoundDrawablesRelative[0])
        expanded.measure(android.view.View.MeasureSpec.makeMeasureSpec(1080, android.view.View.MeasureSpec.EXACTLY),
            android.view.View.MeasureSpec.makeMeasureSpec(0, android.view.View.MeasureSpec.UNSPECIFIED))
        expanded.layout(0, 0, expanded.measuredWidth, expanded.measuredHeight)
        val button52 = android.util.TypedValue.applyDimension(android.util.TypedValue.COMPLEX_UNIT_DIP, 52f, context.resources.displayMetrics).toInt()
        assertEquals(button52, expanded.findViewById<TextView>(R.id.call_answer).height)
        assertEquals(button52, expanded.findViewById<TextView>(R.id.call_reject).height)
        assertEquals(expanded.findViewById<TextView>(R.id.call_answer).width,
            expanded.findViewById<TextView>(R.id.call_reject).width)
        assertTrue(expanded.findViewById<TextView>(R.id.call_answer).isClickable)
        assertTrue(expanded.findViewById<TextView>(R.id.call_reject).isClickable)
    }
    @Test fun pendingCallSurvivesActivityEntryButEndsOnRejectExpiryOrAccountSwitch() {
        val context = RuntimeEnvironment.getApplication()
        val prefs = context.getSharedPreferences("alatta_native", 0)
        prefs.edit().clear().putString("username", "receiver").putString("token", "local-test-session").commit()
        val call = PushCall("caller", "receiver", "call-pending-155", "audio", System.currentTimeMillis(), AttaPush.ACTION_VIEW, "عمر")
        AttaPush.rememberIncoming(context, call)
        assertEquals(call, AttaPush.pendingIncoming(context))
        AttaPush.dismiss(context, call.callId, ended = false)
        assertEquals(call, AttaPush.pendingIncoming(context))
        AttaPush.dismiss(context, call.callId)
        assertNull(AttaPush.pendingIncoming(context))
        prefs.edit().remove("ended_call_alert_id").remove("ended_call_alert_ids").commit()
        AttaPush.rememberIncoming(context, call)
        prefs.edit().putString("username", "another-account").commit()
        assertNull(AttaPush.pendingIncoming(context))
        prefs.edit().putString("username", "receiver").commit()
        AttaPush.rememberIncoming(context, call.copy(createdAt = System.currentTimeMillis() - 46000))
        assertNull(AttaPush.pendingIncoming(context))
    }
    @Test fun openingADelayedInvitationNeverRestartsItsFortyFiveSecondLifetime() {
        assertEquals(45_000L, remainingIncomingCallMillis(100_000L, 100_000L))
        assertEquals(5_000L, remainingIncomingCallMillis(100_000L, 140_000L))
        assertEquals(0L, remainingIncomingCallMillis(100_000L, 145_001L))
        // انحراف ساعة: createdAt في المستقبل لا يمدّ المدة فوق 45 ثانية.
        assertEquals(45_000L, remainingIncomingCallMillis(220_000L, 100_000L))
    }
    @Test fun endedSetBlocksLateDuplicatesOfAnyRecentCallAndNotifiesUi() {
        val context = RuntimeEnvironment.getApplication()
        val prefs = context.getSharedPreferences("alatta_native", 0)
        prefs.edit().clear().putString("username", "receiver").putString("token", "local-test-session").commit()
        val first = PushCall("caller", "receiver", "call-ended-1", "audio", System.currentTimeMillis(), AttaPush.ACTION_VIEW, "عمر")
        val second = first.copy(callId = "call-ended-2")
        AttaPush.dismiss(context, first.callId)
        AttaPush.dismiss(context, second.callId)
        assertEquals(second.callId, AttaPush.endedCallId.value)
        // تكرار متأخر لأي منهما لا يُحفظ ولا يرنّ، لا الأخيرة فقط.
        AttaPush.rememberIncoming(context, first)
        assertNull(AttaPush.pendingIncoming(context))
        AttaPush.rememberIncoming(context, second)
        assertNull(AttaPush.pendingIncoming(context))
        // dismiss(ended=false) تسليم للواجهة ولا يبلّغ انتهاءً.
        AttaPush.acknowledgeEndedCall(second.callId)
        AttaPush.dismiss(context, "call-other-3", ended = false)
        assertEquals("", AttaPush.endedCallId.value)
    }
    @Test fun futureCreatedAtWithinSkewIsRemembered() {
        val context = RuntimeEnvironment.getApplication()
        val prefs = context.getSharedPreferences("alatta_native", 0)
        prefs.edit().clear().putString("username", "receiver").putString("token", "local-test-session").commit()
        val call = PushCall("caller", "receiver", "call-skew-1", "video",
            System.currentTimeMillis() + 60_000, AttaPush.ACTION_VIEW, "عمر")
        AttaPush.rememberIncoming(context, call)
        assertEquals(call.callId, AttaPush.pendingIncoming(context)?.callId)
    }

}
