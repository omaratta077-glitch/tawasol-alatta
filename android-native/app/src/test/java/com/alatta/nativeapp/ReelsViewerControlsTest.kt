package com.alatta.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Test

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
}
