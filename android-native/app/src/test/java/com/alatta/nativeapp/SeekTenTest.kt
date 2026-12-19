package com.alatta.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Test

/** أزرار تقديم/تأخير 10 ثوانٍ للفيديو المرفوع في عارض المنشور. */
class SeekTenTest {
    @Test fun forwardTenSeconds() {
        assertEquals(25_000L, attaSeekTargetMs(15_000L, 120_000L, 10_000L))
    }

    @Test fun backTenSeconds() {
        assertEquals(5_000L, attaSeekTargetMs(15_000L, 120_000L, -10_000L))
    }

    @Test fun clampedToStartAndEnd() {
        assertEquals(0L, attaSeekTargetMs(4_000L, 120_000L, -10_000L))
        assertEquals(120_000L, attaSeekTargetMs(115_000L, 120_000L, 10_000L))
    }

    @Test fun unknownDurationOnlyClampsStart() {
        assertEquals(25_000L, attaSeekTargetMs(15_000L, 0L, 10_000L))
        assertEquals(0L, attaSeekTargetMs(4_000L, -1L, -10_000L))
    }
}
