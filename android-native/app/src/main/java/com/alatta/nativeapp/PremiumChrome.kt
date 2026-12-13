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
internal val PremiumGold = Color(0xFF1877F2) // الأزرق الأساسي
// PremiumGoldLight كان نصًا/أيقونة على أسطح داكنة؛ الآن هو لون النص الأساسي
// #050505 الآمن التباين على الأبيض والأسطح الفاتحة. لا يُستخدم على أسطح
// داكنة: مواضع الفيديو/الريلز تستخدم الأبيض أو الأزرق صراحةً (انظر
// PremiumReactionAction بالوضع العمودي).
internal val PremiumGoldLight = Color(0xFF050505)
internal val PremiumBackground = Color(0xFFF0F2F5)
internal val PremiumPanel = Color(0xFFFFFFFF)
internal val PremiumBorder = Color(0xFFCED0D4)
internal val PremiumMuted = Color(0xFF65676B)

// ألوان مساعدة خاصة بهذا الملف: خلفية الأزرار الدائرية وشارة الإشعارات.
private val PremiumCircleButton = Color(0xFFE4E6EB)
private val PremiumBadgeRed = Color(0xFFE41E3F)

@Composable
internal fun SiteIcon(
    name: String,
    modifier: Modifier = Modifier,
    tint: Color = PremiumGold,
    size: Dp = 24.dp,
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
        else -> R.drawable.atta_ic_ellipsis
    }
    Icon(painter = painterResource(resId), contentDescription = contentDescription, tint = tint, modifier = modifier.size(size))
}

// هيدر أبيض مثل موقع سطح المكتب: الشعار نفسه بجانب «تواصل العطا»
// وAL-ATTA تحتها، وأزرار دائرية رمادية بنفس أيقونات الموقع وترتيبها:
// إنشاء، بحث، رسائل، أصدقاء، إشعارات مع شارة غير المقروء.
@Composable
internal fun PremiumHeader(
    current: String,
    unreadNotifications: Int = 0,
    onNavigate: (String) -> Unit
) {
    Column(Modifier.fillMaxWidth().background(PremiumPanel)) {
        Row(
            Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.clickable { onNavigate("الرئيسية") }
            ) {
                Image(
                    painterResource(R.drawable.logo_premium), "شعار تواصل العطا",
                    Modifier.size(38.dp).clip(CircleShape), contentScale = ContentScale.Crop
                )
                Column {
                    Text(
                        "تواصل العطا", color = PremiumGoldLight, fontWeight = FontWeight.Bold,
                        fontSize = 17.sp, lineHeight = 19.sp, maxLines = 1, softWrap = false
                    )
                    Text(
                        "AL-ATTA", color = PremiumMuted, fontWeight = FontWeight.SemiBold,
                        fontSize = 9.sp, lineHeight = 11.sp, letterSpacing = 3.sp,
                        maxLines = 1, softWrap = false
                    )
                }
            }
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                PremiumTopItem("plus", "الرئيسية", "إنشاء منشور", onNavigate)
                PremiumTopItem("search", "استكشاف", "بحث", onNavigate)
                PremiumTopItem("message-circle", "الرسائل", "الرسائل", onNavigate)
                PremiumTopItem("users", "الأصدقاء", "الأصدقاء وطلبات الصداقة", onNavigate)
                Box(contentAlignment = Alignment.Center) {
                    PremiumTopItem("bell", "الإشعارات", "الإشعارات", onNavigate)
                    if (unreadNotifications > 0) {
                        Box(
                            Modifier.align(Alignment.TopEnd)
                                .offset(x = 4.dp, y = (-4).dp)
                                .sizeIn(minWidth = 17.dp, minHeight = 17.dp)
                                .background(PremiumBadgeRed, CircleShape)
                                .padding(horizontal = 4.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            Text(
                                if (unreadNotifications > 99) "99+" else unreadNotifications.toString(),
                                fontSize = 10.sp, lineHeight = 11.sp, color = Color.White,
                                fontWeight = FontWeight.Bold
                            )
                        }
                    }
                }
            }
        }
        Box(Modifier.fillMaxWidth().height(0.5.dp).background(PremiumBorder))
    }
}

@Composable
private fun PremiumTopItem(name: String, destination: String, description: String, go: (String) -> Unit) {
    Box(
        Modifier.size(36.dp).clip(CircleShape)
            .background(PremiumCircleButton)
            .clickable { go(destination) },
        contentAlignment = Alignment.Center
    ) {
        SiteIcon(name, tint = PremiumGoldLight, size = 20.dp, contentDescription = description)
    }
}

@Composable
internal fun PremiumSearchBar(onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 11.dp, vertical = 7.dp)
            .height(40.dp)
            .background(PremiumBackground, RoundedCornerShape(20.dp))
            .clip(RoundedCornerShape(20.dp))
            .clickable(onClick = onClick).padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        SiteIcon("search", size = 20.dp, tint = PremiumMuted)
        Text(AttaLocale.tr("ابحث عن الأشخاص أو المنشورات..."), color = PremiumMuted, fontSize = 12.sp,
            maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

// Keep the destinations in one testable list, in the website's tab order.
// Do not expose the deleted TV trial. Sports is reached from the menu,
// not from the tab bar. The YouTube destination is labelled "فيديو".
internal val premiumBottomNavDestinations = listOf(
    Triple("الرئيسية", "home", "الرئيسية"),
    Triple("الأصدقاء", "users", "الأصدقاء"),
    Triple("يوتيوب", "play-circle", "فيديو"),
    Triple("القرآن", "book-open", "القرآن"),
    Triple("الإشعارات", "bell", "الإشعارات"),
    Triple("القائمة", "menu", "القائمة")
)

// Safety for old deep links or a previously remembered destination.
internal fun resolvedNativeDestination(destination: String) =
    if (destination == "العطا TV") "الرياضة" else destination

// شريط تبويبات علوي أبيض مثل الموقع، تحت الهيدر مباشرة: أيقونات فقط بدون تسميات مرئية (التسمية
// وصف للأيقونة)، ستة تبويبات بعرض متساوٍ بدون تمرير أفقي، والنشط أزرق
// مع خط أزرق أسفله. باراميتر unreadNotifications بعد go حتى لا ينكسر
// الاستدعاء الموضعي الحالي PremiumBottomNav(tab, ::navigate)؛ مرّره
// بالاسم لعرض الشارة الحمراء على تبويب الإشعارات. قيمة current غير
// الموجودة في التبويبات (مثل "ريلز" فوق الريلز) تعني ببساطة لا تبويب نشطًا.
@Composable
internal fun PremiumBottomNav(current: String, go: (String) -> Unit, unreadNotifications: Int = 0) {
    Column(Modifier.fillMaxWidth().background(PremiumPanel)) {
        Row(
            Modifier.fillMaxWidth().height(50.dp),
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
                            size = 25.dp,
                            contentDescription = label
                        )
                        if (name == "الإشعارات" && unreadNotifications > 0) {
                            Box(
                                Modifier.align(Alignment.TopEnd)
                                    .offset(x = 12.dp, y = (-7).dp)
                                    .sizeIn(minWidth = 18.dp, minHeight = 18.dp)
                                    .background(PremiumBadgeRed, CircleShape)
                                    .padding(horizontal = 5.dp),
                                contentAlignment = Alignment.Center
                            ) {
                                Text(
                                    if (unreadNotifications > 99) "99+" else unreadNotifications.toString(),
                                    fontSize = 11.sp, lineHeight = 12.sp, color = Color.White,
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
        Modifier.height(37.dp)
            .border(.8.dp, PremiumBorder, RoundedCornerShape(8.dp))
            .background(PremiumPanel, RoundedCornerShape(8.dp))
            .clip(RoundedCornerShape(8.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp)
    ) {
        SiteIcon(icon, size = 18.dp)
        Text(AttaLocale.tr(text), fontSize = 11.sp, color = PremiumGoldLight, maxLines = 1)
    }
}

@Composable
internal fun PremiumPostAction(icon: String, label: String, color: Color = PremiumMuted, onClick: () -> Unit) {
    Row(
        Modifier.height(42.dp).clickable(onClick = onClick).padding(horizontal = 5.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        SiteIcon(icon, size = 21.dp, tint = color)
        if (label.isNotEmpty()) Text(label, fontSize = 11.sp, maxLines = 1, color = color)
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
        val reactionModifier = (if (vertical) Modifier.width(48.dp) else Modifier.height(44.dp))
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
                Text(reactionGlyph, fontSize = 21.sp)
            } else {
                SiteIcon(if (liked) "heart-filled" else "heart", size = 23.dp,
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
                fontSize = if (vertical) 13.sp else 12.sp,
                fontWeight = if (vertical) FontWeight.SemiBold else FontWeight.Normal,
                modifier = Modifier.sizeIn(minWidth = 36.dp, minHeight = if (vertical) 20.dp else 44.dp)
                    .then(if (onShowPeople != null) Modifier.clickable(onClickLabel = "عرض أصحاب التفاعلات", onClick = onShowPeople) else Modifier)
                    .wrapContentHeight().padding(horizontal = 5.dp),
                textAlign = androidx.compose.ui.text.style.TextAlign.Center)
        }
        if (vertical) Column(reactionModifier
            .background(Color(0xAA080808), RoundedCornerShape(24.dp))
            .border(1.dp, Color.White.copy(alpha = .35f), RoundedCornerShape(24.dp)).padding(vertical = 8.dp),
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
        Modifier.fillMaxWidth().height(55.dp).clickable(onClick = onClick).padding(horizontal = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Box(
            Modifier.size(40.dp).clip(CircleShape).background(PremiumCircleButton),
            contentAlignment = Alignment.Center
        ) {
            SiteIcon(icon, size = 22.dp, tint = if (danger) PremiumBadgeRed else PremiumGoldLight)
        }
        Text(AttaLocale.tr(label), color = if (danger) PremiumBadgeRed else PremiumGoldLight,
            fontSize = 15.sp, fontWeight = FontWeight.Medium)
    }
}

@Composable
internal fun StoryRing(label: String, url: String, isAdd: Boolean, diameter: Int = 62, onClick: () -> Unit) {
    Column(
        Modifier.width((diameter + 13).dp).clickable(onClick = onClick),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Box(Modifier.size(diameter.dp)
            .border(2.dp, PremiumGold, CircleShape)
            .padding(3.dp)
            .clip(CircleShape)
            .background(PremiumBackground), contentAlignment = Alignment.Center) {
            if (isAdd) SiteIcon("plus", size = 28.dp)
            else if (url.endsWith(".mp4", ignoreCase = true)) SiteIcon("video", size = 26.dp)
            else if (url.isNotBlank()) ProfileMediaImage(url, label, Modifier.fillMaxSize().clip(CircleShape), contentScale = ContentScale.Crop, profile = true)
            else Image(painterResource(R.drawable.logo_premium), label, Modifier.fillMaxSize().clip(CircleShape))
        }
        Spacer(Modifier.height(5.dp))
        Text(label, color = PremiumGoldLight, fontSize = 10.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}
