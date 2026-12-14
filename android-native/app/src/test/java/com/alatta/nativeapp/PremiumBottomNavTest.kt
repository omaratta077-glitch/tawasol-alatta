package com.alatta.nativeapp

import org.junit.Assert.*
import org.junit.Test

class PremiumBottomNavTest {
    @Test fun topTabStripMatchesWebsiteTabsInOrder() {
        // Facebook home tab strip under the header, icons only: home, friends,
        // messages, video, notifications, menu. Friends, messages and
        // notifications live in the tab strip only (badges there), never
        // duplicated in the header. Quran is reached from the menu page.
        // The YouTube destination is labelled "فيديو".
        assertEquals(
            listOf("الرئيسية", "الأصدقاء", "الرسائل", "يوتيوب", "الإشعارات", "القائمة"),
            premiumBottomNavDestinations.map { it.first }
        )
        assertEquals(
            listOf("home", "users", "message-circle", "play-circle", "bell", "menu"),
            premiumBottomNavDestinations.map { it.second }
        )
        assertEquals(
            listOf("الرئيسية", "الأصدقاء", "الرسائل", "فيديو", "الإشعارات", "القائمة"),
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
        assertEquals(1, names.count { it == "الرسائل" })
        assertEquals(1, names.count { it == "الإشعارات" })
        // Quran left the tab bar but stays reachable from the menu.
        assertFalse(names.contains("القرآن"))
        assertEquals(names.size, names.distinct().size)
    }

    @Test fun facebookMenuSearchFiltersCardsLocally() {
        // بحث القائمة محلي: يطابق العنوان والكلمات المفتاحية مع تجاهل
        // التشكيل واختلافات الهمزة/التاء المربوطة، والفراغ يعرض الكل.
        assertTrue(attaMenuMatches("", "الرسائل"))
        assertTrue(attaMenuMatches("رسائل", "الرسائل", "محادثات messages"))
        assertTrue(attaMenuMatches("messages", "الرسائل", "محادثات messages"))
        assertTrue(attaMenuMatches("محفوظه", "العناصر المحفوظة", "مجموعات المحفوظات"))
        assertTrue(attaMenuMatches("قران", "القرآن", "المصحف"))
        assertTrue(attaMenuMatches("دعوة", "دعوة الأصدقاء"))
        assertFalse(attaMenuMatches("ريلز", "الرسائل", "محادثات"))
        assertFalse(attaMenuMatches("marketplace", "الأصدقاء", "friends"))
    }

    @Test fun oldTvNavigationCannotOpenAnEmptyScreen() {
        assertEquals("الرياضة", resolvedNativeDestination("العطا TV"))
        assertEquals("الرياضة", resolvedNativeDestination("الرياضة"))
        assertEquals("القرآن", resolvedNativeDestination("القرآن"))
    }
    @Test fun postTimeIsRelativeArabicAndEmptyWithoutRealTime() {
        val now = 1_700_000_000_000L
        assertEquals("", attaPostTimeAr(0L, now))
        assertEquals("الآن", attaPostTimeAr(now - 10_000L, now))
        assertEquals("منذ 5 دقيقة", attaPostTimeAr(now - 5 * 60_000L, now))
        assertEquals("منذ 3 ساعة", attaPostTimeAr(now - 3 * 3_600_000L, now))
        assertEquals("منذ 2 يوم", attaPostTimeAr(now - 2 * 86_400_000L, now))
    }
}
