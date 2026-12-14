package com.alatta.nativeapp

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

// تُنتج متجهات Android مباشرةً من cloudflare-site/public/icons.js.
// لا يستخدم هذا الملف رموزًا نصية بديلة أو إيموجي يختلف حسب المنصة.
//
// أسماء الثوابت تاريخية ومحفوظة لتوافق كل الاستدعاءات في الملفات الأخرى،
// لكن القيم الآن هي ألوان واجهة الموقع البيضاء/الزرقاء (أسلوب فيسبوك).
// طبقة الألوان المركزية في Features3.kt (وضع ليلي/نهاري): الثوابت
// التاريخية getters تقرأ حالة الثيم، فقراءتها أثناء التركيب تُعيد
// تركيب الهيدر والتبويبات والبطاقات عند التبديل. لا تُستخدم ألوان
// النص الأساسي على أسطح داكنة مقصودة: مواضع الفيديو/الريلز تستخدم
// الأبيض أو الأزرق صراحةً (انظر PremiumReactionAction بالوضع العمودي).
internal val PremiumGold: Color get() = attaBlue // الأزرق الأساسي
internal val PremiumGoldLight: Color get() = attaTextColor
internal val PremiumBackground: Color get() = attaBackground
internal val PremiumPanel: Color get() = attaPanelColor
internal val PremiumBorder: Color get() = attaBorderColor
internal val PremiumMuted: Color get() = attaMutedColor

// ألوان مساعدة خاصة بهذا الملف: خلفية الأزرار الدائرية وشارة الإشعارات.
private val PremiumCircleButton: Color get() = attaCircleColor
private val PremiumBadgeRed = Color(0xFFE41E3F)

@Composable
internal fun SiteIcon(
    name: String,
    modifier: Modifier = Modifier,
    tint: Color = PremiumGold,
    size: Dp = AttaSizes.iconTab,
    contentDescription: String = name
) {
    val resId = when (name) {
        "book-open" -> R.drawable.atta_ic_book_open
        "book-text" -> R.drawable.atta_ic_book_text
        "hand-heart" -> R.drawable.atta_ic_hand_heart
        "trophy" -> R.drawable.atta_ic_trophy
        "play-circle" -> R.drawable.atta_ic_play_circle
        "user-round" -> R.drawable.atta_ic_user_round
        "home" -> R.drawable.atta_ic_home
        "search" -> R.drawable.atta_ic_search
        "bell" -> R.drawable.atta_ic_bell
        "message-circle" -> R.drawable.atta_ic_message_circle
        "mail" -> R.drawable.atta_ic_mail
        "user" -> R.drawable.atta_ic_user
        "user-plus" -> R.drawable.atta_ic_user_plus
        "users" -> R.drawable.atta_ic_users
        "bookmark" -> R.drawable.atta_ic_bookmark
        "ellipsis" -> R.drawable.atta_ic_ellipsis
        "menu" -> R.drawable.atta_ic_menu
        "plus" -> R.drawable.atta_ic_plus
        "image" -> R.drawable.atta_ic_image
        "video" -> R.drawable.atta_ic_video
        "chart" -> R.drawable.atta_ic_chart
        "clock" -> R.drawable.atta_ic_clock
        "smile" -> R.drawable.atta_ic_smile
        "send" -> R.drawable.atta_ic_send
        "chevron-left" -> R.drawable.atta_ic_chevron_left
        "chevron-down" -> R.drawable.atta_ic_chevron_down
        "phone" -> R.drawable.atta_ic_phone
        "phone-off" -> R.drawable.atta_ic_phone_off
        "paperclip" -> R.drawable.atta_ic_paperclip
        "mic" -> R.drawable.atta_ic_mic
        "mic-off" -> R.drawable.atta_ic_mic_off
        "camera" -> R.drawable.atta_ic_camera
        "camera-off" -> R.drawable.atta_ic_camera_off
        "monitor" -> R.drawable.atta_ic_monitor
        "volume" -> R.drawable.atta_ic_volume
        "volume-off" -> R.drawable.atta_ic_volume_off
        "heart" -> R.drawable.atta_ic_heart
        "heart-filled" -> R.drawable.atta_ic_heart_filled
        "repeat" -> R.drawable.atta_ic_repeat
        "share" -> R.drawable.atta_ic_share
        "globe" -> R.drawable.atta_ic_globe
        "flame" -> R.drawable.atta_ic_flame
        "upload" -> R.drawable.atta_ic_upload
        "x" -> R.drawable.atta_ic_x
        "square" -> R.drawable.atta_ic_square
        "log-out" -> R.drawable.atta_ic_log_out
        "lock" -> R.drawable.atta_ic_lock
        "youtube" -> R.drawable.atta_ic_youtube
        "play" -> R.drawable.atta_ic_play
        "pause" -> R.drawable.atta_ic_pause
        "skip-back" -> R.drawable.atta_ic_skip_back
        "skip-forward" -> R.drawable.atta_ic_skip_forward
        "arrow-left" -> R.drawable.atta_ic_arrow_left
        "check" -> R.drawable.atta_ic_check
        "pip" -> R.drawable.atta_ic_pip
        else -> R.drawable.atta_ic_ellipsis
    }
    Icon(painter = painterResource(resId), contentDescription = contentDescription, tint = tint, modifier = modifier.size(size))
}

// هيدر الرئيسية بشكل فيسبوك بلقطة عمر: AL-ATTA بالأزرق (لا facebook)
// بجانب الشعار، وزر دائري رمادي واحد فقط: بحث (إنشاء المنشور مرة
// واحدة في كبسولة «بم تفكر؟»). القائمة
// والأصدقاء والرسائل والإشعارات في شريط التبويبات تحت الهيدر بشاراتها؛
// كل وظيفة مرة واحدة في الشاشة، بلا تكرار بين الهيدر والتبويبات.
@Composable
internal fun PremiumHeader(
    current: String,
    onNavigate: (String) -> Unit
) {
    Column(Modifier.fillMaxWidth().background(PremiumPanel)) {
        Row(
            Modifier.fillMaxWidth().height(AttaSizes.headerHeight).padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.clickable { onNavigate("الرئيسية") }
            ) {
                AttaBlueLogo(
                    Modifier.size(AttaSizes.circleButton).clip(RoundedCornerShape(9.dp))
                )
                Text(
                    "AL-ATTA", color = PremiumGold, fontWeight = FontWeight.Bold,
                    fontSize = AttaSizes.brandFontSize, lineHeight = 30.sp, letterSpacing = (-0.5).sp,
                    maxLines = 1, softWrap = false
                )
            }
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                PremiumTopItem("search", "استكشاف", "بحث", onNavigate)
            }
        }
        Box(Modifier.fillMaxWidth().height(0.5.dp).background(PremiumBorder))
    }
}

@Composable
private fun PremiumTopItem(name: String, destination: String, description: String, go: (String) -> Unit) {
    Box(
        Modifier.size(AttaSizes.circleButton).clip(CircleShape)
            .background(PremiumCircleButton)
            .clickable { go(destination) },
        contentAlignment = Alignment.Center
    ) {
        SiteIcon(name, tint = PremiumGoldLight, size = AttaSizes.iconHeader, contentDescription = description)
    }
}

@Composable
internal fun PremiumSearchBar(onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 11.dp, vertical = 7.dp)
            .height(AttaSizes.searchHeight)
            .background(PremiumBackground, RoundedCornerShape(AttaSizes.searchRadius))
            .clip(RoundedCornerShape(AttaSizes.searchRadius))
            .clickable(onClick = onClick).padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        SiteIcon("search", size = AttaSizes.iconInline, tint = PremiumMuted)
        Text(AttaLocale.tr("ابحث عن الأشخاص أو المنشورات..."), color = PremiumMuted, fontSize = AttaSizes.inputPlaceholderFontSize,
            maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

// Keep the destinations in one testable list, in the Facebook home tab
// order from Omar's screenshot: home, friends, messages, video/reels,
// notifications, menu. Quran and the other sections stay reachable from
// the menu page, not the tab bar. Do not expose the deleted TV trial.
// The YouTube destination is labelled "فيديو".
internal val premiumBottomNavDestinations = listOf(
    Triple("الرئيسية", "home", "الرئيسية"),
    Triple("الأصدقاء", "users", "الأصدقاء"),
    Triple("الرسائل", "message-circle", "الرسائل"),
    Triple("يوتيوب", "play-circle", "فيديو"),
    Triple("الإشعارات", "bell", "الإشعارات"),
    Triple("القائمة", "menu", "القائمة")
)

// Safety for old deep links or a previously remembered destination.
internal fun resolvedNativeDestination(destination: String) =
    if (destination == "العطا TV") "الرياضة" else destination

// شريط تبويبات واضح تحت الهيدر مباشرة بشكل فيسبوك: أيقونات فقط بدون
// تسميات مرئية (التسمية وصف للأيقونة)، ستة تبويبات بعرض متساوٍ بدون
// تمرير أفقي، والنشط أزرق مع خط أزرق أسفله. باراميترات الشارات بعد go
// حتى لا ينكسر الاستدعاء الموضعي الحالي PremiumBottomNav(tab, ::navigate)؛
// مرّرها بالاسم: طلبات الصداقة على الأصدقاء، وغير المقروء على الرسائل
// والإشعارات. قيمة current غير الموجودة في التبويبات (مثل "ريلز" فوق
// الريلز أو "القرآن" من القائمة) تعني ببساطة لا تبويب نشطًا.
@Composable
internal fun PremiumBottomNav(current: String, go: (String) -> Unit, unreadNotifications: Int = 0, friendRequests: Int = 0, unreadMessages: Int = 0) {
    Column(Modifier.fillMaxWidth().background(PremiumPanel)) {
        Row(
            Modifier.fillMaxWidth().height(AttaSizes.tabBarHeight),
            verticalAlignment = Alignment.CenterVertically
        ) {
            premiumBottomNavDestinations.forEach { (name, icon, label) ->
                val selected = current == name
                Box(
                    Modifier.weight(1f).fillMaxHeight().clickable { go(name) },
                    contentAlignment = Alignment.Center
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        SiteIcon(
                            icon,
                            tint = if (selected) PremiumGold else PremiumMuted,
                            size = AttaSizes.iconTab,
                            contentDescription = label
                        )
                        val badgeCount = when (name) {
                            "الأصدقاء" -> friendRequests
                            "الرسائل" -> unreadMessages
                            "الإشعارات" -> unreadNotifications
                            else -> 0
                        }
                        if (badgeCount > 0) {
                            Box(
                                Modifier.align(Alignment.TopEnd)
                                    .offset(x = 12.dp, y = (-7).dp)
                                    .sizeIn(minWidth = AttaSizes.badgeMinSize, minHeight = AttaSizes.badgeMinSize)
                                    .background(PremiumBadgeRed, CircleShape)
                                    .padding(horizontal = AttaSizes.badgeHorizontalPadding),
                                contentAlignment = Alignment.Center
                            ) {
                                Text(
                                    if (badgeCount > 99) "99+" else badgeCount.toString(),
                                    fontSize = AttaSizes.badgeFontSize, lineHeight = 12.sp, color = Color.White,
                                    fontWeight = FontWeight.Bold
                                )
                            }
                        }
                    }
                    if (selected) {
                        Box(
                            Modifier.align(Alignment.BottomCenter)
                                .fillMaxWidth(0.9f).height(3.dp)
                                .background(PremiumGold)
                        )
                    }
                }
            }
        }
        // خط فاصل أسفل الشريط العلوي مثل الموقع.
        Box(Modifier.fillMaxWidth().height(0.5.dp).background(PremiumBorder))
    }
}

@Composable
internal fun PremiumOutlineAction(icon: String, text: String, onClick: () -> Unit) {
    Row(
        Modifier.height(AttaSizes.inlineActionHeight)
            .border(.8.dp, PremiumBorder, RoundedCornerShape(8.dp))
            .background(PremiumPanel, RoundedCornerShape(8.dp))
            .clip(RoundedCornerShape(8.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp)
    ) {
        SiteIcon(icon, size = AttaSizes.iconInline)
        Text(AttaLocale.tr(text), fontSize = 11.sp, color = PremiumGoldLight, maxLines = 1)
    }
}

@Composable
internal fun PremiumPostAction(icon: String, label: String, color: Color = PremiumMuted, onClick: () -> Unit) {
    Row(
        Modifier.height(AttaSizes.postActionHeight).clickable(onClick = onClick).padding(horizontal = 5.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        SiteIcon(icon, size = AttaSizes.iconPostAction, tint = color)
        if (label.isNotEmpty()) Text(label, fontSize = 14.sp, maxLines = 1, color = color)
    }
}


// اضغط لتبديل الإعجاب (الأزرق عند التفعيل). واضغط مطولًا لإظهار
// التفاعلات المتقدمة. لا يُرسم صف التفاعلات أسفل كل منشور.
// الوضع العمودي فوق الريلز/الفيديو استثناء داكن شفاف بنص أبيض؛
// الوضع الأفقي على بطاقة بيضاء: رمادي، والأزرق عند التفعيل.
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun PremiumReactionAction(
    count: Int,
    liked: Boolean,
    selectedReaction: String = "",
    onLike: () -> Unit,
    onReact: (String) -> Unit,
    onShowPeople: (() -> Unit)? = null,
    vertical: Boolean = false
) {
    var expanded by remember { mutableStateOf(false) }
    Box {
        val reactionModifier = (if (vertical) Modifier.width(AttaSizes.reelsRailButton) else Modifier.height(AttaSizes.postActionHeight))
                .combinedClickable(
                    onClick = onLike,
                    onLongClick = { expanded = true },
                    onClickLabel = if (liked) "إلغاء الإعجاب" else "إعجاب",
                    onLongClickLabel = "عرض التفاعلات"
                )
                .padding(horizontal = if (vertical) 0.dp else 8.dp)
        val reactionGlyph = when (selectedReaction) {
            "love" -> "❤️"
            "haha" -> "😂"
            "wow" -> "😮"
            "sad" -> "😢"
            "angry" -> "😡"
            else -> ""
        }
        @Composable fun ReactionSymbol() {
            if (reactionGlyph.isNotBlank()) {
                Text(reactionGlyph, fontSize = if (vertical) 28.sp else 21.sp)
            } else {
                SiteIcon(if (liked) "heart-filled" else "heart",
                    size = if (vertical) AttaSizes.iconReelsRail else AttaSizes.iconPostAction,
                    tint = when {
                        liked -> PremiumGold
                        vertical -> Color.White
                        else -> PremiumMuted
                    })
            }
        }
        @Composable fun ReactionCount() {
            Text(count.coerceAtLeast(0).toString(),
                color = when {
                    vertical -> Color.White
                    selectedReaction.isNotBlank() || liked -> PremiumGold
                    else -> PremiumMuted
                },
                fontSize = if (vertical) AttaSizes.reelsCountFont else 14.sp,
                fontWeight = if (vertical) FontWeight.SemiBold else FontWeight.Normal,
                modifier = Modifier.sizeIn(minWidth = 36.dp, minHeight = if (vertical) 20.dp else AttaSizes.postActionHeight)
                    .then(if (onShowPeople != null) Modifier.clickable(onClickLabel = "عرض أصحاب التفاعلات", onClick = onShowPeople) else Modifier)
                    .wrapContentHeight().padding(horizontal = 5.dp),
                textAlign = androidx.compose.ui.text.style.TextAlign.Center)
        }
        // عمودي = شريط ريلز فيسبوك: أيقونة كبيرة بلا دائرة/كبسولة ضخمة.
        if (vertical) Column(reactionModifier.padding(vertical = 2.dp),
            horizontalAlignment = Alignment.CenterHorizontally) {
            ReactionSymbol(); ReactionCount()
        } else Row(reactionModifier, verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp)) {
            ReactionSymbol(); ReactionCount()
        }
        DropdownMenu(
            expanded = expanded,
            onDismissRequest = { expanded = false },
            modifier = Modifier.background(PremiumPanel)
                .border(1.dp, PremiumBorder, RoundedCornerShape(16.dp))
        ) {
            Text("اختر تفاعلك", color = PremiumGoldLight, fontSize = 12.sp,
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 3.dp))
            Row(Modifier.padding(horizontal = 7.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                listOf("love" to "❤️", "haha" to "😂", "wow" to "😮", "sad" to "😢", "angry" to "😡")
                    .forEach { (reaction, emoji) ->
                        Text(emoji,
                            modifier = Modifier.clickable {
                                expanded = false
                                onReact(reaction)
                            }.padding(horizontal = 7.dp, vertical = 9.dp),
                            fontSize = 25.sp
                        )
                    }
            }
        }
    }
}

/** احجز مساحة أشرطة النظام التي قد لا يمررها الحوار ضمن هوامشه الخاصة. */
@Composable
internal fun attaCommentBottomClearance(): Dp {
    val context = androidx.compose.ui.platform.LocalContext.current
    val density = androidx.compose.ui.platform.LocalDensity.current
    val safeBottom = WindowInsets.safeDrawing.getBottom(density)
    var ownerContext = context
    while (ownerContext is android.content.ContextWrapper && ownerContext !is android.app.Activity) {
        ownerContext = ownerContext.baseContext
    }
    val activity = ownerContext as? android.app.Activity
    val physicalBottom = activity?.window?.decorView?.let {
        androidx.core.view.ViewCompat.getRootWindowInsets(it)
            ?.getInsetsIgnoringVisibility(androidx.core.view.WindowInsetsCompat.Type.navigationBars())?.bottom
    } ?: safeBottom
    val missing = if (WindowInsets.ime.getBottom(density) > 0) 0 else (physicalBottom - safeBottom).coerceAtLeast(0)
    return with(density) { missing.toDp() } + 20.dp
}


@Composable
internal fun PremiumMenuEntry(icon: String, label: String, danger: Boolean = false, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().height(AttaSizes.menuEntryHeight).clickable(onClick = onClick).padding(horizontal = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Box(
            Modifier.size(AttaSizes.circleButton).clip(CircleShape).background(PremiumCircleButton),
            contentAlignment = Alignment.Center
        ) {
            SiteIcon(icon, size = AttaSizes.iconMenuEntry, tint = if (danger) PremiumBadgeRed else PremiumGoldLight)
        }
        Text(AttaLocale.tr(label), color = if (danger) PremiumBadgeRed else PremiumGoldLight,
            fontSize = 15.sp, fontWeight = FontWeight.Medium)
    }
}

@Composable
// diameter الافتراضي = AttaSizes.avatarStory (60dp، دائرة قصة فيسبوك).
internal fun StoryRing(label: String, url: String, isAdd: Boolean, diameter: Int = 60, onClick: () -> Unit) {
    Column(
        Modifier.width((diameter + 13).dp).clickable(onClick = onClick),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Box(Modifier.size(diameter.dp)
            .border(2.dp, PremiumGold, CircleShape)
            .padding(3.dp)
            .clip(CircleShape)
            .background(PremiumBackground), contentAlignment = Alignment.Center) {
            if (isAdd) SiteIcon("plus", size = AttaSizes.iconStoryAdd)
            else if (url.endsWith(".mp4", ignoreCase = true)) SiteIcon("video", size = AttaSizes.iconStoryAdd)
            else if (url.isNotBlank()) ProfileMediaImage(url, label, Modifier.fillMaxSize().clip(CircleShape), contentScale = ContentScale.Crop, profile = true)
            else AttaBlueLogo(Modifier.fillMaxSize().clip(CircleShape), contentDescription = label, contentScale = ContentScale.Crop)
        }
        Spacer(Modifier.height(5.dp))
        Text(label, color = PremiumGoldLight, fontSize = 10.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** وقت المنشور النسبي بالعربية لبطاقة فيسبوك؛ فارغ عند غياب وقت حقيقي. */
internal fun attaPostTimeAr(createdAt: Long, now: Long = System.currentTimeMillis()): String {
    if (createdAt <= 0L) return ""
    val diff = (now - createdAt).coerceAtLeast(0L)
    val minutes = diff / 60_000L
    val hours = minutes / 60L
    val days = hours / 24L
    return when {
        minutes < 1L -> "الآن"
        minutes < 60L -> "منذ $minutes دقيقة"
        hours < 24L -> "منذ $hours ساعة"
        days < 7L -> "منذ $days يوم"
        else -> java.text.SimpleDateFormat("d MMMM", java.util.Locale("ar")).format(java.util.Date(createdAt))
    }
}

/**
 * بطاقة قصة كبيرة أفقية التمرير بشكل فيسبوك (112×200): إنشاء قصة بصورة
 * المستخدم وزر + أزرق، أو قصة صديق بغلافها وصورته واسمه، أو بطاقة حالة
 * نصية حقيقية عند غياب الوسائط. لا بطاقة موسيقى: لا حقل موسيقى في بيانات
 * القصص الحالية، فلا نخترع زرًا أو محتوى وهميًا.
 */
@Composable
internal fun PremiumStoryCard(
    label: String,
    coverUrl: String,
    avatarUrl: String,
    isCreate: Boolean = false,
    statusText: String = "",
    onClick: () -> Unit
) {
    Box(
        Modifier.width(AttaSizes.storyCardWidth).height(AttaSizes.storyCardHeight)
            .shadow(1.dp, RoundedCornerShape(12.dp))
            .clip(RoundedCornerShape(12.dp))
            .background(if (isCreate) PremiumPanel else PremiumGold)
            .clickable(onClick = onClick)
    ) {
        if (isCreate) {
            if (coverUrl.isNotBlank()) {
                ProfileMediaImage(coverUrl, label, Modifier.fillMaxWidth().height(154.dp),
                    contentScale = ContentScale.Crop, profile = true)
            } else {
                AttaBlueLogo(Modifier.fillMaxWidth().height(154.dp),
                    contentDescription = label, contentScale = ContentScale.Crop)
            }
            Box(
                Modifier.align(Alignment.BottomCenter).padding(bottom = 30.dp)
                    .size(AttaSizes.circleButton).clip(CircleShape).background(PremiumGold)
                    .border(4.dp, PremiumPanel, CircleShape),
                contentAlignment = Alignment.Center
            ) { SiteIcon("plus", size = AttaSizes.iconHeader, tint = Color.White, contentDescription = "إنشاء قصة") }
            Text("إنشاء قصة", color = PremiumGoldLight, fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold, maxLines = 1,
                modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 10.dp))
        } else {
            when {
                coverUrl.isNotBlank() && !coverUrl.contains(".mp4", ignoreCase = true) ->
                    ProfileMediaImage(coverUrl, label, Modifier.fillMaxSize(),
                        contentScale = ContentScale.Crop)
                coverUrl.isNotBlank() ->
                    Box(Modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) {
                        SiteIcon("video", size = 40.dp, tint = Color.White, contentDescription = label)
                    }
                statusText.isNotBlank() ->
                    Text(statusText, color = Color.White, fontSize = 15.sp,
                        fontWeight = FontWeight.SemiBold, maxLines = 6,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.align(Alignment.Center).padding(10.dp))
                avatarUrl.isNotBlank() ->
                    ProfileMediaImage(avatarUrl, label, Modifier.fillMaxSize(),
                        contentScale = ContentScale.Crop, profile = true)
                else -> AttaBlueLogo(Modifier.fillMaxSize(),
                    contentDescription = label, contentScale = ContentScale.Crop)
            }
            Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(64.dp)
                .background(Color.Black.copy(alpha = 0.28f)))
            if (avatarUrl.isNotBlank()) {
                ProfileMediaImage(avatarUrl, label,
                    Modifier.align(Alignment.TopStart).padding(8.dp).size(AttaSizes.avatarStoryCard)
                        .border(4.dp, PremiumGold, CircleShape).clip(CircleShape),
                    contentScale = ContentScale.Crop, profile = true)
            }
            Text(label, color = Color.White, fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold, maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.align(Alignment.BottomStart).padding(9.dp))
        }
    }
}
