package com.alatta.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class YouTubeStretchTest {
    @Test fun portraitPhoneFactorCoversSixtyPercentHeight() {
        // 1080x2340: الارتفاع الطبيعي 1080*9/16=607.5، والعامل يغطي
        // 60% من 2340 أي 1404، متمركزًا مع خلفية مموّهة فوقه وتحته.
        val factor = attaYouTubeStretchFactor(1080f, 2340f)
        assertEquals(1404f / 607.5f, factor, 0.001f)
        assertEquals(1404f, 1080f * 9f / 16f * factor, 0.1f)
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
        assertTrue(stretched.contains("window.innerHeight*0.6"))
        assertTrue(stretched.contains("window.attaSetStretch"))
        // أيقونات ونصوص يوتيوب مخفية حتى لا تتشوه، والتحكم المخصص
        // غير الممدد يظهر في وضع التمديد فقط.
        assertTrue(stretched.contains("controls:0"))
        assertTrue(stretched.contains("showinfo:0"))
        assertTrue(stretched.contains("modestbranding:1"))
        assertTrue(stretched.contains("iv_load_policy:3"))
        assertTrue(stretched.contains("fs:0"))
        assertTrue(stretched.contains("body.stretch #controls{display:flex}"))
        assertTrue(stretched.contains("id=\"playBtn\""))
        assertTrue(stretched.contains("id=\"seek\""))
        assertTrue(stretched.contains("seekTo(target,true)"))
        assertTrue(stretched.contains("getCurrentTime()"))
        assertTrue(stretched.contains("getDuration()"))
        assertTrue(stretched.contains("window.attaToggle"))
        assertFalse(stretched.contains("controls:1"))
        // واجهة يوتيوب نفسها مصغّرة: منفذ iframe مضاعف ثلاث مرات
        // ومصغّر بصريًا بالثلث، والفيديو يظهر فورًا بلا بوستر حجب.
        assertTrue(stretched.contains("#player,iframe#player{position:absolute;left:0;top:0;width:300%!important;height:300%!important;transform:scale(0.333333);transform-origin:top left;display:block;border:0}"))
        assertFalse(stretched.contains("iframe{width:100%!important"))
        assertFalse(stretched.contains("poster"))
        assertFalse(stretched.contains("maxresdefault"))
        // التحكم السفلي المخصص أصغر: زر 32px وخط 12px.
        assertTrue(stretched.contains("#playBtn{flex:none;width:32px;height:32px"))
        assertTrue(stretched.contains("font:12px system-ui"))

        val plain = AttaFreshYouTubeHtml.create("dQw4w9WgXcQ", autoPlay = true)
        assertTrue(plain.contains("window.__attaStretch=0===1"))
        assertFalse(plain.contains("window.__attaStretch=1===1"))
    }
}
