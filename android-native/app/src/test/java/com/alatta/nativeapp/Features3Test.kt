package com.alatta.nativeapp

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
@org.robolectric.annotation.Config(sdk = [33], application = android.app.Application::class)
class Features3Test {
    @Test fun advancedSearchPathCarriesQueryAndValidType() {
        assertEquals(
            "/api/search-advanced?q=%D8%B3%D9%84%D8%A7%D9%85&type=videos",
            attaAdvancedSearchPath(" سلام ", "videos")
        )
        // نوع غير معروف يرجع للكل بدل إرسال قيمة خارج العقد.
        assertTrue(attaAdvancedSearchPath("x", "bogus").endsWith("type=all"))
        assertEquals(
            listOf("all", "posts", "people", "videos", "photos"),
            attaSearchFilters.map { it.first }
        )
    }

    @Test fun mentionsAreUsernamesNotEmails() {
        assertEquals(
            listOf("omar_1", "sara"),
            attaMentionUsernames("أهلًا @omar_1 و@sara، بريدي a@b.com و@@x و@a")
        )
        assertTrue(attaMentionUsernames("بلا منشن").isEmpty())
    }

    @Test fun savedCollectionsParseAndFilter() {
        val response = JSONObject().put(
            "collections",
            JSONArray()
                .put(JSONObject().put("id", "c1").put("name", "وصفات").put("count", 2))
                .put(JSONObject().put("id", "").put("name", "بلا معرّف"))
        )
        val collections = attaParseSavedCollections(response)
        assertEquals(listOf(AttaSavedCollection("c1", "وصفات", 2)), collections)

        val inCollection = JSONObject().put("id", "p1").put("collectionId", "c1")
        val unfiled = JSONObject().put("id", "p2").put("collectionId", JSONObject.NULL)
        val posts = listOf(inCollection, unfiled)
        assertEquals(posts, attaFilterSavedPosts(posts, "all"))
        assertEquals(listOf(unfiled), attaFilterSavedPosts(posts, "none"))
        assertEquals(listOf(inCollection), attaFilterSavedPosts(posts, "c1"))
        assertEquals("", attaPostCollectionId(unfiled))
    }

    @Test fun notificationPrefsRoundTripSevenTypesAndMuted() {
        assertEquals(7, attaNotificationTypes.size)
        val parsed = attaParseNotificationPrefs(
            JSONObject().put(
                "prefs",
                JSONObject()
                    .put("types", JSONObject().put("like", false).put("comment-reply", false))
                    .put("mutedUsers", JSONArray().put("@Spam_User").put("spam_user"))
            )
        )
        assertFalse(parsed.typeEnabled("like"))
        assertFalse(parsed.typeEnabled("comment-reply"))
        // الأنواع غير المذكورة مفعّلة افتراضيًا.
        assertTrue(parsed.typeEnabled("mention"))
        assertEquals(listOf("spam_user"), parsed.mutedUsers)

        val updated = parsed.withType("like", true).withMuted("@Other").withoutMuted("spam_user")
        val json = attaNotificationPrefsJson(updated).getJSONObject("prefs")
        assertTrue(json.getJSONObject("types").getBoolean("like"))
        assertEquals("other", json.getJSONArray("mutedUsers").getString(0))
        assertEquals(1, json.getJSONArray("mutedUsers").length())
    }

    @Test fun storyOwnershipReadsAuthorFields() {
        val mine = JSONObject().put("id", "s1")
            .put("authorInfo", JSONObject().put("username", "Omar"))
        assertTrue(attaIsMyStory(mine, "omar"))
        assertFalse(attaIsMyStory(mine, "sara"))
        assertFalse(attaIsMyStory(mine, ""))
        val byAuthor = JSONObject().put("author", "sara")
        assertEquals("sara", attaStoryAuthor(byAuthor))
    }
}
