package com.alatta.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CallLogicTest {
    @Test fun rejectReasonsHaveDistinctArabicMessages() {
        assertEquals("الطرف الآخر مشغول في مكالمة أخرى", callRejectMessage("busy"))
        assertTrue(callRejectMessage("permission-denied").contains("لم يسمح"))
        assertEquals("تم رفض المكالمة", callRejectMessage("rejected"))
        assertTrue(callRejectMessage("error").contains("خطأ"))
        assertEquals("تم رفض المكالمة", callRejectMessage(""))
    }

    @Test fun noAnswerDeadlineIsShorterWithoutRinging() {
        val start = 1_000_000L
        assertEquals(start + 25_000L, callNoAnswerDeadlineMs(start, ringingReceived = false))
        assertEquals(start + 55_000L, callNoAnswerDeadlineMs(start, ringingReceived = true))
        assertTrue(callNoAnswerMessage(incoming = false, ringingReceived = false).contains("لا رد"))
        assertTrue(callNoAnswerMessage(incoming = false, ringingReceived = true).contains("لم يتم الرد"))
        assertTrue(callNoAnswerMessage(incoming = true, ringingReceived = false).contains("تعذر"))
    }

    @Test fun durationFormatsHoursAfterSixtyMinutes() {
        assertEquals("00:00", formatCallDuration(0))
        assertEquals("09:05", formatCallDuration(545))
        assertEquals("59:59", formatCallDuration(3599))
        assertEquals("1:00:00", formatCallDuration(3600))
        assertEquals("2:03:04", formatCallDuration(7384))
        assertEquals("00:00", formatCallDuration(-5))
    }

    @Test fun onlyCallerRestartsIceAndAtMostThreeTimes() {
        assertTrue(shouldAttemptIceRestart(isCaller = true, attemptsSoFar = 0, ended = false))
        assertTrue(shouldAttemptIceRestart(isCaller = true, attemptsSoFar = 2, ended = false))
        assertFalse(shouldAttemptIceRestart(isCaller = true, attemptsSoFar = 3, ended = false))
        assertFalse(shouldAttemptIceRestart(isCaller = false, attemptsSoFar = 0, ended = false))
        assertFalse(shouldAttemptIceRestart(isCaller = true, attemptsSoFar = 0, ended = true))
        assertEquals(9_000L, ICE_DISCONNECT_GRACE_MS)
        assertEquals(2_000L, CALL_END_MESSAGE_MS)
    }

    @Test fun mediaMessagesMatchCallTypeWithoutTechnicalTerms() {
        assertTrue(callMediaPermissionMessage("audio").contains("الميكروفون"))
        assertFalse(callMediaPermissionMessage("audio").contains("الكاميرا"))
        assertTrue(callMediaPermissionMessage("video").contains("الكاميرا"))
        val failure = callStartFailureMessage("video", "خوادم TURN غير متاحة")
        assertFalse(failure.contains("TURN"))
        assertTrue(failure.contains("الفيديو"))
        assertTrue(callStartFailureMessage("audio", null).contains("الصوتية"))
        assertTrue(callStartFailureMessage("video", "الكاميرا غير متاحة").contains("صوتية"))
    }

    @Test fun alertStatusesDriveThePersistentCapsule() {
        assertTrue(isCallAlertStatus("جارٍ إعادة الاتصال... (محاولة 1 من 3)"))
        assertTrue(isCallAlertStatus("الاتصال ضعيف — جارٍ إعادة الاتصال..."))
        assertTrue(isCallAlertStatus("انقطع الاتصال ولم تنجح إعادة الاتصال"))
        assertFalse(isCallAlertStatus("متصل"))
        assertFalse(isCallAlertStatus("يرن الآن..."))
        assertFalse(isCallAlertStatus("جارٍ الاتصال..."))
    }
}
