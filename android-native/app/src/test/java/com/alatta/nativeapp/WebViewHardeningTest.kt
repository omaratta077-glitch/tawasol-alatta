package com.alatta.nativeapp

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WebViewHardeningTest {
    @Test fun mainFrameStaysOnExpectedHosts() {
        val youtube = setOf("youtube.com", "youtube-nocookie.com", "appassets.androidplatform.net")
        assertTrue(webNavigationAllowed("https://www.youtube.com/embed/abc", youtube))
        assertTrue(webNavigationAllowed("about:blank", youtube))
        assertFalse(webNavigationAllowed("https://evil.example/phish", youtube))
        assertFalse(webNavigationAllowed("http://www.youtube.com/embed/abc", youtube))
        assertFalse(webNavigationAllowed("javascript:alert(1)", youtube))
        assertFalse(webNavigationAllowed("https://youtube.com.evil.example/", youtube))
    }

    @Test fun publisherPageStaysOnItsOwnSite() {
        val page = "https://www.aljazeera360.com/live"
        assertTrue(sameSiteNavigation("https://www.aljazeera360.com/watch", page))
        assertTrue(sameSiteNavigation("https://aljazeera360.com/watch", page))
        assertTrue(sameSiteNavigation("https://player.aljazeera360.com/embed", page))
        assertFalse(sameSiteNavigation("https://tracker.example/redirect", page))
        assertFalse(sameSiteNavigation("http://www.aljazeera360.com/live", page))
    }
}
