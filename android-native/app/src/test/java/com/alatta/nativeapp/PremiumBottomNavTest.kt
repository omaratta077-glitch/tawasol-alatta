package com.alatta.nativeapp

import org.junit.Assert.*
import org.junit.Test

class PremiumBottomNavTest {
    @Test fun topTabStripMatchesWebsiteTabsInOrder() {
        // Top tab strip under the header, six website tabs, icons only: home, friends, video, Quran, notifications, menu.
        // Friends and notifications live in the tab strip only (badges there), never in the header. The YouTube destination is labelled "فيديو".
        assertEquals(
            listOf("الرئيسية", "الأصدقاء", "يوتيوب", "القرآن", "الإشعارات", "القائمة"),
            premiumBottomNavDestinations.map { it.first }
        )
        assertEquals(
            listOf("home", "users", "play-circle", "book-open", "bell", "menu"),
            premiumBottomNavDestinations.map { it.second }
        )
        assertEquals(
            listOf("الرئيسية", "الأصدقاء", "فيديو", "القرآن", "الإشعارات", "القائمة"),
            premiumBottomNavDestinations.map { it.third }
        )
    }

    @Test fun removedTvExperimentNeverAppearsInTopTabStrip() {
        val names = premiumBottomNavDestinations.map { it.first }
        assertFalse(names.contains("العطا TV"))
        // Sports is reached from the menu, not from the tab bar.
        assertEquals(0, names.count { it == "الرياضة" })
        // Reels renders the bar with no active tab; it is not a tab itself.
        assertFalse(names.contains("ريلز"))
        assertEquals(1, names.count { it == "الأصدقاء" })
        assertEquals(1, names.count { it == "الإشعارات" })
        assertEquals(names.size, names.distinct().size)
    }

    @Test fun oldTvNavigationCannotOpenAnEmptyScreen() {
        assertEquals("الرياضة", resolvedNativeDestination("العطا TV"))
        assertEquals("الرياضة", resolvedNativeDestination("الرياضة"))
        assertEquals("القرآن", resolvedNativeDestination("القرآن"))
    }
}
