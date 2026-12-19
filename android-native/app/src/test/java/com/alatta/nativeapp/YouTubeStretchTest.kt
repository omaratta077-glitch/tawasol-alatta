package com.alatta.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class YouTubeStretchTest {
    @Test fun portraitPhoneFactorCoversEightyFivePercentHeight() {
        // 1080x2340: الارتفاع الطبيعي 1080*9/16=607.5، والعامل يغطي
        // 85% من 2340 أي 1989 بطلب عمر الأخير، بعرض كامل
        // وخلفية مموّهة فوقه وتحته.
        val factor = attaYouTubeStretchFactor(1080f, 2340f)
        assertEquals(1989f / 607.5f, factor, 0.001f)
        assertEquals(1989f, 1080f * 9f / 16f * factor, 0.1f)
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
        assertTrue(stretched.contains("window.innerHeight*0.85"))
        assertTrue(stretched.contains("window.attaSetStretch"))
        // عند ظهور التحكم السفلي يُرفع فيديو 85% حتى لا يتداخل الشريط
        // مع أسفله (حجز 72px أسفل الشاشة).
        assertTrue(stretched.contains("72-window.innerHeight*0.075"))
        // أيقونات ونصوص يوتيوب مخفية حتى لا تتشوه، والتحكم المخصص
        // غير الممدد يظهر في وضع التمديد فقط.
        assertTrue(stretched.contains("controls:0"))
        assertTrue(stretched.contains("showinfo:0"))
        assertTrue(stretched.contains("modestbranding:1"))
        assertTrue(stretched.contains("iv_load_policy:3"))
        assertTrue(stretched.contains("fs:0"))
        assertTrue(stretched.contains("body.controls #controls{display:flex}"))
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
        assertTrue(plain.contains("window.__attaControls=0===1"))
    }

    @Test fun rotateButtonLivesInBottomControlsAndTogglesOrientation() {
        // من الطولي للعرض، ومن العرض رجوعًا للطولي بالزر نفسه.
        assertEquals(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE,
            attaRotateTargetOrientation(isLandscape = false))
        assertEquals(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT,
            attaRotateTargetOrientation(isLandscape = true))

        val html = AttaFreshYouTubeHtml.create(
            "dQw4w9WgXcQ", autoPlay = true, stretchToFill = true, showControls = true)
        assertTrue(html.contains("window.__attaControls=1===1"))
        assertTrue(html.contains("window.attaSetControls"))
        // زر التدوير داخل شريط التحكم السفلي بجانب التشغيل والتقدم والوقت،
        // لا فوق الفيديو، ويبقى الشريط ظاهرًا أفقيًا (body.controls لا stretch).
        val controls = html.substringAfter("id=\"controls\"")
            .substringBefore("</div>")
        assertTrue(controls.contains("id=\"playBtn\""))
        assertTrue(controls.contains("id=\"seek\""))
        assertTrue(controls.contains("id=\"time\""))
        assertTrue(controls.contains("id=\"rotateBtn\""))
        // زرا تأخير/تقديم 10 ثوانٍ واضحان حول شريط التقدم القابل
        // للسحب (طلب عمر)، عبر seekTo في وضعي API والتضمين معًا.
        assertTrue(controls.contains("id=\"backBtn\""))
        assertTrue(controls.contains("id=\"fwdBtn\""))
        assertTrue(controls.contains("تأخير 10 ثوانٍ"))
        assertTrue(controls.contains("تقديم 10 ثوانٍ"))
        assertTrue(html.contains("window.attaSeekBy(-10)"))
        assertTrue(html.contains("window.attaSeekBy(10)"))
        assertTrue(html.contains("p.seekTo(target,true)"))
        assertTrue(controls.contains("تدوير الشاشة بالعرض"))
        assertTrue(html.contains("body.controls #controls{display:flex}"))
        assertFalse(html.contains("body.stretch #controls"))
        assertTrue(html.contains("emit('ROTATE')"))
        // زر PiP واضح في شريط التحكم السفلي بجانب التدوير، لا فوق الفيديو.
        assertTrue(controls.contains("id=\"pipBtn\""))
        assertTrue(html.contains("emit('PIP')"))
        assertTrue(html.contains("الرجوع للوضع الطولي"))
        // عامل تصغير واجهة يوتيوب 3 والفيديو 85% طوليًا بلا تغيير.
        assertTrue(html.contains("width:300%!important;height:300%!important"))
        assertTrue(html.contains("transform:scale(0.333333)"))
        assertTrue(html.contains("window.innerHeight*0.85"))
    }

    @Test fun iframeApiStallFallsBackToDirectEmbed() {
        // تعليق iframe_api بلا onReady ولا onerror كان شاشة سوداء حتى
        // مهلة 18 ثانية ثم رسالة؛ الآن مهلة داخلية 8 ثوانٍ ثم تضمين
        // مباشر رسمي، ومهلة Kotlin أطول مع إعادة محاولة واحدة.
        assertTrue(ATTA_YOUTUBE_READY_TIMEOUT_MS > 18_000L)
        val html = AttaFreshYouTubeHtml.create(
            "dQw4w9WgXcQ", autoPlay = true, stretchToFill = true, showControls = true)
        assertTrue(html.contains("window.__attaStartEmbedFallback"))
        assertTrue(html.contains("script.onerror=function(){window.__attaStartEmbedFallback()}"))
        assertTrue(html.contains("},8000);"))
        assertTrue(html.contains("https://www.youtube-nocookie.com/embed/"))
        assertTrue(html.contains("'&playsinline=1&controls=0&rel=0&modestbranding=1&enablejsapi=1'"))
        assertTrue(html.contains("'&origin=https://appassets.androidplatform.net&iv_load_policy=3&fs=0&disablekb=1'"))
        // نفس واجهة JS في وضع التضمين: أوامر postMessage بأسماء
        // YT.Player، وحالة/وقت/مدة من infoDelivery، وخطأ المشغّل.
        assertTrue(html.contains("event:'command',func:func"))
        assertTrue(html.contains("event:'listening'"))
        assertTrue(html.contains("data.event==='onReady'"))
        assertTrue(html.contains("data.event==='infoDelivery'"))
        assertTrue(html.contains("emit('PLAYER_ERROR:'+String(data.info))"))
        assertTrue(html.contains("emit('ERROR:EMBED_TIMEOUT')"))
        assertTrue(html.contains("},12000);"))
        // البديل بنفس #player: عامل تصغير الواجهة 3 والتمديد 85%
        // وزرا التدوير/PiP كما هي، وبلا بوستر.
        assertTrue(html.contains("frame.id='player'"))
        assertTrue(html.contains("width:300%!important;height:300%!important"))
        assertTrue(html.contains("transform:scale(0.333333)"))
        assertTrue(html.contains("window.innerHeight*0.85"))
        assertTrue(html.contains("id=\"rotateBtn\""))
        assertTrue(html.contains("id=\"pipBtn\""))
        assertFalse(html.contains("poster"))
        // رجوع 1.0.310: لا إعادة تشغيل قسرية عند CUED/UNSTARTED في
        // مسار API؛ autoplay وonReady وloadVideoById تكفي كما 1.0.308.
        assertFalse(html.contains("YT.PlayerState.CUED"))
        assertFalse(html.contains("YT.PlayerState.UNSTARTED"))
    }
}
