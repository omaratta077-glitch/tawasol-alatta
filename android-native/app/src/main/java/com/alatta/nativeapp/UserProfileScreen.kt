package com.alatta.nativeapp

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.platform.LocalContext
import coil.compose.AsyncImage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject

// لوحة الموقع: أبيض/أزرق فيسبوك — لا ذهبي ولا أسود.
// عبر طبقة الثيم المركزية في Features3.kt (ليلي/نهاري).
private val profileBlue: Color get() = attaBlue // الزر الأساسي والروابط
private val profileBackground: Color get() = attaBackground // خلفية الصفحة
private val profilePanel: Color get() = attaPanelColor // بطاقات/أسطح
private val profileText: Color get() = attaTextColor
private val profileMuted: Color get() = attaMutedColor
private val profileGreyButton: Color get() = attaCircleColor // أزرار ثانوية بنص أساسي
private val profileBorder: Color get() = attaBorderColor

/**
 * طلبات تفاعل منشورات الملف الشخصي، يمررها MainActivity بنفس
 * endpoints الرئيسية حتى لا تختلف التجربتان.
 */
internal class ProfilePostActions(
    val toggleLike: suspend (postId: String, previousReaction: String, remoteLiked: Boolean) -> Unit,
    val react: suspend (postId: String, reaction: String) -> Unit,
    val fetchComments: suspend (postId: String) -> JSONObject,
    val sendComment: suspend (postId: String, text: String) -> Unit,
    val sendReply: suspend (postId: String, commentId: String, text: String) -> Unit,
    val pinComment: suspend (postId: String, commentId: String, pinned: Boolean) -> Unit,
    val fetchReactors: suspend (postId: String, offset: Int) -> JSONObject,
    val share: suspend (postId: String) -> Unit,
    val save: suspend (postId: String) -> Unit,
    val votePoll: suspend (postId: String, optionId: Any) -> JSONObject,
    val deletePost: suspend (postId: String) -> Unit
)

@Composable
internal fun PublicUserProfile(
    username: String,
    profile: JSONObject?,
    recentPosts: List<JSONObject>,
    friendUsers: List<JSONObject>,
    onOpenFriend: (String) -> Unit,
    isLoading: Boolean,
    onBack: () -> Unit,
    onMessage: () -> Unit,
    onFriendAction: (String) -> Unit,
    onVoiceCall: () -> Unit,
    onVideoCall: () -> Unit,
    onReport: (String, String) -> Unit = { _, _ -> },
    onUnhidePost: ((String) -> Unit)? = null,
    onYoutubePost: (String, String) -> Unit = { _, _ -> },
    myUsername: String = "",
    canModerate: Boolean = false,
    postActions: ProfilePostActions? = null
) {
    val user = profile?.optJSONObject("user") ?: JSONObject().put("username", username)
    val fullName = user.optString("fullName").ifBlank { user.optString("displayName").ifBlank { "مستخدم" } }
    var filter by remember(username) { mutableStateOf("المنشورات") }
    // حذف/رسائل تفاعل منشورات الملف محليًا حتى تتحدث القائمة فورًا.
    var deletedPostIds by remember(username) { mutableStateOf<Set<String>>(emptySet()) }
    var confirmDeletePostId by remember(username) { mutableStateOf("") }
    var actionMessage by remember(username) { mutableStateOf("") }
    var actionError by remember(username) { mutableStateOf("") }
    val profileScope = rememberCoroutineScope()
    val posts = remember(recentPosts, filter, deletedPostIds) {
        recentPosts.filter { p -> p.optString("id") !in deletedPostIds }.filter { p ->
            val isVideo = p.optString("video").isNotBlank()
            val isImage = p.optString("image").isNotBlank()
            filter == "المنشورات" || (filter == "الصور" && isImage) || (filter == "الفيديوهات" && isVideo)
        }
    }
    var playing by remember(username) { mutableStateOf("") }
    Column(Modifier.fillMaxSize().background(profileBackground)) {
        Row(Modifier.fillMaxWidth().height(55.dp).background(profilePanel).padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(40.dp).clickable(onClick = onBack), contentAlignment = Alignment.Center) {
                SiteIcon("chevron-left", size = 26.dp, tint = profileBlue)
            }
            Text(AttaLocale.tr("الملف الشخصي"), Modifier.weight(1f), color = profileText, fontSize = 19.sp,
                fontWeight = FontWeight.Bold)
            TextButton(onClick = { onReport("user", username) }) { Text(AttaLocale.tr("إبلاغ"), color = profileBlue) }
        }
        if (isLoading) LinearProgressIndicator(Modifier.fillMaxWidth(), color = profileBlue)
        LazyColumn(Modifier.fillMaxSize()) {
            item {
                ProfileTimelineHeader(user, profile?.optInt("friendCount", friendUsers.size) ?: friendUsers.size)
                Column(Modifier.fillMaxWidth().background(profilePanel).padding(horizontal = 16.dp),
                    horizontalAlignment = Alignment.Start) {
                    Text(if (user.optBoolean("isOnline")) "● نشط الآن" else if (user.optLong("lastSeen") > 0L) "آخر ظهور: " + java.text.SimpleDateFormat("yyyy/MM/dd HH:mm", java.util.Locale.getDefault()).format(java.util.Date(user.optLong("lastSeen"))) else "غير متصل", color = profileMuted, fontSize = 12.sp)
                    if (filter == "حول") {
                    val registeredAt = user.optLong("createdAt",0L)
                    if (registeredAt>0) Text(AttaLocale.tr("تاريخ إنشاء الحساب: ") + java.text.SimpleDateFormat("yyyy/MM/dd", java.util.Locale.getDefault()).format(java.util.Date(registeredAt)),
                        color=profileMuted,fontSize=12.sp,modifier=Modifier.padding(bottom=9.dp))
                    val details = listOf(
                        "البلد" to user.optString("country"),
                        "المدينة" to user.optString("city"),
                        "التعليم" to user.optString("education"),
                        "العمل" to user.optString("work")
                    ).filter { it.second.isNotBlank() }
                    if (details.isNotEmpty()) {
                        Column(Modifier.fillMaxWidth().padding(bottom = 11.dp)
                            .background(profileBackground, RoundedCornerShape(13.dp)).padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(7.dp)) {
                            Text(AttaLocale.tr("معلومات عن المستخدم"), color = profileText,
                                fontSize = 14.sp, fontWeight = FontWeight.Bold)
                            details.forEach { (label, value) ->
                                Text("$label: $value", color = profileText, fontSize = 13.sp)
                            }
                        }
                    }
                    }
                    // اعكس حالة الصداقة التي أعادتها /api/profile-public.
                    // يتحقق خادم Cloudflare من جميع الإجراءات.
                    val friendState = profile?.optString("friendState").orEmpty()
                    val blocked = profile?.optBoolean("blockRestricted",false) == true
                    val requestsAllowed = user.optBoolean("allowFriendRequests",true)
                    // أزرار بعرض الشاشة مكدسة عموديًا مثل ملف فيسبوك: أساسي أزرق ثم رمادي.
                    if (!blocked) Column(Modifier.fillMaxWidth().padding(bottom = 8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        when (friendState) {
                            "friends" -> {
                                Text(AttaLocale.tr("✓ صديق"), color = profileBlue,
                                    fontWeight = FontWeight.Bold, modifier = Modifier.fillMaxWidth())
                                TextButton(onClick = { onFriendAction("remove") }) {
                                    Text(AttaLocale.tr("إلغاء الصداقة"), color = profileMuted, fontSize = 12.sp)
                                }
                            }
                            "outgoing" -> {
                                Text(AttaLocale.tr("تم إرسال طلب الصداقة"), color = profileBlue,
                                    fontSize = 13.sp, modifier = Modifier.fillMaxWidth())
                                TextButton(onClick = { onFriendAction("cancel") }) {
                                    Text(AttaLocale.tr("إلغاء الطلب"), color = profileMuted)
                                }
                            }
                            "incoming" -> {
                                Button(onClick = { onFriendAction("accept") },
                                    modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp),
                                    colors = ButtonDefaults.buttonColors(containerColor = profileBlue,
                                        contentColor = Color.White)) { Text(AttaLocale.tr("قبول الصداقة"), fontWeight = FontWeight.Bold) }
                                Button(onClick = { onFriendAction("decline") },
                                    modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp),
                                    colors = ButtonDefaults.buttonColors(containerColor = profileGreyButton,
                                        contentColor = profileText)) { Text(AttaLocale.tr("رفض"), fontWeight = FontWeight.Bold) }
                            }
                            else -> if (requestsAllowed) {
                                Button(onClick = { onFriendAction("request") },
                                    modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp),
                                    colors = ButtonDefaults.buttonColors(containerColor = profileBlue,
                                        contentColor = Color.White)) {
                                    SiteIcon("user-plus", size = 18.dp, tint = Color.White)
                                    Spacer(Modifier.width(5.dp))
                                    Text(AttaLocale.tr("إضافة صديق"), fontWeight = FontWeight.Bold)
                                }
                            }
                        }
                    }
                    if (!blocked && friendState == "friends") Column(Modifier.fillMaxWidth(),
                        verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = onMessage, modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = profileBlue,
                                contentColor = Color.White)) {
                            Text(AttaLocale.tr("محادثة"), fontSize = 14.sp, fontWeight = FontWeight.Bold, maxLines = 1, softWrap = false)
                        }
                        Button(onClick = onVoiceCall, modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = profileGreyButton,
                                contentColor = profileText)) {
                            SiteIcon("phone", size = 20.dp, tint = profileText)
                            Spacer(Modifier.width(5.dp))
                            Text(AttaLocale.tr("صوتي"), color = profileText, fontSize = 14.sp, fontWeight = FontWeight.Bold, maxLines = 1, softWrap = false)
                        }
                        Button(onClick = onVideoCall, modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = profileGreyButton,
                                contentColor = profileText)) {
                            SiteIcon("video", size = 20.dp, tint = profileText)
                            Spacer(Modifier.width(5.dp))
                            Text(AttaLocale.tr("مرئي"), color = profileText, fontSize = 14.sp, fontWeight = FontWeight.Bold, maxLines = 1, softWrap = false)
                        }
                    }
                }
                // تبويبات بخط سفلي مثل فيسبوك: المختار أزرق وتحته خط.
                Row(Modifier.fillMaxWidth().background(profilePanel)
                    .border(0.dp, profileBorder)) {
                    listOf("المنشورات", "حول", "الأصدقاء", "الصور", "الفيديوهات").forEach { option ->
                        Column(Modifier.weight(1f).clickable { filter = option }
                            .padding(top = 12.dp),
                            horizontalAlignment = Alignment.CenterHorizontally) {
                            Text(option, fontSize = 13.sp,
                                fontWeight = if (filter == option) FontWeight.Bold else FontWeight.SemiBold,
                                color = if (filter == option) profileBlue else profileMuted,
                                maxLines = 1, softWrap = false)
                            Spacer(Modifier.height(10.dp))
                            Box(Modifier.fillMaxWidth().height(3.dp)
                                .background(if (filter == option) profileBlue else Color.Transparent))
                        }
                    }
                }
                Box(Modifier.fillMaxWidth().height(1.dp).background(profileBorder))
                if (friendUsers.isNotEmpty() && filter in listOf("المنشورات", "الأصدقاء")) {
                    Text(AttaLocale.tr("الأصدقاء"), color = profileText, fontSize = 14.sp, fontWeight = FontWeight.Bold,
                        modifier = Modifier.fillMaxWidth().background(profilePanel).padding(horizontal = 17.dp, vertical = 6.dp))
                    Column(Modifier.fillMaxWidth().background(profilePanel)
                        .padding(horizontal = 14.dp, vertical = 6.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        friendUsers.take(30).chunked(3).forEach { rowFriends ->
                            Row(Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(9.dp)) {
                                rowFriends.forEach { friend ->
                                    val friendName = friend.optString("username")
                                    Column(Modifier.weight(1f).clickable { onOpenFriend(friendName) }) {
                                        ProfileMediaImage(friend.optString("avatar"), "صورة الصديق", Modifier.fillMaxWidth().aspectRatio(1f).clip(RoundedCornerShape(10.dp)), profile = true)
                                        Text(friend.optString("fullName").ifBlank { friend.optString("displayName").ifBlank { friendName } }, color = profileText, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 2)
                                    }
                                }
                                repeat(3 - rowFriends.size) { Spacer(Modifier.weight(1f)) }
                            }
                        }
                    }
                }
                Text(AttaLocale.tr("أحدث المنشورات العامة"), color = profileMuted, fontSize = 12.sp,
                    modifier = Modifier.padding(horizontal = 17.dp, vertical = 4.dp))
                if (actionMessage.isNotBlank()) Text(actionMessage, color = profileBlue, fontSize = 12.sp,
                    modifier = Modifier.padding(horizontal = 17.dp, vertical = 2.dp))
                if (actionError.isNotBlank()) Text(actionError, color = Color(0xFFE41E3F), fontSize = 12.sp,
                    modifier = Modifier.padding(horizontal = 17.dp, vertical = 2.dp))
            }
            if (posts.isEmpty() && filter !in listOf("حول", "الأصدقاء")) item {
                Text(if (isLoading) "جاري تحميل الصفحة..." else "لا توجد منشورات ظاهرة في هذا القسم",
                    color = profileMuted, modifier = Modifier.fillMaxWidth().padding(25.dp))
            }
            items(posts, key = { it.optString("id").ifBlank { it.hashCode().toString() } }) { post ->
                val postId = post.optString("id")
                val isMyPost = myUsername.isNotBlank() &&
                    post.optString("author").ifBlank { username }
                        .equals(myUsername, ignoreCase = true)
                var menuExpanded by remember(postId) { mutableStateOf(false) }
                var showComments by remember(postId) { mutableStateOf(false) }
                var showReactors by remember(postId) { mutableStateOf(false) }
                var commentCount by remember(postId, post.optInt("commentCount")) {
                    mutableIntStateOf(post.optInt("commentCount"))
                }
                var shareCount by remember(postId, post.optInt("shareCount")) {
                    mutableIntStateOf(post.optInt("shareCount"))
                }
                val ctx = LocalContext.current
                Column(Modifier.fillMaxWidth().padding(horizontal = 13.dp, vertical = 5.dp)
                    .clip(RoundedCornerShape(15.dp)).background(profilePanel)
                    .border(1.dp, profileBorder, RoundedCornerShape(15.dp)).padding(13.dp)) {
                    Row(Modifier.fillMaxWidth().padding(bottom = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Box(Modifier.size(40.dp).clip(CircleShape).background(profileGreyButton),
                            contentAlignment = Alignment.Center) {
                            val authorAvatar = media(user.optString("avatar"))
                            if (authorAvatar.isNotBlank()) ExpandableProfileMedia(authorAvatar, fullName,
                                Modifier.fillMaxSize(), ContentScale.Crop, profile = true)
                            else Text(fullName.take(1), color = profileBlue, fontWeight = FontWeight.Bold)
                        }
                        Column(Modifier.weight(1f)) {
                            Text(fullName, color = profileText, fontSize = 15.sp,
                                fontWeight = FontWeight.Bold, maxLines = 1,
                                overflow = TextOverflow.Ellipsis)
                            Row(verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                val postTime = attaPostTimeAr(post.optLong("createdAt"))
                                if (postTime.isNotBlank())
                                    Text(postTime, color = profileMuted, fontSize = 12.sp, maxLines = 1)
                                Text("•", color = profileMuted, fontSize = 12.sp)
                                SiteIcon("globe", size = AttaSizes.iconSmall, tint = profileMuted,
                                    contentDescription = "منشور عام")
                                Text(AttaLocale.tr("عام"), color = profileMuted, fontSize = 12.sp, maxLines = 1)
                            }
                        }
                        if (post.optBoolean("pinned")) AttaPinnedBadge()
                        if (postWasEdited(post)) AttaEditedBadge()
                        if (postHiddenByMe(post)) AttaHiddenBadge()
                        // قائمة المنشور مثل الرئيسية: نسخ/مشاركة خارجية،
                        // وحذف منشوراتي (أو للمشرف)، وإبلاغ عن منشورات غيري.
                        Box {
                            IconButton(onClick = { menuExpanded = true }) {
                                SiteIcon("ellipsis", size = AttaSizes.iconPostAction, tint = profileMuted,
                                    contentDescription = "خيارات المنشور")
                            }
                            DropdownMenu(expanded = menuExpanded,
                                onDismissRequest = { menuExpanded = false },
                                modifier = Modifier.background(profilePanel)
                                    .border(1.dp, profileBorder, RoundedCornerShape(10.dp))) {
                                if (postId.isNotBlank()) {
                                    DropdownMenuItem(
                                        text = { Text(AttaLocale.tr("نسخ رابط المنشور"), color = profileText) },
                                        onClick = {
                                            menuExpanded = false
                                            actionError = ""
                                            actionMessage = if (copyPostLink(ctx, postId))
                                                "تم نسخ رابط المنشور" else "تعذر نسخ رابط المنشور"
                                        })
                                    DropdownMenuItem(
                                        text = { Text(AttaLocale.tr("مشاركة رابط المنشور خارجيًا"), color = profileText) },
                                        onClick = {
                                            menuExpanded = false
                                            if (!sharePostExternally(ctx, postId)) {
                                                actionMessage = ""
                                                actionError = "تعذر فتح المشاركة الخارجية"
                                            }
                                        })
                                }
                                if ((isMyPost || canModerate) && postActions != null && postId.isNotBlank()) {
                                    DropdownMenuItem(
                                        text = { Text(AttaLocale.tr("حذف المنشور"), color = Color(0xFFE41E3F)) },
                                        onClick = {
                                            menuExpanded = false
                                            confirmDeletePostId = postId
                                        })
                                }
                                if (!isMyPost) {
                                    DropdownMenuItem(
                                        text = { Text(AttaLocale.tr("الإبلاغ عن المنشور أو تعليقاته"), color = profileText) },
                                        onClick = {
                                            menuExpanded = false
                                            onReport("post", postId)
                                        })
                                }
                            }
                        }
                    }
                    val visibleText = visibleYoutubePostText(
                        visibleMushafPostText(post.optString("text"), ATTA_API_BASE))
                    if (isAttaColoredTextPost(post, visibleText))
                        AttaColoredTextPostCard(visibleText, attaCardColorIndex(post, visibleText),
                            modifier = Modifier.padding(bottom = 10.dp),
                            onProfile = { onOpenFriend(it) })
                    else if (visibleText.isNotBlank())
                        PostTextContent(visibleText, modifier = Modifier.padding(bottom = 10.dp),
                            onProfile = { onOpenFriend(it) })
                    if (postHiddenByMe(post) && onUnhidePost != null) {
                        TextButton(onClick = { onUnhidePost(postId) }) {
                            Text(AttaLocale.tr("إظهار المنشور"), color = profileBlue,
                                fontWeight = FontWeight.Bold)
                        }
                    }
                    if (postActions != null) AttaPollCard(
                        postId = postId,
                        poll = post.optJSONObject("poll"),
                        onVote = { optionId -> postActions.votePoll(postId, optionId) },
                        modifier = Modifier.padding(vertical = 6.dp)
                    )
                    MushafPostActions(post.optString("text"))
                    socialVideoInPost(post.optString("text"))?.let { social ->
                        SocialVideoPostEmbed(social, Modifier.fillMaxWidth())
                    }
                    val photo = media(post.optString("image"))
                    val video = media(post.optString("video"))
                    // عنصر واحد فقط: صورة المنشور المصغرة لا تُعرض فوق
                    // الفيديو؛ تصبح ملصق المشغّل نفسه ويشتغل تلقائيًا
                    // عند ظهوره مثل فيسبوك، بزر سماعة وتوسعة.
                    youtubePostId(post.optString("text"))?.let { videoId ->
                        YoutubePostMedia(videoId, playing == postId,
                            onPlay = {
                                playing = postId
                                onYoutubePost(postId, videoId)
                            },
                            onStop = { if (playing == postId) playing = "" })
                    }
                    val mushafPages = parseMushafPostAttachment(
                        post.optString("text"), ATTA_API_BASE)?.pages
                    if (mushafPages != null) MushafPostGallery(
                        mushafPages, photo.takeIf { it.isNotBlank() })
                    if (video.isNotBlank()) {
                        AttaExpandableVideo(video, photo.takeIf { it.isNotBlank() })
                    } else if (photo.isNotBlank() && mushafPages == null &&
                        youtubePostId(post.optString("text")) == null) {
                        ExpandableProfileMedia(photo, "صورة المنشور", Modifier.fillMaxWidth()
                            .aspectRatio(1.15f).clip(RoundedCornerShape(11.dp)), contentScale = ContentScale.Crop)
                    }
                    // المنشور المُعاد مشاركته داخل البطاقة مثل الرئيسية.
                    post.optJSONObject("sharedPost")?.let { shared ->
                        val visibleSharedText = visibleYoutubePostText(
                            visibleMushafPostText(shared.optString("text"), ATTA_API_BASE))
                        if (isAttaColoredTextPost(shared, visibleSharedText))
                            AttaColoredTextPostCard(visibleSharedText,
                                attaCardColorIndex(shared, visibleSharedText),
                                modifier = Modifier.padding(vertical = 6.dp),
                                onProfile = { onOpenFriend(it) })
                        else if (visibleSharedText.isNotBlank())
                            PostTextContent(visibleSharedText, onProfile = { onOpenFriend(it) })
                        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            if (shared.optBoolean("pinned")) AttaPinnedBadge()
                            if (postWasEdited(shared)) AttaEditedBadge()
                        }
                        if (postActions != null) AttaPollCard(
                            postId = shared.optString("id"),
                            poll = shared.optJSONObject("poll"),
                            onVote = { optionId ->
                                postActions.votePoll(shared.optString("id"), optionId)
                            },
                            modifier = Modifier.padding(vertical = 6.dp)
                        )
                        MushafPostActions(shared.optString("text"))
                        parseMushafPostAttachment(shared.optString("text"), ATTA_API_BASE)
                            ?.let { attachment ->
                                MushafPostGallery(attachment.pages,
                                    media(shared.optString("image")).takeIf { it.isNotBlank() })
                            }
                        youtubePostId(shared.optString("text"))?.let { videoId ->
                            val sharedYoutubePostId = "shared_" + postId
                            YoutubePostMedia(videoId, playing == sharedYoutubePostId,
                                onPlay = {
                                    playing = sharedYoutubePostId
                                    onYoutubePost(sharedYoutubePostId, videoId)
                                },
                                onStop = {
                                    if (playing == sharedYoutubePostId) playing = ""
                                })
                        }
                    }
                    // إعجاب/تعليق/مشاركة/حفظ: نفس مكوّن شريط تفاعل الرئيسية.
                    if (postActions != null) {
                        HorizontalDivider(color = profileBorder.copy(alpha = .5f),
                            modifier = Modifier.padding(vertical = 7.dp))
                        AttaPostActionBar(
                            post = post,
                            commentCount = commentCount,
                            shareCount = shareCount,
                            onToggleLike = { previous, remoteLiked ->
                                postActions.toggleLike(postId, previous, remoteLiked)
                            },
                            onReact = { reaction -> postActions.react(postId, reaction) },
                            onComments = { showComments = !showComments },
                            onShare = {
                                postActions.share(postId)
                                shareCount++
                            },
                            onSave = { postActions.save(postId) },
                            onShowPeople = { showReactors = true },
                            onError = { e ->
                                actionMessage = ""
                                actionError = loadingFailureMessage(e)
                            }
                        )
                    }
                    if (showReactors && postActions != null) {
                        AttaPostReactorsDialog(
                            postId = postId,
                            onClose = { showReactors = false },
                            loadPeople = { offset -> postActions.fetchReactors(postId, offset) },
                            onProfile = { user ->
                                showReactors = false
                                onOpenFriend(user)
                            }
                        )
                    }
                    if (showComments && postActions != null) {
                        AttaRightAlignedComments(
                            postId = postId,
                            onClose = { showComments = false },
                            fetchComments = { postActions.fetchComments(postId) },
                            sendComment = { message ->
                                postActions.sendComment(postId, message)
                                commentCount++
                            },
                            sendReply = { commentId, message ->
                                postActions.sendReply(postId, commentId, message)
                                commentCount++
                            },
                            onProfile = { user ->
                                showComments = false
                                onOpenFriend(user)
                            },
                            canPinComments = isMyPost,
                            onPinComment = { commentId, pinned ->
                                postActions.pinComment(postId, commentId, pinned)
                            }
                        )
                    }
                }
            }
        }
        if (confirmDeletePostId.isNotBlank() && postActions != null) AlertDialog(
            onDismissRequest = { confirmDeletePostId = "" }, containerColor = profilePanel,
            title = { Text(AttaLocale.tr("حذف المنشور؟"), color = profileText) },
            text = { Text(AttaLocale.tr("الحذف نهائي ولن تتمكن من استعادة المنشور."), color = profileText) },
            confirmButton = {
                TextButton(onClick = {
                    val id = confirmDeletePostId
                    confirmDeletePostId = ""
                    profileScope.launch {
                        try {
                            postActions.deletePost(id)
                            deletedPostIds = deletedPostIds + id
                            actionError = ""
                            actionMessage = "حُذف المنشور"
                        } catch (cancelled: CancellationException) {
                            throw cancelled
                        } catch (e: Exception) {
                            actionMessage = ""
                            actionError = loadingFailureMessage(e)
                        }
                    }
                }) { Text(AttaLocale.tr("حذف نهائي"), color = Color(0xFFE41E3F)) }
            },
            dismissButton = {
                TextButton(onClick = { confirmDeletePostId = "" }) {
                    Text(AttaLocale.tr("إلغاء"), color = profileBlue)
                }
            }
        )
    }
}


/** ترتيب موحد للغلاف والصورة والاسم في الجداول الشخصية وجداول الأصدقاء. */
@Composable
internal fun ProfileTimelineHeader(
    user: JSONObject, friendCount: Int,
    onAvatar: (() -> Unit)? = null, onCover: (() -> Unit)? = null
) {
    val name = user.optString("fullName").ifBlank { user.optString("displayName").ifBlank { "مستخدم" } }
    val avatar = media(user.optString("avatar")); val cover = media(user.optString("cover"))
    Column(Modifier.fillMaxWidth().background(profilePanel)) {
        Box(Modifier.fillMaxWidth().height(190.dp).background(androidx.compose.ui.graphics.Brush.verticalGradient(listOf(Color(0xFF2E8CFF), profileBlue))).clip(RoundedCornerShape(0.dp, 0.dp, 14.dp, 14.dp))) {
            if (cover.isNotBlank()) ExpandableProfileMedia(cover, "صورة الغلاف", Modifier.fillMaxSize(), ContentScale.Crop, profile = true)
            onCover?.let { change ->
                IconButton(onClick = change, modifier = Modifier.align(Alignment.BottomEnd).padding(10.dp).size(36.dp)
                    .background(profileGreyButton, CircleShape)) { SiteIcon("camera", size = 20.dp, tint = profileText) }
            }
        }
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
            Box(Modifier.height(94.dp).fillMaxWidth()) {
                Box(Modifier.align(Alignment.TopCenter).offset(y = (-40).dp).size(132.dp)) {
                    Box(Modifier.fillMaxSize().border(4.dp, profilePanel, CircleShape).padding(4.dp)
                        .clip(CircleShape).background(profileGreyButton), contentAlignment = Alignment.Center) {
                        if (avatar.isNotBlank()) ExpandableProfileMedia(avatar, name, Modifier.fillMaxSize(), ContentScale.Crop, profile = true)
                        else Text(name.take(1), fontSize = 44.sp, color = profileBlue)
                    }
                    onAvatar?.let { change ->
                        IconButton(onClick = change, modifier = Modifier.align(Alignment.BottomEnd).size(34.dp)
                            .border(3.dp, profilePanel, CircleShape).background(profileGreyButton, CircleShape)) {
                            SiteIcon("camera", size = 18.dp, tint = profileText)
                        }
                    }
                }
            }
            Text(name, color = profileText, fontSize = 27.sp, fontWeight = FontWeight.ExtraBold, maxLines = 2,
                overflow = TextOverflow.Ellipsis, textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                modifier = Modifier.fillMaxWidth())
            if (user.optString("username").isNotBlank()) Text("@" + user.optString("username"),
                color = profileMuted, fontSize = 13.sp,
                textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(top = 2.dp))
            Text(AttaLocale.tr("$friendCount صديق"), color = profileMuted, fontSize = 13.sp,
                textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp))
            if (user.optString("bio").isNotBlank()) Text(user.optString("bio"), color = profileText, fontSize = 14.sp,
                textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp))
        }
    }
}
