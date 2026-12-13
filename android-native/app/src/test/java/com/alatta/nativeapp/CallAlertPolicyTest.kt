package com.alatta.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CallAlertPolicyTest {
    @Test fun existingBackgroundNotificationIsNotPostedTwice() {
        assertEquals(CallAlertDecision.KEEP, callAlertDecision("call-a", "", "", true))
        assertEquals(CallAlertDecision.KEEP, callAlertDecision("call-a", "call-a", "", true))
    }
    @Test fun repostingACancelledBackgroundNotificationRemainsSilent() {
        assertEquals(CallAlertDecision.SILENT, callAlertDecision("call-a", "call-a", "", false))
    }
    @Test fun firstBackgroundInvitationRingsAndDuplicatesStayQuiet() {
        assertEquals(CallAlertDecision.RING, callAlertDecision("call-a", "", "", false))
        assertEquals(CallAlertDecision.KEEP, callAlertDecision("call-a", "call-a", "", true))
        assertEquals(CallAlertDecision.SILENT, callAlertDecision("call-a", "call-a", "", false))
    }
    @Test fun endedCallNeverRingsButANewCallDoes() {
        assertEquals(CallAlertDecision.IGNORE, callAlertDecision("call-a", "call-a", "call-a", false))
        assertEquals(CallAlertDecision.IGNORE, callAlertDecision("call-a", "call-a", "call-a", true))
        assertEquals(CallAlertDecision.RING, callAlertDecision("call-b", "call-a", "call-a", false))
    }
    @Test fun anyRecentlyEndedCallIsIgnoredNotJustTheLastOne() {
        val ended = setOf("call-a", "call-b", "call-c")
        val alerted = setOf("call-a", "call-b", "call-d")
        for (id in ended) assertEquals(CallAlertDecision.IGNORE,
            callAlertDecision(id, alerted, ended, false))
        assertEquals(CallAlertDecision.SILENT, callAlertDecision("call-d", alerted, ended, false))
        assertEquals(CallAlertDecision.RING, callAlertDecision("call-e", alerted, ended, false))
    }
    @Test fun rememberedCallIdsAreBoundedToLatestTwentyWithTimes() {
        var ids = emptyMap<String, Long>()
        for (i in 1..25) ids = rememberCallId(ids, "call-$i", 1_000_000L + i)
        assertEquals(MAX_REMEMBERED_CALL_IDS, ids.size)
        assertFalse("call-5" in ids)
        assertTrue("call-6" in ids)
        assertTrue("call-25" in ids)
        // إعادة تسجيل معرّف قائم تحدّث وقته فلا يسقط قبل الأقدم منه.
        ids = rememberCallId(ids, "call-6", 2_000_000L)
        ids = rememberCallId(ids, "call-26", 2_000_001L)
        assertTrue("call-6" in ids)
        assertFalse("call-7" in ids)
    }
    @Test fun rememberedCallIdsExpireAfterRetentionWindow() {
        val now = 10_000_000L
        val ids = mapOf("fresh" to now - 1_000, "stale" to now - REMEMBERED_CALL_ID_MAX_AGE_MS - 1)
        assertEquals(setOf("fresh"), pruneCallIds(ids, now).keys)
    }
    @Test fun callIdSetEncodingRoundTrips() {
        val ids = mapOf("call-a" to 111L, "call_b-2" to 222L)
        assertEquals(ids, decodeCallIds(encodeCallIds(ids)))
        assertEquals(emptyMap<String, Long>(), decodeCallIds(""))
        assertEquals(emptyMap<String, Long>(), decodeCallIds(null))
        assertEquals(mapOf("ok" to 5L), decodeCallIds("garbage\n5\tok\nx\tbad"))
    }
    @Test fun newCallDuringDifferentRingingActiveOrPendingCallIsBusy() {
        assertTrue(isBusyWithDifferentCall("new", "ringing", "", null))
        assertTrue(isBusyWithDifferentCall("new", "", "active", null))
        assertTrue(isBusyWithDifferentCall("new", "", "", "pending"))
        assertFalse(isBusyWithDifferentCall("same", "same", "", "same"))
        assertFalse(isBusyWithDifferentCall("new", "", "", null))
        assertFalse(isBusyWithDifferentCall("new", "", "", ""))
    }
    @Test fun clockSkewAllowsFutureCreatedAtUpToTwoMinutes() {
        val now = 1_000_000L
        assertTrue(callAgeValid(now + 120_000L, now))
        assertFalse(callAgeValid(now + 120_001L, now))
        assertTrue(callAgeValid(now - 45_000L, now))
        assertFalse(callAgeValid(now - 45_001L, now))
        assertFalse(callAgeValid(0L, now))
    }
    @Test fun rejectWindowExtendsToNinetySeconds() {
        val now = 1_000_000L
        assertTrue(callAgeValid(now - 90_000L, now, CALL_REJECT_MAX_AGE_MS))
        assertFalse(callAgeValid(now - 90_001L, now, CALL_REJECT_MAX_AGE_MS))
    }
    @Test fun serverRecordMustMatchHintParties() {
        assertTrue(serverCallMatchesHint("Caller", "Receiver", "caller", "receiver"))
        assertFalse(serverCallMatchesHint("other", "receiver", "caller", "receiver"))
        assertFalse(serverCallMatchesHint("caller", "other", "caller", "receiver"))
        assertFalse(serverCallMatchesHint("", "receiver", "caller", "receiver"))
        assertFalse(serverCallMatchesHint("caller", "", "caller", "receiver"))
    }
}
