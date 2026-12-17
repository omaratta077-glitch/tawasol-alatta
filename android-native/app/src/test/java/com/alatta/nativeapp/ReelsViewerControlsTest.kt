package com.alatta.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class ReelsViewerControlsTest {
    @Test fun timeLabelFormatsMinutesAndHours() {
        assertEquals("0:00", reelTimeLabel(0L))
        assertEquals("0:00", reelTimeLabel(-5_000L))
        assertEquals("0:09", reelTimeLabel(9_900L))
        assertEquals("1:05", reelTimeLabel(65_000L))
        assertEquals("59:59", reelTimeLabel(3_599_000L))
        assertEquals("1:00:00", reelTimeLabel(3_600_000L))
        assertEquals("2:03:04", reelTimeLabel(7_384_000L))
    }

    @Test fun seekTargetClampsFractionAndDuration() {
        assertEquals(0L, reelSeekTargetMs(0.5f, 0L))
        assertEquals(0L, reelSeekTargetMs(0.5f, -1L))
        assertEquals(0L, reelSeekTargetMs(-0.5f, 60_000L))
        assertEquals(30_000L, reelSeekTargetMs(0.5f, 60_000L))
        assertEquals(60_000L, reelSeekTargetMs(1.5f, 60_000L))
    }

    @Test fun seekFractionClampsToBar() {
        assertEquals(0f, reelSeekFraction(-10f, 100), 0.001f)
        assertEquals(0f, reelSeekFraction(10f, 0), 0.001f)
        assertEquals(0.25f, reelSeekFraction(25f, 100), 0.001f)
        assertEquals(1f, reelSeekFraction(140f, 100), 0.001f)
    }

    private fun source(name: String): String =
        File("src/main/java/com/alatta/nativeapp/$name").readText()

    @Test fun facebookRailLayoutAndNoBottomPanel() {
        val viewer = source("AttaFreshReelsViewer.kt")
        // No permanent panel below the video any more.
        assertFalse(viewer.contains("Permanent panel below the video"))
        assertFalse(viewer.contains("Color(0xFF101010)"))
        assertFalse(viewer.contains("Slider("))
        // Vertical rail pinned to the physical left (Arabic RTL Facebook),
        // raised, 48dp touch targets: heart, comment and share, counts underneath.
        // No duplicated author avatar in the rail (author is bottom-right).
        assertTrue(viewer.contains("AbsoluteAlignment.BottomLeft"))
        assertTrue(viewer.contains("ReelRailAction("))
        assertTrue(viewer.contains("icon=\"heart\""))
        assertTrue(viewer.contains("icon=\"message-circle\""))
        assertTrue(viewer.contains("icon=\"send\""))
        assertFalse(viewer.contains("SiteIcon(\"plus\""))
        assertTrue(viewer.contains("Modifier.size(AttaSizes.reelsRailButton)"))
        assertTrue(source("AttaSizes.kt").contains("reelsRailButton = 48.dp"))
        assertTrue(viewer.contains("profileMedia(authorAvatar)"))
        // Caption/author over a bottom gradient, clear of the rail.
        assertTrue(viewer.contains("Brush.verticalGradient"))
        assertTrue(viewer.contains("absolutePadding(left=72.dp,right=14.dp,bottom=72.dp)"))
        assertTrue(viewer.contains("\"@\$authorUsername\""))
        // Facebook header: ريلز title top-right (reels mode only),
        // search/camera/profile top-left, optional callbacks so a viewer
        // without a real destination shows no dummy button; caption المزيد.
        assertTrue(viewer.contains("if(!postVideo85)Text(AttaLocale.tr(\"ريلز\")"))
        assertTrue(viewer.contains("onSearch: (() -> Unit)? = null"))
        assertTrue(viewer.contains("if(onSearch!=null)"))
        assertTrue(viewer.contains("if(onCreate!=null)"))
        assertTrue(viewer.contains("if(onMyProfile!=null)"))
        assertTrue(viewer.contains("caption.length>90"))
        assertTrue(viewer.contains("label=\"مشاركة\""))
        val main = source("MainActivity.kt")
        assertTrue(main.contains("onSearch = { navigate(\"استكشاف\") }"))
        assertTrue(main.contains("onCreate = { openHomeComposer() }"))
        assertTrue(main.contains("onMyProfile = { navigate(\"الملف\") }"))
        // Hairline seek bar raised above the system navigation bar,
        // draggable, time only while scrubbing;
        // mute/PiP/close float at the top; tap flash in the centre.
        assertTrue(viewer.contains("ReelSeekBar("))
        assertTrue(viewer.contains("if(scrubbing)Box(Modifier.align(Alignment.BottomCenter)"))
        assertTrue(viewer.contains("AbsoluteAlignment.TopRight"))
        assertTrue(viewer.contains("flashIcon"))
        // All chrome hidden in PiP, background session kept.
        assertTrue(viewer.contains("if(!pipMode){"))
        assertTrue(viewer.contains("BackgroundVideo.register"))
        assertTrue(viewer.contains("BackgroundVideoService.startOrUpdate"))
    }

    @Test fun youtubeReelsAutoplayAndCommandChannelSurviveSwipes() {
        val viewer = source("AttaFreshReelsViewer.kt")
        val main = source("MainActivity.kt")
        val player = source("AttaFreshYouTubePlayer.kt")
        // Root cause of dead YouTube reels: the reels call site must pass
        // autoPlay=true, else mediaPlaybackRequiresUserGesture blocks
        // every programmatic play command.
        val reelsCall = main.substringAfter("youtubeShortContent = { shortId")
            .substringBefore("nextReelsCursor")
        assertTrue(reelsCall.contains("autoPlay = true"))
        assertTrue(player.contains("settings.mediaPlaybackRequiresUserGesture = !autoPlay"))
        // Command counter is monotonic across reels, never reset per reel.
        assertTrue(viewer.contains("var youtubeCommand by remember{mutableIntStateOf(0)}"))
        assertFalse(viewer.contains("var youtubeCommand by remember(reel.key)"))
        // No pause racing a YouTube -> YouTube switch; pause only when
        // leaving YouTube for another reel type.
        assertTrue(viewer.contains("reels[next].youtubeId==null"))
        // JS remembers play intent before onReady / across loadVideoById,
        // so the first autoplay command can no longer be dropped.
        assertTrue(player.contains("window.__attaWantPlay"))
        assertTrue(player.contains("(state===5||state===-1)&&window.__attaWantPlay"))
        assertTrue(player.contains("embedCommand('playVideo',[])"))
        // The 85% stretch, factor-3 shrunk YouTube UI and bottom rotate
        // button of the dedicated player stay untouched.
        assertTrue(player.contains("window.innerHeight*0.85"))
        assertTrue(player.contains("width:300%!important;height:300%!important"))
        assertTrue(player.contains("id=\"rotateBtn\""))
        assertFalse(player.contains("poster"))
    }
}
