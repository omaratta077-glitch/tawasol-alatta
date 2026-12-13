package com.alatta.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class BackgroundVideoPlaybackTest {
    @Test fun pipAspectClampsToAndroidLimits() {
        assertEquals(9f / 16f, pipAspectClamped(9f / 16f), 0.0001f)
        assertEquals(16f / 9f, pipAspectClamped(16f / 9f), 0.0001f)
        assertEquals(2.39f, pipAspectClamped(4f), 0.0001f)
        assertEquals(1f / 2.39f, pipAspectClamped(0.1f), 0.0001f)
        assertEquals(16f / 9f, pipAspectClamped(0f), 0.0001f)
        assertEquals(16f / 9f, pipAspectClamped(Float.NaN), 0.0001f)
    }

    private fun session(priority: Int, state: MutableList<String>) =
        BackgroundVideoSession(
            priority = priority,
            title = { "t" }, aspect = { 16f / 9f },
            isPlaying = { "playing" in state },
            toggle = { state += "toggle" },
            pause = { state.remove("playing"); state += "pause" },
            play = { state += "playing" },
            stop = { state += "stop" },
            foregroundService = priority == 2
        )

    @Test fun viewerSessionWinsOverMiniPlayerAndUnregisterRestores() {
        val miniState = mutableListOf("playing")
        val viewerState = mutableListOf("playing")
        val mini = session(1, miniState)
        val viewer = session(2, viewerState)
        try {
            BackgroundVideo.register(null, mini)
            BackgroundVideo.register(null, viewer)
            assertSame(viewer, BackgroundVideo.current())
            BackgroundVideo.unregister(viewer)
            assertSame(mini, BackgroundVideo.current())
        } finally {
            BackgroundVideo.unregister(mini)
            BackgroundVideo.unregister(viewer)
        }
        assertNull(BackgroundVideo.current())
    }

    @Test fun callPausesAndResumesOnlyWhatItPaused() {
        val state = mutableListOf("playing")
        val viewer = session(2, state)
        try {
            BackgroundVideo.register(null, viewer)
            BackgroundVideo.pauseForCall()
            assertTrue("pause" in state && "playing" !in state)
            BackgroundVideo.resumeAfterCall()
            assertTrue("playing" in state)
            // Explicit user toggle cancels a pending post-call resume.
            BackgroundVideo.pauseForCall()
            BackgroundVideo.noteUserToggle()
            state.remove("playing")
            BackgroundVideo.resumeAfterCall()
            assertTrue("playing" !in state)
        } finally {
            BackgroundVideo.unregister(viewer)
        }
    }
}
