package com.alatta.nativeapp

import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * نظام المقاسات الموحّد الوحيد للتطبيق (طلب عمر: المقاسات نفسها اللي في فيسبوك
 * بلقطاته الأربع — مقارنة بيننا وبين فيسبوك، لا بين عناصرنا وبعضها).
 *
 * القاعدة: داخل السياق الواحد كل الأيقونات بنفس dp، وكل حاوية دائرية
 * بنفس القطر، وكل مدخل بنفس الارتفاع والحشوة والخط والزوايا. لا تُكتب
 * مقاسات أيقونات/أزرار/مدخلات جديدة كأرقام مبعثرة في الشاشات؛ تُضاف هنا
 * أولًا ثم تُستخدم. الاستثناءات المقصودة خارج هذا النظام: أيقونات
 * التشغيل الكبيرة فوق الوسائط نفسها، وأيقونات الحالات الفارغة، وشعار
 * AL-ATTA، لأنها عناصر عرض لا أزرار واجهة.
 */
internal object AttaSizes {
    // أيقونات وحاوياتها الدائرية، لكل سياق مقاس واحد.
    val iconHeader = 22.dp          // هيدر الرئيسية + أعلى الريلز
    val circleButton = 40.dp        // حاوية أي زر دائري (هيدر/قائمة/دردشة/ريلز)
    val iconTab = 26.dp             // شريط التبويبات
    val tabBarHeight = 52.dp
    val iconMenuCard = 32.dp        // بطاقات شبكة القائمة
    val iconMenuEntry = 22.dp       // صفوف القائمة (داخل circleButton)
    val menuEntryHeight = 56.dp
    val iconReelsRail = 32.dp       // شريط تفاعل الريلز العمودي
    val reelsRailButton = 48.dp   // هدف لمس فقط؛ الأيقونة بلا دائرة ضخمة مثل فيسبوك
    val iconChat = 22.dp            // أزرار الدردشة الدائرية (داخل circleButton)
    val iconChatComposer = 28.dp    // + والإرسال بجانب حقل الرسالة
    val chatComposerButton = 48.dp
    val iconPostAction = 22.dp      // إعجاب/تعليق/مشاركة/حفظ أسفل المنشور
    val postActionHeight = 44.dp
    val iconInline = 20.dp          // أيقونة بجانب نص: أدوات منشئ/بحث/صفوف
    val iconSmall = 16.dp           // مسح/إغلاق صغير داخل حقل أو شارة
    val iconFab = 28.dp             // الزر العائم
    val fabSize = 56.dp
    val iconStoryAdd = 28.dp        // + إنشاء قصة داخل دائرة القصة/بطاقتها

    // صور رمزية ثابتة لكل سياق.
    val avatarPost = 44.dp          // مؤلف منشور
    val avatarComposer = 40.dp      // صورة «بم تفكر؟»
    val avatarComment = 32.dp       // صاحب تعليق
    val avatarReply = 28.dp         // رد على تعليق
    val avatarChatList = 56.dp      // قائمة الرسائل
    val avatarChatHeader = 40.dp    // ترويسة المحادثة واختيار محادثة جديدة
    val avatarChatEmpty = 72.dp     // بداية محادثة فارغة
    val avatarStory = 60.dp         // دوائر قصص الرسائل والرئيسية
    val avatarMenuProfile = 56.dp   // بطاقة بروفايل القائمة
    val avatarReelsAuthor = 40.dp   // مؤلف الريلز
    val avatarStoryCard = 40.dp     // صورة صاحب القصة على بطاقتها

    // شارات ونقاط حضور موحّدة.
    val badgeMinSize = 20.dp
    val badgeFontSize = 11.sp
    val badgeHorizontalPadding = 6.dp
    val onlineDot = 14.dp

    // مدخلات موحّدة: حقل نموذج (نص/كلمة سر/إدارة/استطلاع/مجموعة)،
    // كبسولة كتابة (تعليق/رسالة/«بم تفكر؟»)، وحقل بحث.
    val fieldMinHeight = 52.dp
    val fieldRadius = 14.dp
    val capsuleInputMinHeight = 44.dp
    val capsuleRadius = 22.dp
    val searchHeight = 44.dp
    val searchRadius = 22.dp
    val inputFontSize = 16.sp
    val inputPlaceholderFontSize = 15.sp
    val inputHorizontalPadding = 14.dp
    val inputVerticalPadding = 12.dp

    // أزرار موحّدة الارتفاع داخل السياق الواحد.
    val primaryButtonHeight = 52.dp // دخول/تسجيل/جوجل
    val dialogButtonHeight = 48.dp  // أزرار الحوارات الأساسية
    val buttonRadius = 16.dp
    val chipHeight = 36.dp          // شرائح/فلاتر
    val inlineActionHeight = 40.dp  // إجراء بأيقونة ونص في صف واحد
    val headerHeight = 56.dp

    // مقاسات فيسبوك من لقطات عمر (شاشة ~1080px): خطوط وعناصر الشاشات الأربع.
    val brandFontSize = 28.sp       // AL-ATTA الأزرق الكبير بالهيدر
    val screenTitleFont = 28.sp     // عنوانا «الرسائل» و«القائمة»
    val reelsTitleFont = 24.sp      // عنوان «ريلز»
    val iconReelsTop = 28.dp        // أيقونات أعلى الريلز
    val reelsCountFont = 14.sp      // عدّاد شريط الريلز العمودي
    val iconComposerAction = 28.dp  // صورة/فيديو أسفل «بم تفكر؟»
    val composerActionFont = 14.sp
    val storyCardWidth = 112.dp
    val storyCardHeight = 200.dp
    val postAuthorNameFont = 17.sp
    val postTextFont = 16.sp
    val chatNameFont = 17.sp        // اسم المحادثة بقائمة الرسائل
    val chatLastFont = 15.sp        // آخر رسالة
    val menuCardHeight = 84.dp      // بطاقة شبكة القائمة
    val menuCardFont = 16.sp
}
