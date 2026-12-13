package com.alatta.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class YouTubeStretchTest {
    @Test fun portraitPhoneFactorCoversFullHeight() {
        // 1080x2340: الارتفاع الطبيعي 1080*9/16=607.5، والعامل يغطي 2340 كاملة.
        val factor = attaYouTubeStretchFactor(1080f, 2340f)
        assertEquals(2340f / 607.5f, factor, 0.001f)
        assertEquals(2340f, 1080f * 9f / 16f * factor, 0.1f)
    }

    @Test fun exact16x9NeedsNoStretch() {
        assertEquals(1f, attaYouTubeStretchFactor(1920f, 1080f), 0.001f)
    }

    @Test fun landscapeNeverShrinksBelowOne() {
        assertEquals(1f, attaYouTubeStretchFactor(2340f, 1080f), 0.001f)
        assertEquals(1f, attaYouTubeStretchFactor(0f, 2340f), 0.001f)
        assertEquals(1f, attaYouTubeStretchFactor(1080f, 0f), 0.001f)
    }

    @Test fun htmlCarriesStretchOnlyWhenRequested() {
        val stretched = AttaFreshYouTubeHtml.create("dQw4w9WgXcQ", autoPlay = true, stretchToFill = true)
        assertTrue(stretched.contains("window.__attaStretch=1===1"))
        assertTrue(stretched.contains("height:56.25vw"))
        assertTrue(stretched.contains("scaleY("))
        assertTrue(stretched.contains("window.attaSetStretch"))

        val plain = AttaFreshYouTubeHtml.create("dQw4w9WgXcQ", autoPlay = true)
        assertTrue(plain.contains("window.__attaStretch=0===1"))
        assertFalse(plain.contains("window.__attaStretch=1===1"))
    }
}
