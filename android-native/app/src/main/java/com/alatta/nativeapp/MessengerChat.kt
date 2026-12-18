package com.alatta.nativeapp

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.semantics.Role
import android.content.Intent
import android.net.Uri
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.common.MediaItem
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// واجهة ماسنجر بيضاء/زرقاء مثل موقع تواصل العطا (Facebook-style).
// تظل محادثات Cloudflare الحالية مصدر الحقيقة؛ بلا بيانات وهمية.
// مسار جلب محادثة. markRead=1 فقط عند فتح المحادثة وعرضها فعليًا
// (فتح/تحديث الخيط الظاهر) حتى تتصفر شارة غير المقروء؛ الجلب الخلفي
// وقائمة الرسائل بلا تعليم حتى لا تُقرأ رسائل لم يرها المستخدم.
internal fun conversationPath(encodedPeer: String, markRead: Boolean): String =
    "/api/conversation?with=$encodedPeer" + if (markRead) "&markRead=1" else ""

internal data class ChatPreview(
    val user: JSONObject,
    val lastMessage: JSONObject?,
    // عدد الرسائل غير المقروءة من ملخص الخادم؛ صفر حتى يرسله الخادم.
    val unreadCount: Int = 0
) {
    val username: String get() = user.optString("username")
    val timestamp: Long get() = lastMessage?.optLong("ts", 0L) ?: 0L
}

// لوحة الموقع: أبيض/أزرق فيسبوك نهارًا، وتتبع طبقة الثيم المركزية
// في Features3.kt ليلًا (getters تقرأ حالة الوضع الليلي/النهاري).
private val ChatBackground: Color get() = if (attaDarkTheme) attaBackground else Color(0xFFFFFFFF)
private val ChatSurface: Color get() = attaPanelColor // ترويسة/حوارات/شريط إرسال
private val ChatPanel: Color get() = if (attaDarkTheme) attaCircleColor else Color(0xFFF0F2F5)
private val ChatDivider: Color get() = if (attaDarkTheme) attaBorderColor else Color(0xFFE4E6EB)
private val ChatText: Color get() = attaTextColor
private val ChatSecondary: Color get() = attaMutedColor
private val ChatBlue: Color get() = attaBlue // فقاعاتي والأزرار/الأيقونات الأساسية
private val ChatBubbleOther: Color get() = attaCircleColor // فقاعات الطرف الآخر
private val ChatDanger = Color(0xFFE41E3F)

private fun contactName(person: JSONObject): String {
    val candidate = listOf("fullName", "displayName", "name", "title")
        .map { person.optString(it).trim() }
        .firstOrNull { it.isNotBlank() && it != "null" && !it.startsWith("g_") }
    return candidate ?: "محادثة خاصة"
}
private fun prettyTime(ms: Long): String {
    if (ms <= 0) return ""
    return SimpleDateFormat("h:mm a", Locale("ar")).format(Date(ms))
}
// يأتي سجل المكالمات من المحادثة الخاصة الحالية، لا من بيانات SDP/ICE الخام.
private fun callSummary(message: JSONObject, outgoing: Boolean): String {
    val video = message.optString("callType") == "video"
    val base = if (video) "مكالمة فيديو" else "مكالمة صوتية"
    val status = when (message.optString("callStatus")) {
        "answered" -> "تم الرد على المكالمة"
        "completed" -> "انتهت المكالمة"
        "rejected" -> "تم رفض المكالمة"
        "busy" -> "المستخدم مشغول"
        "missed" -> if (outgoing) "لم يتم الرد" else "مكالمة فائتة"
        "cancelled" -> if (outgoing) "تم إلغاء الاتصال" else "مكالمة فائتة"
        else -> if (System.currentTimeMillis() - message.optLong("ts") > 55_000L)
            { if (outgoing) "لم يتم الرد" else "مكالمة فائتة" } else "اتصال وارد"
    }
    return "$base • $status"
}

// وقت مختصر على طريقة ماسنجر: الآن، ٥د، ٣س، ٢ يوم، ثم التاريخ.
private fun messengerRelativeTime(ms: Long): String {
    if (ms <= 0) return ""
    val elapsed = System.currentTimeMillis() - ms
    return when {
        elapsed < 60_000L -> "الآن"
        elapsed < 3_600_000L -> "${elapsed / 60_000L}د"
        elapsed < 86_400_000L -> "${elapsed / 3_600_000L}س"
        elapsed < 7 * 86_400_000L -> {
            val days = elapsed / 86_400_000L
            if (days == 1L) "أمس" else "$days أيام"
        }
        else -> SimpleDateFormat("d MMM", Locale("ar")).format(Date(ms))
    }
}

// سطر آخر رسالة في قائمة الرسائل بصياغة ماسنجر: «أنت: ...» لرسائلي،
// وحالات مكالمة واضحة بحسب الاتجاه (من اتصل ومن لم يرد).
private fun chatLastText(message: JSONObject?, myUsername: String, peerName: String): String {
    if (message == null) return "اضغط لبدء المحادثة"
    val mine = message.optString("from").equals(myUsername, ignoreCase = true)
    if (message.optString("mediaType") == "call-event") {
        val video = message.optString("callType") == "video"
        val kind = if (video) "مكالمة الفيديو" else "المكالمة الصوتية"
        val missed = if (mine) "لم يرد $peerName على $kind"
            else "فاتتك ${if (video) "مكالمة فيديو" else "مكالمة صوتية"} من $peerName"
        return when (message.optString("callStatus")) {
            "answered", "completed" -> "انتهت $kind"
            "missed" -> missed
            "rejected" -> if (mine) "رفض $peerName $kind" else "رفضت $kind"
            "busy" -> if (mine) "$peerName مشغول الآن" else "كنت مشغولًا عن $kind"
            "cancelled" -> if (mine) "ألغيت $kind" else missed
            else -> if (System.currentTimeMillis() - message.optLong("ts") > 55_000L) missed
                else if (mine) "اتصلت بـ$peerName" else "${if (video) "مكالمة فيديو" else "مكالمة صوتية"} واردة"
        }
    }
    val text = message.optString("text").trim()
    val body = if (text.isNotBlank()) text else when (message.optString("mediaType")) {
        "image" -> "صورة"
        "audio" -> "رسالة صوتية"
        "file" -> "ملف PDF"
        "video" -> "فيديو"
        else -> if (message.optString("media").isNotBlank()) "مرفق" else "ابدأ المحادثة"
    }
    return if (mine) "أنت: $body" else body
}

// علامة وصول/قراءة آخر رسالة مني: ✓✓ زرقاء عند القراءة، ✓ عند التسليم.
private fun chatReadMark(message: JSONObject?, myUsername: String): Pair<String, Boolean>? {
    if (message == null) return null
    if (!message.optString("from").equals(myUsername, ignoreCase = true)) return null
    if (message.optString("mediaType") == "call-event") return null
    return when {
        message.optLong("readAt") > 0L || message.optBoolean("read") -> "✓✓" to true
        message.optLong("deliveredAt") > 0L -> "✓" to false
        else -> null
    }
}

@Composable
private fun ChatAvatar(person: JSONObject, size: androidx.compose.ui.unit.Dp = AttaSizes.avatarChatList, showRing: Boolean = false, onClick: (() -> Unit)? = null) {
    val name = contactName(person)
    val avatar = media(person.optString("avatar"))
    val ring = if (showRing) ChatBlue else Color(0xFFCED0D4)
    Box(Modifier.size(size)
        .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
        .border(if (showRing) 2.dp else .7.dp, ring, CircleShape)
        .padding(if (showRing) 3.dp else 1.dp).clip(CircleShape)
        .background(Brush.linearGradient(listOf(Color(0xFFE4E6EB), Color(0xFFF0F2F5)))), contentAlignment = Alignment.Center) {
        if (avatar.isNotBlank()) ProfileMediaImage(avatar, name, Modifier.fillMaxSize(), contentScale = ContentScale.Crop, profile = true)
        else Text(name.take(1).uppercase(), color = ChatBlue, fontWeight = FontWeight.Bold,
            fontSize = (size.value * .38f).sp)
    }
}

@Composable
private fun ChatCircleAction(icon: String, description: String, onClick: () -> Unit) {
    Box(Modifier.size(AttaSizes.circleButton).clip(CircleShape).background(ChatPanel).clickable(onClick = onClick),
        contentAlignment = Alignment.Center) {
        SiteIcon(icon, size = AttaSizes.iconChat, tint = ChatBlue, contentDescription = description)
    }
}

private val ChatOnlineGreen = Color(0xFF31A24C)

// نقطة خضراء للمتصل الآن، بإطار بلون الخلفية مثل ماسنجر.
@Composable
private fun ChatOnlineDot(modifier: Modifier = Modifier) {
    Box(modifier.size(AttaSizes.onlineDot).clip(CircleShape).background(ChatBackground)
        .padding(2.5.dp).clip(CircleShape).background(ChatOnlineGreen))
}

// ترس إعدادات مرسوم (لا توجد أيقونة ترس في موارد التطبيق).
@Composable
private fun ChatGearIcon(color: Color, size: androidx.compose.ui.unit.Dp = AttaSizes.iconChat) {
    Canvas(Modifier.size(size)) {
        val center = Offset(this.size.width / 2f, this.size.height / 2f)
        val ringRadius = this.size.minDimension * 0.21f
        val toothInner = this.size.minDimension * 0.33f
        val toothOuter = this.size.minDimension * 0.47f
        val stroke = this.size.minDimension * 0.13f
        repeat(8) { index ->
            rotate(degrees = index * 45f, pivot = center) {
                drawLine(color, Offset(center.x, center.y - toothInner),
                    Offset(center.x, center.y - toothOuter),
                    strokeWidth = stroke, cap = StrokeCap.Round)
            }
        }
        drawCircle(color, radius = ringRadius, center = center, style = Stroke(width = stroke))
    }
}

// عنصر قصة في صف الرسائل: دائرة ~62dp واسم تحتها ونقطة حضور عند الاتصال.
// «أنت» أولًا بصورة المستخدم وشارة +، أو أيقونة إضافة و«أضف حالة» بلا صورة.
@Composable
private fun MessengerStoryItem(
    label: String,
    avatar: String,
    isYou: Boolean = false,
    online: Boolean = false,
    onClick: () -> Unit
) {
    Column(Modifier.width(74.dp).clickable(onClick = onClick),
        horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.size(AttaSizes.avatarStory)) {
            Box(Modifier.fillMaxSize()
                .then(if (isYou) Modifier else Modifier.border(2.5.dp, ChatBlue, CircleShape).padding(3.dp))
                .clip(CircleShape).background(ChatPanel),
                contentAlignment = Alignment.Center) {
                when {
                    avatar.isNotBlank() -> ProfileMediaImage(avatar, label,
                        Modifier.fillMaxSize(), contentScale = ContentScale.Crop, profile = true)
                    isYou -> SiteIcon("plus", size = AttaSizes.iconStoryAdd, tint = ChatBlue,
                        contentDescription = "أضف حالة")
                    else -> Text(label.take(1).uppercase(), color = ChatBlue,
                        fontWeight = FontWeight.Bold, fontSize = 24.sp)
                }
            }
            if (isYou && avatar.isNotBlank()) {
                Box(Modifier.align(Alignment.BottomEnd).size(21.dp).clip(CircleShape)
                    .background(ChatBackground).padding(2.dp).clip(CircleShape)
                    .background(ChatBlue), contentAlignment = Alignment.Center) {
                    SiteIcon("plus", size = 13.dp, tint = Color.White,
                        contentDescription = "أضف حالة")
                }
            } else if (online) {
                ChatOnlineDot(Modifier.align(Alignment.BottomEnd))
            }
        }
        Spacer(Modifier.height(5.dp))
        Text(label, color = ChatText, fontSize = 13.sp, maxLines = 1,
            overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
    }
}

@Composable
private fun ChatSegment(label: String, selected: Boolean, onClick: () -> Unit) {
    Box(Modifier.clip(RoundedCornerShape(18.dp))
        .background(if (selected) ChatBlue else ChatPanel)
        .clickable(onClick = onClick)
        .height(AttaSizes.chipHeight).padding(horizontal = 12.dp),
        contentAlignment = Alignment.Center) {
        Text(label, color = if (selected) Color.White else ChatSecondary,
            fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium, fontSize = 12.sp)
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun MessengerInbox(
    myUsername: String,
    contacts: List<JSONObject>,
    inbox: List<ChatPreview>,
    hiddenPeers: Set<String>,
    onDeleteConversation: (String) -> Unit,
    stories: List<JSONObject>,
    onAddStory: () -> Unit,
    onStory: (JSONObject) -> Unit,
    loading: Boolean,
    onOpen: (String) -> Unit,
    onProfile: (String) -> Unit,
    onRefresh: () -> Unit,
    myAvatar: String = "",
    onOpenSettings: () -> Unit = {}
) {
    var deletePeer by remember { mutableStateOf<ChatPreview?>(null) }
    deletePeer?.let { peer ->
        AlertDialog(onDismissRequest = { deletePeer = null }, title = { Text(AttaLocale.tr("حذف المحادثة")) },
            text = { Text(AttaLocale.tr("حذف محادثة ${contactName(peer.user)} من حسابك؟ ستبقى لدى الطرف الآخر.")) },
            confirmButton = { TextButton(onClick = { deletePeer = null; onDeleteConversation(peer.username) }) { Text(AttaLocale.tr("حذف"), color = ChatDanger) } },
            dismissButton = { TextButton(onClick = { deletePeer = null }) { Text(AttaLocale.tr("إلغاء"), color = ChatBlue) } },
            containerColor = ChatSurface, titleContentColor = ChatText, textContentColor = ChatSecondary)
    }
    var query by remember { mutableStateOf("") }
    var segment by remember { mutableStateOf("الكل") }
    var showNewChat by remember { mutableStateOf(false) }
    val searchFocus = remember { FocusRequester() }
    if (showNewChat) {
        AlertDialog(
            onDismissRequest = { showNewChat = false },
            title = { Text(AttaLocale.tr("رسالة جديدة"), color = ChatText) },
            text = {
                if (contacts.isEmpty()) Text(AttaLocale.tr("أضف أصدقاء من تبويب الأصدقاء أولًا"), color = ChatSecondary)
                else LazyColumn(Modifier.heightIn(max = 380.dp)) {
                    items(contacts, key = { it.optString("username") }) { person ->
                        Row(Modifier.fillMaxWidth().clickable {
                            showNewChat = false
                            onOpen(person.optString("username"))
                        }.padding(vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
                            ChatAvatar(person, AttaSizes.avatarChatHeader, onClick = { onProfile(person.optString("username")) })
                            Spacer(Modifier.width(10.dp))
                            Text(contactName(person), color = ChatText, fontWeight = FontWeight.Medium)
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { showNewChat = false }) { Text(AttaLocale.tr("إغلاق"), color = ChatBlue) }
            },
            containerColor = ChatSurface, titleContentColor = ChatText, textContentColor = ChatSecondary
        )
    }
    val previews = remember(contacts, inbox, hiddenPeers) {
        val byUser = inbox.associateBy { it.username.lowercase() }
        // لا تُخفِ محادثة موجودة لمجرد أن جهة الاتصال ليست صديقًا بعد.
        val allUsers = (inbox.map { it.user } + contacts)
            .filter { it.optString("username").isNotBlank() && it.optString("username").lowercase() !in hiddenPeers }
            .distinctBy { it.optString("username").lowercase() }
        allUsers.map { user ->
            byUser[user.optString("username").lowercase()] ?: ChatPreview(user, null)
        }.sortedWith(compareByDescending<ChatPreview> { it.timestamp }
            .thenBy { contactName(it.user) })
    }
    val visible = previews.filter { item ->
        (segment != "محادثات" || item.lastMessage != null) &&
        (query.isBlank() || contactName(item.user).contains(query.trim(), ignoreCase = true) ||
            item.username.contains(query.trim(), ignoreCase = true))
    }
    // حضور مؤلفي القصص من جهات الاتصال إن لم يأتِ مع القصة نفسها.
    val contactsByUsername = remember(contacts) {
        contacts.associateBy { it.optString("username").lowercase() }
    }

    Box(Modifier.fillMaxSize().background(ChatBackground)) {
        Column(Modifier.fillMaxSize()) {
            // ترويسة ماسنجر: «الرسائل» كبيرة، وبحث وإعدادات (ترس) في الطرف الآخر.
            Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 10.dp, bottom = 6.dp),
                verticalAlignment = Alignment.CenterVertically) {
                Text(AttaLocale.tr("الرسائل"), fontWeight = FontWeight.ExtraBold,
                    color = ChatText, fontSize = AttaSizes.screenTitleFont, modifier = Modifier.weight(1f))
                // البحث مرة واحدة: كبسولة البحث أسفل الترويسة فقط،
                // بلا أيقونة بحث مكررة في الترويسة.
                Box(Modifier.size(AttaSizes.circleButton).clip(CircleShape).background(ChatPanel)
                    .clickable(onClick = onOpenSettings),
                    contentAlignment = Alignment.Center) {
                    ChatGearIcon(ChatBlue)
                }
            }
            // كبسولة بحث بعرض الشاشة مثل ماسنجر.
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp)
                .height(AttaSizes.searchHeight)
                .background(ChatPanel, RoundedCornerShape(AttaSizes.searchRadius))
                .padding(horizontal = AttaSizes.inputHorizontalPadding),
                verticalAlignment = Alignment.CenterVertically) {
                SiteIcon("search", tint = ChatSecondary, size = AttaSizes.iconInline)
                Spacer(Modifier.width(8.dp))
                BasicTextField(
                    value = query, onValueChange = { query = it },
                    modifier = Modifier.weight(1f).focusRequester(searchFocus),
                    singleLine = true,
                    cursorBrush = SolidColor(ChatBlue),
                    textStyle = TextStyle(fontSize = AttaSizes.inputFontSize, color = ChatText),
                    decorationBox = { innerField ->
                        Box(contentAlignment = Alignment.CenterStart) {
                            if (query.isBlank()) Text(AttaLocale.tr("ابحث في الرسائل"),
                                fontSize = AttaSizes.inputPlaceholderFontSize, color = ChatSecondary)
                            innerField()
                        }
                    }
                )
                if (query.isNotBlank()) {
                    Box(Modifier.size(AttaSizes.circleButton).clip(CircleShape).clickable { query = "" },
                        contentAlignment = Alignment.Center) {
                        SiteIcon("x", tint = ChatSecondary, size = AttaSizes.iconSmall,
                            contentDescription = "مسح البحث")
                    }
                }
            }
            // صف قصص أفقي: «أنت» أولًا ثم قصص الأصدقاء.
            if (query.isBlank()) {
                Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    MessengerStoryItem(
                        label = if (myAvatar.isNotBlank()) "أنت" else "أضف حالة",
                        avatar = myAvatar, isYou = true, onClick = onAddStory
                    )
                    stories.forEach { story ->
                        val author = story.optJSONObject("authorInfo")
                            ?: JSONObject().put("username", story.optString("author"))
                        val authorUsername = author.optString("username")
                            .ifBlank { story.optString("author") }
                        val online = author.optBoolean("isOnline") ||
                            contactsByUsername[authorUsername.lowercase()]
                                ?.optBoolean("isOnline") == true
                        MessengerStoryItem(
                            label = contactName(author),
                            avatar = author.optString("avatar"),
                            online = online
                        ) { onStory(story) }
                    }
                }
            }
            // شرائح الكل/محادثات، وتحديث صغير في الطرف الآخر.
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(7.dp),
                verticalAlignment = Alignment.CenterVertically) {
                ChatSegment("الكل", segment == "الكل") { segment = "الكل" }
                ChatSegment("محادثات", segment == "محادثات") { segment = "محادثات" }
                Spacer(Modifier.weight(1f))
                Box(Modifier.size(AttaSizes.circleButton).clip(CircleShape).background(ChatPanel)
                    .clickable(onClick = onRefresh),
                    contentAlignment = Alignment.Center) {
                    SiteIcon("repeat", size = AttaSizes.iconChat, tint = ChatBlue,
                        contentDescription = "تحديث الرسائل")
                }
            }
            if (loading) LinearProgressIndicator(Modifier.fillMaxWidth(), color = ChatBlue)
            if (visible.isEmpty()) {
                Column(Modifier.fillMaxWidth().weight(1f).padding(22.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center) {
                    SiteIcon("message-circle", size = 48.dp, tint = ChatBlue)
                    Spacer(Modifier.height(15.dp))
                    Text(if (query.isNotBlank()) "لا توجد نتائج" else if (segment == "محادثات") "لا توجد محادثات بعد" else "أضف أصدقاء لبدء الدردشة",
                        color = ChatText, fontWeight = FontWeight.Bold, fontSize = 17.sp)
                    Text(AttaLocale.tr("افتح اسم الصديق لبدء محادثة خاصة"), color = ChatSecondary,
                        fontSize = 13.sp, modifier = Modifier.padding(top = 8.dp), textAlign = TextAlign.Center)
                }
            } else {
                LazyColumn(Modifier.weight(1f),
                    contentPadding = PaddingValues(top = 4.dp, bottom = 92.dp)) {
                    items(visible, key = { it.username }) { preview ->
                        val peerName = contactName(preview.user)
                        val unread = preview.unreadCount > 0
                        val readMark = chatReadMark(preview.lastMessage, myUsername)
                        val isCall = preview.lastMessage?.optString("mediaType") == "call-event"
                        val lastCallStatus = preview.lastMessage?.optString("callStatus").orEmpty()
                        val missedCall = isCall &&
                            (lastCallStatus == "missed" || lastCallStatus == "cancelled") &&
                            !preview.lastMessage?.optString("from").orEmpty()
                                .equals(myUsername, ignoreCase = true)
                        Row(Modifier.fillMaxWidth()
                            .combinedClickable(onClick = { onOpen(preview.username) },
                                onLongClick = { deletePeer = preview })
                            .padding(horizontal = 16.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically) {
                            Box {
                                ChatAvatar(preview.user, size = AttaSizes.avatarChatList,
                                    onClick = { onProfile(preview.username) })
                                if (preview.user.optBoolean("isOnline"))
                                    ChatOnlineDot(Modifier.align(Alignment.BottomEnd))
                            }
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f)) {
                                Text(peerName, color = ChatText,
                                    fontWeight = if (unread) FontWeight.ExtraBold else FontWeight.SemiBold,
                                    fontSize = AttaSizes.chatNameFont, maxLines = 1,
                                    overflow = TextOverflow.Ellipsis)
                                Spacer(Modifier.height(3.dp))
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    if (isCall) {
                                        SiteIcon(
                                            if (preview.lastMessage?.optString("callType") == "video")
                                                "video" else "phone",
                                            size = 15.dp,
                                            tint = if (missedCall) ChatDanger else ChatSecondary,
                                            contentDescription = "مكالمة"
                                        )
                                        Spacer(Modifier.width(4.dp))
                                    }
                                    Text(chatLastText(preview.lastMessage, myUsername, peerName),
                                        color = when {
                                            missedCall -> ChatDanger
                                            unread -> ChatText
                                            else -> ChatSecondary
                                        },
                                        fontWeight = if (unread) FontWeight.Bold else FontWeight.Normal,
                                        fontSize = AttaSizes.chatLastFont, maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f, fill = false))
                                    val whenText = messengerRelativeTime(preview.timestamp)
                                    if (whenText.isNotBlank()) {
                                        Text(" · $whenText",
                                            color = if (unread) ChatText else ChatSecondary,
                                            fontWeight = if (unread) FontWeight.Bold else FontWeight.Normal,
                                            fontSize = 13.sp, maxLines = 1)
                                    }
                                }
                            }
                            if (unread) {
                                Spacer(Modifier.width(8.dp))
                                Box(Modifier.heightIn(min = AttaSizes.badgeMinSize).widthIn(min = AttaSizes.badgeMinSize)
                                    .clip(CircleShape).background(ChatBlue)
                                    .padding(horizontal = AttaSizes.badgeHorizontalPadding),
                                    contentAlignment = Alignment.Center) {
                                    Text(if (preview.unreadCount > 99) "99+"
                                        else preview.unreadCount.toString(),
                                        color = Color.White, fontSize = AttaSizes.badgeFontSize,
                                        fontWeight = FontWeight.Bold)
                                }
                            } else if (readMark != null) {
                                Spacer(Modifier.width(8.dp))
                                Text(readMark.first,
                                    color = if (readMark.second) ChatBlue else ChatSecondary,
                                    fontSize = 13.sp, fontWeight = FontWeight.Bold)
                            }
                        }
                    }
                }
            }
        }
        // زر + أزرق عائم أسفل يسار الشاشة (الطرف الأخير في RTL) لبدء محادثة.
        Box(Modifier.align(Alignment.BottomEnd)
            .padding(end = 18.dp, bottom = 18.dp)
            .size(AttaSizes.fabSize)
            .shadow(8.dp, CircleShape)
            .clip(CircleShape)
            .background(ChatBlue)
            .clickable { showNewChat = true },
            contentAlignment = Alignment.Center) {
            SiteIcon("plus", size = AttaSizes.iconFab, tint = Color.White,
                contentDescription = "بدء محادثة جديدة")
        }
    }
}

@Composable
private fun ChatAudioInline(url: String, mine: Boolean) {
    val context = LocalContext.current
    val player = remember(url) {
        ExoPlayer.Builder(context).build().apply {
            setMediaItem(MediaItem.fromUri(url))
            prepare()
        }
    }
    var playing by remember(url) { mutableStateOf(false) }
    DisposableEffect(player) { onDispose { player.release() } }
    Row(Modifier.clip(RoundedCornerShape(12.dp))
        .background(if (mine) Color(0x33FFFFFF) else ChatSurface)
        .clickable {
            if (player.isPlaying) { player.pause(); playing = false }
            else { if (player.playbackState == androidx.media3.common.Player.STATE_ENDED) player.seekTo(0); player.play(); playing = true }
        }.padding(horizontal = 13.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically) {
        SiteIcon(if (playing) "square" else "play", size = AttaSizes.iconChat,
            tint = if (mine) Color.White else ChatBlue)
        Spacer(Modifier.width(10.dp))
        Text(if (playing) "إيقاف الصوت" else "تشغيل المقطع الصوتي",
            color = if (mine) Color.White else ChatText, fontSize = 12.sp)
    }
}

@Composable
private fun ChatPdfDocument(url: String, mine: Boolean) {
    val context = LocalContext.current
    Row(Modifier.clip(RoundedCornerShape(12.dp))
        .background(if (mine) Color(0x33FFFFFF) else ChatSurface)
        .clickable {
            runCatching {
                context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                    addCategory(Intent.CATEGORY_BROWSABLE)
                })
            }
        }.padding(horizontal = 13.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically) {
        SiteIcon("paperclip", size = AttaSizes.iconChat, tint = if (mine) Color.White else ChatBlue)
        Spacer(Modifier.width(9.dp))
        Text(AttaLocale.tr("فتح ملف PDF"), color = if (mine) Color.White else ChatText, fontSize = 12.sp)
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ChatBubble(message: JSONObject, mine: Boolean, onCall: (String) -> Unit, onCopyCode: (String) -> Unit, onLongClick: () -> Unit) {
    var videoExpanded by remember(message.optString("id")) { mutableStateOf(false) }
    val body = message.optString("text")
    val mediaUrl = media(message.optString("media"))
    val mediaType = message.optString("mediaType")
    // في تخطيط RTL يكون Start على اليمين؛ لذلك تظهر فقاعات رسائلي على اليمين.
    Box(Modifier.fillMaxWidth().combinedClickable(role = if (mediaType == "call-event") Role.Button else null,
        onClickLabel = if (mediaType == "call-event") "إعادة الاتصال" else null, onClick = {
        if (mediaType == "call-event") onCall(if (message.optString("callType") == "video") "video" else "audio")
    }, onLongClick = onLongClick).padding(horizontal = 13.dp, vertical = 4.dp),
        contentAlignment = if (mine) Alignment.CenterStart else Alignment.CenterEnd) {
        Column(Modifier.widthIn(max = 300.dp)
            .clip(RoundedCornerShape(topStart = 18.dp, topEnd = 18.dp,
                bottomStart = if (mine) 5.dp else 18.dp, bottomEnd = if (mine) 18.dp else 5.dp))
            .background(if (mine) ChatBlue else ChatBubbleOther)
            .padding(horizontal = 12.dp, vertical = 9.dp)) {
            if (mediaType == "call-event") {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    SiteIcon(if (message.optString("callType") == "video") "video" else "phone",
                        size = AttaSizes.iconChat, tint = if (mine) Color.White else ChatBlue)
                    Spacer(Modifier.width(9.dp))
                    Text(callSummary(message, mine),
                        color = if (mine) Color.White else ChatText,
                        fontWeight = FontWeight.Medium, fontSize = 13.sp)
                }
            } else if (body.isNotBlank()) Text(body, color = if (mine) Color.White else ChatText,
                fontSize = 14.sp, lineHeight = 21.sp)
            if (body.contains("الكود") || body.contains("كود الغرفة") || body.contains("room code", ignoreCase = true))
                watchRoomInviteCode(body)?.let { code -> TextButton(onClick = { onCopyCode(code) }) {
                    Text(AttaLocale.tr("نسخ كود الغرفة • $code"), color = if (mine) Color.White else ChatBlue, fontSize = 12.sp)
                } }
            if (mediaUrl.isNotBlank()) {
                Spacer(Modifier.height(if (body.isNotBlank()) 7.dp else 0.dp))
                if (mediaType == "image" || mediaType.isBlank()) {
                    ProfileMediaImage(mediaUrl, "صورة داخل المحادثة", Modifier
                        .widthIn(max = 250.dp).heightIn(min = 90.dp, max = 330.dp)
                        .clip(RoundedCornerShape(12.dp)), contentScale = ContentScale.Fit)
                } else if (mediaType == "video") {
                    Column(Modifier.clip(RoundedCornerShape(11.dp))) {
                        if (videoExpanded) {
                            NativeVideo(mediaUrl)
                            TextButton(onClick = { videoExpanded = false }) {
                                Text(AttaLocale.tr("إيقاف الفيديو"), color = if (mine) Color.White else ChatBlue)
                            }
                        } else {
                            Box(Modifier.width(235.dp).height(136.dp)
                                .background(ChatSurface)
                                .clickable { videoExpanded = true }, contentAlignment = Alignment.Center) {
                                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                    SiteIcon("play", size = 38.dp, tint = ChatBlue)
                                    Spacer(Modifier.height(7.dp))
                                    Text(AttaLocale.tr("تشغيل الفيديو"), color = ChatText, fontSize = 12.sp)
                                }
                            }
                        }
                    }
                } else if (mediaType == "audio") {
                    ChatAudioInline(mediaUrl, mine)
                } else if (mediaType == "file") {
                    ChatPdfDocument(mediaUrl, mine)
                } else {
                    Text(AttaLocale.tr("📎 مرفق (${mediaType})"), color = if (mine) Color.White else ChatBlue)
                }
            }
            Row(Modifier.padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                Text(prettyTime(message.optLong("ts")),
                    color = if (mine) Color.White.copy(alpha = 0.8f) else ChatSecondary, fontSize = 10.sp)
                if (mine) Text(if (message.optBoolean("read")) "✓✓" else if (message.optLong("deliveredAt") > 0L) "✓✓" else "✓",
                    color = Color.White.copy(alpha = 0.8f), fontSize = 11.sp)
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun MessengerThread(
    person: JSONObject,
    fallbackUsername: String,
    myUsername: String,
    messages: List<JSONObject>,
    hasOlder: Boolean,
    onOlder: () -> Unit,
    onEdit: (String, String) -> Unit,
    onForward: (String, String) -> Unit,
    chatText: String,
    sending: Boolean,
    onTextChange: (String) -> Unit,
    onSend: () -> Unit,
    onPickImage: () -> Unit,
    onPickVideo: () -> Unit,
    onPickAudio: () -> Unit,
    onPickDocument: () -> Unit,
    onProfile: () -> Unit,
    onVoiceCall: () -> Unit,
    onVideoCall: () -> Unit,
    onDeleteMessage: (String, String) -> Unit,
    onBack: () -> Unit,
    onRefresh: () -> Unit
) {
    val clipboard = LocalClipboardManager.current
    var deleteMessage by remember(fallbackUsername) { mutableStateOf<JSONObject?>(null) }
    var editTarget by remember(fallbackUsername) { mutableStateOf<JSONObject?>(null) }
    var forward by remember(fallbackUsername) { mutableStateOf(false) }
    var value by remember(fallbackUsername) { mutableStateOf("") }
    editTarget?.let { target ->
        AlertDialog(onDismissRequest = { editTarget = null },
            title = { Text(if (forward) "تحويل الرسالة" else "تعديل الرسالة") },
            text = { OutlinedTextField(value = value, onValueChange = { value = it.take(if (forward) 64 else 6000) },
                label = { Text(if (forward) "اسم مستخدم الصديق المستلم" else "الرسالة") }) },
            confirmButton = { TextButton(enabled = value.isNotBlank() && !sending, onClick = {
                if (forward) onForward(value, target.optString("text")) else onEdit(target.optString("id"), value)
                editTarget = null
            }) { Text(if (forward) "إرسال" else "حفظ") } },
            dismissButton = { TextButton(onClick = { editTarget = null }) { Text("إلغاء") } })
    }
    deleteMessage?.let { item ->
        val mine = item.optString("from").equals(myUsername, ignoreCase = true)
        AlertDialog(onDismissRequest = { deleteMessage = null }, title = { Text(AttaLocale.tr("خيارات الرسالة")) },
            text = { Column {
                if (item.optString("text").isNotBlank()) TextButton(onClick = {
                    clipboard.setText(AnnotatedString(item.optString("text"))); deleteMessage = null
                }) { Text(AttaLocale.tr("نسخ"), color = ChatBlue) }
                if (item.optString("text").isNotBlank()) {
                    TextButton(onClick = {
                        onTextChange("↩ @" + item.optString("from") + " «" + item.optString("text").take(120) + "»\n")
                        deleteMessage = null
                    }) { Text("رد باقتباس", color = ChatBlue) }
                    TextButton(onClick = {
                        value = ""; forward = true; editTarget = item; deleteMessage = null
                    }) { Text("تحويل النص", color = ChatBlue) }
                    if (mine && item.optString("mediaType") == "text" && System.currentTimeMillis() - item.optLong("ts") < 900000L) {
                        TextButton(onClick = {
                            value = item.optString("text"); forward = false; editTarget = item; deleteMessage = null
                        }) { Text("تعديل", color = ChatBlue) }
                    }
                }
                watchRoomInviteCode(item.optString("text"))?.let { code -> TextButton(onClick = {
                    clipboard.setText(AnnotatedString(code)); deleteMessage = null
                }) { Text(AttaLocale.tr("نسخ كود الغرفة"), color = ChatBlue) } }
                TextButton(onClick = { deleteMessage = null; onDeleteMessage(item.optString("id"), "me") }) { Text(AttaLocale.tr("حذف لديّ"), color = ChatBlue) }
                if (mine) TextButton(onClick = { deleteMessage = null; onDeleteMessage(item.optString("id"), "everyone") }) { Text(AttaLocale.tr("حذف لدى الطرفين"), color = ChatDanger) }
            } }, confirmButton = { TextButton(onClick = { deleteMessage = null }) { Text(AttaLocale.tr("إلغاء"), color = ChatBlue) } },
            containerColor = ChatSurface, titleContentColor = ChatText, textContentColor = ChatSecondary)
    }
    val listState = rememberLazyListState()
    var showAttachments by remember(fallbackUsername) { mutableStateOf(false) }
    if (showAttachments) {
        ModalBottomSheet(onDismissRequest = { showAttachments = false },
            containerColor = ChatSurface, contentColor = ChatText,
            dragHandle = { BottomSheetDefaults.DragHandle(color = Color(0xFFCED0D4)) }) {
            Column(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, bottom = 30.dp),
                verticalArrangement = Arrangement.spacedBy(9.dp)) {
                Text(AttaLocale.tr("إرفاق بالمحادثة"), color = ChatText, fontSize = 19.sp,
                    fontWeight = FontWeight.Bold, modifier = Modifier.padding(bottom = 6.dp))
                listOf(
                    Triple("image", "صورة من المعرض", onPickImage),
                    Triple("video", "فيديو من المعرض", onPickVideo),
                    Triple("mic", "ملف صوتي", onPickAudio),
                    Triple("paperclip", "ملف PDF", onPickDocument)
                ).forEach { (icon, label, callback) ->
                    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp))
                        .background(ChatPanel).clickable {
                            showAttachments = false
                            callback()
                        }.padding(horizontal = 15.dp, vertical = 13.dp),
                        verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(AttaSizes.circleButton).background(ChatBubbleOther, CircleShape),
                            contentAlignment = Alignment.Center) {
                            SiteIcon(icon, size = AttaSizes.iconChat, tint = ChatBlue)
                        }
                        Spacer(Modifier.width(13.dp))
                        Text(label, fontSize = 14.sp, color = ChatText)
                    }
                }
                Text(AttaLocale.tr("الحد الأقصى للمرفق 50 ميجابايت"), fontSize = 11.sp,
                    color = ChatSecondary, modifier = Modifier.padding(top = 5.dp))
            }
        }
    }
    val visibleMessages = remember(messages) {
        messages.filter { it.optString("mediaType") != "call-signal" && !it.optBoolean("deletedForEveryone") }
    }
    LaunchedEffect(visibleMessages.lastOrNull()?.optString("id"), fallbackUsername) {
        if (visibleMessages.isNotEmpty()) listState.animateScrollToItem(visibleMessages.lastIndex + (if (hasOlder) 1 else 0))
    }
    val name = contactName(person).takeIf { it != "مستخدم" } ?: "محادثة خاصة"
    Column(Modifier.fillMaxSize().background(ChatBackground).imePadding()) {
        Row(Modifier.fillMaxWidth().height(64.dp)
            .background(ChatSurface).padding(horizontal = 11.dp),
            verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(AttaSizes.circleButton).clip(CircleShape).clickable(onClick = onBack),
                contentAlignment = Alignment.Center) {
                SiteIcon("chevron-left", tint = ChatBlue, size = AttaSizes.iconChat)
            }
            Spacer(Modifier.width(4.dp))
            ChatAvatar(person, size = AttaSizes.avatarChatHeader, onClick = onProfile)
            Spacer(Modifier.width(9.dp))
            Column(Modifier.weight(1f)) {
                Text(name, color = ChatText, fontWeight = FontWeight.Bold,
                    fontSize = 16.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(AttaLocale.tr("محادثة خاصة"), color = ChatSecondary, fontSize = 11.sp)
            }
            ChatCircleAction("phone", "اتصال صوتي", onVoiceCall)
            Spacer(Modifier.width(6.dp))
            ChatCircleAction("video", "اتصال مرئي", onVideoCall)
        }
        HorizontalDivider(color = ChatDivider)
        if (visibleMessages.isEmpty()) {
            Column(Modifier.weight(1f).fillMaxWidth().padding(20.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center) {
                ChatAvatar(person, size = AttaSizes.avatarChatEmpty, showRing = true, onClick = onProfile)
                Spacer(Modifier.height(12.dp))
                Text(name, color = ChatText, fontWeight = FontWeight.Bold, fontSize = 19.sp)
                Text(AttaLocale.tr("ابدأ المحادثة برسالة لطيفة ✨"), color = ChatSecondary,
                    fontSize = 13.sp, modifier = Modifier.padding(top = 6.dp))
            }
        } else {
            LazyColumn(Modifier.weight(1f), state = listState,
                contentPadding = PaddingValues(top = 15.dp, bottom = 12.dp)) {
                if (hasOlder) item {
                    TextButton(onClick = onOlder, enabled = !sending, modifier = Modifier.fillMaxWidth()) {
                        Text("رسائل أقدم", color = ChatBlue)
                    }
                }
                items(visibleMessages, key = { it.optString("id").ifBlank { it.hashCode().toString() } }) { message ->
                    ChatBubble(message, message.optString("from").equals(myUsername, ignoreCase = true),
                        onCall = { type -> if (type == "video") onVideoCall() else onVoiceCall() },
                        onCopyCode = { clipboard.setText(AnnotatedString(it)) }) { deleteMessage = message }
                }
            }
        }
        HorizontalDivider(color = ChatDivider)
        // يبقى مربع الكتابة أسفل المحادثة، فوق لوحة المفاتيح مباشرةً.
        // أبقِ زري الإضافة والإرسال خارج حقل النص عمدًا.
        Row(
            modifier = Modifier.fillMaxWidth()
                .background(ChatSurface)
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Box(
                modifier = Modifier.size(AttaSizes.chatComposerButton)
                    .clip(CircleShape)
                    .background(ChatPanel, CircleShape)
                    .clickable(enabled = !sending) { showAttachments = true },
                contentAlignment = Alignment.Center
            ) {
                SiteIcon("plus", size = AttaSizes.iconChatComposer, tint = ChatBlue)
            }

            // يتجنب BasicTextField الهوامش الرأسية الكبيرة المدمجة في TextField.
            // كبسولة إدخال رمادية فاتحة (#F0F2F5) بنص أساسي مثل ماسنجر.
            BasicTextField(
                value = chatText,
                onValueChange = onTextChange,
                modifier = Modifier.weight(1f)
                    .heightIn(min = AttaSizes.capsuleInputMinHeight, max = 122.dp)
                    .background(ChatPanel, RoundedCornerShape(AttaSizes.capsuleRadius))
                    .padding(horizontal = AttaSizes.inputHorizontalPadding, vertical = AttaSizes.inputVerticalPadding),
                textStyle = TextStyle(
                    color = ChatText,
                    fontSize = AttaSizes.inputFontSize,
                    textAlign = TextAlign.Start
                ),
                cursorBrush = SolidColor(ChatBlue),
                maxLines = 4,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                keyboardActions = KeyboardActions(
                    onSend = { if (chatText.isNotBlank() && !sending) onSend() }
                ),
                decorationBox = { innerTextField ->
                    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterStart) {
                        if (chatText.isEmpty()) {
                            Text(AttaLocale.tr("اكتب رسالة..."), color = ChatSecondary, fontSize = AttaSizes.inputPlaceholderFontSize)
                        }
                        innerTextField()
                    }
                }
            )

            val canSend = chatText.isNotBlank() && !sending
            Box(
                modifier = Modifier.size(AttaSizes.chatComposerButton)
                    .clip(CircleShape)
                    .background(if (canSend) ChatBlue else ChatBubbleOther, CircleShape)
                    .clickable(enabled = canSend, onClick = onSend),
                contentAlignment = Alignment.Center
            ) {
                SiteIcon(
                    "send", size = AttaSizes.iconChatComposer,
                    tint = if (canSend) Color.White else ChatSecondary
                )
            }
        }
    }
}
