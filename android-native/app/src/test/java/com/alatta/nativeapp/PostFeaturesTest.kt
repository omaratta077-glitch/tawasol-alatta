package com.alatta.nativeapp

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class PostFeaturesTest {
    @Test fun pollDraftValidationMatchesContract() {
        assertNull(pollDraftError("أي لون تفضل؟", listOf("ذهبي", "أسود"), 24))
        assertNotNull(pollDraftError("", listOf("أ", "ب"), 24))
        assertNotNull(pollDraftError("سؤال", listOf("واحد"), 24))
        assertNotNull(pollDraftError("سؤال", listOf("1", "2", "3", "4", "5"), 24))
        assertNotNull(pollDraftError("سؤال", listOf("نعم", "نعم"), 24))
        assertNotNull(pollDraftError("سؤال", listOf("نعم", "لا"), 0))
        assertNotNull(pollDraftError("سؤال", listOf("نعم", "لا"), 169))
        val draft = normalizedPollDraft("  سؤال؟ ", listOf(" نعم ", "لا", " "), 168)
        assertEquals(PollDraft("سؤال؟", listOf("نعم", "لا"), 168), draft)
        val json = draft!!.toJson()
        assertEquals("سؤال؟", json.getString("question"))
        assertEquals(168, json.getInt("durationHours"))
        assertEquals(2, json.getJSONArray("options").length())
    }

    @Test fun pollSummaryParsingKeepsOptionIdTypeAndVote() {
        val poll = JSONObject()
            .put("question", "تفضل؟")
            .put("endsAt", 1_900_000_000_000L)
            .put("totalVotes", 4)
            .put("myVote", 2)
            .put("options", JSONArray()
                .put(JSONObject().put("id", 1).put("text", "أ").put("count", 1))
                .put(JSONObject().put("id", 2).put("text", "ب").put("count", 3)))
        val summary = parsePollSummary(poll)!!
        assertEquals(4, summary.totalVotes)
        assertTrue(summary.isMyVote(summary.options[1]))
        assertEquals(75, pollPercent(3, 4))
        assertEquals(0, pollPercent(0, 0))
        assertTrue(summary.isEnded(1_900_000_000_000L))
        assertEquals("انتهى الاستطلاع", pollRemainingLabel(1000, 2000))
    }

    @Test fun pollEndsAtAcceptsSecondsAndIso() {
        assertEquals(1_900_000_000_000L, parsePollEndsAt(1_900_000_000L))
        assertEquals(1_900_000_000_000L, parsePollEndsAt("1900000000000"))
        assertTrue(parsePollEndsAt("2030-01-01T00:00:00Z") > 0)
        assertEquals(0L, parsePollEndsAt("ليس تاريخًا"))
        assertEquals(0L, parsePollEndsAt(null))
        assertNull(parsePollSummary(null))
        assertNull(parsePollSummary(JSONObject().put("question", "سؤال")))
    }

    @Test fun shareUrlDraftKeyAndMutedParsing() {
        assertEquals(
            "https://tawasol-alatta.omaratta077-4fd.workers.dev/?post=a%20b%2Fc",
            postShareUrl("a b/c")
        )
        assertEquals("post_draft_omar", postDraftKey(" Omar "))
        assertNull(postDraftKey(""))
        assertNull(postDraftKey("null"))
        val muted = parseMutedUsers(JSONObject().put("muted", JSONArray()
            .put("Ali")
            .put(JSONObject().put("username", "Sara"))))
        assertEquals(setOf("ali", "sara"), muted)
        assertTrue(parseMutedUsers(null).isEmpty())
    }
}
