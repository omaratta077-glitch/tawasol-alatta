package com.alatta.nativeapp

import org.junit.Assert.*
import org.junit.Test

class PremiumBottomNavTest {
    @Test fun topTabStripMatchesWebsiteTabsInOrder() {
        // Top tab strip under the header, four website tabs, icons only: home, video, Quran, menu.
        // Friends live in the menu; notifications live in the header only, never duplicated. The YouTube destination is labelled "فيديو".
        assertEquals(
            listOf("الرئيسية", "يوتيوب", "القرآن", "القائمة"),
            premiumBottomNavDestinations.map { it.first }
        )
        assertEquals(
            listOf("home", "play-circle", "book-open", "menu"),
            premiumBottomNavDestinations.map { it.second }
        )
        assertEquals(
            listOf("الرئيسية", "فيديو", "القرآن", "القائمة"),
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
        assertFalse(names.contains("الأصدقاء"))
        assertFalse(names.contains("الإشعارات"))
        assertEquals(names.size, names.distinct().size)
    }

    @Test fun oldTvNavigationCannotOpenAnEmptyScreen() {
        assertEquals("الرياضة", resolvedNativeDestination("العطا TV"))
        assertEquals("الرياضة", resolvedNativeDestination("الرياضة"))
        assertEquals("القرآن", resolvedNativeDestination("القرآن"))
    }
}
