package com.alatta.nativeapp

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
@org.robolectric.annotation.Config(sdk = [33], application = android.app.Application::class)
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

    @Test fun editedAndHiddenFlagsParseServerShapes() {
        assertTrue(postWasEdited(JSONObject().put("editedAt", 1_900_000_000_000L)))
        assertTrue(postWasEdited(JSONObject().put("editedAt", "2030-01-01T00:00:00Z")))
        assertTrue(postWasEdited(JSONObject().put("editedAt", true)))
        assertFalse(postWasEdited(JSONObject()))
        assertFalse(postWasEdited(JSONObject().put("editedAt", JSONObject.NULL)))
        assertFalse(postWasEdited(null))
        assertTrue(postHiddenByMe(JSONObject().put("hiddenByMe", true)))
        assertFalse(postHiddenByMe(JSONObject()))
        assertTrue(commentIsPinned(JSONObject().put("pinned", true)))
        assertFalse(commentIsPinned(JSONObject()))
    }

    @Test fun editedPostValidationAndListReplacement() {
        assertNull(editedPostError("نص جديد", hasOtherContent = false))
        assertNull(editedPostError("", hasOtherContent = true))
        assertNotNull(editedPostError("  ", hasOtherContent = false))
        assertNotNull(editedPostError("x".repeat(50_001), hasOtherContent = true))
        val posts = listOf(
            JSONObject().put("id", "a").put("text", "قديم"),
            JSONObject().put("id", "b").put("text", "آخر")
        )
        val updated = JSONObject().put("id", "a").put("text", "جديد")
            .put("editedAt", 1_900_000_000_000L)
        val replaced = replacePostInList(posts, updated)
        assertEquals("جديد", replaced[0].optString("text"))
        assertTrue(postWasEdited(replaced[0]))
        assertEquals("آخر", replaced[1].optString("text"))
        assertEquals(posts, replacePostInList(posts, JSONObject().put("text", "بلا معرّف")))
        assertEquals(listOf("b"), removePostFromList(posts, "a").map { it.optString("id") })
        val hiddenCopy = postWithHiddenFlag(posts[0], true)
        assertTrue(postHiddenByMe(hiddenCopy))
        assertFalse(postHiddenByMe(posts[0]))
    }

    @Test fun hiddenPostsVanishFromHomeButStayForUnhideElsewhere() {
        val posts = listOf(
            JSONObject().put("id", "a"),
            JSONObject().put("id", "b").put("hiddenByMe", true),
            JSONObject().put("id", "c")
        )
        assertEquals(listOf("a"),
            visiblePostsForTab(posts, setOf("c"), isHomeFeed = true)
                .map { it.optString("id") })
        assertEquals(listOf("a", "b", "c"),
            visiblePostsForTab(posts, setOf("c"), isHomeFeed = false)
                .map { it.optString("id") })
    }

    @Test fun pinnedCommentSortsFirstStably() {
        val comments = listOf(
            JSONObject().put("id", "1"),
            JSONObject().put("id", "2").put("pinned", true),
            JSONObject().put("id", "3")
        )
        assertEquals(listOf("2", "1", "3"),
            sortCommentsPinnedFirst(comments).map { it.optString("id") })
    }

    @Test fun scheduleValidationCombineAndLabel() {
        val now = 1_900_000_000_000L
        assertNull(scheduleError(now + 120_000L, now))
        assertNotNull(scheduleError(now + 30_000L, now))
        assertNotNull(scheduleError(now - 1L, now))
        assertNotNull(scheduleError(0L, now))
        val zone = java.time.ZoneId.of("Asia/Riyadh")
        // منتقي التاريخ يعيد منتصف ليل UTC؛ 15:30 بالرياض = 12:30 UTC.
        val dateUtc = java.time.LocalDate.of(2030, 1, 2)
            .atStartOfDay(java.time.ZoneOffset.UTC).toInstant().toEpochMilli()
        val combined = combineScheduleMillis(dateUtc, 15, 30, zone)
        val local = java.time.Instant.ofEpochMilli(combined).atZone(zone)
        assertEquals(2030, local.year); assertEquals(1, local.monthValue)
        assertEquals(2, local.dayOfMonth); assertEquals(15, local.hour)
        assertEquals(30, local.minute)
        assertEquals(dateUtc, scheduleDatePickerMillis(combined, zone))
        assertTrue(scheduleLabel(combined, zone).isNotBlank())
        assertEquals("", scheduleLabel(0L, zone))
    }

    @Test fun scheduledPostsParsingSortsAndToleratesShapes() {
        val response = JSONObject().put("posts", JSONArray()
            .put(JSONObject().put("id", "late").put("text", "متأخر")
                .put("publishAt", 1_900_000_100_000L))
            .put(JSONObject().put("id", "early").put("text", "")
                .put("image", "x.jpg").put("publishAt", "1900000000000"))
            .put(JSONObject().put("text", "بلا معرّف").put("publishAt", 1L)))
        val parsed = parseScheduledPosts(response)
        assertEquals(listOf("early", "late"), parsed.map { it.id })
        assertTrue(parsed[0].hasMediaOrPoll)
        assertEquals(1_900_000_000_000L, parsed[0].publishAtMillis)
        val alt = parseScheduledPosts(JSONObject().put("scheduled", JSONArray()
            .put(JSONObject().put("postId", "x").put("scheduledAt", 1_900_000_000L))))
        assertEquals("x", alt[0].id)
        assertEquals(1_900_000_000_000L, alt[0].publishAtMillis)
        assertTrue(parseScheduledPosts(null).isEmpty())
        assertTrue(parseScheduledPosts(JSONObject()).isEmpty())
    }
}
