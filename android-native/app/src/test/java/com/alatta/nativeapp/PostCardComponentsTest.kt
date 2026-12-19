package com.alatta.nativeapp

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
@org.robolectric.annotation.Config(sdk = [33], application = android.app.Application::class)
class PostCardComponentsTest {
    @Test fun savedCardColorWinsAndMissingColorIsDerivedStably() {
        val saved = JSONObject().put("id", "p1").put("text", "أهلًا").put("cardColor", 5)
        assertEquals(5, attaCardColorIndex(saved, "أهلًا"))
        val legacy = JSONObject().put("id", "p1").put("text", "أهلًا")
        val derived = attaCardColorIndex(legacy, "أهلًا")
        assertTrue(derived in 0..7)
        assertEquals(derived, attaCardColorIndex(legacy, "أهلًا"))
        assertEquals(derived, attaDerivedCardColorIndex("p1", "أهلًا"))
        val invalid = JSONObject().put("id", "p1").put("text", "أهلًا").put("cardColor", 9)
        assertEquals(derived, attaCardColorIndex(invalid, "أهلًا"))
    }

    @Test fun onlyShortTextOnlyPostsBecomeColoredCards() {
        val short = JSONObject().put("id", "p2").put("text", "منشور قصير")
        assertTrue(isAttaColoredTextPost(short, "منشور قصير"))
        assertTrue(isAttaColoredTextPost(short, "x".repeat(130)))
        assertFalse(isAttaColoredTextPost(short, "x".repeat(131)))
        assertFalse(isAttaColoredTextPost(short, "   "))
        val withImage = JSONObject().put("id", "p3").put("text", "قصير")
            .put("image", "/media/a.jpg")
        assertFalse(isAttaColoredTextPost(withImage, "قصير"))
        val withVideo = JSONObject().put("id", "p4").put("text", "قصير")
            .put("video", "/media/a.mp4")
        assertFalse(isAttaColoredTextPost(withVideo, "قصير"))
        val withPoll = JSONObject().put("id", "p5").put("text", "قصير")
            .put("poll", JSONObject().put("question", "؟"))
        assertFalse(isAttaColoredTextPost(withPoll, "قصير"))
    }
}
