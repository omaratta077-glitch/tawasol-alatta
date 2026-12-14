package com.alatta.nativeapp

import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * المقاسات المستهدفة هي مقاسات فيسبوك نفسها في لقطات عمر الأربع
 * (ماسنجر، ريلز، رئيسية، قائمة) — مقارنة بيننا وبين فيسبوك.
 */
class AttaSizesTest {
    @Test fun homeMatchesFacebookScreenshot() {
        assertEquals(40.dp, AttaSizes.circleButton)      // دائرة هيدر رمادية
        assertEquals(22.dp, AttaSizes.iconHeader)
        assertEquals(28.sp, AttaSizes.brandFontSize)     // AL-ATTA أزرق كبير
        assertEquals(26.dp, AttaSizes.iconTab)           // تبويبات
        assertEquals(52.dp, AttaSizes.tabBarHeight)
        assertEquals(44.dp, AttaSizes.capsuleInputMinHeight) // كبسولة «بم تفكر؟»
        assertEquals(40.dp, AttaSizes.avatarComposer)
        assertEquals(28.dp, AttaSizes.iconComposerAction)    // زر صورة
        assertEquals(112.dp, AttaSizes.storyCardWidth)   // بطاقات قصص
        assertEquals(200.dp, AttaSizes.storyCardHeight)
        assertEquals(44.dp, AttaSizes.avatarPost)        // مؤلف منشور
        assertEquals(17.sp, AttaSizes.postAuthorNameFont)
        assertEquals(16.sp, AttaSizes.postTextFont)
    }

    @Test fun messengerMatchesFacebookScreenshot() {
        assertEquals(28.sp, AttaSizes.screenTitleFont)   // عنوان «الرسائل»
        assertEquals(60.dp, AttaSizes.avatarStory)       // دوائر قصص
        assertEquals(56.dp, AttaSizes.avatarChatList)    // صورة محادثة
        assertEquals(17.sp, AttaSizes.chatNameFont)
        assertEquals(15.sp, AttaSizes.chatLastFont)
        assertEquals(56.dp, AttaSizes.fabSize)           // زر + عائم
        assertTrue(AttaSizes.fabSize > AttaSizes.iconFab)
    }

    @Test fun reelsMatchFacebookScreenshot() {
        assertEquals(32.dp, AttaSizes.iconReelsRail)     // شريط عمودي كبير
        assertTrue(AttaSizes.reelsRailButton > AttaSizes.iconReelsRail)
        assertEquals(14.sp, AttaSizes.reelsCountFont)
        assertEquals(24.sp, AttaSizes.reelsTitleFont)    // عنوان «ريلز»
        assertEquals(28.dp, AttaSizes.iconReelsTop)      // أيقونات علوية
    }

    @Test fun menuMatchesFacebookScreenshot() {
        assertEquals(28.sp, AttaSizes.screenTitleFont)   // عنوان «القائمة»
        assertEquals(56.dp, AttaSizes.avatarMenuProfile) // بطاقة بروفايل
        assertEquals(84.dp, AttaSizes.menuCardHeight)    // شبكة بطاقات
        assertEquals(32.dp, AttaSizes.iconMenuCard)
        assertEquals(16.sp, AttaSizes.menuCardFont)
    }

    @Test fun sharedScaleStaysConsistent() {
        assertEquals(AttaSizes.capsuleInputMinHeight / 2, AttaSizes.capsuleRadius)
        assertEquals(AttaSizes.searchHeight / 2, AttaSizes.searchRadius)
        assertEquals(AttaSizes.fieldMinHeight, AttaSizes.primaryButtonHeight)
        assertTrue(AttaSizes.avatarReply < AttaSizes.avatarComment)
        assertTrue(AttaSizes.avatarComment < AttaSizes.avatarPost)
        assertTrue(AttaSizes.inputFontSize > AttaSizes.inputPlaceholderFontSize)
        assertTrue(AttaSizes.tabBarHeight > AttaSizes.iconTab)
        assertTrue(AttaSizes.postActionHeight > AttaSizes.iconPostAction)
        assertTrue(AttaSizes.circleButton > AttaSizes.iconHeader)
    }

    @Test fun eachTabFunctionAppearsOnce() {
        // القائمة/الأصدقاء/الرسائل/الإشعارات مرة واحدة في التبويبات؛
        // الهيدر بلا قائمة (انظر PremiumHeader) فلا تكرار على الشاشة.
        val names = premiumBottomNavDestinations.map { it.first }
        listOf("القائمة", "الأصدقاء", "الرسائل", "الإشعارات", "الرئيسية", "يوتيوب")
            .forEach { assertEquals(it, 1, names.count { name -> name == it }) }
    }
}
