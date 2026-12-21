package com.alatta.nativeapp

import android.content.Context
import android.content.Intent
import android.webkit.WebResourceRequest
import android.webkit.WebResourceError
import android.widget.FrameLayout
import android.view.KeyEvent
import android.view.WindowManager
import android.view.ViewGroup
import android.view.View
import android.graphics.Color as AndroidColor
import android.app.Activity
import android.app.PictureInPictureParams
import android.content.res.Configuration
import android.net.Uri
import android.Manifest
import android.content.pm.PackageManager
import android.content.pm.ActivityInfo
import android.provider.OpenableColumns
import androidx.core.content.ContextCompat
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.isActive
import java.util.UUID
import java.util.concurrent.TimeUnit
import android.os.Bundle
import android.os.Build
import android.os.PowerManager
import android.util.Rational
import android.util.Base64
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.WebChromeClient
import android.content.ActivityNotFoundException
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.compose.BackHandler
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import kotlinx.coroutines.flow.collect
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.expandVertically
import androidx.compose.animation.shrinkVertically
import kotlin.math.abs
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.draw.shadow
import androidx.compose.animation.core.*
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.MediaItem
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import coil.compose.AsyncImage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

                        @Composable
private fun AttaCommentEntry(entry: JSONObject, nested: Boolean,
    onProfile: (String) -> Unit, onReply: (String, String) -> Unit,
    canPin: Boolean = false, pinBusy: Boolean = false,
    onTogglePin: ((String, Boolean) -> Unit)? = null) {
                            val person = entry.optJSONObject("authorInfo") ?: JSONObject()
                            val name = person.optString("fullName")
                                .ifBlank { person.optString("displayName") }
                                .ifBlank { entry.optString("author") }
                            val author = entry.optString("author")
                                .ifBlank { person.optString("username") }
                            Row(Modifier.fillMaxWidth()
                                .padding(start = if (nested) 28.dp else 0.dp),
                                horizontalArrangement = Arrangement.Start,
                                verticalAlignment = Alignment.Top) {
                                Box(Modifier.size(if (nested) AttaSizes.avatarReply else AttaSizes.avatarComment)
                                    .border(1.dp, Gold, CircleShape).clip(CircleShape)
                                    .clickable(enabled = !person.optBoolean("anonymous")) { if (author.isNotBlank()) onProfile(author) },
                                    contentAlignment = Alignment.Center) {
                                    val avatar = person.optString("avatar")
                                    if (avatar.isNotBlank()) ProfileMediaImage(avatar, name, Modifier.fillMaxSize(), profile = true)
                                    else SiteIcon("user", size = AttaSizes.iconHeader)
                                }
                                Spacer(Modifier.width(8.dp))
                                Column(Modifier.weight(1f), horizontalAlignment = Alignment.End) {
                                    Column(Modifier.fillMaxWidth()
                                        .background(Black, RoundedCornerShape(14.dp))
                                        .border(.6.dp, Border.copy(alpha = .65f), RoundedCornerShape(14.dp))
                                        .padding(horizontal = 11.dp, vertical = 9.dp),
                                        horizontalAlignment = Alignment.End) {
                                        Text(name, color = GoldLight, fontSize = 14.sp,
                                            fontWeight = FontWeight.SemiBold, textAlign = TextAlign.End,
                                            modifier = Modifier.fillMaxWidth().clickable(enabled = !person.optBoolean("anonymous")) {
                                                if (author.isNotBlank()) onProfile(author)
                                            })
                                        if (commentIsPinned(entry)) AttaPinnedBadge()
                                        // منشن @username قابل للنقر لبروفايله.
                                        AttaMentionText(entry.optString("text"), color = White,
                                            textAlign = TextAlign.End, fontSize = 14.sp,
                                            modifier = Modifier.fillMaxWidth().padding(top = 3.dp),
                                            onProfile = onProfile)
                                    }
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        TextButton(onClick = {
                                            if (!nested) onReply(entry.optString("id"), name)
                                        }, enabled = !nested && entry.optString("id").isNotBlank(),
                                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 0.dp)) {
                                            Text(if (nested) "رد" else "رد على التعليق",
                                                color = Muted, fontSize = 12.sp)
                                        }
                                        // تثبيت التعليق لصاحب المنشور فقط؛ المثبّت أولًا من الخادم.
                                        if (canPin && !nested && onTogglePin != null) {
                                            val pinnedNow = commentIsPinned(entry)
                                            TextButton(onClick = {
                                                onTogglePin(entry.optString("id"), !pinnedNow)
                                            }, enabled = !pinBusy && entry.optString("id").isNotBlank(),
                                                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 0.dp)) {
                                                Text(if (pinnedNow) "إلغاء تثبيت التعليق" else "تثبيت التعليق",
                                                    color = Gold, fontSize = 12.sp,
                                                    fontWeight = FontWeight.SemiBold)
                                            }
                                        }
                                    }
                                }
                            }
                        }

/**
 * قائمة للقراءة فقط بالمستخدمين الذين تفاعلوا مع منشور، مثل لوحة التفاعلات الحالية في الموقع.
 * يستبعد Worker الحسابات المحظورة أو المخفية أو غير الظاهرة.
 * لا تُحدّث القائمة التفاعل مطلقًا؛ بل تجلب الصفحات وتفتح الملفات الشخصية فقط.
 */
@Composable
internal fun AttaPostReactorsDialog(
    postId: String,
    onClose: () -> Unit,
    loadPeople: suspend (Int) -> JSONObject,
    onProfile: (String) -> Unit
) {
    val scope = rememberCoroutineScope()
    var people by remember(postId) { mutableStateOf(emptyList<JSONObject>()) }
    var nextOffset by remember(postId) { mutableStateOf<Int?>(0) }
    var loading by remember(postId) { mutableStateOf(false) }
    var failure by remember(postId) { mutableStateOf("") }
    suspend fun loadNext() {
        val offset = nextOffset ?: return
        if (loading) return
        loading = true
        failure = ""
        try {
            val response = loadPeople(offset)
            val fresh = response.arr("people")
            people = (people + fresh).distinctBy { it.optString("username") }
            nextOffset = if (response.isNull("nextOffset")) null
                         else response.optInt("nextOffset").takeIf { it > offset }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            failure = error.message ?: "تعذر تحميل أسماء المتفاعلين"
        } finally {
            loading = false
        }
    }
    LaunchedEffect(postId) { loadNext() }
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
            Column(Modifier.fillMaxWidth().fillMaxHeight(.72f)
                .padding(horizontal = 10.dp)
                .background(Panel, RoundedCornerShape(20.dp))
                .border(1.dp, Border, RoundedCornerShape(20.dp))
                .padding(12.dp)) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text(AttaLocale.tr("المعجبون والمتفاعلون"), color = GoldLight,
                        fontSize = 19.sp, fontWeight = FontWeight.Bold,
                        modifier = Modifier.weight(1f))
                    TextButton(onClick = onClose) { SiteIcon("x", size = AttaSizes.iconHeader) }
                }
                HorizontalDivider(color = Border)
                LazyColumn(Modifier.weight(1f).fillMaxWidth(),
                    verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    items(people, key = { it.optString("username") }) { person ->
                        val username = person.optString("username")
                        val label = person.optString("fullName")
                            .ifBlank { person.optString("displayName") }
                            .ifBlank { username }
                        val emoji = when (person.optString("reaction")) {
                            "love" -> "❤️"
                            "haha" -> "😂"
                            "wow" -> "😮"
                            "sad" -> "😢"
                            "angry" -> "😡"
                            "dislike" -> "👎"
                            else -> "👍"
                        }
                        Row(Modifier.fillMaxWidth().heightIn(min = 58.dp)
                            .clickable(enabled = username.isNotBlank() && !person.optBoolean("anonymous")) {
                                if (username.isNotBlank()) onProfile(username)
                            }.padding(6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Box(Modifier.size(AttaSizes.avatarPost).clip(CircleShape)
                                .border(.7.dp, Gold, CircleShape),
                                contentAlignment = Alignment.Center) {
                                if (person.optString("avatar").isNotBlank())
                                    ProfileMediaImage(person.optString("avatar"), label, Modifier.fillMaxSize(), profile = true)
                                else SiteIcon("user", size = AttaSizes.iconHeader)
                            }
                            Text(label, Modifier.weight(1f), color = White,
                                fontSize = 15.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            Text(emoji, fontSize = 22.sp)
                        }
                    }
                }
                if (people.isEmpty() && !loading && failure.isBlank())
                    Text(AttaLocale.tr("لا توجد تفاعلات ظاهرة حاليًا"), color = Muted,
                        modifier = Modifier.padding(12.dp))
                if (failure.isNotBlank())
                    Text(failure, color = Color(0xFFE41E3F),
                        modifier = Modifier.padding(horizontal = 10.dp))
                if (loading) LinearProgressIndicator(Modifier.fillMaxWidth(), color = Gold)
                if (nextOffset != null && !loading)
                    TextButton(onClick = { scope.launch { loadNext() } },
                        modifier = Modifier.align(Alignment.CenterHorizontally)) {
                        Text(if (failure.isBlank()) "عرض المزيد" else "إعادة المحاولة", color = GoldLight)
                    }
            }
        }
    }
}

/**
 * مربع تعليقات واحد باتجاه RTL فعلي للموجز الأصلي.
 * تظهر الأسماء العربية والإنجليزية على اليمين، مع الحفاظ على الترتيب الطبيعي للحروف الإنجليزية.
 * تستخدم الردود واجهة الخادم الحالية /api/comment-reply.
 */
@Composable
internal fun AttaRightAlignedComments(
    postId: String,
    onClose: () -> Unit,
    fetchComments: suspend () -> JSONObject,
    sendComment: suspend (String) -> Unit,
    sendReply: suspend (String, String) -> Unit,
    onProfile: (String) -> Unit,
    canPinComments: Boolean = false,
    onPinComment: suspend (String, Boolean) -> Unit = { _, _ -> }
) {
    val scope = rememberCoroutineScope()
    var comments by remember(postId) { mutableStateOf(emptyList<JSONObject>()) }
    var content by remember(postId) { mutableStateOf("") }
    var replyTo by remember(postId) { mutableStateOf("") }
    var replyName by remember(postId) { mutableStateOf("") }
    var loading by remember(postId) { mutableStateOf(true) }
    var sending by remember(postId) { mutableStateOf(false) }
    var pinningCommentId by remember(postId) { mutableStateOf("") }
    var failure by remember(postId) { mutableStateOf("") }
    val commentFocusRequester = remember(postId) { FocusRequester() }
    suspend fun refresh() {
        val result = fetchComments()
        // الخادم يضع المثبّت أولًا؛ الترتيب المحلي تأكيد فوري بعد التبديل.
        comments = sortCommentsPinnedFirst(result.arr("comments"))
    }
    LaunchedEffect(postId) {
        try { refresh() }
        catch (cancelled: CancellationException) { throw cancelled }
        catch (e: Exception) { failure = e.message ?: "تعذر تحميل التعليقات" }
        finally { loading = false }
    }
    Dialog(onDismissRequest = onClose, properties = DialogProperties(
        usePlatformDefaultWidth = false, decorFitsSystemWindows = true)) {
        val dialogView = LocalView.current
        val dialogWindow = (dialogView.parent as? DialogWindowProvider)?.window
        val keyboard = LocalSoftwareKeyboardController.current
        val density = androidx.compose.ui.platform.LocalDensity.current
        var keyboardCoveredPx by remember { mutableIntStateOf(0) }
        // تُبقي بعض شركات Android مربعات الحوار بملء الشاشة بالحجم نفسه عند فتح لوحة المفاتيح.
        // قِس المساحة الفعلية المرئية للنافذة وارفع مربع التعليق فقط بمقدار الجزء المحجوب.
        DisposableEffect(dialogWindow) {
            dialogWindow?.let {
                WindowCompat.setDecorFitsSystemWindows(it, true)
                it.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
                it.setLayout(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT)
            }
            onDispose { }
        }
        DisposableEffect(dialogView) {
            val tree = dialogView.viewTreeObserver
            val listener = android.view.ViewTreeObserver.OnGlobalLayoutListener {
                val visible = android.graphics.Rect()
                val screenPoint = IntArray(2)
                dialogView.getWindowVisibleDisplayFrame(visible)
                dialogView.getLocationOnScreen(screenPoint)
                val viewBottomOnScreen = screenPoint[1] + dialogView.height
                val overlap = (viewBottomOnScreen - visible.bottom).coerceAtLeast(0)
                val minKeyboard = (110 * dialogView.resources.displayMetrics.density).toInt()
                val next = if (overlap >= minKeyboard) overlap else 0
                if (keyboardCoveredPx != next) keyboardCoveredPx = next
            }
            tree.addOnGlobalLayoutListener(listener)
            dialogView.post { listener.onGlobalLayout() }
            onDispose { if (tree.isAlive) tree.removeOnGlobalLayoutListener(listener) }
        }
        LaunchedEffect(postId) {
            delay(230)
            commentFocusRequester.requestFocus()
            keyboard?.show()
        }
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
            val keyboardLift = with(density) { keyboardCoveredPx.toDp() }
            Column(Modifier.fillMaxSize().background(Panel)
                .padding(bottom = keyboardLift).safeDrawingPadding()) {
                Row(Modifier.fillMaxWidth().height(56.dp)
                    .border(.5.dp, Border).padding(horizontal = 12.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    Text(AttaLocale.tr("التعليقات"), color = White, fontSize = 20.sp,
                        fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f),
                        textAlign = TextAlign.Center)
                    Text("${comments.size}", color = GoldLight, fontSize = 14.sp)
                    TextButton(onClick = onClose) { SiteIcon("x", size = AttaSizes.iconHeader) }
                }
                if (loading) LinearProgressIndicator(Modifier.fillMaxWidth(), color = Gold)
                if (failure.isNotBlank()) Text(failure, color = Color(0xFFE41E3F),
                    modifier = Modifier.padding(12.dp))
                LazyColumn(Modifier.weight(1f).fillMaxWidth().padding(horizontal = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    items(comments, key = { it.optString("id").ifBlank { it.hashCode().toString() } }) { comment ->
                        AttaCommentEntry(comment, false, onProfile, { id, name ->
                            replyTo = id; replyName = name
                            commentFocusRequester.requestFocus()
                            keyboard?.show()
                        }, canPin = canPinComments,
                            pinBusy = pinningCommentId.isNotBlank(),
                            onTogglePin = { commentId, pinned ->
                                if (pinningCommentId.isBlank()) scope.launch {
                                    pinningCommentId = commentId; failure = ""
                                    try {
                                        onPinComment(commentId, pinned)
                                        refresh()
                                    } catch (cancelled: CancellationException) {
                                        throw cancelled
                                    } catch (e: Exception) {
                                        failure = arabicApiError(e,
                                            "تعذر تغيير تثبيت التعليق؛ تحقق من الاتصال وحاول مجددًا.")
                                    } finally { pinningCommentId = "" }
                                }
                            })
                        comment.arr("replies").forEach { reply ->
                            AttaCommentEntry(reply, true, onProfile, { _, _ -> })
                        }
                    }
                }
                if (replyTo.isNotBlank()) Row(Modifier.fillMaxWidth()
                    .padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(AttaLocale.tr("رد على ${replyName}"), color = GoldLight, fontSize = 12.sp,
                        modifier = Modifier.weight(1f), maxLines = 2,
                        overflow = TextOverflow.Ellipsis)
                    TextButton(onClick = { replyTo = ""; replyName = "" }) {
                        Text(AttaLocale.tr("إلغاء"), color = Muted)
                    }
                }
                // يبقى مربع الكتابة فوق لوحة المفاتيح مباشرةً؛ فحاوية الحوار عالجت الهوامش
                // بالفعل ولا حاجة لإضافة مساحة سفلية أخرى.
                Row(Modifier.fillMaxWidth().background(Panel)
                    .padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    OutlinedTextField(value = content, onValueChange = { content = it },
                        placeholder = { Text(AttaLocale.tr("اكتب تعليقًا..."), color = Muted, fontSize = AttaSizes.inputPlaceholderFontSize) },
                        textStyle = androidx.compose.ui.text.TextStyle(fontSize = AttaSizes.inputFontSize),
                        modifier = Modifier.weight(1f).heightIn(min = AttaSizes.capsuleInputMinHeight).focusRequester(commentFocusRequester), maxLines = 4,
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedTextColor = White, unfocusedTextColor = White,
                            cursorColor = Gold, focusedBorderColor = Gold,
                            unfocusedBorderColor = Border),
                        shape = RoundedCornerShape(AttaSizes.capsuleRadius))
                    Spacer(Modifier.width(8.dp))
                    TextButton(onClick = {
                        val message = content.trim()
                        if (message.isNotBlank() && !sending) scope.launch {
                            sending = true; failure = ""
                            try {
                                if (replyTo.isNotBlank()) sendReply(replyTo, message)
                                else sendComment(message)
                                content = ""; replyTo = ""; replyName = ""
                                refresh()
                            } catch (cancelled: CancellationException) { throw cancelled }
                            catch (e: Exception) { failure = e.message ?: "تعذر إرسال التعليق" }
                            finally { sending = false }
                        }
                    }, enabled = content.isNotBlank() && !sending,
                        modifier = Modifier.sizeIn(minWidth = AttaSizes.chatComposerButton, minHeight = AttaSizes.chatComposerButton)) {
                        SiteIcon("send", size = AttaSizes.iconChatComposer, tint = Gold)
                    }
                }
            }
        }
    }
}

internal const val ATTA_API_BASE = "https://tawasol-alatta.omaratta077-4fd.workers.dev"
private const val BASE = ATTA_API_BASE
// ثيم فاتح مطابق لموقع AL-ATTA، والهوية الذهبية/السوداء في الشعار والأزرار الأساسية.
// الأسماء القديمة باقية لتقليل حجم التغيير، لكن دلالاتها جديدة:
// Gold = الأزرق الأساسي، Black = خلفية الصفحة الرمادية الفاتحة،
// Panel = سطح البطاقات الأبيض، White = النص الأساسي الداكن (كان نصًا على داكن)،
// Border = حدود رمادية، Muted = نص ثانوي.
// GoldLight: أغلب استخداماته عناوين وأسماء ونصوص منشورات، فأصبح #050505
// (نصًا أساسيًا) لا أزرق حتى لا تتحول كل العناوين والنصوص إلى زرقاء.
// الأسطح الداكنة المقصودة (فيديو/ريلز) تستخدم Color.Black صراحة في موضعها،
// والنص فوق الأزرق الأساسي يستخدم Color.White صراحة.
// طبقة ألوان مركزية في Features3.kt: هذه الأسماء التاريخية getters
// تقرأ حالة الوضع الليلي/النهاري، فتتبعها الأسطح الرئيسية كلها
// (خلفية/بطاقات/نصوص/هيدر/تبويبات) عند التبديل من القائمة/الإعدادات.
private val Gold: Color get() = attaBlue
private val GoldLight: Color get() = attaTextColor
private val Black: Color get() = attaBackground
private val Panel: Color get() = attaPanelColor
private val Border: Color get() = attaBorderColor
private val White: Color get() = attaTextColor
private val Muted: Color get() = attaMutedColor

private fun googleTokenDetails(idToken: String): JSONObject {
    // معاينة فقط؛ يتحقق الخادم من توقيع Google والجمهور وموعد انتهاء الصلاحية.
    return try {
        val payload = idToken.split('.').getOrNull(1) ?: return JSONObject()
        JSONObject(String(Base64.decode(payload, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP), Charsets.UTF_8))
    } catch (_: Exception) { JSONObject() }
}
private fun enc(s: String) = URLEncoder.encode(s, "UTF-8")
internal fun media(s: String): String {
    val value = s.trim()
    return when {
        value.startsWith("/media/") -> BASE + value
        value.startsWith("https://") -> value
        value.startsWith("data:image/", ignoreCase = true) -> value
        value.startsWith("data:video/", ignoreCase = true) -> value
        else -> ""
    }
}
private fun JSONObject.arr(name: String): List<JSONObject> {
    val a = optJSONArray(name) ?: return emptyList()
    return (0 until a.length()).mapNotNull { a.optJSONObject(it) }
}
private fun JSONObject.name(): String = optString("fullName").ifBlank { optString("displayName").ifBlank { "مستخدم" } }
private fun JSONObject.authorInfoOrSelf(): JSONObject =
    optJSONObject("authorInfo") ?: JSONObject().put("username", optString("author"))
        .put("displayName", optString("author"))
internal class AttaApiException(val statusCode: Int, message: String) : IllegalStateException(message)

internal fun attaApi(path: String, payload: JSONObject? = null, authToken: String? = null): JSONObject {
    // Phase 1: move the session token out of the URL query into the
    // Authorization header. Callers still pass it in the query/body for now;
    // the server accepts header, query and body during the transition.
    val queryToken = Regex("[?&]token=([^&]*)").find(path)?.groupValues?.get(1)
        ?.let { java.net.URLDecoder.decode(it, "UTF-8") }.orEmpty()
    val cleanPath = path.replace(Regex("([?&])token=[^&]*&?")) {
        if (it.groupValues[1] == "?" && !path.contains("&")) "" else it.groupValues[1]
    }.trimEnd('?', '&')
    val bearer = authToken.orEmpty().ifBlank { payload?.optString("token").orEmpty() }.ifBlank { queryToken }
    val response = AttaHttp.json(BASE + cleanPath, payload, authToken = bearer)
    val status = response.code
    val obj = response.data
    if (status !in 200..299 || obj.optBoolean("ok", true) == false) {
        val serverMessage = obj.optString("error").ifBlank { "HTTP $status" }
        val googleSignup = path.startsWith("/api/google-login") &&
            payload?.optString("signupFlow") == "android-signup"
        // استخدم Worker القديم في Cloudflare هذه الرسالة العامة حصريًا عند
        // تعارض await this.user(username) (HTTP 409). تعرّف عليها
        // في طلب إنشاء حساب Google فقط؛ ولا تخفِ الأخطاء الأخرى.
        val duplicateUsername = status == 409 && googleSignup && (
            obj.optString("code") == "USERNAME_TAKEN" ||
            serverMessage.trim() == "تعذر إنشاء الحساب. تواصل مع الإدارة."
        )
        throw AttaApiException(status, if (duplicateUsername)
            "اسم المستخدم موجود بالفعل، اختر اسمًا آخر." else serverMessage)
    }
    return obj
}
private fun api(path: String, payload: JSONObject? = null) = attaApi(path, payload)
private fun upload(token: String, mime: String, filename: String, bytes: ByteArray): String {
    val kind = when {
        mime.startsWith("video/") -> "video"
        mime == "application/pdf" -> "file"
        else -> "image"
    }
    val path = "/api/media-upload?kind=$kind&name=${enc(filename)}"
    val conn = (URL(BASE + path).openConnection() as HttpURLConnection).apply {
        requestMethod = "POST"; doOutput = true
        connectTimeout = 20000; readTimeout = 120000
        setRequestProperty("Content-Type", mime)
        setRequestProperty("Authorization", "Bearer $token")
        setRequestProperty("X-App-Version", appVersionHeader())
        setFixedLengthStreamingMode(bytes.size)
    }
    return try {
        require(bytes.size <= 50 * 1024 * 1024) { "الحد الأقصى 50 ميجابايت" }
        conn.outputStream.use { it.write(bytes) }
        val code = conn.responseCode
        val obj = JSONObject((if (code in 200..299) conn.inputStream else conn.errorStream)?.bufferedReader()?.use { it.readText() } ?: "{}")
        if (code !in 200..299) throw IllegalStateException(obj.optString("error", "فشل رفع الملف"))
        obj.getString("url")
    } finally { conn.disconnect() }
}


// تُرسل الملفات التي تصل إلى حد Cloudflare R2 البالغ 50 MiB في أجزاء حجمها 64 KiB.
// لا تستخدم readBytes() للفيديوهات؛ فقد تنفد ذاكرة الهاتف.
private fun uploadChatMedia(context: android.content.Context, token: String, uri: Uri, mime: String, type: String): String {
    val kind = when {
        type == "video" && mime.startsWith("video/") -> "video"
        type == "image" && mime.startsWith("image/") -> "image"
        type == "audio" && mime.startsWith("audio/") -> "audio"
        type == "file" && mime == "application/pdf" -> "file"
        else -> throw IllegalArgumentException("نوع الملف غير مدعوم")
    }
    val maxBytes = 50L * 1024L * 1024L
    var displayName = when (kind) {
        "video" -> "chat-video.mp4"
        "image" -> "chat-image.jpg"
        "audio" -> "chat-audio.m4a"
        else -> "chat-document.pdf"
    }
    var declaredSize = -1L
    if (uri.scheme == "file") {
        val file = java.io.File(requireNotNull(uri.path))
        displayName = file.name
        declaredSize = file.length()
    } else {
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE),
            null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                val nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                val sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE)
                if (nameIndex >= 0) displayName = cursor.getString(nameIndex) ?: displayName
                if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) declaredSize = cursor.getLong(sizeIndex)
            }
        }
    }
    require(declaredSize <= maxBytes) { "الحد الأقصى للفيديو أو الصورة 50 ميجابايت" }
    val path = "/api/media-upload?kind=$kind&name=${enc(displayName)}"
    val conn = (URL(BASE + path).openConnection() as HttpURLConnection).apply {
        requestMethod = "POST"; doOutput = true
        connectTimeout = 20000; readTimeout = 150000
        setRequestProperty("Content-Type", mime)
        setRequestProperty("Authorization", "Bearer $token")
        setRequestProperty("X-App-Version", appVersionHeader())
        if (declaredSize > 0L) setFixedLengthStreamingMode(declaredSize)
        else setChunkedStreamingMode(64 * 1024)
    }
    return try {
        context.contentResolver.openInputStream(uri)?.use { input ->
            conn.outputStream.use { output ->
                copyMediaBounded(input, output, maxBytes)
            }
        } ?: error("تعذر قراءة الفيديو من جهازك")
        val code = conn.responseCode
        val result = JSONObject((if (code in 200..299) conn.inputStream else conn.errorStream)
            ?.bufferedReader()?.use { it.readText() } ?: "{}")
        if (code !in 200..299 || !result.optBoolean("ok", true)) {
            throw IllegalStateException(result.optString("error", "تعذر رفع المرفق"))
        }
        result.getString("url")
    } finally { conn.disconnect() }
}

class MainActivity : ComponentActivity(), WatchRoomPipStateHost {
    // تعمل نقرات الإشعارات عند بدء التطبيق باردًا وعند وجود Activity واحدة من نوع singleTask.
    internal var incomingPush by mutableStateOf<PushCall?>(null)
        private set
    internal var requestedNotificationEvent by mutableStateOf<String?>(null)
    internal var requestedNotificationTab by mutableStateOf<String?>(null)
        private set
    internal var youtubePipMode by mutableStateOf(false)
        private set
    private var youtubePlaybackActive = false

    override fun syncWatchRoomPipState() { youtubePipMode = isInPictureInPictureMode }

    override fun onResume() {
        super.onResume()
        syncWatchRoomPipState()
    }

    internal fun setYoutubePlaybackActive(active: Boolean, watchReady: Boolean) {
        youtubePlaybackActive = active
        updatePip(active || watchReady)
    }

    private fun updatePip(active: Boolean) {
        // جلسة فيديو خلفية (ريلز مرفوع/يوتيوب) تملك PiP بأبعادها
        // وأزرارها؛ وإلا سلوك يوتيوب/غرفة المشاهدة كما كان.
        if (BackgroundVideo.current() != null) {
            BackgroundVideo.refreshPipParams(this)
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && packageManager.hasSystemFeature(android.content.pm.PackageManager.FEATURE_PICTURE_IN_PICTURE)) {
            val params = PictureInPictureParams.Builder()
                .setAspectRatio(Rational(16, 9))
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                params.setAutoEnterEnabled(active)
            }
            runCatching { setPictureInPictureParams(params.build()) }
        }
    }

    @Suppress("DEPRECATION")
    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (WatchRoomController.active) { WatchRoomPip.enterNow(this); return }
        // أي فيديو يُشغَّل (مرفوع/ريلز/يوتيوب) يدخل PiP عند الخروج
        // من التطبيق بدل أن يتوقف؛ الصوت يستمر حتى لو تعذّر PiP.
        if (BackgroundVideo.enterPip(this)) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && youtubePlaybackActive && !isInPictureInPictureMode) {
            runCatching { enterPictureInPictureMode(
                PictureInPictureParams.Builder().setAspectRatio(Rational(16, 9)).build()
            ) }
        }
    }

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        youtubePipMode = isInPictureInPictureMode
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean =
        AdhanPlaybackService.stopOnVolumeKey(this, event) || super.dispatchKeyEvent(event)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // لا تستعد إلا عند تشغيل Activity، وبعد التحقق من مستقبل منبّه بدء التشغيل البارد.
        AdhanScheduler.restore(this)
        consumePushIntent(intent)
        // ثيم فاتح: أيقونات داكنة على شريطَي الحالة والتنقل.
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = true
            isAppearanceLightNavigationBars = true
        }
        setContent { NativeApp() }
    }

    private var prayerLocationJob: kotlinx.coroutines.Job? = null

    override fun onStart() {
        super.onStart()
        if (incomingPush == null) incomingPush = AttaPush.pendingIncoming(this)
        prayerLocationJob = lifecycleScope.launch { PrayerLocation.refreshIfEnabled(this@MainActivity) }
    }

    override fun onStop() {
        prayerLocationJob?.cancel(); prayerLocationJob = null
        super.onStop()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        consumePushIntent(intent)
    }

    private fun consumePushIntent(intent: Intent?) {
        if (intent?.action == WatchRoomService.ACTION_OPEN) {
            requestedNotificationTab = "الرياضة"; intent.action = Intent.ACTION_MAIN; return
        }
        if (intent?.action == AdhanScheduler.ACTION_OPEN) {
            requestedNotificationTab = "الأذكار"
            intent.action = Intent.ACTION_MAIN
            return
        }
        if (intent?.action == AttaPush.ACTION_OPEN_NOTIFICATION) {
            requestedNotificationEvent = intent.getStringExtra("atta_notification_event")
            val destination = intent.getStringExtra("atta_notification_tab")
            if (destination in setOf("الرسائل", "الأصدقاء", "الإشعارات"))
                requestedNotificationTab = destination
            intent.removeExtra("atta_notification_tab")
            return
        }
        if (intent == null) return
        // إشعار FCM مع بيانات: عندما تكون شاشة الهاتف مقفلة يعرض Android
        // إشعار المكالمة الواردة بنفسه. وعند الضغط، يبدأ Activity مع
        // بيانات FCM، لا مع ACTION_OPEN_CALL. عالج نقطتي الدخول.
        val event = if (intent.action == AttaPush.ACTION_OPEN_CALL) {
            PushCall.fromIntent(intent)
        } else if (intent.getStringExtra("type") == "call-request") {
            val id = intent.getStringExtra("callId").orEmpty()
            val from = (intent.getStringExtra("sender") ?: intent.getStringExtra("from"))
                .orEmpty().trim().lowercase()
            val to = intent.getStringExtra("to").orEmpty().trim().lowercase()
            val created = intent.getStringExtra("createdAt")?.toLongOrNull() ?: 0L
            if (id.length in 8..128 && from.isNotBlank() && to.isNotBlank())
                PushCall(from, to, id,
                    if (intent.getStringExtra("callType") == "video") "video" else "audio",
                    created, AttaPush.ACTION_VIEW, intent.getStringExtra("fromName").orEmpty())
            else null
        } else null
        // Phase 1: an Intent is only a wake-up hint. MainActivity is exported,
        // so any app can forge these extras; do not store, ring or accept the
        // call here. The LaunchedEffect below confirms it with the server
        // first. A stored pending call that was already server-verified when
        // the push arrived keeps that flag (but not the Intent's action data).
        val stored = AttaPush.pendingIncoming(this)
        val pending = when {
            event == null -> stored
            stored != null && stored.callId == event.callId ->
                event.copy(verified = stored.verified,
                    displayName = event.displayName.ifBlank { stored.displayName })
            else -> event
        } ?: return
        incomingPush = pending
        // امسح الإضافات أحادية الاستخدام حتى لا يؤدي إعادة إنشاء الشاشة إلى تكرار المكالمة الواردة.
        intent.removeExtra("atta_call_id")
        intent.removeExtra("callId")
        intent.removeExtra("type")
    }

    fun clearIncomingPush() { incomingPush = null }
    /** تسليم مكالمة واردة والتطبيق مفتوح لحوار المكالمة الداخلي (setter خاص). */
    internal fun offerIncomingPush(call: PushCall) { if (incomingPush == null) incomingPush = call }
    fun clearNotificationEvent() { requestedNotificationEvent = null }
    fun clearNotificationNavigation() { requestedNotificationTab = null }
}

@Composable
private fun SignupLegalConsent(
    privacyAccepted: Boolean, onPrivacyAccepted: (Boolean) -> Unit,
    termsAccepted: Boolean, onTermsAccepted: (Boolean) -> Unit,
    openDocument: (String) -> Unit
) {
    Column(Modifier.fillMaxWidth()
        .border(1.dp, Gold.copy(alpha = .65f), RoundedCornerShape(13.dp))
        .background(Panel, RoundedCornerShape(13.dp))
        .padding(9.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(AttaLocale.tr("اقرأ السياسات قبل إنشاء الحساب"), color = GoldLight,
            fontSize = 14.sp, fontWeight = FontWeight.Bold)
        Row(verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = { openDocument("privacy.html") }, modifier = Modifier.weight(1f)) {
                Text(AttaLocale.tr("قراءة سياسة الخصوصية"), color = GoldLight, fontSize = 12.sp)
            }
            Checkbox(checked = privacyAccepted, onCheckedChange = onPrivacyAccepted)
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = { openDocument("terms.html") }, modifier = Modifier.weight(1f)) {
                Text(AttaLocale.tr("قراءة شروط الاستخدام"), color = GoldLight, fontSize = 12.sp)
            }
            Checkbox(checked = termsAccepted, onCheckedChange = onTermsAccepted)
        }
        Text(AttaLocale.tr("حدد المربعين بعد القراءة للموافقة والمتابعة."), color = Muted, fontSize = 11.sp)
    }
}

@Composable private fun AttaSignupPrivacyChoice(
    gender: String, onGender: (String) -> Unit,
    hideChoice: Boolean?, onHideChoice: (Boolean?) -> Unit
) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(AttaLocale.tr("النوع (إجباري)"), color = GoldLight, fontSize = 13.sp)
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            FilterChip(selected = gender == "male", onClick = { onGender("male"); onHideChoice(false) }, label = { Text(AttaLocale.tr("ذكر")) })
            FilterChip(selected = gender == "female", onClick = { onGender("female"); onHideChoice(null) }, label = { Text(AttaLocale.tr("أنثى")) })
        }
        if (gender == "female") {
            Text(AttaLocale.tr("هل تريدين إخفاء الحساب من البحث وقوائم الأصدقاء؟"), color = GoldLight, fontSize = 13.sp)
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                FilterChip(selected = hideChoice == true, onClick = { onHideChoice(true) }, label = { Text(AttaLocale.tr("نعم، إخفاء")) })
                FilterChip(selected = hideChoice == false, onClick = { onHideChoice(false) }, label = { Text(AttaLocale.tr("لا، إظهار")) })
            }
        }
    }
}

@Composable private fun GoldButton(text: String, enabled: Boolean = true, onClick: () -> Unit) {
    Button(onClick = onClick, enabled = enabled, colors = ButtonDefaults.buttonColors(containerColor = Gold, contentColor = Color.White), shape = RoundedCornerShape(AttaSizes.buttonRadius), modifier = Modifier.shadow(2.dp, RoundedCornerShape(AttaSizes.buttonRadius)).heightIn(min = AttaSizes.inlineActionHeight).clip(RoundedCornerShape(AttaSizes.buttonRadius)).attaGoldShine(enabled)) {
        Text(AttaLocale.tr(text), fontWeight = FontWeight.Bold, fontSize = 13.sp, maxLines = 1)
    }
}
/** زر نشر أزرق أساسي بنص أبيض، ويصبح رماديًا عند عدم جهوزية المحتوى. */
@Composable private fun GoldPublishButton(enabled: Boolean, label: String = "نشر", onClick: () -> Unit) {
    Button(onClick = onClick, enabled = enabled,
        colors = ButtonDefaults.buttonColors(
            containerColor = Gold, contentColor = Color.White,
            disabledContainerColor = Color(0xFFE4E6EB), disabledContentColor = Muted),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 5.dp),
        shape = RoundedCornerShape(13.dp),
        modifier = Modifier
            .heightIn(min = AttaSizes.chipHeight).clip(RoundedCornerShape(13.dp)).attaGoldShine(enabled)) {
        Text(AttaLocale.tr(label), fontWeight = FontWeight.Bold, fontSize = 14.sp, maxLines = 1)
    }
}

/** تطبيع بحث القائمة المحلي: تجاهل التشكيل واختلافات الهمزة والتاء المربوطة. */
internal fun attaNormalizeMenuSearch(value: String): String = value.lowercase()
    .replace(Regex("[\\u0610-\\u061A\\u064B-\\u065F\\u0670\\u06D6-\\u06ED]"), "")
    .replace('أ', 'ا').replace('إ', 'ا').replace('آ', 'ا')
    .replace('ى', 'ي').replace('ة', 'ه').replace("ـ", "")
    .trim()

internal fun attaMenuMatches(query: String, label: String, keywords: String = ""): Boolean {
    val normalizedQuery = attaNormalizeMenuSearch(query)
    return normalizedQuery.isEmpty() ||
        attaNormalizeMenuSearch("$label $keywords").contains(normalizedQuery)
}

private data class AttaMenuCardSpec(
    val icon: String, val label: String, val color: Color, val keywords: String = ""
)

/** بطاقة قائمة بيضاء بأسلوب فيسبوك: أيقونة ملونة أعلى البطاقة وعنوان أسفلها. */
@Composable private fun AttaFbMenuCard(
    spec: AttaMenuCardSpec, modifier: Modifier = Modifier,
    danger: Boolean = false, onClick: () -> Unit
) {
    Column(
        modifier.height(AttaSizes.menuCardHeight)
            .shadow(1.dp, RoundedCornerShape(8.dp))
            .background(Panel, RoundedCornerShape(8.dp))
            .clickable(onClick = onClick)
            .padding(14.dp),
        verticalArrangement = Arrangement.SpaceBetween
    ) {
        SiteIcon(spec.icon, size = AttaSizes.iconMenuCard, tint = spec.color)
        Text(
            AttaLocale.tr(spec.label),
            color = if (danger) Color(0xFFE41E3F) else White,
            fontSize = AttaSizes.menuCardFont, fontWeight = FontWeight.SemiBold,
            maxLines = 2, overflow = TextOverflow.Ellipsis
        )
    }
}

/** بطاقة بروفايل القائمة: صورة المستخدم واسمه و«عرض ملفك الشخصي». */
@Composable private fun AttaFbMenuProfileCard(name: String, avatar: String, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth()
            .shadow(1.dp, RoundedCornerShape(8.dp))
            .background(Panel, RoundedCornerShape(8.dp))
            .clickable(onClick = onClick)
            .padding(12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        if (profileMedia(avatar).isNotBlank()) {
            ProfileMediaImage(
                value = avatar, description = name, profile = true,
                modifier = Modifier.size(AttaSizes.avatarMenuProfile).clip(CircleShape),
                contentScale = ContentScale.Crop
            )
        } else {
            Box(
                Modifier.size(AttaSizes.avatarMenuProfile).background(Gold, CircleShape),
                contentAlignment = Alignment.Center
            ) {
                Text(name.take(1), color = Color.White, fontSize = 22.sp,
                    fontWeight = FontWeight.Bold)
            }
        }
        Column(Modifier.weight(1f)) {
            Text(name, color = White, fontSize = 17.sp, fontWeight = FontWeight.Bold,
                maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(AttaLocale.tr("عرض ملفك الشخصي"), color = Muted, fontSize = 13.sp)
        }
        SiteIcon("chevron-left", size = AttaSizes.iconMenuEntry, tint = Muted)
    }
}

/** بطاقة دعوة الأصدقاء أعلى شبكة القائمة. */
@Composable private fun AttaFbMenuInviteCard(onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth()
            .shadow(1.dp, RoundedCornerShape(8.dp))
            .background(Panel, RoundedCornerShape(8.dp))
            .clickable(onClick = onClick)
            .padding(12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Box(
            Modifier.size(AttaSizes.circleButton).background(attaBlueSoftColor, CircleShape),
            contentAlignment = Alignment.Center
        ) { SiteIcon("user-plus", size = AttaSizes.iconMenuEntry, tint = attaBlue) }
        Column(Modifier.weight(1f)) {
            Text(AttaLocale.tr("دعوة الأصدقاء"), color = White, fontSize = 16.sp,
                fontWeight = FontWeight.Bold)
            Text(AttaLocale.tr("ابحث عن أشخاص قد تعرفهم وأضفهم"),
                color = Muted, fontSize = 13.sp)
        }
        SiteIcon("chevron-left", size = AttaSizes.iconMenuEntry, tint = Muted)
    }
}

@Composable private fun SectionTitle(text: String) {
    Text(AttaLocale.tr(text), color = GoldLight, fontSize = 20.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(vertical = 7.dp))
}
@Composable private fun CardBox(content: @Composable ColumnScope.() -> Unit) {
    Column(
        Modifier.fillMaxWidth().padding(vertical = 4.dp)
            .shadow(1.dp, RoundedCornerShape(8.dp))
            .background(Panel, RoundedCornerShape(8.dp))
            .padding(12.dp), content = content
    )
}
/** إجراء مُنشئ المنشورات بألوان أيقونات فيسبوك ونص ثانوي رمادي. */
@Composable private fun ComposerAction(icon: String, text: String, iconColor: Color, onClick: () -> Unit) {
    Row(
        Modifier.height(AttaSizes.inlineActionHeight).clickable(onClick = onClick).padding(horizontal = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp)
    ) {
        SiteIcon(icon, size = AttaSizes.iconComposerAction, tint = iconColor)
        Text(AttaLocale.tr(text), fontSize = AttaSizes.composerActionFont, fontWeight = FontWeight.SemiBold,
            color = Muted, maxLines = 1)
    }
}
@Composable internal fun NativeVideo(url: String) {
    AttaExpandableVideo(url)
}
/** مشغّل YouTube المضمّن المدعوم، مع Referer حقيقي عبر HTTPS من WebView.
 * كان مشغّل v1.0.18 السابق يعرض مؤشر تحميل لا ينتهي لأنه راقب صفحة HTML الخارجية فقط،
 * ولم يتابع دورة حياة مشغّل YouTube نفسه.
 */
internal class AttaYoutubeFullscreenChrome(
    private val context: android.content.Context,
    private val hostWindow: (() -> android.view.Window?)? = null,
    private val onPlayerEvent: (String) -> Unit
) : WebChromeClient() {
    private var fullscreenView: android.view.View? = null
    private var callback: CustomViewCallback? = null
    private var root: android.view.ViewGroup? = null
    private var fullscreenWindow: android.view.Window? = null
    private var owner: android.app.Activity? = null
    private var orientationBeforeYoutubeFullscreen: Int? = null

    override fun onConsoleMessage(message: android.webkit.ConsoleMessage?): Boolean {
        val line = message?.message().orEmpty()
        if (line.startsWith("ALATTA_YT:")) {
            android.os.Handler(android.os.Looper.getMainLooper()).post {
                onPlayerEvent(line.removePrefix("ALATTA_YT:"))
            }
            return true
        }
        return super.onConsoleMessage(message)
    }

    override fun onShowCustomView(view: android.view.View?, cb: CustomViewCallback?) {
        val activity = context.mediaActivity()
        // Reels are hosted in a Dialog: draw native fullscreen above its window.
        val window = hostWindow?.invoke() ?: activity?.window
        val container = window?.decorView as? android.view.ViewGroup
        if (activity == null || view == null || container == null || fullscreenView != null) {
            cb?.onCustomViewHidden()
            return
        }
        owner = activity
        root = container
        fullscreenWindow = window
        callback = cb
        fullscreenView = view
        orientationBeforeYoutubeFullscreen = activity.requestedOrientation
        container.addView(view, android.view.ViewGroup.LayoutParams(-1, -1))
        // طلب وضع ملء الشاشة من داخل مشغّل YouTube في WebView.
        activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        window?.addFlags(android.view.WindowManager.LayoutParams.FLAG_FULLSCREEN)
    }

    override fun onHideCustomView() {
        fullscreenView?.let { root?.removeView(it) }
        fullscreenWindow?.clearFlags(android.view.WindowManager.LayoutParams.FLAG_FULLSCREEN)
        // أعد اتجاه الجهاز أو التطبيق إلى ما كان عليه قبل ملء الشاشة.
        orientationBeforeYoutubeFullscreen?.let { previous ->
            owner?.requestedOrientation = previous
        }
        orientationBeforeYoutubeFullscreen = null
        val oldCallback = callback
        fullscreenView = null
        callback = null
        root = null
        owner = null
        fullscreenWindow = null
        oldCallback?.onCustomViewHidden()
    }

    fun release() {
        if (fullscreenView != null) onHideCustomView()
    }
}

/** يستخدم Android لوحة YouTube الفعلية في الموقع، لا مشغّلًا محقونًا أو منفصلًا.
 * ينشئ youtube-section.js في cloudflare-site/public إطار iframe الوحيد
 * باستخدام youtube-player-shared.js من أصل الموقع عبر HTTPS.
 * يربط JavaScript المحلي التفاعلات والتشخيص فقط، ولا ينشئ إطار iframe.
 */
/** نافذة واحدة للمشغّل الرسمي الجديد، بدون WebView الموقع القديم. */
@Composable private fun YouTubePlayer(
    id: String,
    onMiniDrag: ((Float, Float) -> Unit)? = null,
    portrait: Boolean = false,
    videoIsShort: Boolean = false,
    playbackCommand: Int = 0,
    commandShouldPlay: Boolean = true,
    onPlaybackChanged: ((Boolean) -> Unit)? = null,
    autoPlay: Boolean = false,
    verticalSwipeDrag: Boolean = false,
    stretchToFill: Boolean = false,
    showControls: Boolean = false,
    onRotateRequest: (() -> Unit)? = null,
    muted: Boolean = false,
    feedScrollThrough: Boolean = false,
    onMutedChanged: ((Boolean) -> Unit)? = null
) {
    AttaFreshYouTubePlayer(id, onMiniDrag, portrait, videoIsShort,
        playbackCommand, commandShouldPlay, onPlaybackChanged,
        autoPlay = autoPlay, verticalSwipeDrag = verticalSwipeDrag,
        stretchToFill = stretchToFill, showControls = showControls,
        onRotateRequest = onRotateRequest, muted = muted,
        feedScrollThrough = feedScrollThrough, onMutedChanged = onMutedChanged)
}

/**
 * بطاقة فيديو يوتيوب في منشور: عنصر واحد يشتغل تلقائيًا صامتًا عند
 * ظهوره أثناء التمرير مثل فيسبوك (الأكثر ظهورًا فقط)، ويقف عند
 * خروجه. زر السماعة يبدّل الصوت، وزر التوسعة يفتح مشغّل ملء
 * الشاشة، والصورة المصغرة لا تبقى فوق المشغّل.
 */
@Composable
internal fun YoutubePostMedia(videoId: String, playing: Boolean, onPlay: () -> Unit, onStop: () -> Unit) {
    val feedKey = remember(videoId) { "youtube:" + videoId + ":" + java.util.UUID.randomUUID() }
    val feedActive = FeedVideoCoordinator.isActive(feedKey)
    var userPaused by remember(videoId) { mutableStateOf(false) }
    LaunchedEffect(feedActive) { if (!feedActive) userPaused = false }
    val inline = feedActive && !userPaused && !playing && !FeedVideoCoordinator.viewerOpen
    Box(Modifier.fillMaxWidth().padding(vertical = 4.dp).aspectRatio(16f / 9f)
        .clip(RoundedCornerShape(14.dp)).background(Color.Black)
        .border(.7.dp, Border.copy(alpha = .7f), RoundedCornerShape(14.dp))
        .feedVideoVisibility(feedKey),
        contentAlignment = Alignment.Center) {
        if (inline) {
            YouTubePlayer(videoId, autoPlay = true,
                muted = FeedVideoCoordinator.muted,
                feedScrollThrough = true,
                onMutedChanged = { FeedVideoCoordinator.muted = it })
            // طبقة نقر رقيقة فوق المشغّل للإيقاف/التشغيل من دون حجب التمرير.
            Box(Modifier.fillMaxSize().clickable { userPaused = true })
        } else {
            var thumbnail by remember(videoId) { mutableStateOf("maxresdefault.jpg") }
            AsyncImage("https://i.ytimg.com/vi/$videoId/$thumbnail", "معاينة الفيديو",
                Modifier.fillMaxSize().clickable {
                    if (playing) onStop() else if (feedActive) userPaused = false else onPlay()
                }, contentScale = ContentScale.Crop,
                onSuccess = { if (thumbnail == "maxresdefault.jpg" && it.result.drawable.intrinsicWidth < 320) thumbnail = "mqdefault.jpg" },
                onError = { thumbnail = "mqdefault.jpg" })
            Box(Modifier.size(66.dp).clip(CircleShape).background(Color.Black.copy(alpha = .35f)),
                contentAlignment = Alignment.Center) {
                SiteIcon(if (playing) "pause" else "play-circle", size = 48.dp, tint = Color.White)
            }
        }
        FeedMuteButton(Modifier.align(Alignment.BottomStart).padding(10.dp))
        Box(Modifier.align(Alignment.BottomEnd).padding(10.dp).size(38.dp)
            .background(Color(0x99000000), CircleShape)
            .clickable { if (playing) onStop() else onPlay() },
            contentAlignment = Alignment.Center) {
            SiteIcon("pip", size = 20.dp, tint = Color.White,
                contentDescription = "تكبير الفيديو")
        }
    }
}

@Composable
internal fun MushafPostActions(text: String, onRead: ((IntRange) -> Unit)? = null) {
    val attachment = remember(text) { parseMushafPostAttachment(text, BASE) } ?: return
    val context = LocalContext.current
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (onRead != null) TextButton(onClick = { onRead(attachment.pages) }) {
            SiteIcon("book-open", size = 18.dp)
            Text(AttaLocale.tr("قراءة الصفحات ${attachment.pages.first}–${attachment.pages.last}"), color = GoldLight, fontSize = 12.sp)
        }
        TextButton(onClick = {
            try { context.startActivity(Intent(Intent.ACTION_VIEW,Uri.parse(attachment.pdfUrl))) }
            catch (_: ActivityNotFoundException) {
                android.widget.Toast.makeText(context,"لا يوجد تطبيق لفتح الملف",android.widget.Toast.LENGTH_SHORT).show()
            }
        }) { Text(AttaLocale.tr("ملف الصفحات كاملًا"), color = GoldLight, fontSize = 12.sp) }
    }
}

/** صف بحث واحد بارتفاع AttaSizes.searchHeight مشترك بين عناوين الصفحات. */
@Composable private fun AttaCompactSearch(
    value: String,
    onValueChange: (String) -> Unit,
    hint: String,
    onSearch: () -> Unit,
    modifier: Modifier = Modifier
) {
    androidx.compose.foundation.text.BasicTextField(
        value = value,
        onValueChange = onValueChange,
        singleLine = true,
        cursorBrush = androidx.compose.ui.graphics.SolidColor(Gold),
        keyboardOptions = KeyboardOptions(imeAction = androidx.compose.ui.text.input.ImeAction.Search),
        keyboardActions = androidx.compose.foundation.text.KeyboardActions(onSearch = { onSearch() }),
        textStyle = androidx.compose.ui.text.TextStyle(fontSize = AttaSizes.inputFontSize, color = White),
        modifier = modifier.height(AttaSizes.searchHeight),
        decorationBox = { innerTextField ->
            Row(
                Modifier.fillMaxSize()
                    .clip(RoundedCornerShape(AttaSizes.searchRadius))
                    .background(Black)
                    .border(1.dp, Color(0xFFE4E6EB), RoundedCornerShape(AttaSizes.searchRadius))
                    .padding(start = AttaSizes.inputHorizontalPadding, end = 4.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
                    if (value.isBlank()) Text(hint, color = Muted, fontSize = AttaSizes.inputPlaceholderFontSize, maxLines = 1)
                    innerTextField()
                }
                IconButton(onClick = onSearch, modifier = Modifier.size(AttaSizes.circleButton)) {
                    SiteIcon("search", tint = Muted, size = AttaSizes.iconInline)
                }
            }
        }
    )
}

@Composable private fun Avatar(url: String, label: String, size: androidx.compose.ui.unit.Dp = AttaSizes.avatarPost, onClick: (() -> Unit)? = null) {
    if (profileMedia(url).isNotBlank()) ProfileMediaImage(value = url, description = label, profile = true, modifier = Modifier.size(size).then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier).border(1.dp, Gold, CircleShape).clip(CircleShape), contentScale = ContentScale.Crop)
    else Box(Modifier.size(size).background(Gold, CircleShape).then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier), contentAlignment = Alignment.Center) { Text(label.take(1), color = Color.White, fontWeight = FontWeight.Bold) }
}

@Composable private fun NativeApp() {
    val context = LocalContext.current
    remember(context) { AttaLocale.init(context); true }
    AttaPrivacyGate { revoke, onSignedIn -> NativeAppContent(revoke, onSignedIn) }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable private fun NativeAppContent(onPrivacyRevoked: () -> Unit, onSignedIn: () -> Unit) {
    var updateCheckRequest by remember { mutableIntStateOf(0) }
    AppUpdatePrompt(updateCheckRequest)
    val ctx = LocalContext.current
    remember(ctx) { AttaLocale.init(ctx); true }
    val prefs = remember { ctx.getSharedPreferences("alatta_native", 0) }
    val hasGoogleServices = remember { AttaPush.googleAvailable(ctx) }
    var notificationsEnabled by remember { mutableStateOf(AttaPrivacy.notifications(ctx)) }
    var legalDocument by remember { mutableStateOf<String?>(null) }
    var deletionRequest by remember { mutableStateOf<JSONObject?>(null) }
    var deletionRequests by remember { mutableStateOf(emptyList<JSONObject>()) }
    var adminReports by remember { mutableStateOf(emptyList<JSONObject>()) }
    var reportTarget by remember { mutableStateOf<Pair<String,String>?>(null) }
    var reportReason by remember { mutableStateOf("") }
    var token by remember { mutableStateOf(SessionStore.read(ctx)) }
    var username by remember { mutableStateOf("") }
    var loginChallenge by remember { mutableStateOf<JSONObject?>(null) }
    var signInCode by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var authMode by remember { mutableStateOf("login") }
    var unregisteredEmailOffer by remember { mutableStateOf("") }
    var regName by remember { mutableStateOf("") }
    var regUsername by remember { mutableStateOf("") }
    var regBirthDate by remember { mutableStateOf("") }
    var regPhone by remember { mutableStateOf("") }
    var regEmail by remember { mutableStateOf("") }
    var regCountry by remember { mutableStateOf("") }
    var regCity by remember { mutableStateOf("") }
    var googleIdToken by remember { mutableStateOf("") }
    var googleEmail by remember { mutableStateOf("") }
    var googleName by remember { mutableStateOf("") }
    var googleBirthDate by remember { mutableStateOf("") }
    var googleCity by remember { mutableStateOf("") }
    var googleUsername by remember { mutableStateOf("") }
    var googlePassword by remember { mutableStateOf("") }
    var googlePasswordConfirm by remember { mutableStateOf("") }
    var googleGender by remember { mutableStateOf("") }
    var googleHideChoice by remember { mutableStateOf<Boolean?>(null) }
    var regPoliciesAccepted by remember { mutableStateOf(false) }
    var regTermsAccepted by remember { mutableStateOf(false) }
    var googlePoliciesAccepted by remember { mutableStateOf(false) }
    var googleTermsAccepted by remember { mutableStateOf(false) }
    var nativeUsernameSignup by remember { mutableStateOf(false) }
    var birthDateSignup by remember { mutableStateOf(false) }
    var changePasswordDialog by remember { mutableStateOf(false) }
    var currentPassword by remember { mutableStateOf("") }
    var nextPassword by remember { mutableStateOf("") }
    var nextPasswordAgain by remember { mutableStateOf("") }
    var resetEmail by remember { mutableStateOf("") }
    var resetRequestId by remember { mutableStateOf("") }
    var resetCode by remember { mutableStateOf("") }
    var resetPassword by remember { mutableStateOf("") }
    var resetConfirm by remember { mutableStateOf("") }
    var adminPasswordAction by remember(token) { mutableStateOf<((String) -> Unit)?>(null) }
    var adminProtectionPassword by remember(token) { mutableStateOf("") }
    var adminEditUser by remember { mutableStateOf("") }
    var adminEditUserName by remember { mutableStateOf("") }
    var adminEditPost by remember { mutableStateOf("") }
    var adminEditPostText by remember { mutableStateOf("") }
    var adminPostSearch by remember { mutableStateOf("") }
    var ownProfileFilter by remember { mutableStateOf("المنشورات") }
    var ownerResetPlan by remember { mutableStateOf<JSONObject?>(null) }
    var ownerResetConfirmation by remember { mutableStateOf("") }
    var ownerResetReport by remember { mutableStateOf("") }
    var regGender by remember { mutableStateOf("") }
    var regHideChoice by remember { mutableStateOf<Boolean?>(null) }
    var regPass by remember { mutableStateOf("") }
    var regConfirm by remember { mutableStateOf("") }
    var verificationId by remember { mutableStateOf("") }
    var verificationDelivery by remember { mutableStateOf("") }
    var verificationCode by remember { mutableStateOf("") }
    var googleEnabled by remember { mutableStateOf(false) }
    var googleClientId by remember { mutableStateOf("") }
    var displayName by remember { mutableStateOf(prefs.getString("name", "") ?: "") }
    var myUsername by remember { mutableStateOf(prefs.getString("username", "") ?: "") }
    var tab by remember { mutableStateOf("الرئيسية") }
    val incomingNotificationTab = (ctx as? MainActivity)?.requestedNotificationTab
    LaunchedEffect(incomingNotificationTab, token) {
        if (token.isNotBlank() && incomingNotificationTab != null) {
            tab = incomingNotificationTab
            (ctx as? MainActivity)?.clearNotificationNavigation()
        }
    }
    val visited = remember { mutableStateListOf<String>() }
    var confirmExit by remember { mutableStateOf(false) }
    var confirmLogout by remember { mutableStateOf(false) }
    var showStoryComposer by remember { mutableStateOf(false) }
    var confirmPostDelete by remember { mutableStateOf("") }
    var confirmAccountUser by remember { mutableStateOf("") }
    var confirmAccountAction by remember { mutableStateOf("suspend") }
    var accountDeleteProgress by remember { mutableStateOf("") }
    var adminSummary by remember { mutableStateOf(JSONObject()) }
    var adminSearch by remember { mutableStateOf("") }
    var adminNextOffset by remember { mutableStateOf(-1) }
    var adminRole by remember { mutableStateOf("") }
    CatalogAutoRefreshEffect(token, myUsername, enabled = token.isNotBlank(), isSuperAdmin = adminRole == "super_admin")
    var adminUsers by remember { mutableStateOf(emptyList<JSONObject>()) }
    var adminPosts by remember { mutableStateOf(emptyList<JSONObject>()) }
    var archivedPosts by remember { mutableStateOf(emptyList<JSONObject>()) }
    var selectedStory by remember { mutableStateOf<JSONObject?>(null) }
    var featureMessage by remember { mutableStateOf("") }
    var error by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    // مسودة نص المنشور محفوظة محليًا لكل مستخدم على حدة، وتُستعاد عند فتح التطبيق.
    var draftOwner by remember { mutableStateOf(myUsername.trim().lowercase()) }
    var draft by remember {
        mutableStateOf(postDraftKey(myUsername)?.let { prefs.getString(it, "") } ?: "")
    }
    var pollDraft by remember { mutableStateOf<PollDraft?>(null) }
    // لون كارت المنشور النصي القصير المختار (0-7)؛ null = لون مشتق تلقائيًا.
    var draftCardColor by remember { mutableStateOf<Int?>(null) }
    var showPollComposer by remember { mutableStateOf(false) }
    var mutedUsers by remember { mutableStateOf<Set<String>>(emptySet()) }
    // إخفاء فوري محلي حتى يختفي المنشور من الرئيسية قبل أي إعادة تحميل.
    var locallyHiddenPostIds by remember { mutableStateOf<Set<String>>(emptySet()) }
    var editingPost by remember { mutableStateOf<JSONObject?>(null) }
    var scheduledPublishAt by remember {
        mutableStateOf(prefs.getLong(
            "post_schedule_" + myUsername.trim().lowercase(), 0L)
            .takeIf { it > System.currentTimeMillis() })
    }
    var showSchedulePicker by remember { mutableStateOf(false) }
    var showScheduledPosts by remember { mutableStateOf(false) }
    var scheduledPosts by remember { mutableStateOf<List<ScheduledPostSummary>>(emptyList()) }
    var scheduledLoading by remember { mutableStateOf(false) }
    var scheduledFailure by remember { mutableStateOf("") }
    var pickedUri by remember { mutableStateOf<Uri?>(null) }
    var pickedMime by remember { mutableStateOf("") }
    var mushafPostDraft by remember { mutableStateOf<MushafPostDraft?>(null) }
    var youtubePostDraftId by remember { mutableStateOf("") }
    var youtubePostDraftTitle by remember { mutableStateOf("") }
    var youtubePostDraftIsShort by remember { mutableStateOf(false) }
    // كل فيديو له زر مشاركة واحد وخياران بدل حقل إدخال Shorts المنفصل.
    var youtubeShareSelection by remember { mutableStateOf<Pair<String, String>?>(null) }
    var youtubeShareChecking by remember { mutableStateOf(false) }
    var activeYoutubePostId by remember { mutableStateOf("") }
    var activeYoutubePostVideoId by remember { mutableStateOf("") }
    // أعد تحميل الرئيسية من دون بدء عمل تمرير من عنصر تنقل خارج الشاشة.
    var homeRefreshRequest by remember { mutableIntStateOf(0) }
    // تُعالَج طلبات التمرير فقط عندما تكون LazyColumn للرئيسية مركبة.
    var homeFirstPostRequest by remember { mutableIntStateOf(0) }
    var homeScrollTarget by remember { mutableIntStateOf(1) }
    var quranPage by remember { mutableIntStateOf(1) }
    var quranReadingRange by remember { mutableStateOf<IntRange?>(null) }
    var posts by remember { mutableStateOf(emptyList<JSONObject>()) }
    // الريلز تتصفح المنشورات الأقدم بشكل مستقل؛ لا تُفرغ قائمة الرئيسية.
    var reelPosts by remember(token) { mutableStateOf(emptyList<JSONObject>()) }
    var reelCursor by remember(token) { mutableStateOf<String?>(null) }
    var reelMoreLoading by remember { mutableStateOf(false) }
    var reelMoreError by remember { mutableStateOf("") }
    // تحقق مستقل من مدة الشورت؛ لا يُحذف أو يُعدَّل أي منشور على الخادم.
    var shortEligibility by remember(token) { mutableStateOf(emptyMap<String, Boolean>()) }
    var stories by remember { mutableStateOf(emptyList<JSONObject>()) }
    var storyText by remember { mutableStateOf("") }
    var storyMediaUri by remember { mutableStateOf<Uri?>(null) }
    var storyMediaType by remember { mutableStateOf("") }
    var groups by remember { mutableStateOf(emptyList<JSONObject>()) }
    var groupName by remember { mutableStateOf("") }
    var users by remember { mutableStateOf(emptyList<JSONObject>()) }
    var friends by remember { mutableStateOf(emptyList<JSONObject>()) }
    var requests by remember { mutableStateOf(emptyList<JSONObject>()) }
    var notificationTargetPost by remember { mutableStateOf<JSONObject?>(null) }
    var notifications by remember { mutableStateOf(emptyList<JSONObject>()) }
    var profile by remember(token) { mutableStateOf(JSONObject().put("fullName", displayName).put("username", myUsername)) }
    var screenLoading by remember { mutableStateOf(false) }
    var screenLoadGeneration by remember { mutableIntStateOf(0) }
    var homeCursor by remember(token) { mutableStateOf<String?>(null) }
    var ownCursor by remember(token) { mutableStateOf<String?>(null) }
    var loadingMore by remember { mutableStateOf(false) }
    // أوقف المحاولات التلقائية لمؤشر تحميل فاشل إلى أن يحدّث المستخدم الرئيسية.
    var olderPageFailedCursor by remember(token) { mutableStateOf<String?>(null) }
    var myAvatar by remember { mutableStateOf("") }
    var search by remember { mutableStateOf("") }
    // حزمة المزايا الثالثة: وضع ليلي محفوظ، فلتر بحث متقدم، مجموعات
    // المحفوظة، وحالات حواراتها وتخصيص التنبيهات وحذف القصة.
    var darkTheme by remember {
        mutableStateOf(attaLoadDarkTheme(ctx).also { AttaThemeState.dark = it })
    }
    var searchType by remember { mutableStateOf("all") }
    var advancedSearchActive by remember { mutableStateOf(false) }
    var savedCollections by remember { mutableStateOf(emptyList<AttaSavedCollection>()) }
    var savedCollectionFilter by remember { mutableStateOf("all") }
    var showCreateCollection by remember { mutableStateOf(false) }
    var assignCollectionPost by remember { mutableStateOf<JSONObject?>(null) }
    var confirmDeleteCollection by remember { mutableStateOf(false) }
    var showNotificationPrefs by remember { mutableStateOf(false) }
    var confirmStoryDelete by remember { mutableStateOf(false) }
    var chatWith by remember { mutableStateOf("") }
    var messages by remember { mutableStateOf(emptyList<JSONObject>()) }
    var earlierMessages by remember(token, chatWith) { mutableStateOf(emptyList<JSONObject>()) }
    var historyCursor by remember(token, chatWith) { mutableStateOf("") }
    var historyStarted by remember(token, chatWith) { mutableStateOf(false) }
    val requestSerial = remember { java.util.concurrent.atomic.AtomicLong(0) }
    var inboxPreviews by remember { mutableStateOf(emptyList<ChatPreview>()) }
    // يخزّن Worker سجل الرسائل لكل محادثة، لا في صندوق وارد عام.
    // احتفظ بأسماء جهات الاتصال محليًا حتى تظل المحادثة الحالية ظاهرة
    // قبل قبول طلب الصداقة. لا تخزّن نصوص الرسائل محليًا.
    val recentChatPeers = remember { mutableStateListOf<String>() }
    var hiddenChatPeers by remember { mutableStateOf(emptySet<String>()) }
    var inboxLoading by remember { mutableStateOf(false) }
    var activeChatPerson by remember { mutableStateOf<JSONObject?>(null) }
    var ownPosts by remember { mutableStateOf(emptyList<JSONObject>()) }
    var chatText by remember { mutableStateOf("") }
    var activeCall by remember { mutableStateOf<NativeCallSession?>(null) }
    // أبقِ المكالمة متصلة عند عودة المستخدم إلى المحادثات أو تصفحه بقية التطبيق.
    var callMinimized by remember { mutableStateOf(false) }
    var incomingCall by remember { mutableStateOf<NativeCallSession?>(null) }
    var pendingPermissionCall by remember { mutableStateOf<NativeCallSession?>(null) }
    // قبول الحوار يتحقق من الخادم حديثًا قبل فتح الميك/الكاميرا.
    var verifyingIncomingCallId by remember { mutableStateOf("") }
    var incomingVerifyMessage by remember { mutableStateOf("") }
    // رفض الكاميرا فقط في مكالمة فيديو: عرض المتابعة صوتية.
    var audioFallbackCall by remember { mutableStateOf<NativeCallSession?>(null) }
    val knownCalls = remember(token) { mutableSetOf<String>() }
    var profilePeer by remember { mutableStateOf("") }
    var publicProfile by remember { mutableStateOf<JSONObject?>(null) }
    var publicPosts by remember { mutableStateOf(emptyList<JSONObject>()) }
    var publicFriends by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    var publicProfileLoading by remember { mutableStateOf(false) }
    var youtubeSearch by remember { mutableStateOf("") }
    var knowledgeSearch by remember { mutableStateOf("") }
    var youtubeItems by remember { mutableStateOf(emptyList<JSONObject>()) }
    var youtubeId by remember { mutableStateOf("") }
    // تعرض اختيارات المقترحات معاينة فقط. ولا تُنشأ WebView الموثوقة v1.0.57
    // إلا عندما يضغط المستخدم صراحةً على تشغيل في المعاينة العلوية.
    // مثل الموقع: الضغطة على نتيجة تفتح مشغّل السحب بملء الشاشة مباشرة
    // ويبدأ التشغيل فورًا، دون معاينة أو مشغّل مثبت أعلى القائمة.
    var youtubePlayRequested by remember { mutableStateOf(false) }
    var youtubeSelectedThumbnail by remember { mutableStateOf("") }
    var youtubeSelectedTitle by remember { mutableStateOf("") }
    var youtubeSelectedChannel by remember { mutableStateOf("") }
    val youtubePipMode = (ctx as? MainActivity)?.youtubePipMode == true
    val watchRoomActive = WatchRoomController.active
    val watchRoomReady = WatchRoomController.ready
    var wasWatching by remember { mutableStateOf(false) }
    LaunchedEffect(watchRoomActive, youtubePipMode) {
        if (watchRoomActive) wasWatching = true
        else if (wasWatching && youtubePipMode && !youtubePlayRequested) (ctx as? MainActivity)?.finish()
    }
    SideEffect {
        (ctx as? MainActivity)?.setYoutubePlaybackActive(
            token.isNotBlank() && youtubePlayRequested && youtubeId.isNotBlank() && activeYoutubePostId.isBlank(),
            watchReady = watchRoomActive && watchRoomReady
        )
    }
    var youtubeCategory by remember { mutableStateOf("قرآن") }
    val compactYoutubeLayout = LocalConfiguration.current.screenHeightDp < 480
    // أبقِ الشاشة مضاءة أثناء ظهور فيديو YouTube أو مكالمة فيديو.
    val keepScreenAwake = (token.isNotBlank() && (youtubePlayRequested || activeYoutubePostId.isNotBlank())) || activeCall?.type == "video" || WatchRoomController.active
    DisposableEffect(keepScreenAwake) {
        val window = (ctx as? ComponentActivity)?.window
        if (keepScreenAwake) window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        onDispose {
            if (keepScreenAwake) window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }
    LaunchedEffect(activeCall?.callId, incomingCall?.callId) {
        incomingCall?.let { IncomingCallOverlayService.dismiss(it.callId) }
        if (activeCall != null || incomingCall != null) {
            youtubePlayRequested = false
            activeYoutubePostId = ""
            // مكالمة واردة/جارية توقف أي فيديو مؤقتًا (يُستأنف بعدها).
            BackgroundVideo.pauseForCall()
        } else {
            BackgroundVideo.resumeAfterCall()
        }
        // فوق شاشة القفل فقط أثناء مكالمة واردة/جارية موثّقة، لا التطبيق كله.
        val activity = ctx as? ComponentActivity
        val showOnLock = activeCall != null || incomingCall != null
        if (android.os.Build.VERSION.SDK_INT >= 27) {
            activity?.setShowWhenLocked(showOnLock)
            activity?.setTurnScreenOn(showOnLock)
        }
        if (showOnLock) activity?.window?.addFlags(
            android.view.WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                android.view.WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
        else activity?.window?.clearFlags(
            android.view.WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                android.view.WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
        // خدمة مقدمة للمكالمة الجارية: خلفية/إطفاء شاشة بلا قطع ميك/كاميرا.
        val current = activeCall
        if (current != null) ActiveCallService.start(
            ctx.applicationContext, current.callId, current.peer,
            current.displayName, current.type == "video")
        else ActiveCallService.stop(ctx.applicationContext)
    }
    LaunchedEffect(tab, profilePeer) {
        // يتوقف المنشور عند مغادرة شاشته أو تغطيته بملف شخصي؛ ولا يتحول إلى مشغّل مصغّر.
        activeYoutubePostId = ""
        activeYoutubePostVideoId = ""
        // الريلز تستخدم WebView يوتيوب واحدة للفيديو الحالي؛ لا تُبقِ
        // مشغّل قسم يوتيوب المصغّر يعمل في الخلفية ويضاعف الحمل والصوت.
        if (tab == "ريلز" && youtubePlayRequested) youtubePlayRequested = false
    }
    val youtubeListState = rememberLazyListState()
    val homeFeedListState = rememberLazyListState()
    val otherFeedListState = rememberLazyListState()
    var profileBio by remember { mutableStateOf("") }
    var profileCountry by remember { mutableStateOf("") }
    var profileCity by remember { mutableStateOf("") }
    var profileEducation by remember { mutableStateOf("") }
    var profileWork by remember { mutableStateOf("") }
    var editProfileDetails by remember { mutableStateOf(false) }
    var allowFriendRequests by remember { mutableStateOf(true) }
    var accountPrivate by remember { mutableStateOf(false) }
    // لا يُلغى العمل المرتبط بـActivity لمجرد مغادرة تسجيل الدخول أو علامة تبويب للواجهة.
    val scope = (ctx as ComponentActivity).lifecycleScope
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) {
            mushafPostDraft?.discard(); mushafPostDraft = null
            pickedUri = uri
            pickedMime = ctx.contentResolver.getType(uri) ?: ""
        }
    }
    fun task(block: suspend () -> Unit) {
        scope.launch {
            busy = true; error = ""
            try { block() }
            catch (cancelled: CancellationException) { throw cancelled }
            catch (e: Exception) {
                // لا تحوّل أخطاء تسجيل الدخول إلى أخطاء إنشاء الحساب. كان فحص النص القديم
                // يطابق كلمة «المستخدم» في استجابة كلمة مرور غير صحيحة عادية،
                // فيعرض خطأ زائفًا يفيد بأن اسم المستخدم مستخدم.
                // لا يحوّل api() إلا التعارض المحدد صراحةً في إنشاء حساب Google.
                error = loadingFailureMessage(e)
            }
            finally { busy = false }
        }
    }
    fun applyAccount(user: JSONObject) {
        profile = user
        val actualUsername = user.optString("username")
        if (actualUsername.isNotBlank() && actualUsername != "null" && actualUsername != myUsername) {
            myUsername = actualUsername.lowercase()
            prefs.edit().putString("username", myUsername).apply()
        }
        myAvatar = user.optString("avatar", myAvatar)
        adminRole = user.optString("role").trim().lowercase()
        val actualName = user.optString("fullName").ifBlank { user.optString("displayName") }
        if (actualName.isNotBlank() && actualName != "null") {
            displayName = actualName
            prefs.edit().putString("name", actualName).apply()
        }
        if (!editProfileDetails) {
            profileBio = user.optString("bio")
            profileCountry = user.optString("country")
            profileCity = user.optString("city")
            profileEducation = user.optString("education")
            profileWork = user.optString("work")
            allowFriendRequests = user.optBoolean("allowFriendRequests", true)
            accountPrivate = user.optBoolean("accountPrivate", false)
        }
    }
    fun applySession(result: JSONObject, fallbackName: String) {
        if (result.optString("challenge").isNotBlank()) {
            loginChallenge = result
            signInCode = ""
            return
        }
        loginChallenge = null
        signInCode = ""
        token = result.getString("token")
        val u = result.optJSONObject("user") ?: JSONObject()
        displayName = u.name().ifBlank { fallbackName }
        myUsername = u.optString("username", fallbackName).lowercase()
        applyAccount(u)
        SessionStore.save(ctx, token)
        prefs.edit().putString("name", displayName).putString("username", myUsername).apply()
        password = ""; regPass = ""; regConfirm = ""; googleIdToken = ""; googlePassword = ""; googlePasswordConfirm = ""
        resetPassword = ""; resetConfirm = ""; authMode = "login"; tab = "الرئيسية"
        onSignedIn()
    }
    fun clearLocalSession() {
        WatchRoomController.stop(ctx)
        activeCall = null; incomingCall = null; pendingPermissionCall = null; audioFallbackCall = null
        AttaPush.activeCallId = ""
        NativeRtcCall.clearIceCache()
        chatWith = ""; messages = emptyList(); inboxPreviews = emptyList(); hiddenChatPeers = emptySet(); recentChatPeers.clear()
        posts = emptyList(); ownPosts = emptyList(); publicPosts = emptyList(); archivedPosts = emptyList()
        notificationTargetPost = null
        notifications = emptyList(); friends = emptyList(); publicFriends = emptyList(); requests = emptyList(); users = emptyList(); groups = emptyList()
        adminUsers = emptyList(); adminPosts = emptyList(); adminRole = ""
        adminReports = emptyList(); deletionRequests = emptyList(); deletionRequest = null
        adminSummary = JSONObject(); adminSearch = ""; adminNextOffset = -1
        confirmAccountUser = ""; accountDeleteProgress = ""
        profile = JSONObject(); publicProfile = null; displayName = ""; myUsername = ""; myAvatar = ""
        googleIdToken = ""; googleEmail = ""; ownerResetPlan = null; ownerResetConfirmation = ""
        mushafPostDraft?.discard(); mushafPostDraft = null; pickedUri = null; draft = ""
        draftCardColor = null
        locallyHiddenPostIds = emptySet(); editingPost = null
        scheduledPublishAt = null; showSchedulePicker = false; showScheduledPosts = false
        scheduledPosts = emptyList(); scheduledFailure = ""
        youtubePostDraftId = ""; youtubePostDraftTitle = ""; activeYoutubePostId = ""
        youtubePlayRequested = false; youtubeId = ""
        visited.clear(); tab = "الرئيسية"; token = ""; authMode = "login"
        // اختيار الوضع الليلي تفضيل جهاز لا بيانات جلسة؛ يبقى بعد الخروج.
        val keepDarkTheme = prefs.getBoolean(ATTA_DARK_THEME_PREF, false)
        prefs.edit().clear().putBoolean(ATTA_DARK_THEME_PREF, keepDarkTheme).apply()
    }
    fun chooseGoogle(signup: Boolean) {
        if (busy) return
        if (!hasGoogleServices) { error = "هذا الجهاز لا يدعم خدمات Google؛ استخدم التسجيل أو الدخول بالبريد الإلكتروني"; return }
        task {
            // يجب ألا يبقى زر تسجيل الدخول صامتًا ومعطلًا دائمًا.
            // أعد طلب الإعداد العام عند الضغط، مثلًا بعد انقطاع مؤقت للشبكة.
            var clientId = googleClientId
            if (!googleEnabled || clientId.isBlank()) {
                val conf = withContext(Dispatchers.IO) { api("/api/google-config") }
                googleEnabled = conf.optBoolean("enabled", false)
                googleClientId = conf.optString("clientId")
                nativeUsernameSignup = conf.optBoolean("nativeUsernameSignup", false)
                birthDateSignup = conf.optBoolean("birthDateSignup", false)
                clientId = googleClientId
            }
            require(googleEnabled && clientId.endsWith(".apps.googleusercontent.com")) {
                "Google غير مفعّل على الخادم. راجع GOOGLE_CLIENT_ID وإعداد OAuth ثم أعد المحاولة."
            }
            val pickedToken = GoogleNativeSignIn.pickAccount(ctx as ComponentActivity, clientId)
                ?: return@task
            val claims = googleTokenDetails(pickedToken) // Hints only: server validates the token.
            fun showGoogleProfile() {
                googleIdToken = pickedToken
                googleEmail = claims.optString("email")
                googleName = claims.optString("name").ifBlank { claims.optString("given_name") }
                googleBirthDate = ""
                googleCity = ""
                googleUsername = ""
                googlePassword = ""
                googlePasswordConfirm = ""
                googleGender = ""
                googleHideChoice = null
                authMode = "googleProfile"
            }
            // يحدد طلب واحد تم التحقق منه إلى الخادم ما إذا كانت هوية Google هذه
            // تملك حسابًا بالفعل. يسجل المستخدم الحالي دخوله، ويكمل المستخدم الجديد الحقول المطلوبة.
            // يجب ألا يمر إنشاء الحساب الجديد عبر واجهات رمز التحقق بالبريد الإلكتروني.
            try {
                val result = withContext(Dispatchers.IO) {
                    api("/api/google-login", JSONObject()
                        .put("credential", pickedToken)
                        .put("signupFlow", if (signup) "android-signup-check" else "android-login"))
                }
                applySession(result, googleName.ifBlank { "Google" })
            } catch (e: IllegalStateException) {
                val message = e.message.orEmpty()
                val needsProfile = message.contains("USERNAME_REQUIRED") ||
                    message.contains("اختر اسم مستخدم") ||
                    message.contains("لا يوجد حساب Google سابق")
                if (needsProfile) showGoogleProfile() else throw e
            }
        }
    }
    fun rememberChatPeer(peer: String) {
        val key = peer.trim().lowercase()
        if (key.isBlank() || key == myUsername.lowercase() || key.startsWith("g_")) return
        recentChatPeers.remove(key)
        recentChatPeers.add(0, key)
        while (recentChatPeers.size > 45) recentChatPeers.removeAt(recentChatPeers.lastIndex)
        prefs.edit().putString("recent_chats_${myUsername.lowercase()}",
            JSONArray(recentChatPeers).toString()).apply()
    }
    suspend fun get(path: String): JSONObject = withContext(Dispatchers.IO) { attaApi(path, authToken = token) }
    suspend fun refreshConversation(peer: String) {
        if (peer.isBlank() || chatWith != peer || tab != "الرسائل") return
        val serial = requestSerial.incrementAndGet()
        val account = token
        val visible = (ctx as? ComponentActivity)?.lifecycle?.currentState?.isAtLeast(androidx.lifecycle.Lifecycle.State.STARTED) == true
        val response = get(conversationPath(enc(peer), markRead = visible))
        if (account != token || chatWith != peer || tab != "الرسائل" || serial != requestSerial.get()) return
        messages = response.arr("messages")
        if (!historyStarted) historyCursor = response.optString("before").takeUnless { it == "null" }.orEmpty()
    }
    suspend fun post(path: String, data: JSONObject): JSONObject = withContext(Dispatchers.IO) { api(path, data.put("token", token)) }
    // عند تبديل الحساب: احفظ مسودة صاحبها السابق واستعد مسودة المستخدم الحالي،
    // حتى لا تتسرب مسودة مستخدم إلى حساب آخر على الجهاز نفسه.
    LaunchedEffect(myUsername) {
        val owner = myUsername.trim().lowercase()
        if (owner.isNotBlank() && owner != draftOwner) {
            if (draftOwner.isBlank() && draft.isNotBlank()) {
                // كُتب النص قبل معرفة اسم المستخدم؛ انسبه للحساب الحالي بدل حذفه.
                draftOwner = owner
            } else {
                postDraftKey(draftOwner)?.let { key ->
                    if (draft.isBlank()) prefs.edit().remove(key).apply()
                    else prefs.edit().putString(key, draft).apply()
                }
                draft = postDraftKey(owner)?.let { prefs.getString(it, "") } ?: ""
                pollDraft = null
                locallyHiddenPostIds = emptySet(); editingPost = null
                scheduledPublishAt = prefs.getLong("post_schedule_$owner", 0L)
                    .takeIf { it > System.currentTimeMillis() }
                scheduledPosts = emptyList()
                draftOwner = owner
            }
        }
    }
    // حفظ تلقائي مؤجل قليلًا لنص المنشور فقط؛ بلا وسائط وبلا توكن.
    // لا تُمسح المسودة هنا إلا إذا فرّغها المستخدم بنفسه أو نجح النشر.
    LaunchedEffect(draft, draftOwner) {
        val key = postDraftKey(draftOwner) ?: return@LaunchedEffect
        delay(400)
        if (draft.isBlank()) prefs.edit().remove(key).apply()
        else prefs.edit().putString(key, draft).apply()
    }
    // موعد الجدولة المختار يبقى مع المسودة لكل مستخدم، حتى لا يُنشر
    // فورًا بالخطأ بعد إغلاق التطبيق؛ الموعد الماضي يُتجاهل عند الاستعادة.
    LaunchedEffect(scheduledPublishAt, draftOwner) {
        val owner = draftOwner.trim().lowercase()
        if (owner.isNotBlank() && owner != "null") {
            val key = "post_schedule_$owner"
            val publishAt = scheduledPublishAt
            if (publishAt == null) prefs.edit().remove(key).apply()
            else prefs.edit().putLong(key, publishAt).apply()
        }
    }
    // قائمة المكتومين لتسمية إجراء الكتم/إلغائه بدقة؛ الخادم القديم بلا الميزة
    // لا يجب أن يكسر فتح التطبيق، فيبقى الإجراء متاحًا ويُظهر خطأ عربيًا عند الاستخدام.
    LaunchedEffect(token, myUsername) {
        if (token.isBlank()) {
            mutedUsers = emptySet()
        } else {
            try {
                mutedUsers = parseMutedUsers(get("/api/muted-users"))
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                // توافق رجعي مع خادم لم تُنشر فيه ميزة الكتم بعد.
            }
        }
    }
    suspend fun refreshScheduledPosts() {
        if (token.isBlank()) { scheduledPosts = emptyList(); return }
        scheduledLoading = true; scheduledFailure = ""
        try {
            scheduledPosts = parseScheduledPosts(get("/api/scheduled-posts"))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (e: Exception) {
            scheduledFailure = arabicApiError(e,
                "تعذر تحميل المنشورات المجدولة؛ تحقق من الاتصال وحاول مجددًا.")
        } finally { scheduledLoading = false }
    }
    val callPermissions = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        val next = pendingPermissionCall
        pendingPermissionCall = null
        if (next != null && granted.values.all { it }) {
            AttaPush.activeCallId = next.callId
            activeCall = next
            callMinimized = false
        } else if (next != null && next.type == "video" &&
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) ==
                PackageManager.PERMISSION_GRANTED &&
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) !=
                PackageManager.PERMISSION_GRANTED) {
            // رُفضت الكاميرا فقط والميكروفون مسموح: اعرض المتابعة صوتية
            // بدل قتل المكالمة، مع بقاء حجز معرّفها ضد رنين مكرر.
            AttaPush.activeCallId = next.callId
            audioFallbackCall = next
        }
        else {
            if (next != null && AttaPush.activeCallId == next.callId) AttaPush.activeCallId = ""
            if (next == null) return@rememberLauncherForActivityResult
            featureMessage = if (next.type == "video")
                "يجب السماح بالميكروفون والكاميرا عند مكالمة الفيديو. لو لم يظهر طلب الإذن، افتح إعدادات التطبيق ← الأذونات وفعّل الكاميرا والميكروفون."
            else
                "يجب السماح بالميكروفون للمكالمة الصوتية. لو لم يظهر طلب الإذن، افتح إعدادات التطبيق ← الأذونات وفعّل الميكروفون."
            if (next?.incoming == true) scope.launch {
                try {
                    val packet = JSONObject().put("type", "call-reject").put("to", next.peer)
                        .put("from", myUsername).put("callId", next.callId)
                        .put("callType", next.type).put("reason", "permission-denied")
                        .put("signalId", UUID.randomUUID().toString())
                        .put("createdAt", System.currentTimeMillis())
                    post("/api/message-send", JSONObject().put("to", next.peer)
                        .put("text", "").put("media", packet.toString())
                        .put("mediaType", "call-signal"))
                } catch (cancelled: CancellationException) { throw cancelled }
                catch (_: Exception) { }
            }
        }
    }
    fun openCall(peer: String, type: String, incoming: Boolean = false, callId: String = UUID.randomUUID().toString(),
        displayName: String = "", invitedAt: Long = 0L, verified: Boolean = false) {
        if (peer.isBlank() || token.isBlank()) return
        if (activeCall != null || WatchRoomController.active || WatchRoomController.closing) { featureMessage = "غادر المكالمة أو غرفة المشاهدة الحالية أولًا"; return }
        val session = NativeCallSession(peer.lowercase(), type, callId, incoming,
            displayName = displayName, invitedAt = invitedAt, verified = verified)
        val permissionNames = if (type == "video")
            arrayOf(Manifest.permission.RECORD_AUDIO, Manifest.permission.CAMERA)
            else arrayOf(Manifest.permission.RECORD_AUDIO)
        val needed = permissionNames.filter {
            ContextCompat.checkSelfPermission(ctx, it) != PackageManager.PERMISSION_GRANTED
        }
        // سجّل انشغال المكالمة قبل بدء طلب الإذن أو واجهة المستخدم غير المتزامنة.
        // امنع نسخة FCM المتأخرة لهذا المعرّف نفسه من تشغيل رنين ثانٍ.
        AttaPush.activeCallId = callId
        if (needed.isEmpty()) { activeCall = session; callMinimized = false }
        else { pendingPermissionCall = session; callPermissions.launch(needed.toTypedArray()) }
    }
    fun openPublicProfile(other: String) {
        if (other.isBlank() || token.isBlank()) return
        profilePeer = other
        publicProfile = null; publicPosts = emptyList(); publicFriends = emptyList(); publicProfileLoading = true
        scope.launch {
            try {
                val detail = get("/api/profile-public?username=${enc(other)}")
                // اعرض المنشورات العامة الحديثة التي أعادتها الواجهة الحالية فقط.
                val latest = get("/api/posts?limit=50").arr("posts").filter {
                    it.optString("author").equals(other, ignoreCase = true)
                }
                val friendsOfUser = try { get("/api/friends?username=${enc(other)}").arr("friends") } catch (_: Exception) { emptyList() }
                if (profilePeer == other) { publicProfile = detail; publicPosts = latest; publicFriends = friendsOfUser }
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (e: Exception) { if (profilePeer == other) featureMessage = e.message ?: "تعذر فتح صفحة المستخدم" }
            finally { if (profilePeer == other) publicProfileLoading = false }
        }
    }
    fun sendCallRinging(session: NativeCallSession) {
        // تأكد أن الجهاز الآخر استلم الدعوة فعلًا وعرض مربع المكالمة الواردة.
        // لا ترسل إشارة «يرن» لمجرد أن المتصل بدأ الطلب.
        scope.launch {
            try {
                val data = JSONObject().put("type", "call-ringing").put("to", session.peer)
                    .put("from", myUsername).put("callId", session.callId)
                    .put("callType", session.type)
                    .put("signalId", UUID.randomUUID().toString())
                    .put("createdAt", System.currentTimeMillis())
                post("/api/message-send", JSONObject().put("to", session.peer)
                    .put("text", "").put("media", data.toString())
                    .put("mediaType", "call-signal"))
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { /* If signal delivery fails, caller stays at "جارٍ الاتصال". */ }
        }
    }
    fun sendCallResponse(session: NativeCallSession, reason: String) {
        AttaPush.dismiss(ctx, session.callId)
        scope.launch {
            try {
                val data = JSONObject().put("type", "call-reject").put("to", session.peer)
                    .put("from", myUsername).put("callId", session.callId)
                    .put("callType", session.type).put("reason", reason)
                    .put("signalId", UUID.randomUUID().toString())
                    .put("createdAt", System.currentTimeMillis())
                post("/api/message-send", JSONObject().put("to", session.peer)
                    .put("text", "").put("media", data.toString())
                    .put("mediaType", "call-signal"))
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { }
        }
    }
    // قد يصل قبول الإشعار الفوري وطلب المكالمة في قائمة WebSocket/HTTP بأي ترتيب.
    // كلاهما يصف الدعوة نفسها؛ فلا ترفض الثاني باعتباره مكالمة أخرى.
    fun acceptIncomingInvite(invitation: NativeCallSession) {
        val id = invitation.callId
        if (activeCall?.callId == id || pendingPermissionCall?.callId == id) {
            knownCalls.add(id)
            if (incomingCall?.callId == id) incomingCall = null
            AttaPush.dismiss(ctx, id)
            return
        }
        // قد تكون هناك مكالمة نشطة أو معلقة مختلفة فعلًا؛ عندها يمكن إظهار أن الخط مشغول.
        if (WatchRoomController.active || WatchRoomController.closing || activeCall != null || pendingPermissionCall != null ||
            (incomingCall != null && incomingCall?.callId != id)) {
            knownCalls.add(id)
            if (incomingCall?.callId == id) incomingCall = null
            sendCallResponse(invitation, "busy")
            featureMessage = "توجد مكالمة أخرى جارية"
            return
        }
        // سجّل قبول المكالمة قبل فتح WebRTC. وإلا فقد تُعالج نسخة متأخرة
        // من الدعوة باعتبارها مكالمة جديدة وتُرسل رد «مشغول».
        knownCalls.add(id)
        if (incomingCall?.callId == id) incomingCall = null
        AttaPush.dismiss(ctx, id)
        openCall(invitation.peer, invitation.type, true, id,
            displayName = invitation.displayName, invitedAt = invitation.invitedAt,
            verified = invitation.verified)
    }

    fun sendSelectedChatMedia(uri: Uri, requiredType: String) {
        if (chatWith.isBlank() || token.isBlank()) return
        scope.launch {
            busy = true; error = ""
            try {
                val receiver = chatWith
                val mime = ctx.contentResolver.getType(uri) ?: when (requiredType) {
                    "video" -> "video/mp4"
                    "audio" -> "audio/mpeg"
                    "file" -> "application/pdf"
                    else -> "image/jpeg"
                }
                require(if (requiredType == "file") mime == "application/pdf" else mime.startsWith("$requiredType/")) {
                    "نوع الملف غير مدعوم"
                }
                val url = withContext(Dispatchers.IO) { uploadChatMedia(ctx, token, uri, mime, requiredType) }
                post("/api/message-send", JSONObject().put("to", receiver)
                    .put("text", "").put("media", url).put("mediaType", requiredType))
                rememberChatPeer(receiver)
                if (chatWith == receiver && tab == "الرسائل")
                    refreshConversation(receiver)
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (e: Exception) { error = e.message ?: "فشل إرسال المرفق" }
            finally { busy = false }
        }
    }
    fun changeOwnProfileImage(kind: String, uri: Uri) {
        if (token.isBlank()) return
        task {
            val data = withContext(Dispatchers.IO) { encodeProfileImage(ctx, uri, kind) }
            val updated = post("/api/profile", JSONObject().put(kind, data))
            // يعيد الخادم بيانات المستخدم المحدّثة؛ لكن أعد تحميلها إذا لم يتضمنها نشر قديم.
            profile = updated.optJSONObject("user") ?: get("/api/me").optJSONObject("user") ?: JSONObject()
            profileBio = profile.optString("bio")
            myAvatar = profile.optString("avatar")
            featureMessage = if (kind == "avatar") "تم تحديث الصورة الشخصية على الموقع والتطبيق" else "تم تحديث صورة الغلاف على الموقع والتطبيق"
        }
    }
    val storyImagePicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) { storyMediaUri = uri; storyMediaType = "image" }
    }
    val storyVideoPicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) { storyMediaUri = uri; storyMediaType = "video" }
    }
    val profileAvatarPicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) changeOwnProfileImage("avatar", uri)
    }
    val profileCoverPicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) changeOwnProfileImage("cover", uri)
    }
    val chatImagePicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) sendSelectedChatMedia(uri, "image")
    }
    val chatVideoPicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) sendSelectedChatMedia(uri, "video")
    }
    val chatAudioPicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) sendSelectedChatMedia(uri, "audio")
    }
    val chatPdfPicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) sendSelectedChatMedia(uri, "file")
    }

    suspend fun collectUploadedReels(reset: Boolean) {
        // البحث محصور في ست صفحات بكل دفعة، وضمن صلاحيات واجهة /api/posts المعتادة.
        // قد يكون أول فيديو في صفحة أقدم من أحدث 10 منشورات.
        val existing = if (reset) emptyList() else reelPosts
        val collected = existing.toMutableList()
        val beforeCount = if (reset) 0 else uploadedPostReels(existing).size
        var next = if (reset) null else reelCursor
        var visited = 0
        do {
            val page = FeedPages.fetch(::get, next)
            collected.addAll(page.posts)
            next = page.nextCursor
            visited++
            if (next == null || uploadedPostReels(collected).size - beforeCount >= 2) break
        } while (visited < 6)
        val checked = shortEligibility.toMutableMap()
        // تحقق من قبول YouTube التضمين فقط؛ لا نحدّد مدة الفيديو في الريلز.
        val toCheck = collected.mapNotNull { youtubePostId(it.optString("text")) }
            .distinct().filterNot { checked.containsKey(it) }.take(20)
        if (toCheck.isNotEmpty()) {
            try {
                // طلب واحد للتحقق من حتى 20 فيديو؛ لا نؤخر تحميل الريلز بطلب لكل فيديو.
                val verification = withContext(Dispatchers.IO) {
                    api("/api/youtube-short?ids=${enc(toCheck.joinToString(","))}")
                }
                if (verification.optBoolean("ok")) {
                    val verified = verification.optJSONObject("results")
                    for (shortId in toCheck) {
                        val result = verified?.optJSONObject(shortId) ?: continue
                        checked[shortId] = result.optBoolean("eligible", false)
                    }
                }
            } catch (cancelled: CancellationException) { throw cancelled }
              catch (_: Exception) { /* يبقى تشغيل فيديوهات العطا متاحًا عند تعذر التحقق. */ }
        }
        shortEligibility = checked
        reelPosts = collected.distinctBy { it.optString("id") }
        reelCursor = next
    }

    // بحث متقدم من الخادم بفلتر النوع؛ النتائج تملأ users/posts نفسيهما
    // حتى تُرسم بطاقات الأشخاص والمنشورات الحالية كما هي.
    suspend fun loadAdvancedSearch() {
        val result = get(attaAdvancedSearchPath(search, searchType))
        users = result.arr("people")
        posts = result.arr("posts")
        advancedSearchActive = true
    }

    suspend fun load(which: String) {
        when (which) {
            "الرئيسية" -> {
                val page = FeedPages.fetch(::get)
                posts = FeedPages.merge(posts, page)
                notificationTargetPost?.let { previous ->
                    val target = try { get("/api/post?postId=${enc(previous.optString("id"))}").optJSONObject("post") }
                        catch (cancelled: CancellationException) { throw cancelled }
                        catch (_: Exception) { null }
                    notificationTargetPost = target
                    if (target != null) posts = listOf(target) + posts.filter { it.optString("id") != target.optString("id") }
                }
                homeCursor = page.nextCursor
                olderPageFailedCursor = null
                val accountToken = token
                scope.launch {
                    try { val latest = get("/api/notifications").arr("notifications"); if (token == accountToken) notifications = latest }
                    catch (cancelled: CancellationException) { throw cancelled }
                    catch (_: Exception) { }
                }
                // قصص الرئيسية بشكل فيسبوك: تُجلب دون حجب الموجز،
                // وفشلها لا يكسر المنشورات.
                scope.launch {
                    try { val latest = get("/api/stories").arr("stories"); if (token == accountToken) stories = latest }
                    catch (cancelled: CancellationException) { throw cancelled }
                    catch (_: Exception) { }
                }
            }
            "استكشاف" -> if (search.isNotBlank()) loadAdvancedSearch()
                else posts = get("/api/explore").arr("posts")
            // اقرأ منشورات أخرى عند الحاجة بدل الحكم على غياب الفيديو من أول عشر منشورات.
            "ريلز" -> {
                reelMoreError = ""
                collectUploadedReels(reset = true)
            }
            "الأصدقاء" -> { users = get("/api/users?q=${enc(search)}").arr("users"); friends = get("/api/friends").arr("friends"); requests = get("/api/friend-requests").arr("requests") }
            "الرسائل" -> {
                if (chatWith.isNotBlank()) {
                    // تحديث الخيط المفتوح: علّم القراءة فقط والتطبيق في المقدمة.
                    refreshConversation(chatWith)
                } else {
                    stories = get("/api/stories").arr("stories")
                    inboxLoading = true
                    try {
                        val people = get("/api/friends").arr("friends")
                        friends = people
                        val known = people.map { it.optString("username").lowercase() }
                        val peerIds = (recentChatPeers.toList() + known)
                            .filter { it.isNotBlank() && it != myUsername.lowercase() && !it.startsWith("g_") }
                            .distinct().take(50)
                        inboxPreviews = try {
                            val response = get("/api/inbox?peers=${enc(peerIds.joinToString(","))}")
                            val hidden = response.optJSONArray("hiddenPeers")
                            hiddenChatPeers = (0 until (hidden?.length() ?: 0)).map { hidden!!.optString(it) }.toSet()
                            val summaries = response.arr("summaries")
                            summaries.mapNotNull { summary ->
                                summary.optJSONObject("user")?.let {
                                    ChatPreview(it, summary.optJSONObject("lastMessage"),
                                        summary.optInt("unreadCount", 0).coerceAtLeast(0))
                                }
                            }
                        } catch (failure: AttaApiException) {
                            if (failure.statusCode != 404) throw failure
                            // للتوافق فقط عند وصول تحديث التطبيق قبل نشر الخادم؛
                            // لا تكرر أخطاء المصادقة أو الخادم على شكل N طلبات.
                            val byId = people.associateBy { it.optString("username").lowercase() }
                            peerIds.mapNotNull { id ->
                                val person = byId[id] ?: return@mapNotNull null
                                val last = try {
                                    // قائمة الرسائل فقط: بلا markRead حتى لا تُعلَّم
                                    // رسائل لم يفتحها المستخدم كمقروءة.
                                    get(conversationPath(enc(id), markRead = false)).arr("messages")
                                        .lastOrNull { it.optString("mediaType") != "call-signal" }
                                } catch (cancelled: CancellationException) { throw cancelled }
                                catch (_: Exception) { null }
                                ChatPreview(person, last)
                            }
                        }
                    } finally { inboxLoading = false }
                }
            }
            "القائمة" -> {
                // ارفض الوصول عند الفشل: لا تحتفظ بدور مالك قديم إذا أخفق التحديث.
                adminRole = ""
                val current = get("/api/me").optJSONObject("user")
                adminRole = current?.optString("role").orEmpty().trim().lowercase()
            }
            "الإشعارات" -> notifications = get("/api/notifications").arr("notifications")
            "المجموعات" -> groups = get("/api/groups").arr("groups")
            "الملف" -> {
                loadAccountScreen(::get, myUsername, account = ::applyAccount,
                    posts = { page -> ownPosts = FeedPages.merge(ownPosts, page); ownCursor = page.nextCursor })
                friends = get("/api/friends").arr("friends")
            }
            "المحفوظات" -> {
                val saved = get("/api/saved-posts")
                posts = saved.arr("posts")
                savedCollections = attaParseSavedCollections(saved)
            }
            "الإدارة" -> {
                // أعد التحقق من الدور لدى الخادم كلما فُتحت هذه الشاشة المقيّدة.
                adminRole = get("/api/me").optJSONObject("user")?.optString("role").orEmpty().trim().lowercase()
                if (adminRole in listOf("super_admin", "moderator")) {
                    adminSummary = get("/api/admin/summary")
                    val accounts = get("/api/admin/users?q=${enc(adminSearch)}")
                    adminUsers = accounts.arr("users")
                    adminNextOffset = if (accounts.isNull("nextOffset")) -1 else accounts.optInt("nextOffset", -1)
                    // أثناء إيقاف الحذف مؤقتًا لا تتاح إلا صلاحية المالك وقراءة الحسابات.
                    if (adminSummary.isNull("deletion")) {
                        adminPosts = get("/api/admin/posts?q=${enc(adminPostSearch)}").arr("posts")
                        adminReports = get("/api/admin/reports").arr("reports")
                        if (adminRole == "super_admin") deletionRequests = get("/api/admin/deletion-requests").arr("requests")
                    }
                } else {
                    adminSummary = JSONObject()
                    adminUsers = emptyList()
                    adminPosts = emptyList()
                    adminReports = emptyList()
                    deletionRequests = emptyList()
                    if (tab == "الإدارة") tab = "القائمة"
                }
            }
            "الخصوصية" -> deletionRequest = get("/api/account-deletion-request").optJSONObject("request")
            "أرشيفي" -> archivedPosts = get("/api/post-archive-list").arr("posts")
            "يوتيوب" -> {
                val recommendation = when (youtubeCategory) {
                    "أحاديث" -> "الشيخ سمير مصطفى دروس ومحاضرات"
                    "الأذكار" -> "أذكار الصباح والمساء حصن المسلم"
                    "رياضة" -> "كرة القدم ملخص مباريات"
                    "أخبار" -> "قناة الجزيرة أخبار اليوم"
                    else -> "الشيخ محمد صديق المنشاوي تلاوة القرآن الكريم"
                }
                val q = youtubeSearch.trim().ifBlank { recommendation }
                youtubeItems = withContext(Dispatchers.IO) {
                    api("/api/youtube?q=${enc(q)}")
                }.arr("items")
            }
        }
    }

    // يستخدم معالج الدعوات نفسه عبر WebSocket اللحظي واستطلاع HTTP المصادق عليهما.
    // لا ينبغي أن يؤدي انقطاع مؤقت عن المقبس إلى فقدان المكالمات الواردة.
    fun handleIncomingCallEvent(signal: JSONObject) {
        val kind = signal.optString("type")
        val sender = signal.optString("from").trim().lowercase()
        val callId = signal.optString("callId").trim()
        if (sender.isBlank() || sender == myUsername.lowercase() || callId.isBlank()) return
        if (kind == "call-request") {
            // قد تصل النسخ المكررة من FCM والمقبس وقائمة الاستطلاع.
            // وبالأخص لا يجوز لهذا المعالج إرسال رد «مشغول» ثانيًا
            // لمكالمة قُبلت بالفعل عبر إشعار الخلفية.
            if (activeCall?.callId == callId ||
                pendingPermissionCall?.callId == callId ||
                incomingCall?.callId == callId) {
                knownCalls.add(callId)
                return
            }
            val timestamp = signal.optLong("createdAt", signal.optLong("ts", 0L))
            val age = System.currentTimeMillis() - timestamp
            if (age !in 0..45000L || !knownCalls.add(callId)) return
            val invite = NativeCallSession(sender,
                if (signal.optString("callType") == "video") "video" else "audio", callId, true,
                displayName = signal.optString("fromName").trim(), invitedAt = timestamp)
            if (!WatchRoomController.active && !WatchRoomController.closing && activeCall == null && incomingCall == null && pendingPermissionCall == null) {
                incomingCall = invite
                sendCallRinging(invite) // Ringback only after the incoming dialog is created.
            } else sendCallResponse(invite, "busy")
        } else if (kind == "hangup" || kind == "call-reject") {
            val pending = incomingCall
            if (pending?.callId == callId && pending.peer.equals(sender, ignoreCase = true)) {
                AttaPush.dismiss(ctx, callId); incomingCall = null
            }
        }
    }

    // الإشعار الفوري مجرد تنبيه لإيقاظ التطبيق، وليس تجاوزًا للتحقق من
    // هوية المستخدم المسجل أو انتهاء المكالمة أو صلاحية الصداقة والإشارات.
    val activity = ctx as? MainActivity
    val incomingPush = activity?.incomingPush
    LaunchedEffect(incomingPush, token, myUsername) {
        val push = incomingPush ?: return@LaunchedEffect
        if (token.isBlank() || myUsername.isBlank()) return@LaunchedEffect
        activity.clearIncomingPush()
        if (push.to != myUsername.lowercase()) return@LaunchedEffect
        if (System.currentTimeMillis() - push.createdAt !in 0..45000L) {
            AttaPush.dismiss(ctx, push.callId)
            if (push.verified || push.action == AttaPush.ACTION_ACCEPT)
                featureMessage = "انتهت المكالمة الواردة. يمكنك الاتصال بالشخص من المحادثات."
            return@LaunchedEffect
        }
        // Confirm with the server before ringing or accepting. Accept always
        // re-verifies; a view of an already-verified pending call does not
        // need a second round trip. If verification is unavailable and the
        // call was never confirmed, drop the hint: the authenticated
        // WebSocket/poll queue will surface a real call on its own.
        val confirmed: PushCall = if (push.verified && push.action != AttaPush.ACTION_ACCEPT) push
        else {
            val verification = withContext(Dispatchers.IO) { AttaPush.verifyCall(ctx, push) }
            when (verification.status) {
                "verified" -> (verification.call ?: push.copy(verified = true))
                    .copy(action = push.action, displayName = push.displayName)
                "rejected" -> {
                    AttaPush.dismiss(ctx, push.callId)
                    if (push.action == AttaPush.ACTION_ACCEPT)
                        featureMessage = "انتهت المكالمة الواردة. يمكنك الاتصال بالشخص من المحادثات."
                    return@LaunchedEffect
                }
                else -> if (push.verified) push else return@LaunchedEffect
            }
        }
        AttaPush.rememberIncoming(ctx, confirmed)
        AttaPush.markCallAlerted(ctx, confirmed.callId)
        AttaPush.dismiss(ctx, confirmed.callId, ended = false)
        val session = NativeCallSession(confirmed.from, confirmed.type, confirmed.callId, incoming = true,
            displayName = confirmed.displayName, invitedAt = confirmed.createdAt,
            verified = confirmed.verified)
        if (confirmed.action == AttaPush.ACTION_ACCEPT) {
            acceptIncomingInvite(session)
        } else if (activeCall?.callId == confirmed.callId ||
            pendingPermissionCall?.callId == confirmed.callId ||
            incomingCall?.callId == confirmed.callId) {
            knownCalls.add(confirmed.callId) // An existing dialog/session already owns this ID.
        } else if ((WatchRoomController.active || WatchRoomController.closing) && knownCalls.add(confirmed.callId)) {
            AttaPush.dismiss(ctx, confirmed.callId)
            sendCallResponse(session, "busy")
        } else if (activeCall == null && incomingCall == null &&
            pendingPermissionCall == null && knownCalls.add(confirmed.callId)) {
            incomingCall = session
            sendCallRinging(session)
        }
    }

    // يجب ألا تترك المكالمات الفائتة أو المنتهية مربع المكالمة الواردة مشغولًا للأبد
    // إذا كانت الشاشة نائمة عند وصول إشارة الإلغاء.
    LaunchedEffect(incomingCall?.callId) {
        val invitation = incomingCall ?: return@LaunchedEffect
        delay(if (invitation.invitedAt > 0L) remainingIncomingCallMillis(invitation.invitedAt) else 45000L)
        if (incomingCall?.callId == invitation.callId) {
            incomingCall = null
            AttaPush.dismiss(ctx, invitation.callId)
        }
    }

    // إلغاء/انتهاء يصل عبر Push يغلق حوار الرنين فورًا بدل انتظار المهلة.
    // المقارنة بالمعرّف المعروض إلزامية: رفض busy لمكالمة أخرى يسجّل
    // معرّفها هي ولا يمسّ الحوار القائم.
    LaunchedEffect(Unit) {
        AttaPush.endedCallId.collect { endedId ->
            if (endedId.isBlank()) return@collect
            when (endedId) {
                incomingCall?.callId -> {
                    incomingCall = null
                    incomingVerifyMessage = ""
                    AttaPush.acknowledgeEndedCall(endedId)
                }
                activeCall?.callId -> {
                    // إنهاء من إشعار الخدمة المقدمة أو إلغاء Push أثناء مكالمة جارية.
                    activeCall = null
                    callMinimized = false
                    if (AttaPush.activeCallId == endedId) AttaPush.activeCallId = ""
                    AttaPush.acknowledgeEndedCall(endedId)
                }
                // انتهت أثناء طلب الإذن أو عرض المتابعة الصوتية: لا تفتحها.
                pendingPermissionCall?.callId, audioFallbackCall?.callId -> {
                    pendingPermissionCall = null
                    audioFallbackCall = null
                    if (AttaPush.activeCallId == endedId) AttaPush.activeCallId = ""
                    featureMessage = "انتهت المكالمة الواردة. يمكنك الاتصال بالشخص من المحادثات."
                    AttaPush.acknowledgeEndedCall(endedId)
                }
            }
        }
    }

    // مكالمة واردة والتطبيق مفتوح: تسليم التلميح لمسار الحوار الداخلي
    // وحده، من غير إشعار نظام heads-up فوق الحوار.
    LaunchedEffect(Unit) {
        AttaPush.incomingHint.collect { hint ->
            if (hint != null) {
                activity?.offerIncomingPush(hint)
                AttaPush.clearIncomingHint(hint.callId)
            }
        }
    }
    DisposableEffect(token, myUsername) {
        val owner = ctx as ComponentActivity
        var overlayAllowed = CallWindow.enabled(ctx)
        val observer = androidx.lifecycle.LifecycleEventObserver { _, event ->
            if (event == androidx.lifecycle.Lifecycle.Event.ON_RESUME && overlayAllowed != CallWindow.enabled(ctx)) {
                overlayAllowed = CallWindow.enabled(ctx)
                AttaPush.register(ctx.applicationContext, token, myUsername)
            }
        }
        owner.lifecycle.addObserver(observer)
        onDispose { owner.lifecycle.removeObserver(observer) }
    }
    val notificationPermission = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted -> if (granted) AttaPush.register(ctx.applicationContext, token, myUsername) }
    LaunchedEffect(token, myUsername, notificationsEnabled) {
        if (token.isNotBlank() && myUsername.isNotBlank() && notificationsEnabled) {
            if (android.os.Build.VERSION.SDK_INT >= 33 &&
                ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
            } else AttaPush.register(ctx.applicationContext, token, myUsername)
        }
    }
    // لا تنبيه تلقائي عند فتح التطبيق عن إذن الشاشة الكاملة (طلب عمر:
    // نافذة «معلومة» كانت تظهر أول ما يفتح الشاشة). خيار القائمة «إظهار
    // المكالمات والأذان على شاشة القفل» باقٍ ويعمل يدويًا عند الضغط عليه.
    LaunchedEffect(token) {
        if (token.isNotBlank()) {
            // احفظ الموافقة محليًا أيضًا: canNotify() تشترطها قبل تسجيل
            // الإشعارات، وبدون الحفظ المحلي يعود register() بصمت ولا يصل
            // توكن الجهاز إلى الخادم أبدًا.
            AttaPrivacy.accept(ctx)
            AttaPush.register(ctx.applicationContext, token, myUsername)
            try {
                post("/api/legal-consent", JSONObject().put("version", AttaPrivacy.VERSION).put("accepted", true))
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { /* The local choice still applies when the server is temporarily unavailable. */ }
        }
    }

    // بديل الواجهة الأمامية: استطلاع دعوات المكالمات الصغيرة كل ثلاث ثوانٍ فقط.
    // قائمة الخادم مصادق عليها، أحادية الاستخدام، ومحددة بهذا المستخدم.
    // يتولى FirebaseMessagingService التسليم في الخلفية عند إعدادها.
    LaunchedEffect(token, myUsername) {
        if (token.isBlank() || myUsername.isBlank()) return@LaunchedEffect
        while (isActive) {
            if ((ctx as ComponentActivity).lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.STARTED)) {
                try {
                    get("/api/call-signals").arr("signals").forEach { handleIncomingCallEvent(it) }
                } catch (cancelled: CancellationException) { throw cancelled }
                catch (_: Exception) { /* WebSocket is still the primary transport. */ }
            }
            delay(3000L)
        }
    }

    // يستقبل WebSocket واحد خفيف ومصادق عليه المكالمات الواردة في الواجهة الأمامية.
    // ولا يعمل نقل WebRTC إلا عند فتح شاشة المكالمة.
    LaunchedEffect(token) {
        if (token.isNotBlank()) NativeRtcCall.prewarmIce(token)
    }
    LaunchedEffect(token, myUsername) {
        if (token.isBlank() || myUsername.isBlank()) return@LaunchedEffect
        val socketClient = OkHttpClient.Builder().pingInterval(25, TimeUnit.SECONDS).build()
        try {
            while (isActive) {
                val done = CompletableDeferred<Unit>()
                val socket = socketClient.newWebSocket(
                    Request.Builder().url("wss://tawasol-alatta.omaratta077-4fd.workers.dev/ws")
                        .header("Authorization", "Bearer $token")
                        .header("X-App-Version", appVersionHeader()).build(),
                    object : WebSocketListener() {
                        override fun onMessage(webSocket: WebSocket, text: String) {
                            val msg = try { JSONObject(text) } catch (_: Exception) { return }
                            if (msg.optString("type") == "watch-room-signal") msg.optJSONObject("signal")?.let(WatchRoomController::signal)
                            if (msg.optString("type") in setOf("account-reset", "account-disabled", "account-deleted")) {
                                scope.launch { clearLocalSession() }
                                return
                            }
                            val signal = if (msg.optString("type") == "chat" && msg.optString("mediaType") == "call-signal")
                                try { JSONObject(msg.optString("media")).apply {
                                    if (!has("from")) put("from", msg.optString("from"))
                                    if (!has("to")) put("to", msg.optString("to"))
                                } } catch (_: Exception) { null }
                                else msg
                            if (signal?.optString("type") in setOf("call-request", "call-ringing", "call-accept", "offer", "answer", "ice", "hangup", "call-reject")) {
                                val packet = signal!!
                                scope.launch(Dispatchers.Main) {
                                    NativeRtcCall.deliverSignal(packet)
                                    if (packet.optString("type") in setOf("call-request", "hangup", "call-reject")) handleIncomingCallEvent(packet)
                                    if (packet.optString("type") in setOf("call-request", "hangup", "call-reject") && tab == "الرسائل" && token.isNotBlank()) {
                                        try { load("الرسائل") } catch (_: Exception) { }
                                    }
                                }
                            } else if (msg.optString("type") == "chat" && msg.optString("mediaType") != "call-signal") {
                                val from = msg.optString("from").lowercase()
                                val to = msg.optString("to").lowercase()
                                scope.launch(Dispatchers.Main) {
                                    val peer = if (from == myUsername.lowercase()) to else from
                                    if (peer.isNotBlank()) rememberChatPeer(peer)
                                    val opened = chatWith.lowercase()
                                    if (tab == "الرسائل" && opened.isNotBlank() && peer == opened) {
                                        try { refreshConversation(opened) }
                                        catch (_: Exception) { }
                                    } else if (tab == "الرسائل" && chatWith.isBlank()) {
                                        try { load("الرسائل") } catch (_: Exception) { }
                                    }
                                }
                            } else if (msg.optString("type") == "chat-deleted") {
                                scope.launch(Dispatchers.Main) {
                                    if (tab == "الرسائل") runCatching { load("الرسائل") }
                                }
                            } else if (msg.optString("type") == "new-post") {
                                scope.launch(Dispatchers.Main) {
                                    runCatching { notifications = get("/api/notifications").arr("notifications") }
                                    android.widget.Toast.makeText(ctx, "نشر ${msg.optString("fromName", "مستخدم")} منشورًا جديدًا", android.widget.Toast.LENGTH_LONG).show()
                                }
                            } else if (msg.optString("type") in setOf("friend-request", "friend-accepted", "friends-changed")) {
                                scope.launch(Dispatchers.Main) {
                                    try {
                                        friends = get("/api/friends").arr("friends")
                                        requests = get("/api/friend-requests").arr("requests")
                                        notifications = get("/api/notifications").arr("notifications")
                                        if (tab == "الأصدقاء") users = get("/api/users?q=${enc(search)}").arr("users")
                                        if (tab == "الرسائل" && chatWith.isBlank()) load("الرسائل")
                                        if (profilePeer.isNotBlank()) publicProfile = get("/api/profile-public?username=${enc(profilePeer)}")
                                    } catch (_: Exception) { }
                                }
                            }
                        }
                        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { done.complete(Unit) }
                        override fun onFailure(webSocket: WebSocket, t: Throwable, response: okhttp3.Response?) { done.complete(Unit) }
                    }
                )
                try { done.await() } finally { socket.close(1000, "closing") }
                delay(2500)
            }
        } finally { socketClient.dispatcher.executorService.shutdown() }
    }
    LaunchedEffect(tab, search, searchType, token) {
        if (token.isBlank()) return@LaunchedEffect
        if (tab == "الأصدقاء") {
            delay(320)
            try { users = get("/api/users?q=${enc(search.trim())}").arr("users") }
            catch (_: Exception) { users = emptyList() }
        } else if (tab == "استكشاف") {
            delay(320)
            try {
                if (search.isNotBlank()) loadAdvancedSearch()
                else if (advancedSearchActive) {
                    // مسح البحث يرجع لاستكشاف الافتراضي وأشخاصه.
                    advancedSearchActive = false
                    posts = get("/api/explore").arr("posts")
                    users = get("/api/users?q=").arr("users")
                } else {
                    users = get("/api/users?q=").arr("users")
                }
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { /* تبقى النتائج الحالية عند تعثر البحث */ }
        }
    }
    fun refresh() = task { load(tab) }
    fun openNativeNotification(n: JSONObject) = task {
        val id = n.optString("id")
        if (id.isNotBlank()) post("/api/notifications/read-one", JSONObject().put("notificationId", id))
        val postId = n.optString("postId")
        if (postId.isNotBlank()) {
            val target = get("/api/post?postId=${enc(postId)}").getJSONObject("post")
            notificationTargetPost = target
            tab = "الرئيسية"
            posts = listOf(target) + posts.filter { it.optString("id") != postId }
            homeScrollTarget = 1; homeFirstPostRequest++
        } else if (n.optString("type") == "friend-request") {
            tab = "الأصدقاء"; load(tab)
        } else if (n.optString("type") in listOf("friend-accepted", "follow")) {
            openPublicProfile(n.optString("from"))
        }
        notifications = notifications.map { if (it.optString("id") == id) JSONObject(it.toString()).put("read", true) else it }
    }
    val notificationEvent = (ctx as? MainActivity)?.requestedNotificationEvent
    LaunchedEffect(notificationEvent, token) {
        if (token.isNotBlank() && notificationEvent != null) {
            try {
                val list = get("/api/notifications").arr("notifications")
                notifications = list
                list.firstOrNull { it.optString("id") == notificationEvent }?.let { openNativeNotification(it) }
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (e: Exception) { featureMessage = e.message ?: "تعذر فتح الإشعار" }
            finally { (ctx as? MainActivity)?.clearNotificationEvent() }
        }
    }

    fun navigate(destination: String) {
        notificationTargetPost = null
        val resolved = resolvedNativeDestination(destination)
        if (resolved != destination) {
            if (tab != resolved) { visited.add(tab); tab = resolved }
            return
        }
        // لا يرى لوحة الإدارة ولا يفتحها إلا المالك الذي تم التحقق منه؛ وتتحقق واجهات الخادم من ذلك أيضًا.
        if (destination == "الإدارة" && adminRole !in listOf("super_admin", "moderator")) return
        if (destination == "الرئيسية" && token.isNotBlank()) {
            // تعرض الرئيسية دائمًا أول منشور في الموجز، حتى إذا كانت مفتوحة بالفعل.
            // ينفذ LaunchedEffect التمرير بعد تركيب الرئيسية فعليًا.
            homeScrollTarget = 1
            homeFirstPostRequest++
            if (tab == destination) {
                homeRefreshRequest++
                return
            }
        }
        if (destination == "القائمة" && tab != "القائمة") {
            // اعرض أدوات المالك أو المشرف فقط بعد أن تتحقق /api/me من الجلسة.
            adminRole = ""
        }
        if (tab != destination) { visited.add(tab); tab = destination }
    }
    fun openHomeComposer() {
        // يجب أن يُبقي إرفاق المصحف أو YouTube مربع الكتابة ظاهرًا
        // حتى الضغط على نشر؛ أما الضغط الصريح على الرئيسية فيعود لأول منشور.
        navigate("الرئيسية")
        homeScrollTarget = 0
        homeFirstPostRequest++
    }
    fun openChat(peer: String) {
        val id = peer.trim().lowercase()
        if (id.isBlank() || id == myUsername.lowercase()) return
        rememberChatPeer(id)
        chatWith = id
        // صفّر شارة غير المقروء محليًا فور الفتح؛ الجلب التالي بـmarkRead=1
        // يصفّرها على الخادم فتعود القائمة نظيفة عند الرجوع.
        inboxPreviews = inboxPreviews.map {
            if (it.username.equals(id, ignoreCase = true) && it.unreadCount > 0)
                it.copy(unreadCount = 0) else it
        }
        chatText = ""
        messages = emptyList()
        activeChatPerson = friends.firstOrNull { it.optString("username").equals(id, true) }
            ?: inboxPreviews.firstOrNull { it.username.equals(id, true) }?.user
        navigate("الرسائل")
        scope.launch {
            try {
                refreshConversation(id)
                if (activeChatPerson == null || activeChatPerson?.optString("fullName").isNullOrBlank()) {
                    val person = get("/api/profile-public?username=${enc(id)}").optJSONObject("user")
                    if (chatWith == id && person != null) activeChatPerson = person
                }
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (e: Exception) { if (chatWith == id) error = e.message ?: "تعذر تحميل المحادثة" }
        }
    }
    fun updateFriend(target: String, action: String) {
        val id = target.trim().lowercase()
        if (id.isBlank() || id == myUsername.lowercase()) return
        task {
            if (action == "request") post("/api/friend-request", JSONObject().put("username", id))
            else post("/api/friend-action", JSONObject().put("username", id).put("action", action))
            friends = get("/api/friends").arr("friends")
            requests = get("/api/friend-requests").arr("requests")
            if (tab == "الأصدقاء") users = get("/api/users?q=${enc(search)}").arr("users")
            if (profilePeer == id) publicProfile = get("/api/profile-public?username=${enc(id)}")
            if (tab == "الرسائل" && chatWith.isBlank()) load("الرسائل")
        }
    }
    BackHandler(enabled = token.isNotBlank()) {
        when {
            profilePeer.isNotBlank() -> { profilePeer = ""; publicProfile = null }
            tab == "الرسائل" && chatWith.isNotBlank() -> {
                chatWith = ""; messages = emptyList()
                task { load("الرسائل") }
            }
            visited.isNotEmpty() -> tab = visited.removeAt(visited.lastIndex)
            tab != "الرئيسية" -> tab = "الرئيسية"
            else -> confirmExit = true
        }
    }
    if (confirmExit) AlertDialog(
        onDismissRequest = { confirmExit = false },
        title = { Text(AttaLocale.tr("إغلاق AL-ATTA؟")) },
        text = { Text(AttaLocale.tr("هل تريد الخروج من التطبيق؟")) },
        confirmButton = { TextButton(onClick = { confirmExit = false; (ctx as? ComponentActivity)?.finish() }) { Text(AttaLocale.tr("خروج")) } },
        dismissButton = { TextButton(onClick = { confirmExit = false }) { Text(AttaLocale.tr("إلغاء")) } }
    )
    if (confirmLogout) AlertDialog(
        onDismissRequest = { confirmLogout = false },
        containerColor = Panel,
        titleContentColor = GoldLight,
        textContentColor = White,
        title = { Text(AttaLocale.tr("تسجيل الخروج")) },
        text = { Text(AttaLocale.tr("هل تريد تسجيل الخروج من حسابك على هذا الجهاز؟")) },
        confirmButton = {
            TextButton(onClick = {
                confirmLogout = false
                AttaPush.unregister(ctx.applicationContext, token)
                clearLocalSession()
            }) { Text(AttaLocale.tr("تسجيل الخروج"), color = GoldLight) }
        },
        dismissButton = { TextButton(onClick = { confirmLogout = false }) { Text(AttaLocale.tr("إلغاء"), color = White) } }
    )
    legalDocument?.let { LegalDocument(it) { legalDocument = null } }
    reportTarget?.let { target -> AlertDialog(
        onDismissRequest = { if (!busy) reportTarget = null }, containerColor = Panel,
        title = { Text(AttaLocale.tr("الإبلاغ عن محتوى أو حساب"), color = GoldLight) },
        text = { Column {
            Text(AttaLocale.tr("راجع سبب البلاغ. ستطّلع عليه الإدارة لاتخاذ الإجراء المناسب. لا تضع كلمات مرور أو بيانات خاصة."), color = White)
            OutlinedTextField(reportReason, { reportReason = it.take(500) }, label = { Text(AttaLocale.tr("سبب الإبلاغ")) }, minLines = 3, shape = RoundedCornerShape(AttaSizes.fieldRadius), textStyle = androidx.compose.ui.text.TextStyle(fontSize = AttaSizes.inputFontSize), modifier = Modifier.fillMaxWidth().heightIn(min = AttaSizes.fieldMinHeight))
        } },
        confirmButton = { TextButton(enabled = !busy && reportReason.trim().length >= 3, onClick = { task {
            val result = post("/api/report", JSONObject().put("targetType", target.first).put("targetId", target.second).put("reason", reportReason.trim()))
            reportTarget = null; reportReason = ""
            featureMessage = if (result.optBoolean("alreadyReported")) "البلاغ موجود بالفعل وقيد المراجعة" else "تم إرسال البلاغ إلى الإدارة"
        } }) { Text(AttaLocale.tr("إرسال البلاغ"), color = GoldLight) } },
        dismissButton = { TextButton(onClick = { reportTarget = null }) { Text(AttaLocale.tr("إلغاء")) } }
    ) }
    if (changePasswordDialog) AlertDialog(
        onDismissRequest = { changePasswordDialog = false; currentPassword = ""; nextPassword = ""; nextPasswordAgain = "" },
        title = { Text(AttaLocale.tr("تغيير كلمة السر"), color = GoldLight) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                PremiumAuthTextField(currentPassword, { currentPassword = it }, "كلمة المرور الحالية", password = true)
                PremiumAuthTextField(nextPassword, { nextPassword = it }, "كلمة المرور الجديدة", password = true)
                PremiumAuthTextField(nextPasswordAgain, { nextPasswordAgain = it }, "تأكيد كلمة المرور الجديدة", password = true)
            }
        },
        confirmButton = {
            TextButton(onClick = {
                task {
                    post("/api/change-password", JSONObject()
                        .put("oldPassword", currentPassword)
                        .put("newPassword", nextPassword)
                        .put("confirmPassword", nextPasswordAgain))
                    currentPassword = ""; nextPassword = ""; nextPasswordAgain = ""
                    changePasswordDialog = false
                    token = ""; prefs.edit().clear().apply()
                    featureMessage = "تم تغيير كلمة المرور. سجل الدخول بكلمة المرور الجديدة."
                }
            }, enabled = !busy && currentPassword.isNotBlank() && nextPassword.length >= 8 && nextPassword == nextPasswordAgain) {
                Text(AttaLocale.tr("حفظ"), color = GoldLight)
            }
        },
        dismissButton = { TextButton(onClick = { changePasswordDialog = false }) { Text(AttaLocale.tr("إلغاء")) } }
    )
    incomingCall?.let { invitation ->
        var callerName by remember(invitation.callId) { mutableStateOf(
            invitation.displayName.ifBlank {
                friends.firstOrNull { it.optString("username").equals(invitation.peer, true) }?.name() ?: "مستخدم"
            }) }
        LaunchedEffect(invitation.peer) {
            runCatching { get("/api/profile-public?username=${enc(invitation.peer)}").optJSONObject("user")?.name() }
                .getOrNull()?.takeIf { it.isNotBlank() }?.let { callerName = it }
        }
        // invitedAt الحقيقي وverified كما في الجلسة: الرنين لا يمدد المهلة
        // ولا يستبدل دعوة موثّقة محفوظة.
        IncomingCallRingtone(PushCall(invitation.peer, myUsername.lowercase(), invitation.callId,
            invitation.type,
            invitation.invitedAt.takeIf { it > 0L } ?: System.currentTimeMillis(),
            AttaPush.ACTION_VIEW, callerName, verified = invitation.verified))
        IncomingCallDialog(callerName, invitation.type,
            onClick = {
                // تحقق خادم حديث قبل فتح الميك/الكاميرا: عند unavailable
                // لا تُفتح الوسائط ويبقى الحوار لرسالة إعادة المحاولة.
                if (verifyingIncomingCallId != invitation.callId) {
                    verifyingIncomingCallId = invitation.callId
                    incomingVerifyMessage = ""
                    scope.launch {
                        val verification = withContext(Dispatchers.IO) {
                            AttaPush.verifyCall(ctx, PushCall(invitation.peer,
                                myUsername.lowercase(), invitation.callId, invitation.type,
                                invitation.invitedAt.takeIf { it > 0L }
                                    ?: System.currentTimeMillis(),
                                AttaPush.ACTION_ACCEPT, callerName,
                                verified = invitation.verified))
                        }
                        if (verifyingIncomingCallId == invitation.callId)
                            verifyingIncomingCallId = ""
                        when (verification.status) {
                            "verified" -> if (incomingCall?.callId == invitation.callId) {
                                val confirmed = verification.call
                                acceptIncomingInvite(invitation.copy(
                                    type = confirmed?.type ?: invitation.type,
                                    displayName = callerName,
                                    invitedAt = confirmed?.createdAt?.takeIf { it > 0L }
                                        ?: invitation.invitedAt,
                                    verified = true))
                            }
                            "rejected" -> if (incomingCall?.callId == invitation.callId) {
                                incomingCall = null
                                AttaPush.dismiss(ctx, invitation.callId)
                                featureMessage = "انتهت المكالمة الواردة. يمكنك الاتصال بالشخص من المحادثات."
                            }
                            else -> if (incomingCall?.callId == invitation.callId)
                                incomingVerifyMessage =
                                    "تعذر التحقق من المكالمة الآن — تحقق من اتصالك بالإنترنت ثم اضغط «رد» للمحاولة مجددًا."
                        }
                    }
                }
            },
            onReject = { sendCallResponse(invitation, "rejected"); incomingCall = null })
        if (incomingVerifyMessage.isNotBlank()) AlertDialog(
            onDismissRequest = { incomingVerifyMessage = "" },
            title = { Text(AttaLocale.tr("تعذر التحقق من المكالمة")) },
            text = { Text(incomingVerifyMessage) },
            confirmButton = {
                TextButton(onClick = { incomingVerifyMessage = "" }) {
                    Text(AttaLocale.tr("حسنًا"))
                }
            }
        )
    }

    audioFallbackCall?.let { fallback ->
        fun cancelAudioFallback() {
            audioFallbackCall = null
            if (AttaPush.activeCallId == fallback.callId) AttaPush.activeCallId = ""
            if (fallback.incoming) sendCallResponse(fallback, "permission-denied")
        }
        AlertDialog(
            onDismissRequest = { cancelAudioFallback() },
            title = { Text(AttaLocale.tr("الكاميرا غير مسموح بها")) },
            text = { Text("لم يتم السماح بالكاميرا، لكن الميكروفون مسموح. يمكنك المتابعة بمكالمة صوتية فقط.") },
            confirmButton = {
                TextButton(onClick = {
                    audioFallbackCall = null
                    AttaPush.activeCallId = fallback.callId
                    activeCall = fallback.copy(type = "audio")
                    callMinimized = false
                }) { Text(AttaLocale.tr("متابعة صوتية")) }
            },
            dismissButton = {
                TextButton(onClick = { cancelAudioFallback() }) {
                    Text(AttaLocale.tr("إلغاء المكالمة"))
                }
            }
        )
    }
    if (featureMessage.isNotBlank()) AlertDialog(
        onDismissRequest = { featureMessage = "" },
        title = { Text(AttaLocale.tr("معلومة")) }, text = { Text(featureMessage) },
        confirmButton = {
            if (featureMessage.contains("الأذونات")) TextButton(onClick = {
                val intent = Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:${ctx.packageName}"))
                ctx.startActivity(intent)
                featureMessage = ""
            }) { Text(AttaLocale.tr("فتح إعدادات الأذونات")) }
            else TextButton(onClick = { featureMessage = "" }) { Text(AttaLocale.tr("حسنًا")) }
        },
        dismissButton = { TextButton(onClick = { featureMessage = "" }) { Text(AttaLocale.tr("إغلاق")) } }
    )
    youtubeShareSelection?.let { (shareId, shareTitle) ->
        AlertDialog(
            onDismissRequest = {
                if (!youtubeShareChecking) youtubeShareSelection = null
            },
            containerColor = Panel,
            titleContentColor = GoldLight,
            textContentColor = White,
            shape = RoundedCornerShape(22.dp),
            title = { Text(AttaLocale.tr("مشاركة فيديو يوتيوب"), fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(9.dp)) {
                    Text(shareTitle.ifBlank { "فيديو يوتيوب" }, color = White,
                        maxLines = 2, overflow = TextOverflow.Ellipsis, fontSize = 13.sp)
                    Text(AttaLocale.tr("اختر مكان ظهور الفيديو في العطا"), color = Muted, fontSize = 12.sp)
                    OutlinedButton(
                        enabled = !youtubeShareChecking,
                        onClick = {
                            youtubeShareSelection = null
                            youtubePlayRequested = false
                            activeYoutubePostId = ""
                            youtubePostDraftId = shareId
                            youtubePostDraftTitle = shareTitle
                            youtubePostDraftIsShort = false
                            openHomeComposer()
                        },
                        modifier = Modifier.fillMaxWidth(),
                        border = BorderStroke(1.dp, Gold),
                        shape = RoundedCornerShape(14.dp)
                    ) {
                        SiteIcon("file-text", tint = GoldLight, size = 20.dp)
                        Spacer(Modifier.width(8.dp))
                        Text(AttaLocale.tr("مشاركة كمنشور"), color = GoldLight)
                    }
                    Button(
                        enabled = !youtubeShareChecking,
                        onClick = {
                            youtubeShareChecking = true
                            task {
                                try {
                                    val verification = withContext(Dispatchers.IO) {
                                        api("/api/youtube-short?id=${enc(shareId)}")
                                    }
                                    youtubeShareSelection = null
                                    if (verification.optBoolean("ok") &&
                                        verification.optBoolean("eligible", false)) {
                                        youtubePlayRequested = false
                                        activeYoutubePostId = ""
                                        youtubePostDraftId = shareId
                                        youtubePostDraftTitle = shareTitle
                                        youtubePostDraftIsShort = true
                                        openHomeComposer()
                                    } else {
                                        featureMessage = "الفيديو غير متاح للتضمين بواسطة يوتيوب؛ يمكنك مشاركته كمنشور عادي."
                                    }
                                } catch (cancelled: CancellationException) {
                                    throw cancelled
                                } catch (e: Exception) {
                                    youtubeShareSelection = null
                                    featureMessage = e.message ?: "تعذر التحقق من الفيديو للريلز"
                                } finally {
                                    youtubeShareChecking = false
                                }
                            }
                        },
                        modifier = Modifier.fillMaxWidth(),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = Gold, contentColor = Color.White),
                        shape = RoundedCornerShape(14.dp)
                    ) {
                        if (youtubeShareChecking) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(18.dp), strokeWidth = 2.dp,
                                color = Color.White)
                        } else SiteIcon("video", tint = Color.White, size = 20.dp)
                        Spacer(Modifier.width(8.dp))
                        Text(if (youtubeShareChecking) "جارٍ التحقق من الفيديو…" else "مشاركة في الريلز")
                    }
                    Text(AttaLocale.tr("يسمح الريلز بالفيديوهات الطويلة أيضًا ما دام يوتيوب يسمح بالتضمين."),
                        color = Muted, fontSize = 11.sp)
                }
            },
            confirmButton = {
                TextButton(onClick = { youtubeShareSelection = null },
                    enabled = !youtubeShareChecking) {
                    Text(AttaLocale.tr("إلغاء"), color = GoldLight)
                }
            }
        )
    }
    if (showStoryComposer) AlertDialog(
        onDismissRequest = { showStoryComposer = false },
        containerColor = Panel,
        titleContentColor = GoldLight,
        textContentColor = White,
        shape = RoundedCornerShape(24.dp),
        title = { Text(AttaLocale.tr("إضافة قصة ✨"), fontWeight = FontWeight.Bold) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(AttaLocale.tr("شارك نصًا أو صورة أو فيديو"), color = Muted, fontSize = 14.sp)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TextButton(enabled = !busy, onClick = { storyImagePicker.launch("image/*") }) { Text(AttaLocale.tr("صورة"), color = GoldLight) }
                    TextButton(enabled = !busy, onClick = { storyVideoPicker.launch("video/*") }) { Text(AttaLocale.tr("فيديو"), color = GoldLight) }
                    if (storyMediaUri != null) TextButton(enabled = !busy, onClick = { storyMediaUri = null; storyMediaType = "" }) { Text(AttaLocale.tr("إزالة"), color = Muted) }
                }
                if (storyMediaUri != null) Text(if (storyMediaType == "video") "تم اختيار فيديو" else "تم اختيار صورة", color = GoldLight)
                OutlinedTextField(
                    value = storyText, onValueChange = { storyText = it },
                    label = { Text(AttaLocale.tr("اكتب قصتك"), color = Muted) },
                    textStyle = androidx.compose.ui.text.TextStyle(color = White, fontSize = AttaSizes.inputFontSize),
                    minLines = 3,
                    modifier = Modifier.fillMaxWidth().heightIn(min = AttaSizes.fieldMinHeight),
                    shape = RoundedCornerShape(AttaSizes.fieldRadius),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = Gold, unfocusedBorderColor = Border,
                        focusedTextColor = White, unfocusedTextColor = White, cursorColor = Gold,
                        focusedLabelColor = GoldLight, unfocusedLabelColor = Muted)
                )
            }
        },
        confirmButton = {
            TextButton(onClick = {
                val text = storyText.trim()
                val uri = storyMediaUri
                val type = storyMediaType
                task {
                    val url = if (uri != null) withContext(Dispatchers.IO) {
                        val mime = ctx.contentResolver.getType(uri) ?: if (type == "video") "video/mp4" else "image/jpeg"
                        uploadChatMedia(ctx, token, uri, mime, type)
                    } else ""
                    post("/api/stories", JSONObject().put("text", text).put("media", url).put("mediaType", type))
                    storyText = ""; storyMediaUri = null; storyMediaType = ""
                    showStoryComposer = false
                    load("الرسائل")
                }
            }, enabled = !busy && (storyText.isNotBlank() || storyMediaUri != null)) {
                Text(if (busy) "جارٍ النشر…" else "نشر القصة", color = GoldLight)
            }
        },
        dismissButton = { TextButton(onClick = { showStoryComposer = false }) { Text(AttaLocale.tr("إلغاء"), color = Muted) } }
    )
    selectedStory?.let { st ->
        var storyAudience by remember(st.optString("id")) { mutableStateOf("") }
        LaunchedEffect(st.optString("id")) {
            try {
                val seen = post("/api/story-view", JSONObject().put("id", st.optString("id"))).optJSONArray("viewers")
                if (seen != null) storyAudience = "المشاهدات المسجلة (" + seen.length() + ") " +
                    (0 until minOf(20, seen.length())).joinToString("، ") { seen.optString(it) }
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { }
        }
        AlertDialog(
            onDismissRequest = { selectedStory = null },
            containerColor = Panel, titleContentColor = GoldLight,
            textContentColor = White, shape = RoundedCornerShape(24.dp),
            title = { Text(st.optJSONObject("authorInfo")?.name() ?: "قصة", fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(st.optString("text"), color = White, fontSize = 18.sp, lineHeight = 28.sp)
                    if (storyAudience.isNotBlank()) Text(storyAudience, color = GoldLight, fontSize = 13.sp)
                    val storyMedia = media(st.optString("media"))
                    if (storyMedia.isNotBlank()) {
                        if (st.optString("mediaType") == "video" || storyMedia.contains(".mp4", true)) NativeVideo(storyMedia)
                        else ProfileMediaImage(storyMedia, "القصة", Modifier.fillMaxWidth().heightIn(max = 280.dp), contentScale = ContentScale.Fit)
                    }
                }
            },
            confirmButton = { TextButton(onClick = { selectedStory = null }) { Text(AttaLocale.tr("إغلاق"), color = GoldLight) } },
            dismissButton = {
                if (attaIsMyStory(st, myUsername)) TextButton(
                    enabled = !busy, onClick = { confirmStoryDelete = true }) {
                    Text(AttaLocale.tr("حذف قصتي"), color = Color(0xFFE41E3F))
                }
            }
        )
    }
    if (confirmStoryDelete) AlertDialog(
        onDismissRequest = { confirmStoryDelete = false },
        containerColor = Panel, titleContentColor = GoldLight, textContentColor = White,
        shape = RoundedCornerShape(24.dp),
        title = { Text(AttaLocale.tr("حذف القصة؟"), fontWeight = FontWeight.Bold) },
        text = { Text(AttaLocale.tr("ستختفي قصتك من عند الجميع ولا يمكن التراجع."), color = Muted) },
        confirmButton = {
            TextButton(enabled = !busy, onClick = {
                val storyId = selectedStory?.optString("id").orEmpty()
                confirmStoryDelete = false
                task {
                    post("/api/story-delete", JSONObject().put("id", storyId))
                    stories = stories.filterNot { it.optString("id") == storyId }
                    selectedStory = null
                    featureMessage = "تم حذف قصتك"
                }
            }) { Text(AttaLocale.tr("حذف"), color = Color(0xFFE41E3F), fontWeight = FontWeight.Bold) }
        },
        dismissButton = { TextButton(onClick = { confirmStoryDelete = false }) {
            Text(AttaLocale.tr("إلغاء"), color = Muted)
        } }
    )
    // حوارات حزمة المزايا الثالثة: مجموعات المحفوظة وتخصيص التنبيهات.
    assignCollectionPost?.let { target ->
        AttaAssignCollectionDialog(
            collections = savedCollections,
            currentId = attaPostCollectionId(target),
            onDismiss = { assignCollectionPost = null },
            onAssign = { collectionId ->
                assignCollectionPost = null
                task {
                    post("/api/saved-collections-assign", JSONObject()
                        .put("postId", target.optString("id"))
                        .put("collectionId", collectionId ?: JSONObject.NULL))
                    load("المحفوظات")
                    featureMessage = if (collectionId == null)
                        "أُخرج المنشور من مجموعته" else "نُقل المنشور إلى المجموعة"
                }
            },
            onCreateNew = { showCreateCollection = true }
        )
    }
    if (showCreateCollection) AttaCreateCollectionDialog(
        onDismiss = { showCreateCollection = false },
        onCreate = { name ->
            showCreateCollection = false
            task {
                post("/api/saved-collections", JSONObject().put("name", name))
                load("المحفوظات")
                featureMessage = "تم إنشاء مجموعة «$name»"
            }
        }
    )
    if (confirmDeleteCollection) AlertDialog(
        onDismissRequest = { confirmDeleteCollection = false },
        containerColor = Panel, titleContentColor = GoldLight, textContentColor = White,
        shape = RoundedCornerShape(24.dp),
        title = { Text(AttaLocale.tr("حذف المجموعة؟"), fontWeight = FontWeight.Bold) },
        text = { Text(AttaLocale.tr("ستُحذف المجموعة وتبقى منشوراتها محفوظة بدون مجموعة."), color = Muted) },
        confirmButton = {
            TextButton(enabled = !busy, onClick = {
                val collectionId = savedCollectionFilter
                confirmDeleteCollection = false
                savedCollectionFilter = "all"
                task {
                    post("/api/saved-collections-delete", JSONObject().put("id", collectionId))
                    load("المحفوظات")
                    featureMessage = "تم حذف المجموعة"
                }
            }) { Text(AttaLocale.tr("حذف"), color = Color(0xFFE41E3F), fontWeight = FontWeight.Bold) }
        },
        dismissButton = { TextButton(onClick = { confirmDeleteCollection = false }) {
            Text(AttaLocale.tr("إلغاء"), color = Muted)
        } }
    )
    if (showNotificationPrefs) AttaNotificationPrefsDialog(
        get = ::get,
        post = ::post,
        onDismiss = { showNotificationPrefs = false },
        onMessage = { featureMessage = it }
    )
    adminPasswordAction?.let { action ->
        AlertDialog(onDismissRequest = { adminPasswordAction = null; adminProtectionPassword = "" },
            containerColor = Panel, title = { Text(AttaLocale.tr("كلمة حماية الإدارة"), color = GoldLight) },
            text = { Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(AttaLocale.tr("كلمة حذف الحسابات المحفوظة في حساب المدير. اكتبها لكل عملية حذف."), color = Muted, fontSize = 12.sp)
                PremiumAuthTextField(adminProtectionPassword, { adminProtectionPassword = it.take(128) }, "كلمة الحماية", password = true)
            } },
            confirmButton = { TextButton(enabled = adminProtectionPassword.isNotBlank(), onClick = {
                val secret = adminProtectionPassword; adminProtectionPassword = ""; adminPasswordAction = null; action(secret)
            }) { Text(AttaLocale.tr("تأكيد"), color = GoldLight) } },
            dismissButton = { TextButton(onClick = { adminPasswordAction = null; adminProtectionPassword = "" }) { Text(AttaLocale.tr("إلغاء")) } })
    }
    if (adminEditUser.isNotBlank() || adminEditPost.isNotBlank()) AlertDialog(
        onDismissRequest = { adminEditUser = ""; adminEditPost = "" }, containerColor = Panel,
        title = { Text(if (adminEditUser.isNotBlank()) "تعديل اسم الحساب" else "تعديل المنشور", color = GoldLight) },
        text = { OutlinedTextField(if (adminEditUser.isNotBlank()) adminEditUserName else adminEditPostText,
            { if (adminEditUser.isNotBlank()) adminEditUserName = it.take(60) else adminEditPostText = it.take(50000) },
            modifier = Modifier.fillMaxWidth().heightIn(min = AttaSizes.fieldMinHeight), shape = RoundedCornerShape(AttaSizes.fieldRadius), textStyle = androidx.compose.ui.text.TextStyle(fontSize = AttaSizes.inputFontSize), label = { Text(AttaLocale.tr("النص الجديد")) }) },
        confirmButton = { TextButton(onClick = {
            val username = adminEditUser; val id = adminEditPost; val name = adminEditUserName; val text = adminEditPostText
            adminEditUser = ""; adminEditPost = ""
            task {
                post("/api/admin/action", JSONObject().put("action", if (username.isNotBlank()) "update_user" else "update_post")
                    .put("username", username).put("postId", id).put("displayName", name).put("text", text))
                load("الإدارة")
            }
        }) { Text(AttaLocale.tr("حفظ"), color = GoldLight) } },
        dismissButton = { TextButton(onClick = { adminEditUser = ""; adminEditPost = "" }) { Text(AttaLocale.tr("إلغاء")) } }
    )
    editingPost?.let { target ->
        val targetId = target.optString("id")
        AttaEditPostDialog(
            initialText = target.optString("text"),
            hasOtherContent = target.optString("image").isNotBlank() ||
                target.optString("video").isNotBlank() ||
                target.optJSONObject("poll") != null ||
                target.optJSONObject("sharedPost") != null,
            onDismiss = { editingPost = null },
            onSave = { newText ->
                val response = try {
                    post("/api/post-edit", JSONObject()
                        .put("postId", targetId).put("text", newText))
                } catch (e: Exception) {
                    throw IllegalStateException(arabicApiError(e,
                        "تعذر حفظ تعديل المنشور؛ تحقق من الاتصال وحاول مجددًا."))
                }
                val updated = response.optJSONObject("post")
                    ?: JSONObject(target.toString()).put("text", newText)
                        .put("editedAt", System.currentTimeMillis())
                posts = replacePostInList(posts, updated)
                ownPosts = replacePostInList(ownPosts, updated)
                publicPosts = replacePostInList(publicPosts, updated)
                featureMessage = "تم حفظ تعديل المنشور"
            }
        )
    }
    if (showSchedulePicker) {
        AttaSchedulePickerDialog(
            initialPublishAtMillis = scheduledPublishAt,
            onDismiss = { showSchedulePicker = false },
            onPick = { publishAt ->
                scheduledPublishAt = publishAt
                showSchedulePicker = false
            }
        )
    }
    if (showScheduledPosts) {
        AttaScheduledPostsDialog(
            scheduled = scheduledPosts,
            loading = scheduledLoading,
            failure = scheduledFailure,
            onDismiss = { showScheduledPosts = false },
            onRefresh = { scope.launch { refreshScheduledPosts() } },
            onCancel = { postId ->
                try {
                    post("/api/scheduled-post-cancel", JSONObject().put("postId", postId))
                } catch (e: Exception) {
                    throw IllegalStateException(arabicApiError(e,
                        "تعذر إلغاء جدولة المنشور؛ تحقق من الاتصال وحاول مجددًا."))
                }
                scheduledPosts = scheduledPosts.filter { it.id != postId }
            }
        )
    }
    if (confirmPostDelete.isNotBlank()) AlertDialog(
        onDismissRequest = { confirmPostDelete = "" }, containerColor = Panel,
        title = { Text(AttaLocale.tr("حذف المنشور؟"), color = GoldLight) },
        text = { Text(AttaLocale.tr("الحذف نهائي ولن تتمكن من استعادة المنشور."), color = White) },
        confirmButton = { TextButton(onClick = {
            val id = confirmPostDelete; confirmPostDelete = ""
            task {
                if (adminRole == "super_admin") post("/api/admin/action", JSONObject().put("action", "delete_post").put("postId", id))
                else post("/api/post-delete", JSONObject().put("postId", id))
                load(tab)
            }
        }) { Text(AttaLocale.tr("حذف نهائي"), color = Color(0xFFE41E3F)) } },
        dismissButton = { TextButton(onClick = { confirmPostDelete = "" }) { Text(AttaLocale.tr("إلغاء"), color = GoldLight) } }
    )
    if (confirmAccountUser.isNotBlank() && adminPasswordAction == null) {
        val permanent = confirmAccountAction == "delete_user"
        val actionLabel = if (permanent) "حذف الحساب نهائيًا" else if (confirmAccountAction == "ban") "حظر الحساب" else "تعطيل الحساب"
        AlertDialog(
            onDismissRequest = { if (!busy) confirmAccountUser = "" }, containerColor = Panel,
            title = { Text(actionLabel, color = GoldLight) },
            text = { Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(if (permanent) "سيُحذف @$confirmAccountUser مع منشوراته ورسائله وملفاته نهائيًا. يمكنه إنشاء حساب جديد بنفس الاسم والإيميل بعد اكتمال الحذف."
                    else "سيُمنع @$confirmAccountUser من الدخول وسيُخفى حسابه ومحتواه حتى إعادة التفعيل.", color = White)
                if (accountDeleteProgress.isNotBlank()) Text(accountDeleteProgress, color = GoldLight, fontSize = 12.sp)
                if (error.isNotBlank()) Text(error, color = Color(0xFFE41E3F), fontSize = 12.sp)
            } },
            confirmButton = { TextButton(enabled = !busy, onClick = {
                val username = confirmAccountUser
                val action = confirmAccountAction
                val perform: (String) -> Unit = { secret -> task {
                    if (permanent) {
                        var done = false
                        while (!done) {
                            val result = post("/api/admin/users/delete", JSONObject().put("username", username).put("confirmation", username).put("adminPassword", secret))
                            done = result.optBoolean("done")
                            accountDeleteProgress = "جاري حذف بيانات الحساب... ملفات محذوفة: ${result.optInt("deletedMedia")}"
                        }
                    } else post("/api/admin/action", JSONObject().put("action", action).put("username", username))
                    confirmAccountUser = ""; accountDeleteProgress = ""
                    load("الإدارة")
                } }
                if (permanent) adminPasswordAction = perform else perform("")
            }) { Text(if (busy) "جاري التنفيذ..." else actionLabel, color = Color(0xFFE41E3F)) } },
            dismissButton = { TextButton(enabled = !busy, onClick = { confirmAccountUser = "" }) { Text(AttaLocale.tr("إغلاق"), color = GoldLight) } }
        )
    }
    LaunchedEffect(token, myUsername) {
        recentChatPeers.clear()
        if (token.isNotBlank() && myUsername.isNotBlank()) {
            try {
                val stored = JSONArray(prefs.getString("recent_chats_${myUsername.lowercase()}", "[]"))
                for (i in 0 until stored.length().coerceAtMost(45)) {
                    val peer = stored.optString(i).lowercase()
                    if (peer.isNotBlank() && peer != myUsername.lowercase() && peer !in recentChatPeers)
                        recentChatPeers.add(peer)
                }
            } catch (_: Exception) { }
        }
    }
    // اجلب صورة الملف الشخصي الفعلية بعد تسجيل الدخول، حتى عند فتح الموجز أولًا.
    LaunchedEffect(token) {
        if (token.isNotBlank()) {
            try {
                val user = get("/api/me").optJSONObject("user")
                if (user != null) applyAccount(user)
            }
            catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { /* UI can still use the account initial. */ }
        } else { myAvatar = ""; adminRole = "" }
    }
    // مرر القائمة الرئيسية المركبة فقط. مربع الكتابة هو الصف 0 وبطاقات
    // القصص الصف 1 وأول منشور فعلي هو الصف 2.
    LaunchedEffect(token, tab, homeFirstPostRequest) {
        if (token.isNotBlank() && tab == "الرئيسية") {
            withFrameNanos { }
            homeFeedListState.scrollToItem(
                if (homeScrollTarget == 0 || posts.isEmpty()) 0 else 2
            )
        }
    }
    LaunchedEffect(token, tab, homeRefreshRequest) {
        if (token.isNotBlank()) {
            val generation = ++screenLoadGeneration
            screenLoading = true; error = ""
            try { load(tab) }
            catch (cancelled: CancellationException) { throw cancelled }
            catch (e: Exception) { error = loadingFailureMessage(e) }
            finally { if (screenLoadGeneration == generation) screenLoading = false }
        }
    }
    // يستخدم التمرير للتحميل نقطة النهاية نفسها ذات المؤشر التي كان يستخدمها الزر.
    // لا تقوده إلا LazyColumn المركبة للرئيسية؛ بلا موجز أو مشغّل مكرر.
    LaunchedEffect(token, tab) {
        if (token.isBlank() || tab != "الرئيسية") return@LaunchedEffect
        snapshotFlow {
            val layout = homeFeedListState.layoutInfo
            val lastVisible = layout.visibleItemsInfo.lastOrNull()?.index ?: -1
            val cursor = homeCursor
            if (cursor != null && cursor != olderPageFailedCursor &&
                !screenLoading && !loadingMore && posts.isNotEmpty() &&
                homeFeedListState.firstVisibleItemIndex > 0 &&
                lastVisible >= layout.totalItemsCount - 3) cursor else null
        }.collect { cursor ->
            if (cursor == null) return@collect
            val accountToken = token
            val loadGeneration = screenLoadGeneration
            loadingMore = true
            try {
                val next = FeedPages.fetch(::get, cursor)
                // يجب ألا يضيف السحب للتحديث أو تبديل الحساب نتائج قديمة.
                if (token == accountToken && tab == "الرئيسية" &&
                    homeCursor == cursor && screenLoadGeneration == loadGeneration) {
                    posts = FeedPages.merge(posts, next)
                    homeCursor = next.nextCursor
                    olderPageFailedCursor = null
                }
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (failure: Exception) {
                olderPageFailedCursor = cursor
                error = loadingFailureMessage(failure)
            } finally {
                loadingMore = false
            }
        }
    }
    LaunchedEffect(Unit) {
        try {
            val conf = withContext(Dispatchers.IO) { api("/api/google-config") }
            googleEnabled = conf.optBoolean("enabled")
            googleClientId = conf.optString("clientId")
            nativeUsernameSignup = conf.optBoolean("nativeUsernameSignup", false)
            birthDateSignup = conf.optBoolean("birthDateSignup", false)
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { googleEnabled = false }
    }

    // يرسل الخادم الحالي أحداث المقابس اللحظية. وتغطي المطابقة الدورية
    // الانقطاعات القصيرة وتستعيد التغييرات التي أُجريت من الموقع.
    LaunchedEffect(tab, chatWith, token) {
        if (token.isBlank()) return@LaunchedEffect
        (ctx as ComponentActivity).lifecycle.repeatOnLifecycle(androidx.lifecycle.Lifecycle.State.STARTED) {
            if (tab == "الأصدقاء") while (isActive) {
                delay(18000)
                try {
                    friends = get("/api/friends").arr("friends")
                    requests = get("/api/friend-requests").arr("requests")
                } catch (cancelled: CancellationException) { throw cancelled }
                catch (_: Exception) { }
            }
            if (tab == "الرسائل" && chatWith.isBlank()) while (isActive) {
                delay(25000)
                try { load("الرسائل") }
                catch (cancelled: CancellationException) { throw cancelled }
                catch (_: Exception) { }
            }
        }
    }
    // حدّث المحادثة الظاهرة فقط. ويظل استقبال المكالمات ومعالجة المقبس
    // بعمر منفصل حتى تستمر المكالمات في الخلفية.
    LaunchedEffect(tab, chatWith, token) {
        if (tab == "الرسائل" && chatWith.isNotBlank() && token.isNotBlank()) {
            val other = chatWith
            (ctx as ComponentActivity).lifecycle.repeatOnLifecycle(androidx.lifecycle.Lifecycle.State.STARTED) {
                while (isActive) {
                    delay(6000)
                    try {
                        refreshConversation(other)
                    } catch (cancelled: CancellationException) { throw cancelled }
                    catch (_: Exception) { /* Manual refresh remains available. */ }
                }
            }
        }
    }

    // مراقبة غير مستهلكة للمس، تحترم الفيديو والريلز والمصحف والتمرير الأفقي الداخلي.
    val swipeSections = remember {
        listOf("الرئيسية", "ريلز", "الملف", "القرآن", "الأحاديث",
            "الأذكار", "الرياضة", "يوتيوب", "القائمة")
    }
    var chromeVisible by remember { mutableStateOf(true) }
    var lastChromeMotion by remember { mutableLongStateOf(android.os.SystemClock.uptimeMillis()) }
    fun revealChrome() {
        chromeVisible = true
        val t = android.os.SystemClock.uptimeMillis()
        if (t - lastChromeMotion >= 140L) lastChromeMotion = t
    }
    // الإخفاء مخصص للريلز فقط؛ شريط بقية الصفحات يبقى ظاهرًا ومستقرًا.
    LaunchedEffect(tab, token, chatWith) {
        // الهيدر وشريط التنقل في بقية التطبيق ثابتان؛ المصحف وحده يقرأ دون تشتيت.
        chromeVisible = tab != "القرآن"
    }
    val chromeScrollObserver = remember {
        object : NestedScrollConnection {
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                if (source == NestedScrollSource.UserInput && abs(available.y) > 1f) {
                    revealChrome()
                }
                return Offset.Zero
            }
        }
    }
    val onSectionSwipe by rememberUpdatedState(newValue = { direction: Int ->
        if (token.isNotBlank() && tab !in setOf("ريلز", "القرآن") && profilePeer.isBlank() &&
            !(tab == "الرسائل" && chatWith.isNotBlank()) && !youtubePipMode) {
            val index = swipeSections.indexOf(tab)
            val candidate = index + direction
            if (index >= 0 && candidate in swipeSections.indices) {
                navigate(swipeSections[candidate])
                revealChrome()
            }
        }
    })
    val chromeGestureModifier =
        if (token.isNotBlank() && tab !in setOf("ريلز", "القرآن") &&
            !youtubePipMode && profilePeer.isBlank() &&
            !(tab == "الرسائل" && chatWith.isNotBlank())) {
            Modifier.nestedScroll(chromeScrollObserver).pointerInput(tab, chatWith) {
                val minSwipe = 94.dp.toPx()
                val minVertical = viewConfiguration.touchSlop * .65f
                awaitEachGesture {
                    val first = awaitFirstDown(requireUnconsumed = false,
                        pass = PointerEventPass.Initial)
                    revealChrome()
                    var dx = 0f
                    var dy = 0f
                    var childCapturedHorizontal = false
                    while (true) {
                        val event = awaitPointerEvent(PointerEventPass.Final)
                        val change = event.changes.firstOrNull { it.id == first.id } ?: break
                        val move = change.positionChange()
                        dx += move.x
                        dy += move.y
                        if (change.isConsumed && abs(move.x) > abs(move.y) &&
                            abs(move.x) > 1f) childCapturedHorizontal = true
                        if (abs(move.y) >= minVertical) revealChrome()
                        if (!change.pressed) {
                            if (!childCapturedHorizontal && abs(dx) >= minSwipe &&
                                abs(dx) > abs(dy) * 1.6f) {
                                onSectionSwipe(if (dx < 0f) 1 else -1)
                            }
                            break
                        }
                    }
                }
            }
        } else Modifier

    CompositionLocalProvider(LocalLayoutDirection provides
        (if (AttaLocale.language == "en") LayoutDirection.Ltr else LayoutDirection.Rtl)) {
        MaterialTheme(colorScheme = if (darkTheme)
            darkColorScheme(primary = Gold, onPrimary = Color.White, background = Black, surface = Panel, onSurface = White, onBackground = White, surfaceVariant = attaCircleColor, onSurfaceVariant = Muted, outline = Border)
            else lightColorScheme(primary = Gold, onPrimary = Color.White, background = Black, surface = Panel, onSurface = White, onBackground = White, surfaceVariant = attaCircleColor, onSurfaceVariant = Muted, outline = Border)) {
            Box(Modifier.fillMaxSize().background(Black)) {
            Column(if (youtubePipMode && !FeedVideoCoordinator.viewerOpen) Modifier.size(0.dp) else Modifier.fillMaxSize()
                .background(Black).safeDrawingPadding().then(chromeGestureModifier)) {
                if (token.isBlank()) {
                    // مرّر شاشة تسجيل الدخول فقط؛ واترك تنقل Android دون عائق.
                    Column(
                        Modifier.fillMaxSize().verticalScroll(rememberScrollState())
                            .padding(horizontal = 22.dp, vertical = 22.dp),
                        verticalArrangement = Arrangement.spacedBy(13.dp),
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        AttaBlueLogo(Modifier.size(98.dp).clip(RoundedCornerShape(24.dp)))
                        Text("AL-ATTA", color = Gold, fontSize = 24.sp,
                            fontWeight = FontWeight.Bold, letterSpacing = 2.sp)
                        AttaLanguageSwitcher()
                        Spacer(Modifier.height(8.dp))
                        val challenge = loginChallenge
                        if (challenge != null) {
                            Text("أدخل رمز البريد خلال خمس دقائق")
                            PremiumAuthTextField(signInCode, { signInCode = it.filter { c -> c in '0'..'9' }.take(6) }, "رمز الدخول")
                            PremiumAuthPrimaryButton("تأكيد الدخول", !busy && signInCode.length == 6) {
                                task {
                                    val result = withContext(Dispatchers.IO) {
                                        api("/api/login-confirm", JSONObject()
                                            .put("username", challenge.getString("username"))
                                            .put("challenge", challenge.getString("challenge")).put("code", signInCode))
                                    }
                                    applySession(result, challenge.getString("username"))
                                }
                            }
                            TextButton(onClick = { loginChallenge = null; signInCode = ""; authMode = "login" }, enabled = !busy) { Text("رجوع") }
                        } else if (authMode == "login") {
                            PremiumAuthTextField(username, { username = it }, "الهاتف أو البريد أو اسم المستخدم")
                            PremiumAuthTextField(password, { password = it }, "كلمة السر", password = true)
                            PremiumAuthPrimaryButton("تسجيل الدخول", !busy && username.isNotBlank() && password.isNotBlank()) {
                                task {
                                    try {
                                        val result = withContext(Dispatchers.IO) {
                                            api("/api/login", JSONObject().put("username", username.trim()).put("password", password))
                                        }
                                        unregisteredEmailOffer = ""
                                        applySession(result, username.trim())
                                    } catch (e: Exception) {
                                        if (e.message?.contains("EMAIL_NOT_REGISTERED") == true &&
                                            username.trim().contains("@")) {
                                            unregisteredEmailOffer = username.trim()
                                            regEmail = username.trim()
                                        } else throw e
                                    }
                                }
                            }
                            if (unregisteredEmailOffer.isNotBlank()) {
                                Text(AttaLocale.tr("هذا البريد غير مسجّل في AL-ATTA. هل تريد إنشاء حساب جديد؟"),
                                    color = GoldLight, fontSize = 13.sp)
                                PremiumAuthPrimaryButton("إنشاء حساب بهذا البريد", !busy) {
                                    regEmail = unregisteredEmailOffer
                                    unregisteredEmailOffer = ""
                                    error = ""
                                    authMode = "register"
                                }
                            }
                            if (hasGoogleServices) {
                            Text(AttaLocale.tr("أو اختر حساب Google من داخل التطبيق"), color = GoldLight,
                                fontSize = 12.sp, textAlign = TextAlign.Center)
                            PremiumGoogleButton(enabled = !busy, label = "الدخول بحساب Google") {
                                chooseGoogle(false)
                            }
                            if (!googleEnabled) Text(AttaLocale.tr("يتطلب خدمات Google Play وتطابق OAuth مع توقيع التطبيق. اضغط لإعادة التحقق."), color = Muted, fontSize = 11.sp)
                            } else Text(AttaLocale.tr("هذا الهاتف يستخدم تسجيل الدخول بالبريد أو اسم المستخدم وكلمة المرور."), color = Muted, fontSize = 12.sp)
                            TextButton(onClick = { authMode = "forgot" }) {
                                Text(AttaLocale.tr("هل نسيت كلمة السر؟"), color = GoldLight, fontWeight = FontWeight.Bold)
                            }
                            PremiumAuthOutlineButton("إنشاء حساب جديد") { authMode = "register"; error = ""; unregisteredEmailOffer = "" }
                        } else if (authMode == "register") {
                            Text(AttaLocale.tr("إنشاء حساب جديد"), color = GoldLight, fontSize = 20.sp, fontWeight = FontWeight.Bold)
                            if (hasGoogleServices) {
                            PremiumGoogleButton(enabled = !busy, label = "إنشاء حساب عن طريق جوجل") {
                                chooseGoogle(true)
                            }
                            if (!googleEnabled) Text(AttaLocale.tr("اضغط Google للتحقق من الاتصال والإعداد. لو تعذر الاختيار ستظهر رسالة بالسبب."), color = Muted, fontSize = 11.sp)
                            }
                            Text(AttaLocale.tr("أو أنشئ حسابًا بالبريد الإلكتروني"), color = GoldLight, fontSize = 13.sp)
                            PremiumAuthTextField(regName, { regName = it }, "الاسم الكامل")
                            PremiumAuthTextField(regUsername, { regUsername = it.lowercase().filter { c -> c.isLetterOrDigit() && c.code < 128 || c == '_' }.take(24) }, "اختر اسم مستخدم فريد (مطلوب)")
                            AttaBirthDatePicker(regBirthDate, { regBirthDate = it })
                            PremiumAuthTextField(regPhone, { regPhone = it }, "رقم الهاتف (اختياري)")
                            PremiumAuthTextField(regEmail, { regEmail = it }, "البريد الإلكتروني لاستقبال كود التأكيد")
                            AttaSignupPrivacyChoice(regGender, { regGender = it }, regHideChoice, { regHideChoice = it })
                            PremiumAuthTextField(regCountry, { regCountry = it }, "الدولة (اختياري)")
                            PremiumAuthTextField(regCity, { regCity = it }, "المدينة (اختياري)")
                            PremiumAuthTextField(regPass, { regPass = it }, "كلمة المرور", password = true)
                            PremiumAuthTextField(regConfirm, { regConfirm = it }, "تأكيد كلمة المرور", password = true)
                            SignupLegalConsent(regPoliciesAccepted, { regPoliciesAccepted = it },
                                regTermsAccepted, { regTermsAccepted = it }, { legalDocument = it })
                            if (!birthDateSignup) Text(AttaLocale.tr("إنشاء حساب بتاريخ الميلاد يحتاج نشر تحديث Cloudflare v1.0.14 أولًا."), color = Color(0xFFB26A00), fontSize = 12.sp)
                            PremiumAuthPrimaryButton("إرسال كود التأكيد", !busy && regPoliciesAccepted && regTermsAccepted && birthDateSignup && regName.trim().length >= 3 && regUsername.matches(Regex("[a-z0-9_]{3,24}")) && attaAgeFromBirthDate(regBirthDate) != null && regEmail.isNotBlank() && regGender in listOf("male", "female") && (regGender != "female" || regHideChoice != null) && regPass.length >= 6 && regPass == regConfirm) {
                                task {
                                    val body = JSONObject()
                                        .put("fullName", regName.trim()).put("username", regUsername.trim())
                                        .put("birthDate", regBirthDate).put("age", attaAgeFromBirthDate(regBirthDate) ?: 0).put("phone", regPhone.trim())
                                        .put("email", regEmail.trim()).put("gender", regGender)
                                        .put("accountHidden", regGender == "female" && regHideChoice == true)
                                        .put("country", regCountry.trim()).put("city", regCity.trim()).put("password", regPass)
                                        .put("confirmPassword", regConfirm)
                                        .put("legalAccepted", true).put("legalVersion", AttaPrivacy.VERSION)
                                    val result = withContext(Dispatchers.IO) { api("/api/register-request", body) }
                                    verificationId = result.getString("verificationId")
                                    verificationDelivery = result.optString("delivery", regEmail)
                                    authMode = "verify"
                                }
                            }
                            PremiumAuthOutlineButton("العودة لتسجيل الدخول") { authMode = "login"; error = "" }
                        } else if (authMode == "verify") {
                            Text(AttaLocale.tr("تأكيد البريد الإلكتروني"), color = GoldLight, fontSize = 20.sp, fontWeight = FontWeight.Bold)
                            Text(AttaLocale.tr("أرسلنا كودًا من 6 أرقام إلى $verificationDelivery"), color = Muted,
                                fontSize = 13.sp, textAlign = TextAlign.Center)
                            PremiumAuthTextField(verificationCode, { verificationCode = it.filter(Char::isDigit).take(6) }, "كود التأكيد")
                            PremiumAuthPrimaryButton("تأكيد وإنشاء الحساب", !busy && verificationCode.length == 6) {
                                task {
                                    val result = withContext(Dispatchers.IO) {
                                        api("/api/register-verify", JSONObject().put("verificationId", verificationId).put("code", verificationCode))
                                    }
                                    applySession(result, regUsername)
                                }
                            }
                            TextButton(onClick = {
                                task {
                                    withContext(Dispatchers.IO) { api("/api/register-resend", JSONObject().put("verificationId", verificationId)) }
                                    featureMessage = "تم إرسال كود جديد إلى بريدك الإلكتروني"
                                }
                            }) { Text(AttaLocale.tr("إعادة إرسال الكود"), color = GoldLight) }
                            PremiumAuthOutlineButton("الرجوع") { authMode = "register" }
                        } else if (authMode == "googleProfile") {
                            Box(Modifier.fillMaxWidth().border(1.dp, Gold, RoundedCornerShape(16.dp))
                                .background(Color(0xFFE7F3FF), RoundedCornerShape(16.dp))
                                .padding(horizontal = 12.dp, vertical = 18.dp), contentAlignment = Alignment.Center) {
                                Text(AttaLocale.tr("إنشاء حساب عن طريق Google"), color = GoldLight, fontSize = 20.sp,
                                    fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
                            }
                            Text(googleEmail, color = Muted, textAlign = TextAlign.Center, fontSize = 13.sp)
                            PremiumAuthTextField(googleName, { googleName = it }, "الاسم الكامل")
                            PremiumAuthTextField(googleUsername,
                                { googleUsername = it.lowercase().filter { c -> (c in 'a'..'z') || (c in '0'..'9') || c == '_' }.take(24) },
                                "اسم المستخدم")
                            PremiumAuthTextField(googlePassword, { googlePassword = it }, "كلمة المرور (6 أحرف على الأقل)", password = true)
                            PremiumAuthTextField(googlePasswordConfirm, { googlePasswordConfirm = it }, "تأكيد كلمة المرور", password = true)
                            AttaBirthDatePicker(googleBirthDate, { googleBirthDate = it })
                            PremiumAuthTextField(googleCity, { googleCity = it.take(80) }, "المدينة (اختياري)")
                            AttaSignupPrivacyChoice(googleGender, { googleGender = it }, googleHideChoice, { googleHideChoice = it })
                            SignupLegalConsent(googlePoliciesAccepted, { googlePoliciesAccepted = it },
                                googleTermsAccepted, { googleTermsAccepted = it }, { legalDocument = it })
                            if (!nativeUsernameSignup || !birthDateSignup) Text(
                                AttaLocale.tr("خادم Cloudflare الحالي لا يعلن دعمه لإكمال تسجيل Google. يجب نشر تحديث الخادم أولًا؛ لن نُنشئ اسم مستخدم تلقائيًا."),
                                color = Color(0xFFB26A00), fontSize = 12.sp)
                            PremiumAuthPrimaryButton("تأكيد إنشاء الحساب", !busy && googleIdToken.isNotBlank() &&
                                googlePoliciesAccepted && googleTermsAccepted) {
                                when {
                                    !nativeUsernameSignup || !birthDateSignup ->
                                        error = "إعداد Cloudflare قديم: يجب نشر تحديث إنشاء حساب Google وتاريخ الميلاد أولًا. لن نرسل كود بريد مع Google."
                                    !googleUsername.matches(Regex("[a-z0-9_]{3,24}")) ->
                                        error = "اختر اسم مستخدم من 3 إلى 24 حرفًا إنجليزيًا أو رقمًا أو _."
                                    googleName.trim().length < 2 -> error = "اكتب اسمك الظاهر (حرفين على الأقل)."
                                    googlePassword.length < 8 -> error = "كلمة المرور يجب أن تتكون من 8 أحرف على الأقل."
                                    googlePassword != googlePasswordConfirm -> error = "تأكيد كلمة المرور غير مطابق."
                                    attaAgeFromBirthDate(googleBirthDate) == null -> error = "اختر تاريخ ميلاد صحيحًا من التقويم."
                                    googleGender !in listOf("male", "female") -> error = "اختيار النوع (ذكر أو أنثى) إجباري."
                                    googleGender == "female" && googleHideChoice == null -> error = "اختاري هل تريدين إخفاء الحساب أم لا."
                                    else -> task {
                                        val data = JSONObject()
                                            .put("credential", googleIdToken)
                                            .put("signupFlow", "android-signup")
                                            .put("fullName", googleName.trim())
                                            .put("username", googleUsername.trim())
                                            .put("birthDate", googleBirthDate)
                                            .put("age", attaAgeFromBirthDate(googleBirthDate))
                                            .put("city", googleCity.trim())
                                            .put("gender", googleGender)
                                            .put("accountHidden", googleGender == "female" && googleHideChoice == true)
                                            .put("password", googlePassword)
                                            .put("confirmPassword", googlePasswordConfirm)
                                            .put("legalAccepted", true).put("legalVersion", AttaPrivacy.VERSION)
                                        val result = withContext(Dispatchers.IO) { api("/api/google-login", data) }
                                        val actualUsername = result.optJSONObject("user")?.optString("username").orEmpty()
                                        require(actualUsername == googleUsername.trim()) {
                                            "الحساب مرتبط بالفعل باسم مختلف؛ ادخل بواسطة Google بدل إنشاء حساب جديد."
                                        }
                                        applySession(result, googleName)
                                    }
                                }
                            }
                            PremiumAuthOutlineButton("رجوع") { googleIdToken = ""; authMode = "register"; error = "" }
                        } else if (authMode == "forgot") {
                            Text(AttaLocale.tr("استعادة كلمة السر"), color = GoldLight, fontSize = 20.sp, fontWeight = FontWeight.Bold)
                            Text(AttaLocale.tr("أدخل البريد المرتبط بحسابك. سنرسل كودًا صالحًا لمدة 10 دقائق."), color = Muted, fontSize = 13.sp)
                            PremiumAuthTextField(resetEmail, { resetEmail = it }, "البريد الإلكتروني")
                            PremiumAuthPrimaryButton("إرسال كود استعادة كلمة السر", !busy && resetEmail.contains("@")) {
                                task {
                                    val result = withContext(Dispatchers.IO) {
                                        api("/api/password-reset-request", JSONObject().put("email", resetEmail.trim()))
                                    }
                                    resetRequestId = result.getString("requestId")
                                    resetCode = ""
                                    authMode = "resetVerify"
                                }
                            }
                            PremiumAuthOutlineButton("العودة لتسجيل الدخول") { authMode = "login"; error = "" }
                        } else if (authMode == "resetVerify") {
                            Text(AttaLocale.tr("تعيين كلمة مرور جديدة"), color = GoldLight, fontSize = 20.sp, fontWeight = FontWeight.Bold)
                            Text(AttaLocale.tr("لو البريد مسجلًا بحساب بكلمة مرور، ستصلك رسالة بها كود التأكيد."), color = Muted,
                                textAlign = TextAlign.Center, fontSize = 13.sp)
                            PremiumAuthTextField(resetCode, { resetCode = it.filter(Char::isDigit).take(6) }, "كود التأكيد من 6 أرقام")
                            PremiumAuthTextField(resetPassword, { resetPassword = it }, "كلمة المرور الجديدة (8 أحرف على الأقل)", password = true)
                            PremiumAuthTextField(resetConfirm, { resetConfirm = it }, "تأكيد كلمة المرور الجديدة", password = true)
                            PremiumAuthPrimaryButton("تغيير كلمة السر", !busy && resetCode.length == 6 &&
                                resetPassword.length >= 8 && resetPassword == resetConfirm) {
                                task {
                                    val payload = JSONObject().put("requestId", resetRequestId)
                                        .put("code", resetCode).put("newPassword", resetPassword)
                                        .put("confirmPassword", resetConfirm)
                                    withContext(Dispatchers.IO) { api("/api/password-reset-confirm", payload) }
                                    resetPassword = ""; resetConfirm = ""; resetCode = ""; resetRequestId = ""
                                    authMode = "login"
                                    featureMessage = "تم تحديث كلمة المرور. ادخل الآن باستخدام كلمة المرور الجديدة."
                                }
                            }
                            TextButton(onClick = { authMode = "forgot" }) { Text(AttaLocale.tr("لم يصل الكود؟ اطلب كودًا جديدًا"), color = GoldLight) }
                            PremiumAuthOutlineButton("العودة لتسجيل الدخول") { authMode = "login"; error = "" }
                        }
                        HorizontalDivider(color = Border.copy(alpha = .7f))
                        Text(AttaLocale.tr("العطا"), color = GoldLight, fontSize = 14.sp)
                        if (busy) LinearProgressIndicator(modifier = Modifier.fillMaxWidth(), color = Gold)
                        if (error.isNotBlank()) Text(error, color = Color(0xFFE41E3F), textAlign = TextAlign.Center)
                    }
                } else {
                    // عنوان دائم ومصادق عليه، مستقل عن علامة التبويب المحددة.
                    // يُبقي شعار AL-ATTA بجانب اسم التطبيق لا اسم المستخدم،
                    // مع أيقونات الرسائل والإشعارات وYouTube بلا إطارات.
                    AnimatedVisibility(
                        visible = chromeVisible && tab == "الرئيسية",
                        enter = expandVertically() + fadeIn(),
                        exit = shrinkVertically() + fadeOut()
                    ) {
                        PremiumHeader(
                            current = tab,
                            onNavigate = ::navigate
                        )
                    }
                    // شريط التبويبات فوق، تحت الهيدر مباشرة مثل الموقع
                    // (فيسبوك لايت)، لا أسفل الشاشة. نفس شروط الظهور
                    // السابقة: يختفي في المصحف والريلز وداخل محادثة مفتوحة،
                    // والمشغلات بملء الشاشة طبقة فوقه فلا يغطي الفيديو.
                    AnimatedVisibility(
                        visible = chromeVisible && tab != "القرآن" && tab != "ريلز" &&
                            (tab != "الرسائل" || chatWith.isBlank()),
                        enter = expandVertically() + fadeIn(),
                        exit = shrinkVertically() + fadeOut()
                    ) { PremiumBottomNav(tab, ::navigate, unreadNotifications = notifications.count { !it.optBoolean("read", false) }, friendRequests = requests.size, unreadMessages = inboxPreviews.sumOf { it.unreadCount }) }
                    if (tab == "الرئيسية" || tab == "استكشاف") {
                        if (tab == "استكشاف") {
                            OutlinedTextField(
                                value = search,
                                onValueChange = { search = it },
                                modifier = Modifier.fillMaxWidth().padding(horizontal = 11.dp, vertical = 4.dp)
                                    .heightIn(min = AttaSizes.searchHeight),
                                singleLine = true,
                                textStyle = androidx.compose.ui.text.TextStyle(fontSize = AttaSizes.inputFontSize),
                                placeholder = { Text(AttaLocale.tr("ابحث عن الأشخاص أو المنشورات..."), color = Muted, fontSize = AttaSizes.inputPlaceholderFontSize) },
                                leadingIcon = { SiteIcon("search", tint = GoldLight, size = AttaSizes.iconInline) },
                                shape = RoundedCornerShape(AttaSizes.searchRadius),
                                colors = OutlinedTextFieldDefaults.colors(
                                    focusedTextColor = White, unfocusedTextColor = White,
                                    cursorColor = Gold, focusedBorderColor = Gold,
                                    unfocusedBorderColor = Border,
                                    focusedContainerColor = Panel, unfocusedContainerColor = Panel)
                            )
                            // بحث متقدم: الكل/منشورات/أشخاص/فيديوهات/صور.
                            AttaSearchFilterRow(searchType) { searchType = it }
                        } // Home uses the search icon in the single-line header; no second search bar.
                    }
                    AnimatedVisibility(
                        visible = chromeVisible && tab != "الرئيسية" &&
                            tab != "الرسائل" && tab != "القرآن" && tab != "الأذكار" &&
                            tab != "الرياضة" &&
                            !(compactYoutubeLayout && tab == "يوتيوب" && youtubePlayRequested),
                        enter = expandVertically() + fadeIn(),
                        exit = shrinkVertically() + fadeOut()
                    ) {
                        Row(Modifier.fillMaxWidth().height(47.dp)
                            .padding(horizontal = 12.dp, vertical = 3.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                            val pageTitle = when (tab) {
                                "القرآن" -> "القرآن الكريم"
                                "الأحاديث" -> "الأحاديث النبوية"
                                else -> tab
                            }
                            Text(AttaLocale.tr(pageTitle), color = GoldLight, fontWeight = FontWeight.Bold,
                                fontSize = 15.sp, maxLines = 1,
                                modifier = Modifier.weight(1f))
                            if (tab in setOf("القرآن", "الأحاديث", "الأذكار", "يوتيوب", "الأصدقاء")) {
                                val isYoutube = tab == "يوتيوب"
                                val isFriends = tab == "الأصدقاء"
                                AttaCompactSearch(
                                    value = if (isYoutube) youtubeSearch else if (isFriends) search else knowledgeSearch,
                                    onValueChange = { value ->
                                        when {
                                            isYoutube -> youtubeSearch = value
                                            isFriends -> search = value
                                            else -> knowledgeSearch = value
                                        }
                                    },
                                    hint = when {
                                        isFriends -> "بحث عن صديق"
                                        isYoutube -> "ابحث عن فيديو أو قناة"
                                        else -> "بحث"
                                    },
                                    onSearch = {
                                        val pastedId = if (isYoutube)
                                            attaYouTubeVideoIdFromUrl(youtubeSearch) else null
                                        if (pastedId != null) {
                                            activeYoutubePostId = ""
                                            youtubeId = pastedId
                                            youtubeSelectedTitle = ""
                                            youtubeSelectedChannel = ""
                                            youtubeSelectedThumbnail =
                                                "https://i.ytimg.com/vi/$pastedId/hqdefault.jpg"
                                            youtubePlayRequested = true
                                        } else if (isYoutube || isFriends) refresh()
                                    },
                                    modifier = Modifier.width(184.dp)
                                )
                            }
                        }
                    }
                    if (busy || screenLoading) LinearProgressIndicator(modifier = Modifier.fillMaxWidth(), color = Gold)
                    if (error.isNotBlank()) Row(
                        Modifier.fillMaxWidth().background(Color(0xFFFFE7EB)).padding(horizontal = 12.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(error, color = Color(0xFFE41E3F), fontSize = 12.sp, modifier = Modifier.weight(1f))
                        TextButton(enabled = !busy && !screenLoading, onClick = { refresh() }) { Text(AttaLocale.tr("إعادة المحاولة"), color = GoldLight) }
                    }
                    when (tab) {
                        "القرآن" -> QuranReaderScreen(Modifier.weight(1f),
                            onExit = { if (visited.isNotEmpty()) tab = visited.removeAt(visited.lastIndex) else tab = "الرئيسية" },
                            initialPage = quranPage, readingRange = quranReadingRange,
                            onPageChange = { quranPage = it }, onReadAll = { quranReadingRange = null },
                            onStartAudio = { youtubePlayRequested = false },
                            onSharePost = { shared ->
                                val previousTitle = mushafPostDraft?.selection?.title
                                mushafPostDraft?.discard()
                                mushafPostDraft = shared; pickedUri = Uri.fromFile(shared.preview); pickedMime = "image/png"
                                draft = if (draft.isBlank() || draft == previousTitle) shared.selection.title
                                    else draft.trim()+"\n\n"+shared.selection.title
                                openHomeComposer()
                            })
                        "الأحاديث", "الأذكار" -> KnowledgeScreen(tab, knowledgeSearch, Modifier.weight(1f),
                            onClearQuery = { knowledgeSearch = "" },
                            onShareHadithPost = { hadith ->
                                val composed = composeHadithPost(draft, hadith)
                                if (composed == null) {
                                    val kind = if (tab == "الأذكار") "الذكر" else "الحديث"
                                    featureMessage = "$kind مع نص المنشور يتجاوز 50000 حرف. لن يُختصر النص؛ احذف نصًا من المسودة أولًا."
                                } else {
                                    draft = composed
                                    openHomeComposer()
                                }
                            },
                            onShareDhikrImagePost = { group, entry ->
                                // ارفع التصميم الذهبي كمرفق في مُنشئ منشورات العطا، لا مشاركات خارجية.
                                try {
                                    require(pickedUri == null && mushafPostDraft == null &&
                                        youtubePostDraftId.isBlank()) {
                                        "أزل المرفق الموجود من المسودة قبل إضافة صورة الذكر."
                                    }
                                    val fileUri = createDhikrGoldPostImage(ctx, group, entry)
                                    pickedUri = fileUri
                                    pickedMime = "image/png"
                                    draft = if (draft.isBlank()) entry.title
                                        else draft.trim() + "\n\n" + entry.title
                                    openHomeComposer()
                                } catch (e: Exception) {
                                    featureMessage = e.message ?: "تعذر تجهيز صورة الذكر للنشر"
                                }
                            })
                        "الرياضة" -> FootballScreen("", Modifier.weight(1f), isAdmin = adminRole == "super_admin", token = token, owner = myUsername, callInProgress = activeCall != null || incomingCall != null || pendingPermissionCall != null,
                            onManage = { navigate("الإدارة") }, onBeforePlayback = { youtubePlayRequested = false; activeYoutubePostId = "" },
                            onYoutube = { id ->
                                activeYoutubePostId = ""; youtubeId = id
                                youtubeSelectedTitle = ""; youtubeSelectedChannel = ""
                                youtubeSelectedThumbnail =
                                    "https://i.ytimg.com/vi/$id/hqdefault.jpg"
                                youtubePlayRequested = true
                                navigate("يوتيوب")
                            })
                        "ريلز" -> {
                            // Uses the same single mixed reels viewer from post cards; it is NOT a second player.
                            val rejectedShortIds = remember(shortEligibility) {
                                shortEligibility.filterValues { !it }.keys
                            }
                            val reelEntries = remember(reelPosts, rejectedShortIds) {
                                uploadedPostReels(reelPosts, rejectedShortIds)
                            }
                            Box(Modifier.weight(1f).fillMaxWidth().background(Color.Black),
                                contentAlignment = Alignment.Center) {
                                if (reelEntries.isEmpty()) {
                                    Column(horizontalAlignment = Alignment.CenterHorizontally,
                                        verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                        SiteIcon("video", size = 46.dp, tint = Color.White)
                                        Text(
                                            if (screenLoading || reelMoreLoading) "جارٍ البحث عن الفيديوهات في منشورات العطا…"
                                            else if (reelCursor != null) "لم يظهر فيديو في المنشورات التي فُحصت. يمكن البحث في الأقدم."
                                            else "لا توجد فيديوهات مرفوعة أو Shorts مشتركة ضمن المنشورات المتاحة لحسابك.",
                                            color = Color.White, textAlign = TextAlign.Center,
                                            modifier = Modifier.padding(horizontal = 16.dp)
                                        )
                                        if (reelMoreError.isNotBlank())
                                            Text(reelMoreError, color = Color(0xFFE41E3F), fontSize = 12.sp)
                                        if (!screenLoading && !reelMoreLoading && reelCursor != null)
                                            TextButton(onClick = {
                                                task {
                                                    reelMoreLoading = true
                                                    try {
                                                        collectUploadedReels(reset = false)
                                                        reelMoreError = ""
                                                    } catch (cancelled: CancellationException) {
                                                        throw cancelled
                                                    } catch (e: Exception) {
                                                        reelMoreError = loadingFailureMessage(e)
                                                    } finally { reelMoreLoading = false }
                                                }
                                            }) { Text(AttaLocale.tr("البحث في منشورات أقدم"), color = Color.White) }
                                        if (!screenLoading) TextButton(onClick = { navigate("الرئيسية") }) {
                                            Text(AttaLocale.tr("العودة للرئيسية"), color = Color.White)
                                        }
                                    }
                                } else {
                                    val first = reelEntries.first()
                                    AttaFreshReelsViewer(
                                        posts = reelPosts,
                                        startId = first.post.optString("id"),
                                        onDismiss = { navigate("الرئيسية") },
                                        rejectedShortIds = rejectedShortIds,
                                        youtubeShortContent = { shortId, command, shouldPlay, changed, onShortsDrag, shortFormat, shortMuted ->
                                            // autoPlay=true is load-bearing in reels:
                                            // without it the WebView keeps
                                            // mediaPlaybackRequiresUserGesture=true
                                            // and HTML autoplay=0, so every
                                            // programmatic play (viewer autoplay
                                            // command, tap toggle, loadVideoById
                                            // on swipe) is silently blocked and
                                            // YouTube reels never start. The
                                            // YouTube section passes autoPlay the
                                            // same way (autoPlay = swipeActive).
                                            YouTubePlayer(shortId, onMiniDrag = onShortsDrag,
                                                portrait = true, videoIsShort = shortFormat, playbackCommand = command,
                                                commandShouldPlay = shouldPlay, onPlaybackChanged = changed,
                                                autoPlay = true, muted = shortMuted)
                                        },
                                        nextReelsCursor = reelCursor,
                                        reelsLoading = reelMoreLoading,
                                        onRefreshReels = {
                                            if (!reelMoreLoading) {
                                                task {
                                                    reelMoreLoading = true
                                                    try {
                                                        collectUploadedReels(reset = true)
                                                        reelMoreError = ""
                                                    } catch (cancelled: CancellationException) {
                                                        throw cancelled
                                                    } catch (e: Exception) {
                                                        reelMoreError = loadingFailureMessage(e)
                                                    } finally { reelMoreLoading = false }
                                                }
                                            }
                                        },
                                        onLoadMoreReels = {
                                            if (!reelMoreLoading && reelCursor != null) {
                                                task {
                                                    reelMoreLoading = true
                                                    try {
                                                        collectUploadedReels(reset = false)
                                                        reelMoreError = ""
                                                    } catch (cancelled: CancellationException) {
                                                        throw cancelled
                                                    } catch (e: Exception) {
                                                        reelMoreError = loadingFailureMessage(e)
                                                    } finally { reelMoreLoading = false }
                                                }
                                            }
                                        },
                                        loadInteractions = { postId, kind, offset ->
                                            get("/api/post-interactions?postId=${enc(postId)}&kind=${enc(kind)}&offset=$offset")
                                        },
                                        sendReaction = { postId, reaction, remove ->
                                            post("/api/post-react", JSONObject().put("postId", postId)
                                                .put("reaction", reaction).put("remove", remove))
                                        },
                                        sendComment = { postId, message ->
                                            post("/api/post-comment", JSONObject().put("postId", postId).put("text", message))
                                        },
                                        onShare = { postId ->
                                            post("/api/post-share", JSONObject().put("postId", postId).put("text", ""))
                                            navigate("الرئيسية")
                                            load("الرئيسية")
                                            homeScrollTarget = 1
                                            homeFirstPostRequest++
                                        },
                                        onOpenProfile = { username -> openPublicProfile(username) },
                                        // رأس فيسبوك: بحث/كاميرا-إنشاء/بروفايلي
                                        // مربوطة بوظائف حقيقية موجودة.
                                        onSearch = { navigate("استكشاف") },
                                        onCreate = { openHomeComposer() },
                                        onMyProfile = { navigate("الملف") },
                                        myAvatar = myAvatar,
                                        myName = displayName.ifBlank { myUsername }
                                    )
                                }
                            }
                        }
                        "الرئيسية", "استكشاف", "المحفوظات" -> {
                            PullToRefreshBox(
                                // Avoid a large spinner over the composer on the first feed load.
                                isRefreshing = screenLoading && posts.isNotEmpty(),
                                onRefresh = {
                                    if (!screenLoading && !busy) {
                                        if (tab == "الرئيسية") homeRefreshRequest++
                                        else refresh()
                                    }
                                },
                                modifier = Modifier.weight(1f)
                            ) {
                                LazyColumn(
                                    Modifier.fillMaxSize().padding(horizontal = 8.dp),
                                    state = if (tab == "الرئيسية") homeFeedListState else otherFeedListState,
                                    verticalArrangement = Arrangement.spacedBy(8.dp)
                                ) {
                            if (tab == "المحفوظات") {
                                item {
                                    AttaSavedCollectionsBar(
                                        collections = savedCollections,
                                        posts = posts,
                                        selected = savedCollectionFilter,
                                        onSelect = { savedCollectionFilter = it },
                                        onCreate = { showCreateCollection = true },
                                        onDeleteSelected = { confirmDeleteCollection = true }
                                    )
                                }
                            }
                            if (tab == "استكشاف" && searchType in setOf("all", "people")) {
                                item { SectionTitle("الأشخاص") }
                                if (users.isEmpty()) item { Text(AttaLocale.tr("لا يوجد أشخاص مطابقون للبحث"), color = Muted, modifier = Modifier.padding(12.dp)) }
                                items(users) { u ->
                                    CardBox {
                                        Row(Modifier.fillMaxWidth().clickable { openPublicProfile(u.optString("username")) }, verticalAlignment = Alignment.CenterVertically) {
                                            Avatar(u.optString("avatar"), u.name(), onClick = { openPublicProfile(u.optString("username")) })
                                            Spacer(Modifier.width(10.dp))
                                            Text(u.name(), color = White, modifier = Modifier.weight(1f))
                                        }
                                    }
                                }
                            }
                            if (tab == "استكشاف" && searchType != "people") {
                                item { SectionTitle(when (searchType) {
                                    "videos" -> "الفيديوهات"; "photos" -> "الصور"; else -> "المنشورات"
                                }) }
                            }
                            if (tab == "الرئيسية") {
                                item {
                                    CardBox {
                                        Row(verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(9.dp)) {
                                            Avatar(myAvatar, displayName.ifBlank { myUsername }, size = AttaSizes.avatarComposer, onClick = { navigate("الملف") })
                                        // كبسولة «بم تفكر؟» رمادية بجانب صورة المستخدم، وزر النشر
                                        // داخلها؛ معالج التحميل والنشر الحالي دون تغيير.
                                        OutlinedTextField(draft, { draft = it },
                                            modifier = Modifier.weight(1f).heightIn(min = AttaSizes.capsuleInputMinHeight),
                                            textStyle = androidx.compose.ui.text.TextStyle(fontSize = AttaSizes.inputFontSize),
                                            placeholder = { Text(AttaLocale.tr("بم تفكر؟"), color = Muted, fontSize = AttaSizes.inputPlaceholderFontSize) },
                                            minLines = 1, shape = RoundedCornerShape(AttaSizes.capsuleRadius),
                                            colors = OutlinedTextFieldDefaults.colors(
                                                focusedContainerColor = Black, unfocusedContainerColor = Black,
                                                focusedTextColor = White, unfocusedTextColor = White,
                                                cursorColor = Gold,
                                                focusedBorderColor = Color(0xFFE4E6EB),
                                                unfocusedBorderColor = Color(0xFFE4E6EB)),
                                            trailingIcon = {
                                            Box(Modifier.padding(horizontal = 6.dp)) {
                                                GoldPublishButton(!busy && (draft.isNotBlank() || pickedUri != null ||
                                                    youtubePostDraftId.isNotBlank() || mushafPostDraft != null ||
                                                    pollDraft != null),
                                                    label = if (scheduledPublishAt != null) "نشر مجدول" else "نشر") {
                                                task {
                                                    var image = ""; var video = ""
                                                    var postText = draft
                                                    val publishAt = scheduledPublishAt
                                                    if (publishAt != null) {
                                                        val scheduleErr = scheduleError(publishAt,
                                                            System.currentTimeMillis())
                                                        require(scheduleErr == null) {
                                                            scheduleErr ?: "موعد الجدولة غير صالح."
                                                        }
                                                    }
                                                    val sharedMushaf = mushafPostDraft
                                                    val sharedYoutube = youtubePostDraftId
                                                    require(sharedYoutube.isBlank() || (sharedMushaf == null && pickedUri == null)) {
                                                        "أزل المرفق الآخر قبل نشر فيديو يوتيوب"
                                                    }
                                                    if (sharedMushaf != null) require(postText.length <= 4500) { "اكتب وصفًا أقصر من 4500 حرف" }
                                                    if (sharedYoutube.isNotBlank()) postText = attachYoutubeToPost(postText, sharedYoutube, youtubePostDraftIsShort)
                                                    pickedUri?.let { uri ->
                                                        val mime = pickedMime.ifBlank { "image/jpeg" }
                                                        val url = withContext(Dispatchers.IO) {
                                                            uploadChatMedia(ctx, token, uri, mime, if (mime.startsWith("video/")) "video" else "image")
                                                        }
                                                        if (mime.startsWith("video/")) {
                                                            video = url
                                                            val coverBytes = runCatching { VideoPostPreview.uploadCover(ctx, uri) }.getOrNull()
                                                            if (coverBytes != null) {
                                                                image = withContext(Dispatchers.IO) {
                                                                    upload(token, "image/jpeg", "video-cover.jpg", coverBytes)
                                                                }
                                                            }
                                                        } else image = url
                                                    }
                                                    if (sharedMushaf != null) {
                                                        val pdfPath = withContext(Dispatchers.IO) {
                                                            uploadChatMedia(ctx,token,Uri.fromFile(sharedMushaf.document),"application/pdf","file")
                                                        }
                                                        postText += "\n\n"+mushafAttachmentLink(BASE,pdfPath,sharedMushaf.selection)
                                                    }
                                                    val attachedPoll = pollDraft
                                                    if (attachedPoll != null) {
                                                        val pollError = pollDraftError(attachedPoll.question,
                                                            attachedPoll.options, attachedPoll.durationHours)
                                                        require(pollError == null) { pollError ?: "بيانات الاستطلاع غير صحيحة." }
                                                    }
                                                    val postPayload = JSONObject().put("text", postText)
                                                        .put("image", image).put("video", video)
                                                    attachedPoll?.let { postPayload.put("poll", it.toJson()) }
                                                    // لون الكارت يُرسل فقط لمنشور نصي قصير بلا مرفقات؛
                                                    // يحفظه الخادم cardColor ويعيده مع المنشور.
                                                    val chosenCardColor = draftCardColor
                                                    if (chosenCardColor != null && image.isBlank() && video.isBlank() &&
                                                        attachedPoll == null && sharedMushaf == null &&
                                                        sharedYoutube.isBlank() &&
                                                        postText.trim().length in 1..ATTA_COLORED_POST_MAX_CHARS)
                                                        postPayload.put("cardColor", chosenCardColor)
                                                    if (publishAt != null) postPayload.put("publishAt", publishAt)
                                                    post("/api/posts", postPayload)
                                                    // لا تُمسح المسودة والاستطلاع إلا بعد نجاح النشر فعليًا؛
                                                    // عند أي خطأ يبقيان كما هما لإعادة المحاولة.
                                                    sharedMushaf?.discard(); mushafPostDraft = null
                                                    youtubePostDraftId = ""; youtubePostDraftTitle = ""; youtubePostDraftIsShort = false
                                                    pollDraft = null
                                                    draftCardColor = null
                                                    scheduledPublishAt = null
                                                    postDraftKey(draftOwner)?.let { prefs.edit().remove(it).apply() }
                                                    draft = ""; pickedUri = null
                                                    if (publishAt != null) {
                                                        featureMessage = "تمت جدولة المنشور للنشر في " +
                                                            scheduleLabel(publishAt)
                                                        scope.launch { refreshScheduledPosts() }
                                                    }
                                                    load("الرئيسية")
                                                    homeScrollTarget = 1
                                                    homeFirstPostRequest++

                                                }
                                            }
                                        }
                                        })
                                            // لا زر صورة هنا: «صورة» في شريط أدوات المنشئ
                                            // أسفل الكبسولة هي الوحيدة (بلا تكرار).
                                        }
                                        // ألوان كارت المنشور النصي القصير؛ لا تظهر إلا بعد
                                        // كتابة نص قصير، وتختفي تمامًا بلا نص أو مع أي مرفق
                                        // أو نص أطول من حد الكارت، ومعاينة فورية عند الاختيار.
                                        AnimatedVisibility(
                                            visible = shouldShowAttaCardColorPicker(
                                                draft,
                                                hasAttachment = pickedUri != null ||
                                                    youtubePostDraftId.isNotBlank() ||
                                                    mushafPostDraft != null || pollDraft != null
                                            ),
                                            enter = expandVertically() + fadeIn(),
                                            exit = shrinkVertically() + fadeOut()
                                        ) {
                                            Column {
                                                AttaCardColorPicker(
                                                    selected = draftCardColor,
                                                    onSelect = { draftCardColor = it },
                                                    modifier = Modifier.padding(top = 10.dp)
                                                )
                                                val previewColor = draftCardColor
                                                if (previewColor != null && draft.isNotBlank())
                                                    AttaColoredTextPostCard(
                                                        draft, previewColor,
                                                        modifier = Modifier.padding(top = 10.dp)
                                                    )
                                            }
                                        }
                                        pickedUri?.let { Text("مرفق: ${it.lastPathSegment ?: "ملف"}", color = GoldLight, fontSize = 11.sp) }
                                        youtubePostDraftId.takeIf { it.isNotBlank() }?.let { videoId ->
                                            Text(if (youtubePostDraftIsShort) "YouTube Short — سيظهر في الريلز"
                                                else "فيديو يوتيوب مرفق", color = GoldLight, fontSize = 12.sp)
                                            AsyncImage("https://i.ytimg.com/vi/$videoId/hqdefault.jpg",
                                                "معاينة فيديو يوتيوب", Modifier.fillMaxWidth().aspectRatio(16f / 9f),
                                                contentScale = ContentScale.Fit)
                                            if (youtubePostDraftTitle.isNotBlank())
                                                Text(youtubePostDraftTitle, color = White, fontSize = 12.sp)
                                            TextButton(onClick = {
                                                youtubePostDraftId = ""; youtubePostDraftTitle = ""; youtubePostDraftIsShort = false
                                            }) { Text(AttaLocale.tr("إزالة فيديو يوتيوب"), color = Muted) }
                                        }
                                        mushafPostDraft?.let { shared ->
                                            MushafPostGallery(shared.selection.pages, Uri.fromFile(shared.preview), Modifier.fillMaxWidth())
                                            Text(AttaLocale.tr("${shared.selection.title} • ${shared.selection.pageCount} صفحة • ملف كامل للقراءة"), color = GoldLight, fontSize = 11.sp)
                                            TextButton(onClick = { shared.discard(); mushafPostDraft = null; pickedUri = null }, enabled = !busy) {
                                                Text(AttaLocale.tr("إزالة المرفق"), color = Muted)
                                            }
                                        }
                                        pollDraft?.let { attachedPoll ->
                                            AttaPollDraftPreview(
                                                draft = attachedPoll,
                                                enabled = !busy,
                                                onEdit = { showPollComposer = true },
                                                onRemove = { pollDraft = null }
                                            )
                                        }
                                        scheduledPublishAt?.let { publishAt ->
                                            AttaSchedulePreview(
                                                publishAtMillis = publishAt,
                                                enabled = !busy,
                                                onChange = { showSchedulePicker = true },
                                                onClear = { scheduledPublishAt = null }
                                            )
                                        }
                                        if (showPollComposer) {
                                            AttaPollComposerDialog(
                                                initial = pollDraft,
                                                onDismiss = { showPollComposer = false },
                                                onSave = { pollDraft = it; showPollComposer = false }
                                            )
                                        }
                                        Spacer(Modifier.height(8.dp))
                                        HorizontalDivider(color = Color(0xFFE4E6EB))
                                        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                                            horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                            ComposerAction("image", "صورة", Color(0xFF45BD62)) { picker.launch("image/*") }
                                            ComposerAction("video", "فيديو", Color(0xFFF02849)) { picker.launch("video/*") }
                                            ComposerAction("chart", "استطلاع", Color(0xFFF7B928)) {
                                                if (!busy) showPollComposer = true
                                            }
                                            Box {
                                                var showFeelings by remember { mutableStateOf(false) }
                                                ComposerAction("smile", "مشاركة مشاعر", Color(0xFFF7B928)) {
                                                    showFeelings = true
                                                }
                                                DropdownMenu(expanded = showFeelings,
                                                    onDismissRequest = { showFeelings = false },
                                                    modifier = Modifier.background(Panel)
                                                        .border(1.dp, Border, RoundedCornerShape(10.dp))) {
                                                    listOf("سعيد", "متحمس", "ممتن", "فخور", "هادئ").forEach { feeling ->
                                                        DropdownMenuItem(
                                                            text = { Text(AttaLocale.tr("أشعر أنني $feeling"), color = GoldLight) },
                                                            onClick = {
                                                                showFeelings = false
                                                                val current = draft.trim()
                                                                draft = (if (current.isBlank()) "" else "$current ") +
                                                                    "— أشعر أنني $feeling"
                                                            })
                                                    }
                                                }
                                            }
                                            ComposerAction("clock", "جدولة", Color(0xFF1877F2)) {
                                                if (!busy) showSchedulePicker = true
                                            }
                                            ComposerAction("bookmark", "منشوراتي المجدولة", Color(0xFF1877F2)) {
                                                showScheduledPosts = true
                                                scope.launch { refreshScheduledPosts() }
                                            }
                                        }
                                    }
                                }

                            }
                            if (tab == "الرئيسية") {
                                // بطاقات قصص كبيرة أفقية مثل فيسبوك: إنشاء قصة
                                // بصورة المستخدم و+ أولًا، ثم قصص الأصدقاء
                                // الحقيقية (حالة نصية عند غياب الوسائط).
                                item {
                                    LazyRow(
                                        Modifier.fillMaxWidth()
                                            .background(Panel, RoundedCornerShape(8.dp))
                                            .padding(10.dp),
                                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                                    ) {
                                        item {
                                            PremiumStoryCard(
                                                label = displayName.ifBlank { myUsername },
                                                coverUrl = myAvatar,
                                                avatarUrl = myAvatar,
                                                isCreate = true,
                                                onClick = { showStoryComposer = true }
                                            )
                                        }
                                        items(stories, key = { it.optString("id", it.hashCode().toString()) }) { story ->
                                            val author = story.authorInfoOrSelf()
                                            PremiumStoryCard(
                                                label = author.name(),
                                                coverUrl = media(story.optString("media")),
                                                avatarUrl = author.optString("avatar"),
                                                statusText = story.optString("text"),
                                                onClick = { selectedStory = story }
                                            )
                                        }
                                    }
                                }
                            }
                            val visibleFeedPosts = visiblePostsForTab(
                                posts, locallyHiddenPostIds, tab == "الرئيسية")
                            // نتائج البحث المتقدم مفلترة خادميًا؛ والمحفوظة
                            // تُفلتر محليًا بمجموعتها؛ فلتر «أشخاص» بلا منشورات.
                            val feedItems = when {
                                tab == "استكشاف" && searchType == "people" -> emptyList()
                                tab == "المحفوظات" ->
                                    attaFilterSavedPosts(visibleFeedPosts, savedCollectionFilter)
                                else -> visibleFeedPosts
                            }
                            items(feedItems, key = { it.optString("id", it.hashCode().toString()) }) { p ->
                                val author = p.optJSONObject("authorInfo") ?: JSONObject()
                                val postId = p.optString("id")
                                var comment by remember(postId) { mutableStateOf("") }
                                var showComments by remember(postId) { mutableStateOf(false) }
                                var showReactors by remember(postId) { mutableStateOf(false) }
                                var showFullscreenVideo by remember(postId) { mutableStateOf(false) }
                                CardBox {
                                    var postMenuExpanded by remember(postId) { mutableStateOf(false) }
                                    val isMyPost = p.optString("author").equals(myUsername, ignoreCase = true)
                                    val canModerate = adminRole == "super_admin"
                                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                        Avatar(author.optString("avatar"), author.name(), onClick = { openPublicProfile(p.optString("author")) })
                                        Column(Modifier.weight(1f)) {
                                            Text(author.name().ifBlank { p.optString("author") }, color = GoldLight,
                                                fontSize = AttaSizes.postAuthorNameFont,
                                                fontWeight = FontWeight.Bold, modifier = Modifier.clickable { openPublicProfile(p.optString("author")) })
                                            Row(verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                                val postTime = attaPostTimeAr(p.optLong("createdAt"))
                                                if (postTime.isNotBlank())
                                                    Text(postTime, color = Muted, fontSize = 12.sp, maxLines = 1)
                                                Text("•", color = Muted, fontSize = 12.sp)
                                                SiteIcon("globe", size = AttaSizes.iconSmall, tint = Muted,
                                                    contentDescription = "منشور عام")
                                                Text(AttaLocale.tr("عام"), color = Muted, fontSize = 12.sp, maxLines = 1)
                                            }
                                            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                                if (p.optBoolean("pinned")) AttaPinnedBadge()
                                                if (postWasEdited(p)) AttaEditedBadge()
                                                if (postHiddenByMe(p) || postId in locallyHiddenPostIds)
                                                    AttaHiddenBadge()
                                                if (tab == "المحفوظات") {
                                                    val collectionName = savedCollections
                                                        .firstOrNull { it.id == attaPostCollectionId(p) }?.name
                                                    if (collectionName != null) Text(
                                                        collectionName, color = Gold, fontSize = 11.sp,
                                                        fontWeight = FontWeight.SemiBold,
                                                        modifier = Modifier.background(attaBlueSoftColor, RoundedCornerShape(8.dp))
                                                            .padding(horizontal = 7.dp, vertical = 2.dp))
                                                }
                                            }
                                        }
                                        Box {
                                            IconButton(onClick = { postMenuExpanded = true }) {
                                                SiteIcon("ellipsis", size = AttaSizes.iconPostAction, tint = Muted,
                                                    contentDescription = "خيارات المنشور")
                                            }
                                            DropdownMenu(expanded = postMenuExpanded, onDismissRequest = { postMenuExpanded = false },
                                                modifier = Modifier.background(Panel).border(1.dp, Border, RoundedCornerShape(10.dp))) {
                                                if (postId.isNotBlank()) {
                                                    DropdownMenuItem(text = { Text(AttaLocale.tr("نسخ رابط المنشور"), color = GoldLight) }, onClick = {
                                                        postMenuExpanded = false
                                                        featureMessage = if (copyPostLink(ctx, postId))
                                                            "تم نسخ رابط المنشور" else "تعذر نسخ رابط المنشور"
                                                    })
                                                    DropdownMenuItem(text = { Text(AttaLocale.tr("مشاركة رابط المنشور خارجيًا"), color = GoldLight) }, onClick = {
                                                        postMenuExpanded = false
                                                        if (!sharePostExternally(ctx, postId))
                                                            featureMessage = "تعذر فتح المشاركة الخارجية"
                                                    })
                                                }
                                                if (tab == "المحفوظات" && postId.isNotBlank()) {
                                                    DropdownMenuItem(text = {
                                                        Text(AttaLocale.tr("نقل إلى مجموعة"), color = GoldLight)
                                                    }, onClick = {
                                                        postMenuExpanded = false
                                                        assignCollectionPost = p
                                                    })
                                                }
                                                if (isMyPost && postId.isNotBlank()) {
                                                    DropdownMenuItem(text = {
                                                        Text(AttaLocale.tr("تعديل المنشور"), color = GoldLight)
                                                    }, onClick = {
                                                        postMenuExpanded = false
                                                        editingPost = p
                                                    })
                                                    val pinnedNow = p.optBoolean("pinned")
                                                    DropdownMenuItem(text = {
                                                        Text(AttaLocale.tr(if (pinnedNow) "إلغاء تثبيت المنشور" else "تثبيت المنشور"), color = GoldLight)
                                                    }, onClick = {
                                                        postMenuExpanded = false
                                                        task {
                                                            try {
                                                                post("/api/post-pin", JSONObject()
                                                                    .put("postId", postId).put("pinned", !pinnedNow))
                                                            } catch (e: Exception) {
                                                                throw IllegalStateException(arabicApiError(e,
                                                                    "تعذر تغيير تثبيت المنشور؛ تحقق من الاتصال وحاول مجددًا."))
                                                            }
                                                            featureMessage = if (pinnedNow) "أُلغي تثبيت المنشور"
                                                                else "تم تثبيت المنشور"
                                                            load(tab)
                                                        }
                                                    })
                                                }
                                                if (!isMyPost && postId.isNotBlank()) {
                                                    val hiddenNow = postHiddenByMe(p) ||
                                                        postId in locallyHiddenPostIds
                                                    DropdownMenuItem(text = {
                                                        Text(AttaLocale.tr(if (hiddenNow) "إظهار المنشور"
                                                            else "إخفاء المنشور"), color = GoldLight)
                                                    }, onClick = {
                                                        postMenuExpanded = false
                                                        task {
                                                            try {
                                                                post("/api/post-hide", JSONObject()
                                                                    .put("postId", postId)
                                                                    .put("hidden", !hiddenNow))
                                                            } catch (e: Exception) {
                                                                throw IllegalStateException(arabicApiError(e,
                                                                    if (hiddenNow) "تعذر إظهار المنشور؛ تحقق من الاتصال وحاول مجددًا."
                                                                    else "تعذر إخفاء المنشور؛ تحقق من الاتصال وحاول مجددًا."))
                                                            }
                                                            locallyHiddenPostIds = if (hiddenNow)
                                                                locallyHiddenPostIds - postId
                                                            else locallyHiddenPostIds + postId
                                                            posts = posts.map {
                                                                if (it.optString("id") == postId)
                                                                    postWithHiddenFlag(it, !hiddenNow)
                                                                else it
                                                            }
                                                            featureMessage = if (hiddenNow)
                                                                "أُظهر المنشور من جديد"
                                                            else "أُخفي المنشور ولن يظهر في الرئيسية"
                                                        }
                                                    })
                                                }
                                                if (!isMyPost && p.optString("author").isNotBlank()) {
                                                    val authorName = p.optString("author")
                                                    val mutedNow = authorName.lowercase() in mutedUsers
                                                    DropdownMenuItem(text = {
                                                        Text(AttaLocale.tr(if (mutedNow) "إلغاء كتم صاحب المنشور" else "كتم صاحب المنشور"), color = White)
                                                    }, onClick = {
                                                        postMenuExpanded = false
                                                        task {
                                                            try {
                                                                post("/api/user-mute", JSONObject()
                                                                    .put("username", authorName).put("muted", !mutedNow))
                                                            } catch (e: Exception) {
                                                                throw IllegalStateException(arabicApiError(e,
                                                                    "تعذر تغيير كتم المستخدم؛ تحقق من الاتصال وحاول مجددًا."))
                                                            }
                                                            mutedUsers = if (mutedNow) mutedUsers - authorName.lowercase()
                                                                else mutedUsers + authorName.lowercase()
                                                            featureMessage = if (mutedNow) "أُلغي كتم صاحب المنشور"
                                                                else "تم كتم صاحب المنشور ولن تظهر منشوراته في الموجز"
                                                            if (!mutedNow) load(tab)
                                                        }
                                                    })
                                                }
                                                if (isMyPost) {
                                                    DropdownMenuItem(text = { Text(AttaLocale.tr("أرشفة المنشور"), color = GoldLight) }, onClick = {
                                                        postMenuExpanded = false
                                                        task { post("/api/post-archive", JSONObject().put("postId", postId).put("archived", true)); load(tab) }
                                                    })
                                                }
                                                if (isMyPost || canModerate) {
                                                    DropdownMenuItem(text = { Text(AttaLocale.tr("حذف المنشور"), color = Color(0xFFE41E3F)) }, onClick = {
                                                        postMenuExpanded = false; confirmPostDelete = postId
                                                    })
                                                }
                                                if (!isMyPost) {
                                                    DropdownMenuItem(text = { Text(AttaLocale.tr("الإبلاغ عن المنشور أو تعليقاته"), color = GoldLight) }, onClick = {
                                                        postMenuExpanded = false; reportReason = ""; reportTarget = "post" to postId
                                                    })
                                                    DropdownMenuItem(text = { Text(AttaLocale.tr("حظر صاحب المنشور"), color = White) }, onClick = {
                                                        postMenuExpanded = false
                                                        task { post("/api/personal-block", JSONObject().put("username", p.optString("author")).put("action", "block")); load(tab) }
                                                    })
                                                    DropdownMenuItem(text = { Text(AttaLocale.tr("إلغاء الصداقة"), color = White) }, onClick = {
                                                        postMenuExpanded = false
                                                        task { post("/api/friend-action", JSONObject().put("username", p.optString("author")).put("action", "remove")); load(tab) }
                                                    })
                                                }
                                                if (!isMyPost && canModerate) {
                                                    DropdownMenuItem(text = { Text(AttaLocale.tr("إيقاف حساب الناشر"), color = Color(0xFFE41E3F)) }, onClick = {
                                                        postMenuExpanded = false; confirmAccountUser = p.optString("author")
                                                    })
                                                }
                                            }
                                        }
                                        if (!isMyPost && postId.isNotBlank() &&
                                            !postHiddenByMe(p) && postId !in locallyHiddenPostIds) {
                                            // إغلاق/إخفاء مباشر مثل فيسبوك، بنفس منطق قائمة ... .
                                            IconButton(onClick = {
                                                task {
                                                    try {
                                                        post("/api/post-hide", JSONObject()
                                                            .put("postId", postId).put("hidden", true))
                                                    } catch (e: Exception) {
                                                        throw IllegalStateException(arabicApiError(e,
                                                            "تعذر إخفاء المنشور؛ تحقق من الاتصال وحاول مجددًا."))
                                                    }
                                                    locallyHiddenPostIds = locallyHiddenPostIds + postId
                                                    posts = posts.map {
                                                        if (it.optString("id") == postId)
                                                            postWithHiddenFlag(it, true) else it
                                                    }
                                                    featureMessage = "أُخفي المنشور ولن يظهر في الرئيسية"
                                                }
                                            }) {
                                                SiteIcon("x", size = 22.dp, tint = Muted,
                                                    contentDescription = "إخفاء المنشور")
                                            }
                                        }
                                    }
                                    val visiblePostText = visibleYoutubePostText(visibleMushafPostText(p.optString("text"), BASE))
                                    if (isAttaColoredTextPost(p, visiblePostText))
                                        AttaColoredTextPostCard(visiblePostText,
                                            attaCardColorIndex(p, visiblePostText),
                                            modifier = Modifier.padding(vertical = 10.dp),
                                            onProfile = { openPublicProfile(it) })
                                    else if (visiblePostText.isNotBlank())
                                        PostTextContent(visiblePostText, modifier = Modifier.padding(vertical = 10.dp),
                                            onProfile = { openPublicProfile(it) })
                                    AttaPollCard(
                                        postId = postId,
                                        poll = p.optJSONObject("poll"),
                                        onVote = { optionId ->
                                            post("/api/post-poll-vote", JSONObject()
                                                .put("postId", postId).put("optionId", optionId))
                                        },
                                        modifier = Modifier.padding(vertical = 6.dp)
                                    )
                                    MushafPostActions(p.optString("text")) { pages ->
                                        quranReadingRange = pages; quranPage = pages.first; navigate("القرآن")
                                    }
                                    socialVideoInPost(p.optString("text"))?.let { social ->
                                        SocialVideoPostEmbed(social, Modifier.fillMaxWidth())
                                    }
                                    // الفيديو اليوتيوب يعمل في بطاقة المنشور بنسبة 16:9، دون عارض ريلز رأسي مكرر.
                                    youtubePostId(p.optString("text"))?.let { videoId ->
                                        YoutubePostMedia(videoId, activeYoutubePostId == postId,
                                            onPlay = {
                                                youtubePlayRequested = false
                                                activeYoutubePostId = postId
                                                activeYoutubePostVideoId = videoId
                                            },
                                            onStop = {
                                                if (activeYoutubePostId == postId) { activeYoutubePostId = ""; activeYoutubePostVideoId = "" }
                                            })
                                    }
                                    val image = media(p.optString("image")); val video = media(p.optString("video"))
                                    val mushafPages = parseMushafPostAttachment(p.optString("text"), BASE)?.pages
                                    if (mushafPages != null) MushafPostGallery(mushafPages, image.takeIf { it.isNotBlank() })
                                    if (image.isNotBlank() && mushafPages == null && video.isBlank()) ExpandableProfileMedia(image, "صورة المنشور",
                                        Modifier.fillMaxWidth().padding(vertical = 6.dp)
                                            .aspectRatio(1.15f),
                                        contentScale = ContentScale.Crop)
                                    if (video.isNotBlank()) {
                                        AttaExpandableVideo(video, image.takeIf { it.isNotBlank() },
                                            onOpen = { showFullscreenVideo = true })
                                    }
                                    // الملء العمودي يخص الفيديو المرفوع فقط، لا مقاطع YouTube الأفقية.
                                    if (showFullscreenVideo && video.isNotBlank()) {
                                        AttaFreshReelsViewer(
                                                posts = posts, startId = postId, postVideo85 = true,
                                                onDismiss = { showFullscreenVideo = false },
                                                loadInteractions = { id, kind, offset ->
                                                    get("/api/post-interactions?postId=${enc(id)}&kind=${enc(kind)}&offset=$offset")
                                                },
                                                sendReaction = { id, reaction, remove ->
                                                    post("/api/post-react", JSONObject().put("postId", id)
                                                        .put("reaction", reaction).put("remove", remove))
                                                },
                                                sendComment = { id, message ->
                                                    post("/api/post-comment", JSONObject().put("postId", id)
                                                        .put("text", message))
                                                },
                                                onShare = { id ->
                                                    post("/api/post-share", JSONObject().put("postId", id)
                                                        .put("text", ""))
                                                    showFullscreenVideo = false
                                                    if (tab != "الرئيسية") navigate("الرئيسية")
                                                    load("الرئيسية")
                                                    homeScrollTarget = 1
                                                    homeFirstPostRequest++
                                                },
                                                onOpenProfile = { user ->
                                                    showFullscreenVideo = false
                                                    openPublicProfile(user)
                                                },
                                                onSearch = { navigate("استكشاف") },
                                                onCreate = { openHomeComposer() },
                                                onMyProfile = { navigate("الملف") },
                                                myAvatar = myAvatar,
                                                myName = displayName.ifBlank { myUsername }
                                            )
                                    }
                                    p.optJSONObject("sharedPost")?.let { shared ->
                                        val visibleSharedText = visibleYoutubePostText(visibleMushafPostText(shared.optString("text"), BASE))
                                        if (isAttaColoredTextPost(shared, visibleSharedText))
                                            AttaColoredTextPostCard(visibleSharedText,
                                                attaCardColorIndex(shared, visibleSharedText),
                                                modifier = Modifier.padding(vertical = 6.dp),
                                                onProfile = { openPublicProfile(it) })
                                        else if (visibleSharedText.isNotBlank()) PostTextContent(visibleSharedText, color = GoldLight, onProfile = { openPublicProfile(it) })
                                        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                            if (shared.optBoolean("pinned")) AttaPinnedBadge()
                                            if (postWasEdited(shared)) AttaEditedBadge()
                                        }
                                        AttaPollCard(
                                            postId = shared.optString("id"),
                                            poll = shared.optJSONObject("poll"),
                                            onVote = { optionId ->
                                                post("/api/post-poll-vote", JSONObject()
                                                    .put("postId", shared.optString("id"))
                                                    .put("optionId", optionId))
                                            },
                                            modifier = Modifier.padding(vertical = 6.dp)
                                        )
                                        MushafPostActions(shared.optString("text")) { pages ->
                                            quranReadingRange = pages; quranPage = pages.first; navigate("القرآن")
                                        }
                                        parseMushafPostAttachment(shared.optString("text"), BASE)?.let { attachment ->
                                            MushafPostGallery(attachment.pages, media(shared.optString("image")).takeIf { it.isNotBlank() })
                                        }
                                        youtubePostId(shared.optString("text"))?.let { videoId ->
                                            val sharedYoutubePostId = "shared_" + postId
                                            YoutubePostMedia(videoId, activeYoutubePostId == sharedYoutubePostId,
                                                onPlay = { youtubePlayRequested = false; activeYoutubePostId = sharedYoutubePostId; activeYoutubePostVideoId = videoId },
                                                onStop = { if (activeYoutubePostId == sharedYoutubePostId) { activeYoutubePostId = ""; activeYoutubePostVideoId = "" } })
                                        }
                                    }
                                    HorizontalDivider(color = Border.copy(alpha = .5f), modifier = Modifier.padding(vertical = 7.dp))
                                    AttaPostActionBar(
                                        post = p,
                                        onToggleLike = { previous, remoteLiked ->
                                            if (previous == "like" && !remoteLiked) {
                                                post("/api/post-react", JSONObject().put("postId", postId)
                                                    .put("reaction", "like").put("remove", true))
                                            } else {
                                                post("/api/post-like", JSONObject().put("postId", postId))
                                            }
                                        },
                                        onReact = { reaction ->
                                            post("/api/post-react", JSONObject()
                                                .put("postId", postId).put("reaction", reaction))
                                        },
                                        onComments = { showComments = !showComments },
                                        onShare = {
                                            post("/api/post-share", JSONObject().put("postId", postId).put("text", ""))
                                            if (tab != "الرئيسية") navigate("الرئيسية")
                                            load("الرئيسية")
                                            homeScrollTarget = 1
                                            homeFirstPostRequest++
                                        },
                                        onSave = {
                                            post("/api/post-save", JSONObject().put("postId", postId))
                                            load(tab)
                                        },
                                        onShowPeople = { showReactors = true },
                                        onError = { e -> error = loadingFailureMessage(e) }
                                    )
                                    if (showReactors) {
                                        AttaPostReactorsDialog(
                                            postId = postId,
                                            onClose = { showReactors = false },
                                            loadPeople = { offset ->
                                                get("/api/post-interactions?postId=${enc(postId)}&kind=reactions&offset=$offset&limit=30")
                                            },
                                            onProfile = { user ->
                                                showReactors = false
                                                openPublicProfile(user)
                                            }
                                        )
                                    }
                                    if (showComments) {
                                        AttaRightAlignedComments(
                                            postId = postId,
                                            onClose = { showComments = false },
                                            fetchComments = { get("/api/post-interactions?postId=${enc(postId)}&kind=comments&limit=50") },
                                            sendComment = { message ->
                                                post("/api/post-comment", JSONObject().put("postId", postId).put("text", message))
                                                load(tab)
                                            },
                                            sendReply = { commentId, message ->
                                                post("/api/comment-reply", JSONObject().put("postId", postId)
                                                    .put("commentId", commentId).put("text", message))
                                                load(tab)
                                            },
                                            onProfile = { user -> showComments = false; openPublicProfile(user) },
                                            canPinComments = isMyPost,
                                            onPinComment = { commentId, pinned ->
                                                try {
                                                    post("/api/post-comment-pin", JSONObject()
                                                        .put("postId", postId)
                                                        .put("commentId", commentId)
                                                        .put("pinned", pinned))
                                                } catch (e: Exception) {
                                                    throw IllegalStateException(arabicApiError(e,
                                                        "تعذر تغيير تثبيت التعليق؛ تحقق من الاتصال وحاول مجددًا."))
                                                }
                                            }
                                        )
                                    }
                                }
                            }
                            if (tab == "الرئيسية" && loadingMore) item {
                                Box(Modifier.fillMaxWidth().padding(16.dp),
                                    contentAlignment = Alignment.Center) {
                                    CircularProgressIndicator(
                                        color = GoldLight, strokeWidth = 2.dp,
                                        modifier = Modifier.size(26.dp))
                                }
                            }
                            if (feedItems.isEmpty() && !screenLoading && error.isBlank() &&
                                !(tab == "استكشاف" && searchType == "people")) item {
                                Text(AttaLocale.tr(when {
                                    tab == "المحفوظات" -> "لا توجد منشورات محفوظة هنا"
                                    tab == "استكشاف" && search.isNotBlank() -> "لا توجد نتائج مطابقة للبحث"
                                    else -> "لا توجد منشورات ظاهرة حاليًا"
                                }), color = Muted, modifier = Modifier.padding(16.dp))
                            }
                                }
                            }
                        }
                        "الإعدادات" -> LazyColumn(
                            Modifier.weight(1f).padding(horizontal = 12.dp),
                            verticalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            item {
                                CardBox {
                                    SectionTitle("الإعدادات")
                                    Text(AttaLocale.tr("لغة التطبيق"),
                                        color = GoldLight, fontSize = 14.sp)
                                    AttaLanguageSwitcher()
                                    Text(AttaLocale.tr("اختر لغة عرض التطبيق. يُحفظ اختيارك تلقائيًا."),
                                        color = Muted, fontSize = 12.sp)
                                    HorizontalDivider(color = Border.copy(alpha = .5f))
                                    AttaThemeToggleRow(darkTheme) { enabled ->
                                        darkTheme = enabled
                                        AttaThemeState.dark = enabled
                                        attaSaveDarkTheme(ctx, enabled)
                                    }
                                    HorizontalDivider(color = Border.copy(alpha = .5f))
                                    PremiumMenuEntry("bell", "تخصيص التنبيهات") {
                                        showNotificationPrefs = true
                                    }
                                }
                            }
                            item {
                                CardBox {
                                    PremiumMenuEntry("shield", "الخصوصية وطلب حذف الحساب") {
                                        navigate("الخصوصية")
                                    }
                                    HorizontalDivider(color = Border.copy(alpha = .5f))
                                    PremiumMenuEntry("check", "فحص تحديث التطبيق") {
                                        updateCheckRequest++
                                    }
                                }
                            }
                        }
                        "الخصوصية" -> AccountPrivacyScreen(myUsername, busy, notificationsEnabled,
                            when (AttaPush.provider(ctx)) { "hms" -> "Huawei Push Kit"; "fcm" -> "Firebase Cloud Messaging"; else -> "لا توجد خدمة إشعارات مدعومة؛ يبقى التحديث داخل التطبيق عند فتحه" },
                            deletionRequest,
                            onNotifications = { enabled ->
                                notificationsEnabled = enabled; AttaPrivacy.setNotifications(ctx, enabled)
                                if (!enabled) AttaPush.unregister(ctx.applicationContext, token)
                            },
                            onRequestDeletion = { confirmation, reason -> task {
                                deletionRequest = post("/api/account-deletion-request", JSONObject().put("confirmation", confirmation).put("reason", reason)).optJSONObject("request")
                                featureMessage = "تم تسجيل طلب حذف الحساب. يمكنك متابعة حالته أو إلغاؤه من هذه الصفحة."
                            } },
                            onCancelDeletion = { task {
                                post("/api/account-deletion-request", JSONObject().put("action", "cancel"))
                                load("الخصوصية")
                            } }, onRefresh = { task { load("الخصوصية") } },
                            onWithdraw = {
                                val oldSession = token
                                AttaPush.unregister(ctx.applicationContext, oldSession)
                                scope.launch { withContext(Dispatchers.IO) {
                                    runCatching { api("/api/legal-consent", JSONObject().put("token", oldSession).put("version", AttaPrivacy.VERSION).put("accepted", false)) }
                                    runCatching { api("/api/logout", JSONObject().put("token", oldSession)) }
                                } }
                                clearLocalSession(); onPrivacyRevoked()
                            }, modifier = Modifier.weight(1f))
                        "القائمة" -> {
                            // قائمة بأسلوب فيسبوك: بحث محلي يفلتر البطاقات،
                            // بروفايل، دعوة أصدقاء، ثم شبكة بطاقات بعمودين.
                            var menuSearch by remember { mutableStateOf("") }
                            var menuSearchOpen by remember { mutableStateOf(false) }
                            fun matches(label: String, keywords: String = "") =
                                attaMenuMatches(menuSearch, label, keywords)
                            // بلا بطاقات رسائل/أصدقاء/إشعارات/يوتيوب: موجودة مرة واحدة
                            // في شريط التبويبات الظاهر على شاشة القائمة نفسها.
                            val menuCards = listOf<Pair<AttaMenuCardSpec, () -> Unit>>(
                                AttaMenuCardSpec("video", "ريلز", Color(0xFFE41E3F), "فيديو reels") to { navigate("ريلز") },
                                AttaMenuCardSpec("bookmark", "العناصر المحفوظة", Color(0xFF7C3AED), "المحفوظات مجموعات المحفوظات saved collections") to { navigate("المحفوظات") },
                                // القصص تعيش أعلى صندوق الرسائل في التطبيق.
                                AttaMenuCardSpec("image", "القصص", Color(0xFFF02849), "قصة stories") to { navigate("الرسائل") },
                                AttaMenuCardSpec("book-open", "القرآن", Color(0xFF0F766E), "المصحف quran") to { navigate("القرآن") },
                                AttaMenuCardSpec("hand-heart", "الأذكار", Color(0xFFD97706), "ذكر adhkar") to { navigate("الأذكار") },
                                AttaMenuCardSpec("book-text", "الأحاديث", Color(0xFF92400E), "حديث hadith") to { navigate("الأحاديث") },
                                AttaMenuCardSpec("trophy", "الرياضة", Color(0xFF16A34A), "مباريات كرة القدم sports") to { navigate("الرياضة") },
                                // القنوات تبويب داخل شاشة الرياضة نفسها.
                                AttaMenuCardSpec("monitor", "القنوات", Color(0xFFDC2626), "قناة بث مباشر channels") to { navigate("الرياضة") },
                                AttaMenuCardSpec("users", "المجموعات", Color(0xFF2563EB), "مجموعة groups") to { navigate("المجموعات") },
                                AttaMenuCardSpec("search", "الاستكشاف", Color(0xFF0891B2), "بحث explore") to { navigate("استكشاف") },
                                AttaMenuCardSpec("lock", "الإعدادات", Color(0xFF65676B), "كلمة السر الحساب settings") to { navigate("الإعدادات") },
                                AttaMenuCardSpec("globe", "الوضع الليلي", Color(0xFF7C3AED), "الوضع النهاري المظهر dark light") to {
                                    val enabled = !darkTheme
                                    darkTheme = enabled
                                    AttaThemeState.dark = enabled
                                    attaSaveDarkTheme(ctx, enabled)
                                },
                                AttaMenuCardSpec("bell", "التنبيهات المخصصة", Color(0xFF9333EA), "تخصيص التنبيهات") to { showNotificationPrefs = true },
                                AttaMenuCardSpec("log-out", "تسجيل الخروج", Color(0xFFE41E3F), "خروج logout") to { confirmLogout = true }
                            )
                            val visibleMenuCards = menuCards.filter {
                                matches(it.first.label, it.first.keywords)
                            }
                            val inviteVisible = matches("دعوة الأصدقاء", "إضافة صديق invite friends")
                            // بقية التنقّل الحالي كما هو، في قائمة أسفل الشبكة.
                            val secondaryMenu = buildList<Triple<String, String, @Composable () -> Unit>> {
                                if (adminRole == "super_admin" || adminRole == "moderator") {
                                    // يعيّن المالك حسابات المشرفين كلًّا على حدة من جهة الخادم.
                                    add(Triple("لوحة الإدارة", "إدارة admin") {
                                        PremiumMenuEntry("shield", "لوحة الإدارة") { navigate("الإدارة") }
                                    })
                                }
                                add(Triple("أرشيف منشوراتي", "أرشيف archive") {
                                    PremiumMenuEntry("bookmark", "أرشيف منشوراتي") { navigate("أرشيفي") }
                                })
                                // لا صف «الملف الشخصي» هنا: بطاقة البروفايل أعلى القائمة هي الوحيدة.
                                add(Triple("ظهور المكالمة فوق التطبيقات", "مكالمة call overlay") {
                                    PremiumMenuEntry("phone", "ظهور المكالمة فوق التطبيقات") {
                                        runCatching { ctx.startActivity(CallWindow.settings(ctx)) }
                                            .onFailure { featureMessage = "افتح إعدادات الهاتف ثم اسمح للعطا بالظهور فوق التطبيقات" }
                                    }
                                })
                                add(Triple("إظهار المكالمات والأذان على شاشة القفل", "شاشة القفل أذان lock screen") {
                                    PremiumMenuEntry("bell", "إظهار المكالمات والأذان على شاشة القفل") {
                                        val action = if (android.os.Build.VERSION.SDK_INT >= 34)
                                            "android.settings.MANAGE_APP_USE_FULL_SCREEN_INTENT" else android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS
                                        runCatching {
                                            val settings = Intent(action).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, ctx.packageName)
                                            if (android.os.Build.VERSION.SDK_INT >= 34) settings.data = android.net.Uri.parse("package:" + ctx.packageName)
                                            ctx.startActivity(settings)
                                        }.onFailure { featureMessage = "افتح إعدادات إشعارات العطا واسمح بالظهور على شاشة القفل" }
                                    }
                                })
                                add(Triple("فحص إشعارات الخلفية", "إشعارات push") {
                                    PremiumMenuEntry("check", "فحص إشعارات الخلفية") { task {
                                        val canNotifyNow = AttaPush.canNotify(ctx)
                                        val blockReason = when {
                                            canNotifyNow -> ""
                                            !AttaPrivacy.accepted(ctx) -> "موافقة الخصوصية غير محفوظة على الهاتف"
                                            !AttaPrivacy.notifications(ctx) -> "الإشعارات موقوفة من إعدادات التطبيق"
                                            else -> "إذن التنبيهات غير ممنوح من الهاتف"
                                        }
                                        // انتظر اكتمال التسجيل قبل قراءة حالة الخادم
                                        // حتى لا يقرأ الفحص صفرًا سباقيًا.
                                        val registeredBefore = prefs.getLong("push_registered_at", 0L)
                                        AttaPush.register(ctx.applicationContext, token, myUsername)
                                        if (canNotifyNow) {
                                            var waitedMs = 0L
                                            while (waitedMs < 8000L &&
                                                prefs.getLong("push_registered_at", 0L) <= registeredBefore) {
                                                delay(250L); waitedMs += 250L
                                            }
                                        }
                                        val provider = AttaPush.provider(ctx)
                                        val providerName = when (provider) { "hms" -> "Huawei Push Kit"; "fcm" -> "Firebase"; else -> "خدمة غير متاحة على هذا الهاتف" }
                                        val status = get("/api/push/status?provider=$provider")
                                        val serverOk = status.optBoolean("serverConfigured") && status.optBoolean("projectMatches")
                                        val saved = status.optInt("registeredDevices", 0)
                                        val registration = prefs.getLong("push_registered_at", 0L)
                                        val registeredUser = prefs.getString("push_registered_user", "").orEmpty()
                                        val registeredHere = registration > 0L && registeredUser == myUsername.lowercase()
                                        val permissionOk = android.os.Build.VERSION.SDK_INT < 33 ||
                                            ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
                                        val channelOk = androidx.core.app.NotificationManagerCompat.from(ctx).areNotificationsEnabled()
                                        val callReport = status.optJSONObject("lastCallPush")
                                        val callResult = if (callReport == null) "لا يوجد اختبار مكالمة مسجّل بعد"
                                            else "آخر محاولة مكالمة: ${callReport.optInt("accepted", 0)} مقبولة من مزودي الإشعارات / " +
                                                "${callReport.optInt("attempted", 0)} محاولة" +
                                                (callReport.optString("error").takeIf { it.isNotBlank() }?.let { " — $it" } ?: "")
                                        featureMessage = "$providerName بالتطبيق: ${if (AttaPush.ready(ctx)) "جاهز" else "غير مفعّل — يحتاج ربط حساب المطور"}\n" +
                                            "خادم Cloudflare: ${if (serverOk) "جاهز" else "يحتاج ضبط/نشر"}\n" +
                                            "الأجهزة المسجلة: $saved\n" +
                                            "تسجيل هذا الهاتف: ${if (registeredHere) "مؤكد محليًا" else "لم يتأكد بعد"}\n" +
                                            "حالة التسجيل المحلي: ${if (canNotifyNow) "مسموح" else "ممنوع — $blockReason"}\n" +
                                            "إذن التنبيهات: ${if (permissionOk && channelOk) "مسموح" else "ممنوع"}\n" +
                                            "$callResult\n" +
                                            "قبول مزود الإشعارات لا يعني ضمان العرض على شاشة القفل."
                                    } }
                                })
                                add(Triple("إرسال إشعار تجريبي لجهازي", "إشعار تجريبي test") {
                                    PremiumMenuEntry("bell", "إرسال إشعار تجريبي لجهازي") { task {
                                        val result = post("/api/push/test", JSONObject().put("provider", AttaPush.provider(ctx)))
                                        featureMessage = "قبل مزود الإشعارات إرسال ${result.optInt("acceptedByProvider", result.optInt("acceptedByFirebase", 0))} إشعار إلى الجهاز. راقب شريط الإشعارات؛ قد يقيّد الهاتف العمل في الخلفية."
                                    } }
                                })
                                add(Triple("فحص تحديث التطبيق", "تحديث update") {
                                    PremiumMenuEntry("check", "فحص تحديث التطبيق") { updateCheckRequest++ }
                                })
                                add(Triple("تغيير كلمة السر", "كلمة المرور password") {
                                    PremiumMenuEntry("lock", "تغيير كلمة السر") { changePasswordDialog = true }
                                })
                                add(Triple("الخصوصية وطلب حذف الحساب", "خصوصية حذف privacy") {
                                    PremiumMenuEntry("shield", "الخصوصية وطلب حذف الحساب") { navigate("الخصوصية") }
                                })
                                add(Triple("سياسة الخصوصية وشروط الاستخدام", "شروط حقوق البيانات terms privacy") {
                                    LegalLinks { legalDocument = it }
                                })
                            }
                            val visibleSecondary = secondaryMenu.filter { matches(it.first, it.second) }
                            LazyColumn(
                                Modifier.weight(1f).padding(horizontal = 12.dp),
                                verticalArrangement = Arrangement.spacedBy(10.dp)
                            ) {
                                item {
                                    Row(
                                        Modifier.fillMaxWidth().padding(top = 6.dp),
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Text(
                                            AttaLocale.tr("القائمة"), color = White,
                                            fontSize = AttaSizes.screenTitleFont, fontWeight = FontWeight.Bold,
                                            modifier = Modifier.weight(1f)
                                        )
                                        Box(
                                            Modifier.size(AttaSizes.circleButton).clip(CircleShape)
                                                .background(attaCircleColor)
                                                .clickable {
                                                    menuSearchOpen = !menuSearchOpen
                                                    if (!menuSearchOpen) menuSearch = ""
                                                }
                                                .semantics {
                                                    contentDescription = AttaLocale.tr("بحث في القائمة")
                                                },
                                            contentAlignment = Alignment.Center
                                        ) { SiteIcon("search", size = AttaSizes.iconHeader, tint = White) }
                                    }
                                }
                                if (menuSearchOpen) item {
                                    OutlinedTextField(
                                        value = menuSearch,
                                        onValueChange = { menuSearch = it },
                                        modifier = Modifier.fillMaxWidth().heightIn(min = AttaSizes.searchHeight),
                                        singleLine = true,
                                        textStyle = androidx.compose.ui.text.TextStyle(fontSize = AttaSizes.inputFontSize),
                                        shape = RoundedCornerShape(AttaSizes.searchRadius),
                                        placeholder = {
                                            Text(AttaLocale.tr("ابحث في القائمة"), color = Muted, fontSize = AttaSizes.inputPlaceholderFontSize)
                                        },
                                        leadingIcon = { SiteIcon("search", size = AttaSizes.iconInline, tint = Muted) },
                                        trailingIcon = if (menuSearch.isNotEmpty()) {
                                            {
                                                Box(
                                                    Modifier.size(AttaSizes.circleButton).clip(CircleShape)
                                                        .background(attaCircleColor)
                                                        .clickable { menuSearch = "" },
                                                    contentAlignment = Alignment.Center
                                                ) { SiteIcon("x", size = AttaSizes.iconSmall, tint = White) }
                                            }
                                        } else null,
                                        colors = OutlinedTextFieldDefaults.colors(
                                            focusedContainerColor = Panel,
                                            unfocusedContainerColor = Panel,
                                            focusedBorderColor = Color.Transparent,
                                            unfocusedBorderColor = Color.Transparent,
                                            focusedTextColor = White,
                                            unfocusedTextColor = White,
                                            cursorColor = Gold
                                        )
                                    )
                                }
                                item {
                                    AttaFbMenuProfileCard(
                                        name = displayName.ifBlank { myUsername },
                                        avatar = myAvatar
                                    ) { navigate("الملف") }
                                }
                                if (inviteVisible) item {
                                    AttaFbMenuInviteCard { navigate("الأصدقاء") }
                                }
                                items(visibleMenuCards.chunked(2)) { row ->
                                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                        row.forEach { (spec, action) ->
                                            AttaFbMenuCard(
                                                spec, Modifier.weight(1f),
                                                danger = spec.label == "تسجيل الخروج",
                                                onClick = action
                                            )
                                        }
                                        if (row.size == 1) Spacer(Modifier.weight(1f))
                                    }
                                }
                                if (visibleMenuCards.isEmpty() && !inviteVisible &&
                                    visibleSecondary.isEmpty()) item {
                                    CardBox {
                                        Text(
                                            AttaLocale.tr("لا توجد بطاقات مطابقة لبحثك"),
                                            color = Muted, fontSize = 15.sp,
                                            modifier = Modifier.fillMaxWidth(),
                                            textAlign = TextAlign.Center
                                        )
                                    }
                                }
                                if (visibleSecondary.isNotEmpty()) item {
                                    CardBox {
                                        visibleSecondary.forEachIndexed { index, entry ->
                                            if (index > 0) HorizontalDivider(
                                                color = Border.copy(alpha = .5f)
                                            )
                                            entry.third()
                                        }
                                    }
                                }
                                item { Spacer(Modifier.height(8.dp)) }
                            }
                        }
                        "أرشيفي" -> LazyColumn(Modifier.weight(1f).padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            item { SectionTitle("منشوراتي المؤرشفة") }
                            items(archivedPosts) { p ->
                                CardBox {
                                    Text(p.optString("text").ifBlank { "منشور بدون نص" }, color = White)
                                    TextButton(onClick = { task {
                                        post("/api/post-archive", JSONObject().put("postId", p.optString("id")).put("archived", false))
                                        archivedPosts = get("/api/post-archive-list").arr("posts")
                                    } }) { Text(AttaLocale.tr("استعادة المنشور"), color = GoldLight) }
                                }
                            }
                        }
                        "الإدارة" -> LazyColumn(Modifier.weight(1f).padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            if (adminRole in listOf("super_admin", "moderator")) {
                                item { if (adminRole == "super_admin") AdminOwnerHero(displayName, myAvatar, adminSummary.optString("owner").ifBlank { myUsername }) else SectionTitle("لوحة المشرف • متابعة البلاغات والحسابات") }
                                if (adminRole == "super_admin") item { CardBox { AdminAdhanVoicesPanel(token) } }
                                if (adminRole == "super_admin") item { CardBox { AdminFootballPanel(token, owner = myUsername) } }
                                item {
                                    CardBox {
                                        AdminStatisticsPanel(adminSummary)
                                        GoldButton("تحديث الإحصائيات", !busy) { task { load("الإدارة") } }
                                        adminSummary.optJSONObject("deletion")?.takeIf { adminRole == "super_admin" }?.let { deletion ->
                                            Text("حذف حساب قيد الاستكمال: @${deletion.optString("username")}", color = GoldLight)
                                            GoldButton("استكمال حذف الحساب", !busy) {
                                                confirmAccountAction = "delete_user"; confirmAccountUser = deletion.optString("username")
                                                accountDeleteProgress = ""; error = ""
                                            }
                                        }
                                    }
                                }
                                if (adminRole == "super_admin") item {
                                    CardBox { AdminProtectionPanel(adminSummary.optBoolean("securityConfigured"), busy,
                                        runTask = { task(it) }, request = { path, data -> post(path, data) },
                                        protect = { adminPasswordAction = it }, onRefresh = { refresh() }) }
                                }
                                item {
                                    SectionTitle("إدارة الحسابات")
                                    PremiumAuthTextField(adminSearch, { adminSearch = it }, "ابحث بالاسم أو اسم المستخدم")
                                    GoldButton("بحث", !busy) { task { load("الإدارة") } }
                                }
                                items(adminUsers) { u ->
                                    val username = u.optString("username")
                                    CardBox {
                                        Text(u.optString("displayName").ifBlank { username }, color = White, fontWeight = FontWeight.Bold)
                                        Text("@$username", color = Muted, fontSize = 12.sp)
                                        Text(if (u.optString("role") == "moderator") "مشرف" else if (u.optBoolean("banned")) "محظور" else if (u.optBoolean("disabled")) "معطّل" else "مفعّل", color = GoldLight, fontSize = 12.sp)
                                        if (username != myUsername && u.optString("role") != "super_admin" && (adminRole == "super_admin" || u.optString("role") != "moderator")) {
                                            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())) {
                                                if (u.optBoolean("banned") || u.optBoolean("disabled")) TextButton(enabled = !busy, onClick = { task {
                                                    post("/api/admin/action", JSONObject().put("action", "activate").put("username", username))
                                                    load("الإدارة")
                                                } }) { Text(AttaLocale.tr("إعادة تفعيل"), color = GoldLight) }
                                                else {
                                                    TextButton(onClick = { confirmAccountAction = "suspend"; confirmAccountUser = username; error = "" }) { Text(AttaLocale.tr("تعطيل"), color = GoldLight) }
                                                    TextButton(onClick = { confirmAccountAction = "ban"; confirmAccountUser = username; error = "" }) { Text(AttaLocale.tr("حظر"), color = Color(0xFFE41E3F)) }
                                                }
                                                if (adminRole == "super_admin") TextButton(onClick = {
                                                    confirmAccountAction = "delete_user"; confirmAccountUser = username
                                                    accountDeleteProgress = ""; error = ""
                                                }) { Text(AttaLocale.tr("حذف نهائي"), color = Color(0xFFE41E3F)) }
                                                if (adminRole == "super_admin") {
                                                    TextButton(onClick = { adminEditUser = username; adminEditUserName = u.optString("displayName") }) { Text(AttaLocale.tr("تعديل الاسم"), color = GoldLight) }
                                                    TextButton(onClick = { task {
                                                        post("/api/admin/action", JSONObject().put("action", if (u.optString("role") == "moderator") "remove_moderator" else "make_moderator")
                                                            .put("username", username)); load("الإدارة")
                                                    } }) {
                                                        SiteIcon("user-plus", size = 18.dp)
                                                        Text(if (u.optString("role") == "moderator") " إزالة الإشراف" else " إضافة مشرف", color = GoldLight)
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                                if (adminNextOffset >= 0) item {
                                    GoldButton("عرض المزيد من الحسابات", !busy) { task {
                                        val accounts = get("/api/admin/users?q=${enc(adminSearch)}&offset=$adminNextOffset")
                                        adminUsers = (adminUsers + accounts.arr("users")).distinctBy { it.optString("username") }
                                        adminNextOffset = if (accounts.isNull("nextOffset")) -1 else accounts.optInt("nextOffset", -1)
                                    } }
                                }
                                item { SectionTitle("طلبات حذف الحساب") }
                                if (deletionRequests.isEmpty()) item { Text(AttaLocale.tr("لا توجد طلبات حذف معلّقة"), color = Muted) }
                                items(deletionRequests, key = { "deletion:" + it.optString("id") }) { request ->
                                    val target = request.optString("username")
                                    CardBox {
                                        Text(AttaLocale.tr("طلب حذف @$target"), color = GoldLight)
                                        Text(request.optString("reason").ifBlank { "بدون سبب إضافي" }, color = White)
                                        TextButton(onClick = { openPublicProfile(target) }) { Text(AttaLocale.tr("مراجعة الحساب"), color = GoldLight) }
                                        if (adminRole == "super_admin" && target != adminSummary.optString("owner") && target != myUsername) TextButton(onClick = {
                                            confirmAccountAction = "delete_user"; confirmAccountUser = target
                                            accountDeleteProgress = ""
                                        }) { Text(AttaLocale.tr("مراجعة وتنفيذ الحذف"), color = Color(0xFFE41E3F)) }
                                        else Text(AttaLocale.tr("حساب المدير الرئيسي محمي دائمًا."), color = Muted)
                                    }
                                }
                                item { SectionTitle("بلاغات المحتوى") }
                                if (adminReports.none { !it.optBoolean("resolved") }) item { Text(AttaLocale.tr("لا توجد بلاغات معلّقة"), color = Muted) }
                                items(adminReports.filter { !it.optBoolean("resolved") }, key = { "report:" + it.optString("id") }) { report ->
                                    CardBox {
                                        Text("${if (report.optString("targetType") == "post") "منشور" else "حساب"} • ${report.optString("targetId")}", color = GoldLight)
                                        Text(report.optString("reason"), color = White)
                                        Text("مقدّم البلاغ: @${report.optString("reporter")}", color = Muted)
                                        val author = report.optString("targetUsername")
                                        if (author.isNotBlank()) TextButton(onClick = { openPublicProfile(author) }) { Text(AttaLocale.tr("مراجعة حساب الناشر"), color = GoldLight) }
                                        if (adminRole == "super_admin" && report.optString("targetType") == "post") TextButton(onClick = { confirmPostDelete = report.optString("targetId") }) {
                                            Text(AttaLocale.tr("حذف المنشور المخالف"), color = Color(0xFFE41E3F))
                                        }
                                        TextButton(enabled = !busy, onClick = { task {
                                            post("/api/admin/action", JSONObject().put("action", "resolve_report").put("reportId", report.optString("id")))
                                            load("الإدارة")
                                        } }) { Text(AttaLocale.tr("تمت مراجعة البلاغ"), color = GoldLight) }
                                    }
                                }
                                item {
                                    SectionTitle("إدارة المنشورات")
                                    PremiumAuthTextField(adminPostSearch, { adminPostSearch = it }, "ابحث في نص المنشور أو اسم الناشر")
                                    GoldButton("بحث / تحديث المنشورات", !busy) { task { load("الإدارة") } }
                                }
                                items(adminPosts) { p ->
                                    CardBox {
                                        Text("@${p.optString("author")}", color = GoldLight)
                                        Text(p.optString("text"), color = White)
                                        if (adminRole == "super_admin") TextButton(onClick = { adminEditPost = p.optString("id"); adminEditPostText = p.optString("text") }) { Text(AttaLocale.tr("تعديل المنشور"), color = GoldLight) }
                                        if (adminRole == "super_admin") TextButton(onClick = { confirmPostDelete = p.optString("id") }) {
                                            Text(AttaLocale.tr("حذف المنشور"), color = Color(0xFFE41E3F))
                                        }
                                    }
                                }
                            } else item { Text(AttaLocale.tr("هذه الصفحة متاحة للإدارة فقط"), color = Muted) }
                        }
                        "الأصدقاء" -> LazyColumn(Modifier.weight(1f).padding(horizontal = 8.dp)) {
                            if (requests.isNotEmpty()) item { SectionTitle("طلبات الصداقة (${requests.size})") }
                            items(requests, key = { "request_" + it.optJSONObject("user")?.optString("username").orEmpty() }) { r ->
                                val u = r.optJSONObject("user") ?: JSONObject()
                                val peer = u.optString("username")
                                CardBox {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Avatar(u.optString("avatar"), u.name(), onClick = { openPublicProfile(peer) })
                                        Spacer(Modifier.width(8.dp))
                                        Text(u.name(), color = GoldLight, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                                    }
                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        GoldButton("قبول", !busy) { updateFriend(peer, "accept") }
                                        TextButton(onClick = { updateFriend(peer, "decline") }, enabled = !busy) { Text(AttaLocale.tr("رفض")) }
                                    }
                                }
                            }
                            if (users.any { u -> !u.optString("username").equals(myUsername, true) && u.optString("friendState") != "friends" }) {
                                item { SectionTitle(if (search.isBlank()) "اقتراحات الأصدقاء" else "نتائج البحث") }
                            }
                            items(users.filter { !it.optString("username").equals(myUsername, true) && it.optString("friendState") != "friends" },
                                key = { "user_" + it.optString("username") }) { u ->
                                val peer = u.optString("username")
                                val state = u.optString("friendState")
                                CardBox {
                                    Row(verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                                        Avatar(u.optString("avatar"), u.name(), onClick = { openPublicProfile(peer) })
                                        Text(u.name(), color = White, fontWeight = FontWeight.Bold,
                                            modifier = Modifier.weight(1f).clickable { openPublicProfile(peer) },
                                            maxLines = 1)
                                        when (state) {
                                            "incoming" -> TextButton(onClick = { updateFriend(peer, "accept") }, enabled = !busy) {
                                                Text(AttaLocale.tr("قبول"), color = GoldLight, fontSize = 12.sp)
                                            }
                                            "outgoing" -> TextButton(onClick = { updateFriend(peer, "cancel") }, enabled = !busy) {
                                                Text(AttaLocale.tr("إلغاء الطلب"), color = Muted, fontSize = 12.sp)
                                            }
                                            else -> if (u.optBoolean("allowFriendRequests", true))
                                                TextButton(onClick = { updateFriend(peer, "request") }, enabled = !busy) {
                                                    Text(AttaLocale.tr("+ إضافة صديق"), color = GoldLight, fontSize = 12.sp)
                                                }
                                        }
                                    }
                                }
                            }
                            item { SectionTitle("أصدقائي (${friends.size})") }
                            if (friends.isEmpty()) item {
                                Text(AttaLocale.tr("لم تضف أصدقاء بعد. ابحث عن شخص واضغط إضافة صديق."), color = Muted,
                                    modifier = Modifier.padding(12.dp))
                            }
                            items(friends, key = { "friend_" + it.optString("username") }) { u ->
                                val peer = u.optString("username")
                                CardBox {
                                    Row(verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                        Avatar(u.optString("avatar"), u.name(), onClick = { openPublicProfile(peer) })
                                        Text(u.name(), color = White, fontWeight = FontWeight.Bold,
                                            modifier = Modifier.weight(1f).clickable { openPublicProfile(peer) },
                                            maxLines = 1)
                                        IconButton(onClick = { openChat(peer) }, modifier = Modifier.size(AttaSizes.circleButton)) {
                                            SiteIcon("message-circle", tint = GoldLight, size = AttaSizes.iconInline)
                                        }
                                        IconButton(onClick = { openCall(peer, "audio") }, modifier = Modifier.size(AttaSizes.circleButton)) {
                                            SiteIcon("phone", tint = GoldLight, size = AttaSizes.iconInline)
                                        }
                                        IconButton(onClick = { openCall(peer, "video") }, modifier = Modifier.size(AttaSizes.circleButton)) {
                                            SiteIcon("video", tint = GoldLight, size = AttaSizes.iconInline)
                                        }
                                    }
                                }
                            }
                        }
                        "الرسائل" -> Box(Modifier.weight(1f)) {
                            if (chatWith.isBlank()) {
                                MessengerInbox(
                                    myUsername = myUsername,
                                    contacts = friends,
                                    inbox = inboxPreviews,
                                    hiddenPeers = hiddenChatPeers,
                                    onDeleteConversation = { peer -> task {
                                        val result = post("/api/conversation-delete", JSONObject().put("with", peer))
                                        val removed = result.optJSONArray("removed")
                                        (0 until (removed?.length() ?: 0)).forEach { AttaPush.cancelMessage(ctx, removed!!.optString(it)) }
                                        hiddenChatPeers = hiddenChatPeers + peer.lowercase()
                                        inboxPreviews = inboxPreviews.filterNot { it.username.equals(peer, ignoreCase = true) }
                                        load("الرسائل")
                                    } },
                                    stories = stories,
                                    onAddStory = { showStoryComposer = true },
                                    onStory = { selectedStory = it },
                                    loading = inboxLoading,
                                    onOpen = { username -> openChat(username) },
                                    onProfile = { username -> openPublicProfile(username) },
                                    onRefresh = { refresh() },
                                    myAvatar = myAvatar,
                                    onOpenSettings = { navigate("الإعدادات") }
                                )
                            } else {
                                val target = activeChatPerson?.takeIf { it.optString("username") == chatWith }
                                    ?: friends.firstOrNull { it.optString("username") == chatWith }
                                    ?: groups.firstOrNull { it.optString("id") == chatWith || it.optString("groupId") == chatWith }
                                    ?: JSONObject().put("username", chatWith)
                                MessengerThread(
                                    person = target, fallbackUsername = chatWith,
                                    myUsername = myUsername,
                                    messages = (earlierMessages + messages).distinctBy { it.optString("id") },
                                    hasOlder = historyCursor.isNotBlank(),
                                    onOlder = {
                                        val peer = chatWith
                                        val account = token
                                        val cursor = historyCursor
                                        task {
                                            val response = get("/api/history?with=" + enc(peer) + "&before=" + enc(cursor))
                                            if (chatWith == peer && token == account && historyCursor == cursor) {
                                                earlierMessages = response.arr("messages") + earlierMessages
                                                historyCursor = response.optString("before").takeUnless { it == "null" }.orEmpty()
                                                historyStarted = true
                                            }
                                        }
                                    },
                                    onEdit = { messageId, updated ->
                                        val peer = chatWith
                                        task {
                                            post("/api/message-edit", JSONObject().put("with", peer).put("id", messageId).put("text", updated))
                                            refreshConversation(peer)
                                        }
                                    },
                                    onForward = { destination, content ->
                                        task {
                                            post("/api/message-send", JSONObject().put("to", destination.trim().lowercase()).put("text", content)
                                                .put("clientId", java.util.UUID.randomUUID().toString()))
                                        }
                                    },
                                    chatText = chatText, sending = busy,
                                    onTextChange = { chatText = it.take(6000) },
                                    onSend = {
                                        val receiver = chatWith
                                        val content = chatText.trim()
                                        if (content.isNotEmpty() && receiver.isNotBlank() && !busy) {
                                            task {
                                                post("/api/message-send", JSONObject()
                                                    .put("to", receiver).put("text", content))
                                                rememberChatPeer(receiver)
                                                if (chatWith == receiver && chatText.trim() == content) chatText = ""
                                                if (chatWith == receiver)
                                                    refreshConversation(receiver)
                                            }
                                        }
                                    },
                                    onPickImage = { chatImagePicker.launch("image/*") },
                                    onPickVideo = { chatVideoPicker.launch("video/*") },
                                    onPickAudio = { chatAudioPicker.launch("audio/*") },
                                    onPickDocument = { chatPdfPicker.launch("application/pdf") },
                                    onProfile = { openPublicProfile(chatWith) },
                                    onDeleteMessage = { id, deleteScope ->
                                        val peer = chatWith
                                        task {
                                            post("/api/message-delete", JSONObject().put("with", peer).put("messageId", id).put("scope", deleteScope))
                                            AttaPush.cancelMessage(ctx, id)
                                            if (chatWith == peer) refreshConversation(peer)
                                        }
                                    },
                                    onVoiceCall = { openCall(chatWith, "audio") },
                                    onVideoCall = { openCall(chatWith, "video") },
                                    onBack = { chatWith = ""; activeChatPerson = null; messages = emptyList(); refresh() },
                                    onRefresh = { task { refreshConversation(chatWith) } }
                                )
                            }
                        }
                        "الإشعارات" -> LazyColumn(Modifier.weight(1f)
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            item {
                                Row(Modifier.fillMaxWidth().padding(vertical = 6.dp),
                                    verticalAlignment = Alignment.CenterVertically) {
                                    Text(AttaLocale.tr("الإشعارات"), color = GoldLight, fontSize = 23.sp,
                                        fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                                    TextButton(onClick = { showNotificationPrefs = true }) {
                                        SiteIcon("bell", size = AttaSizes.iconInline, tint = Gold)
                                        Spacer(Modifier.width(4.dp))
                                        Text(AttaLocale.tr("تخصيص التنبيهات"), color = Gold, fontSize = 13.sp)
                                    }
                                    val unread = notifications.count { !it.optBoolean("read", false) }
                                    if (unread > 0) Text(AttaLocale.tr("$unread جديد"), color = GoldLight,
                                        modifier = Modifier.background(Panel, RoundedCornerShape(12.dp))
                                            .padding(horizontal = 10.dp, vertical = 5.dp),
                                        fontSize = 12.sp)
                                }
                            }
                            if (notifications.isEmpty()) item {
                                CardBox {
                                    Row(Modifier.fillMaxWidth().padding(vertical = 22.dp),
                                        verticalAlignment = Alignment.CenterVertically) {
                                        SiteIcon("bell", size = 29.dp, tint = GoldLight)
                                        Spacer(Modifier.width(12.dp))
                                        Text(AttaLocale.tr("لا توجد إشعارات حتى الآن"), color = Muted, fontSize = 15.sp)
                                    }
                                }
                            }
                            items(notifications, key = { it.optString("id").ifBlank { it.hashCode().toString() } }) { n ->
                                val unread = !n.optBoolean("read", false)
                                Column(Modifier.fillMaxWidth()
                                    .background(if (unread) attaBlueSoftColor else Panel,
                                        RoundedCornerShape(16.dp))
                                    .border(if (unread) 1.dp else .5.dp,
                                        if (unread) Gold.copy(alpha = .78f) else Border.copy(alpha = .5f),
                                        RoundedCornerShape(16.dp))
                                    .clickable { openNativeNotification(n) }
                                    .padding(horizontal = 14.dp, vertical = 12.dp)) {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Box(Modifier.size(AttaSizes.circleButton).clip(CircleShape)
                                            .background(Gold.copy(alpha = .14f)),
                                            contentAlignment = Alignment.Center) {
                                            SiteIcon("bell", size = AttaSizes.iconMenuEntry, tint = GoldLight)
                                        }
                                        Spacer(Modifier.width(10.dp))
                                        Text(n.optString("fromName").ifBlank { n.optString("from") }.ifBlank { "AL-ATTA" },
                                            color = if (unread) GoldLight else White,
                                            fontWeight = FontWeight.SemiBold,
                                            modifier = Modifier.weight(1f), maxLines = 1)
                                        if (unread) Box(Modifier.size(8.dp)
                                            .background(Gold, CircleShape))
                                    }
                                    val message = when (n.optString("type")) {
                                        "like" -> "أعجب بمنشورك"
                                        "reaction" -> "تفاعل مع منشورك"
                                        "comment" -> "علّق على منشورك"
                                        "comment-reply" -> "رد على تعليقك"
                                        "mention" -> "أشار إليك في منشور أو تعليق"
                                        "friend-request" -> "أرسل إليك طلب صداقة"
                                        "friend-accepted" -> "قبل طلب صداقتك"
                                        "follow" -> "بدأ متابعتك"
                                        "share" -> "شارك منشورك"
                                        "new-post" -> "نشر منشورًا جديدًا"
                                        else -> n.optString("text").ifBlank { "لديك إشعار جديد" }
                                    }
                                    Text(message, color = White, fontSize = 14.sp,
                                        modifier = Modifier.padding(start = 47.dp, top = 6.dp))
                                }
                            }
                            if (notifications.any { !it.optBoolean("read", false) }) item {
                                GoldButton("تحديد الكل كمقروء") {
                                    task { post("/api/notifications/read", JSONObject()); load(tab) }
                                }
                            }
                        }
                        "المجموعات" -> LazyColumn(Modifier.weight(1f).padding(8.dp)) {
                            item { SectionTitle("المجموعات")
                                OutlinedTextField(groupName, { groupName = it }, label = { Text(AttaLocale.tr("اسم المجموعة الجديدة")) }, singleLine = true, shape = RoundedCornerShape(AttaSizes.fieldRadius), textStyle = androidx.compose.ui.text.TextStyle(fontSize = AttaSizes.inputFontSize), modifier = Modifier.fillMaxWidth().heightIn(min = AttaSizes.fieldMinHeight))
                                GoldButton("إنشاء مجموعة", groupName.isNotBlank()) { task { post("/api/groups", JSONObject().put("name", groupName).put("members", JSONArray())); groupName = ""; load(tab) } }
                            }
                            items(groups) { g -> CardBox {
                                Text(g.optString("name"), color = GoldLight, fontWeight = FontWeight.Bold)
                                Text("الأعضاء: ${g.optJSONArray("members")?.length() ?: 0}", color = Muted)
                            } }
                        }
                        "يوتيوب" -> LazyColumn(Modifier.weight(1f).padding(8.dp), state = youtubeListState,
                            verticalArrangement = Arrangement.spacedBy(7.dp)) {
                            item(key = "youtube_recommendation_topics") {
                                Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                                    Text(AttaLocale.tr("اقتراحات"), color = GoldLight,
                                        fontSize = 14.sp, fontWeight = FontWeight.Bold)
                                    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                        verticalAlignment = Alignment.CenterVertically) {
                                        listOf("قرآن", "أحاديث", "الأذكار", "رياضة", "أخبار").forEach { category ->
                                            val selected = category == youtubeCategory && youtubeSearch.isBlank()
                                            OutlinedButton(onClick = {
                                                youtubeCategory = category
                                                youtubeSearch = ""
                                                task { load("يوتيوب") }
                                            }, shape = RoundedCornerShape(18.dp),
                                                border = BorderStroke(1.dp, if (selected) Gold else Border),
                                                colors = ButtonDefaults.outlinedButtonColors(
                                                    containerColor = if (selected) Gold else Panel,
                                                    contentColor = if (selected) Color.White else Muted),
                                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 2.dp),
                                                modifier = Modifier.height(34.dp)) {
                                                Text(category, fontSize = 12.sp, maxLines = 1)
                                            }
                                        }
                                    }
                                }
                            }
                            if (youtubeSearch.isBlank()) item {
                                val suggestions = when (youtubeCategory) {
                                    "قرآن" -> listOf(
                                        "محمد صديق المنشاوي", "محمود خليل الحصري", "عبدالباسط عبدالصمد",
                                        "مصطفى إسماعيل", "محمد رفعت", "علي جابر", "بدر التركي",
                                        "ماهر المعيقلي", "خالد الجليل")
                                    "أحاديث" -> listOf("سمير مصطفى", "إسحاق الحويني", "مصطفى العدوي",
                                        "محمد حسين يعقوب", "محمد حسان", "عبدالرزاق البدر")
                                    "الأذكار" -> listOf("أذكار الصباح", "أذكار المساء", "أذكار النوم",
                                        "أذكار بعد الصلاة", "حصن المسلم")
                                    "أخبار" -> listOf("الجزيرة مباشر", "العربية أخبار", "الجزيرة نت")
                                    else -> emptyList()
                                }
                                if (suggestions.isNotEmpty()) {
                                    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                                        horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                        suggestions.forEach { suggestion ->
                                            OutlinedButton(onClick = {
                                                youtubeSearch = suggestion
                                                task { load("يوتيوب") }
                                            }, modifier = Modifier.height(34.dp),
                                                shape = RoundedCornerShape(18.dp),
                                                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 2.dp),
                                                border = BorderStroke(1.dp, Border),
                                                colors = ButtonDefaults.outlinedButtonColors(
                                                    containerColor = Panel, contentColor = GoldLight)) {
                                                Text(suggestion, color = GoldLight, fontSize = 12.sp)
                                            }
                                        }
                                    }
                                }
                            }
                            if (youtubeItems.isEmpty() && !busy && !screenLoading) item {
                                Text(AttaLocale.tr("لا توجد نتائج"), color = Muted, fontSize = 14.sp,
                                    modifier = Modifier.padding(vertical = 8.dp))
                            }
                            items(youtubeItems) { v ->
                                val id = v.optString("id")
                                val validId = id.matches(Regex("[A-Za-z0-9_-]{11}"))
                                // بطاقة الموقع: صورة 16:9 بعرض البطاقة، ثم العنوان والقناة،
                                // والضغطة تفتح مشغّل السحب بملء الشاشة ويبدأ التشغيل فورًا.
                                Column(Modifier.fillMaxWidth()
                                    .shadow(2.dp, RoundedCornerShape(8.dp))
                                    .background(Panel, RoundedCornerShape(8.dp))
                                    .clip(RoundedCornerShape(8.dp))
                                    .clickable(enabled = validId) {
                                        youtubeId = id
                                        youtubeSelectedTitle = v.optString("title")
                                        youtubeSelectedChannel = v.optString("channel")
                                        youtubeSelectedThumbnail = v.optString("thumbnail")
                                        activeYoutubePostId = ""
                                        youtubePlayRequested = true
                                    }) {
                                    AsyncImage(v.optString("thumbnail"), "اختيار الفيديو وتشغيله",
                                        Modifier.fillMaxWidth().aspectRatio(16f / 9f)
                                            .background(Color.Black),
                                        contentScale = ContentScale.Crop)
                                    Column(Modifier.padding(horizontal = 9.dp, vertical = 9.dp),
                                        verticalArrangement = Arrangement.spacedBy(5.dp)) {
                                        Text(v.optString("title").ifBlank { "فيديو" }, color = GoldLight,
                                            fontWeight = FontWeight.SemiBold,
                                            fontSize = 13.sp, lineHeight = 18.sp, maxLines = 2,
                                            overflow = TextOverflow.Ellipsis)
                                        Text(v.optString("channel"), color = Muted, fontSize = 12.sp,
                                            maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    }
                                    if (validId) {
                                        IconButton(modifier = Modifier.size(48.dp)
                                            .semantics { contentDescription = "اختيار مشاركة كمنشور أو في الريلز" },
                                            onClick = {
                                                youtubeShareSelection = id to v.optString("title").take(160)
                                            }) { SiteIcon("share", size = 20.dp, tint = Muted) }
                                    }
                                }
                            }
                            item(key = "youtube_note") {
                                Text(AttaLocale.tr("التشغيل عبر مشغّل YouTube الرسمي؛ قد تظهر إعلانات يوتيوب. النتائج العامة ليست اقتراحات حسابك الشخصية."),
                                    color = Muted, fontSize = 12.sp, lineHeight = 20.sp,
                                    modifier = Modifier.padding(vertical = 8.dp))
                            }
                        }
                        "الملف" -> LazyColumn(Modifier.weight(1f).padding(8.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            item {
                                CardBox {
                                    ProfileTimelineHeader(profile, friends.size,
                                        onAvatar = { if (!busy) profileAvatarPicker.launch("image/*") },
                                        onCover = { if (!busy) profileCoverPicker.launch("image/*") })
                                    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                        listOf("المنشورات", "حول", "الأصدقاء", "الصور", "الفيديوهات").forEach { section ->
                                            TextButton(onClick = {
                                                ownProfileFilter = section
                                                // التعديل خاص بصفحة «حول» فقط، لا بالمنشورات أو الصور.
                                                if (section != "حول") editProfileDetails = false
                                            }) { Text(section, color = if (ownProfileFilter == section) GoldLight else Muted) }
                                        }
                                    }
                                    if (ownProfileFilter == "الأصدقاء") {
                                        friends.take(12).chunked(3).forEach { row ->
                                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                                row.forEach { friend -> Column(Modifier.weight(1f).clickable { openPublicProfile(friend.optString("username")) }) {
                                                    ProfileMediaImage(friend.optString("avatar"), friend.name(), Modifier.fillMaxWidth().aspectRatio(1f).clip(RoundedCornerShape(12.dp)), profile = true)
                                                    Text(friend.name(), color = White, fontSize = 12.sp, maxLines = 2)
                                                } }
                                            }
                                        }
                                    }
                                    if (ownProfileFilter == "حول") {
                                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                        SectionTitle("التفاصيل")
                                        Spacer(Modifier.weight(1f))
                                        TextButton(onClick = { editProfileDetails = !editProfileDetails }, enabled = !busy) {
                                            SiteIcon(if (editProfileDetails) "x" else "pencil", size = 17.dp, tint = GoldLight)
                                            Spacer(Modifier.width(5.dp))
                                            Text(if (editProfileDetails) "إلغاء" else "تعديل الملف الشخصي",
                                                color = GoldLight, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                                        }
                                    }
                                    if (editProfileDetails) {
                                    OutlinedTextField(profileBio, { profileBio = it.take(300) },
                                        label = { Text(AttaLocale.tr("نبذة عني")) }, shape = RoundedCornerShape(AttaSizes.fieldRadius), textStyle = androidx.compose.ui.text.TextStyle(fontSize = AttaSizes.inputFontSize), modifier = Modifier.fillMaxWidth().heightIn(min = AttaSizes.fieldMinHeight))
                                    Spacer(Modifier.height(6.dp))
                                    OutlinedTextField(profileCountry, { profileCountry = it.take(60) },
                                        label = { Text(AttaLocale.tr("البلد")) }, shape = RoundedCornerShape(AttaSizes.fieldRadius), textStyle = androidx.compose.ui.text.TextStyle(fontSize = AttaSizes.inputFontSize), modifier = Modifier.fillMaxWidth().heightIn(min = AttaSizes.fieldMinHeight), singleLine = true)
                                    Spacer(Modifier.height(6.dp))
                                    OutlinedTextField(profileCity, { profileCity = it.take(60) },
                                        label = { Text(AttaLocale.tr("المدينة")) }, shape = RoundedCornerShape(AttaSizes.fieldRadius), textStyle = androidx.compose.ui.text.TextStyle(fontSize = AttaSizes.inputFontSize), modifier = Modifier.fillMaxWidth().heightIn(min = AttaSizes.fieldMinHeight), singleLine = true)
                                    Spacer(Modifier.height(6.dp))
                                    OutlinedTextField(profileEducation, { profileEducation = it.take(100) },
                                        label = { Text(AttaLocale.tr("التعليم / الجامعة")) }, shape = RoundedCornerShape(AttaSizes.fieldRadius), textStyle = androidx.compose.ui.text.TextStyle(fontSize = AttaSizes.inputFontSize), modifier = Modifier.fillMaxWidth().heightIn(min = AttaSizes.fieldMinHeight), singleLine = true)
                                    Spacer(Modifier.height(6.dp))
                                    OutlinedTextField(profileWork, { profileWork = it.take(100) },
                                        label = { Text(AttaLocale.tr("العمل")) }, shape = RoundedCornerShape(AttaSizes.fieldRadius), textStyle = androidx.compose.ui.text.TextStyle(fontSize = AttaSizes.inputFontSize), modifier = Modifier.fillMaxWidth().heightIn(min = AttaSizes.fieldMinHeight), singleLine = true)
                                    Spacer(Modifier.height(8.dp))
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Switch(checked = allowFriendRequests, onCheckedChange = { allowFriendRequests = it })
                                        Text(AttaLocale.tr(" استقبال طلبات الصداقة"), color = GoldLight)
                                    }
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Switch(checked = accountPrivate, onCheckedChange = { accountPrivate = it })
                                        Text(AttaLocale.tr(" حساب خاص (المنشورات للأصدقاء فقط)"), color = GoldLight)
                                    }
                                    GoldButton("حفظ المعلومات", !busy) {
                                        task {
                                            val updated = post("/api/profile", JSONObject()
                                                .put("bio", profileBio)
                                                .put("country", profileCountry)
                                                .put("city", profileCity)
                                                .put("education", profileEducation)
                                                .put("work", profileWork)
                                                .put("allowFriendRequests", allowFriendRequests)
                                                .put("accountPrivate", accountPrivate))
                                            profile = updated.optJSONObject("user") ?: profile
                                            editProfileDetails = false
                                            featureMessage = "تم حفظ معلومات الملف الشخصي"
                                        }
                                    }
                                    } else {
                                        listOf("الدولة" to profileCountry, "المدينة" to profileCity,
                                            "التعليم" to profileEducation, "العمل" to profileWork).forEach { (label, value) ->
                                            if (value.isNotBlank()) Text("$label: $value", color = White)
                                        }
                                        Text("طلبات الصداقة: ${if (allowFriendRequests) "مسموحة" else "مخفية"}", color = Muted)
                                    }
                                    Spacer(Modifier.height(6.dp))
                                    PremiumAuthOutlineButton("تغيير كلمة السر") { changePasswordDialog = true }
                                    }
                                }
                            }
                            if (ownProfileFilter !in listOf("حول", "الأصدقاء")) item { SectionTitle("منشوراتي") }
                            if (ownPosts.isEmpty() && !screenLoading && error.isBlank()) item { Text(AttaLocale.tr("لا توجد منشورات ظاهرة حاليًا"), color = White) }
                            items(ownPosts.filter { p -> when (ownProfileFilter) {
                                "الصور" -> p.optString("image").isNotBlank()
                                "الفيديوهات" -> p.optString("video").isNotBlank() || youtubePostId(p.optString("text")) != null
                                "حول", "الأصدقاء" -> false
                                else -> true
                            } }, key = { "own_" + it.optString("id", it.hashCode().toString()) }) { post ->
                                var ownShowComments by remember(post.optString("id")) { mutableStateOf(false) }
                                var ownShowReactors by remember(post.optString("id")) { mutableStateOf(false) }
                                CardBox {
                                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        Text(profile.name(), color = GoldLight, fontWeight = FontWeight.Bold,
                                            modifier = Modifier.weight(1f))
                                        if (post.optBoolean("pinned")) AttaPinnedBadge()
                                        if (postWasEdited(post)) AttaEditedBadge()
                                    }
                                    val ownText = visibleYoutubePostText(visibleMushafPostText(post.optString("text"), BASE))
                                    if (isAttaColoredTextPost(post, ownText))
                                        AttaColoredTextPostCard(ownText, attaCardColorIndex(post, ownText),
                                            modifier = Modifier.padding(vertical = 6.dp),
                                            onProfile = { openPublicProfile(it) })
                                    else if (ownText.isNotBlank()) PostTextContent(ownText, onProfile = { openPublicProfile(it) })
                                    AttaPollCard(
                                        postId = post.optString("id"),
                                        poll = post.optJSONObject("poll"),
                                        onVote = { optionId ->
                                            post("/api/post-poll-vote", JSONObject()
                                                .put("postId", post.optString("id"))
                                                .put("optionId", optionId))
                                        },
                                        modifier = Modifier.padding(vertical = 6.dp)
                                    )
                                    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                                        horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                        val ownPostId = post.optString("id")
                                        val ownPinned = post.optBoolean("pinned")
                                        TextButton(onClick = { editingPost = post },
                                            enabled = !busy && ownPostId.isNotBlank()) {
                                            Text("تعديل المنشور", color = GoldLight)
                                        }
                                        TextButton(onClick = {
                                            task {
                                                try {
                                                    post("/api/post-pin", JSONObject()
                                                        .put("postId", ownPostId).put("pinned", !ownPinned))
                                                } catch (e: Exception) {
                                                    throw IllegalStateException(arabicApiError(e,
                                                        "تعذر تغيير تثبيت المنشور؛ تحقق من الاتصال وحاول مجددًا."))
                                                }
                                                featureMessage = if (ownPinned) "أُلغي تثبيت المنشور"
                                                    else "تم تثبيت المنشور"
                                                load("الملف")
                                            }
                                        }, enabled = !busy && ownPostId.isNotBlank()) {
                                            Text(if (ownPinned) "إلغاء التثبيت" else "تثبيت المنشور", color = GoldLight)
                                        }
                                        TextButton(onClick = {
                                            featureMessage = if (copyPostLink(ctx, ownPostId))
                                                "تم نسخ رابط المنشور" else "تعذر نسخ رابط المنشور"
                                        }, enabled = ownPostId.isNotBlank()) {
                                            Text("نسخ الرابط", color = GoldLight)
                                        }
                                        TextButton(onClick = {
                                            if (!sharePostExternally(ctx, ownPostId))
                                                featureMessage = "تعذر فتح المشاركة الخارجية"
                                        }, enabled = ownPostId.isNotBlank()) {
                                            Text("مشاركة خارجية", color = GoldLight)
                                        }
                                        TextButton(onClick = { confirmPostDelete = ownPostId },
                                            enabled = !busy && ownPostId.isNotBlank()) {
                                            Text("حذف المنشور", color = Color(0xFFE41E3F))
                                        }
                                    }
                                    MushafPostActions(post.optString("text")) { pages ->
                                        quranReadingRange = pages; quranPage = pages.first; navigate("القرآن")
                                    }
                                    youtubePostId(post.optString("text"))?.let { videoId ->
                                        val ownId = "own_" + post.optString("id")
                                        YoutubePostMedia(videoId, activeYoutubePostId == ownId,
                                            onPlay = { youtubePlayRequested = false; activeYoutubePostId = ownId; activeYoutubePostVideoId = videoId },
                                            onStop = { if (activeYoutubePostId == ownId) { activeYoutubePostId = ""; activeYoutubePostVideoId = "" } })
                                    }
                                    val ownMushafPages = parseMushafPostAttachment(post.optString("text"), BASE)?.pages
                                    if (ownMushafPages != null) MushafPostGallery(ownMushafPages, media(post.optString("image")).takeIf { it.isNotBlank() })
                                    // عنصر واحد: المصغرة ملصق المشغّل لا صورة فوقه.
                                    if (post.optString("image").isNotBlank() && ownMushafPages == null &&
                                        post.optString("video").isBlank() &&
                                        youtubePostId(post.optString("text")) == null)
                                        ExpandableProfileMedia(post.optString("image"), "صورة منشوري",
                                            Modifier.fillMaxWidth().heightIn(max = 320.dp), ContentScale.Fit)
                                    if (post.optString("video").isNotBlank())
                                        AttaExpandableVideo(media(post.optString("video")),
                                            media(post.optString("image")).takeIf { it.isNotBlank() })
                                    // إعجاب/تعليق/مشاركة/حفظ مثل الرئيسية تمامًا.
                                    HorizontalDivider(color = Border.copy(alpha = .5f),
                                        modifier = Modifier.padding(vertical = 7.dp))
                                    AttaPostActionBar(
                                        post = post,
                                        onToggleLike = { previous, remoteLiked ->
                                            if (previous == "like" && !remoteLiked) {
                                                post("/api/post-react", JSONObject()
                                                    .put("postId", post.optString("id"))
                                                    .put("reaction", "like").put("remove", true))
                                            } else {
                                                post("/api/post-like", JSONObject()
                                                    .put("postId", post.optString("id")))
                                            }
                                        },
                                        onReact = { reaction ->
                                            post("/api/post-react", JSONObject()
                                                .put("postId", post.optString("id"))
                                                .put("reaction", reaction))
                                        },
                                        onComments = { ownShowComments = !ownShowComments },
                                        onShare = {
                                            post("/api/post-share", JSONObject()
                                                .put("postId", post.optString("id")).put("text", ""))
                                            navigate("الرئيسية")
                                            load("الرئيسية")
                                            homeScrollTarget = 1
                                            homeFirstPostRequest++
                                        },
                                        onSave = {
                                            post("/api/post-save", JSONObject()
                                                .put("postId", post.optString("id")))
                                            load("الملف")
                                        },
                                        onShowPeople = { ownShowReactors = true },
                                        onError = { e -> error = loadingFailureMessage(e) }
                                    )
                                    if (ownShowReactors) {
                                        AttaPostReactorsDialog(
                                            postId = post.optString("id"),
                                            onClose = { ownShowReactors = false },
                                            loadPeople = { offset ->
                                                get("/api/post-interactions?postId=${enc(post.optString("id"))}&kind=reactions&offset=$offset&limit=30")
                                            },
                                            onProfile = { user ->
                                                ownShowReactors = false
                                                openPublicProfile(user)
                                            }
                                        )
                                    }
                                    if (ownShowComments) {
                                        AttaRightAlignedComments(
                                            postId = post.optString("id"),
                                            onClose = { ownShowComments = false },
                                            fetchComments = {
                                                get("/api/post-interactions?postId=${enc(post.optString("id"))}&kind=comments&limit=50")
                                            },
                                            sendComment = { message ->
                                                post("/api/post-comment", JSONObject()
                                                    .put("postId", post.optString("id"))
                                                    .put("text", message))
                                                load("الملف")
                                            },
                                            sendReply = { commentId, message ->
                                                post("/api/comment-reply", JSONObject()
                                                    .put("postId", post.optString("id"))
                                                    .put("commentId", commentId)
                                                    .put("text", message))
                                                load("الملف")
                                            },
                                            onProfile = { user ->
                                                ownShowComments = false
                                                openPublicProfile(user)
                                            },
                                            canPinComments = true,
                                            onPinComment = { commentId, pinned ->
                                                try {
                                                    post("/api/post-comment-pin", JSONObject()
                                                        .put("postId", post.optString("id"))
                                                        .put("commentId", commentId)
                                                        .put("pinned", pinned))
                                                } catch (e: Exception) {
                                                    throw IllegalStateException(arabicApiError(e,
                                                        "تعذر تغيير تثبيت التعليق؛ تحقق من الاتصال وحاول مجددًا."))
                                                }
                                            }
                                        )
                                    }
                                }
                            }
                            if (ownCursor != null) item {
                                GoldButton(if (loadingMore) "جارٍ التحميل..." else "تحميل منشوراتي الأقدم", !loadingMore && !screenLoading) {
                                    val cursor = ownCursor
                                    val accountToken = token
                                    task {
                                        loadingMore = true
                                        try {
                                            val page = FeedPages.fetch(::get, cursor, myUsername)
                                            if (token == accountToken && tab == "الملف") {
                                                ownPosts = FeedPages.merge(ownPosts, page); ownCursor = page.nextCursor
                                            }
                                        } finally { loadingMore = false }
                                    }
                                }
                            }
                        }
                    }
                }

            }
            if ((!youtubePipMode || FeedVideoCoordinator.viewerOpen) && profilePeer.isNotBlank() && token.isNotBlank()) {
                Box(Modifier.fillMaxSize().background(Black).safeDrawingPadding()) {
                    PublicUserProfile(
                        username = profilePeer, profile = publicProfile, recentPosts = publicPosts,
                        isLoading = publicProfileLoading,
                        onBack = { profilePeer = ""; publicProfile = null },
                        onMessage = {
                            val peer = profilePeer
                            profilePeer = ""; publicProfile = null
                            openChat(peer)
                        },
                        friendUsers = publicFriends,
                        onOpenFriend = { friend -> openPublicProfile(friend) },
                        onFriendAction = { action -> updateFriend(profilePeer, action) },
                        onVoiceCall = { openCall(profilePeer, "audio") },
                        onVideoCall = { openCall(profilePeer, "video") },
                        onReport = { kind, id -> reportReason = ""; reportTarget = kind to id },
                        onUnhidePost = { postId ->
                            task {
                                try {
                                    post("/api/post-hide", JSONObject()
                                        .put("postId", postId).put("hidden", false))
                                } catch (e: Exception) {
                                    throw IllegalStateException(arabicApiError(e,
                                        "تعذر إظهار المنشور؛ تحقق من الاتصال وحاول مجددًا."))
                                }
                                locallyHiddenPostIds = locallyHiddenPostIds - postId
                                publicPosts = publicPosts.map {
                                    if (it.optString("id") == postId)
                                        postWithHiddenFlag(it, false) else it
                                }
                                posts = posts.map {
                                    if (it.optString("id") == postId)
                                        postWithHiddenFlag(it, false) else it
                                }
                                featureMessage = "أُظهر المنشور من جديد"
                            }
                        },
                        onYoutubePost = { postId, videoId ->
                            youtubePlayRequested = false
                            activeYoutubePostId = "profile_" + postId
                            activeYoutubePostVideoId = videoId
                        },
                        myUsername = myUsername,
                        canModerate = adminRole == "super_admin",
                        // نفس endpoints الرئيسية: إعجاب/تعليقات/مشاركة/حفظ/حذف.
                        postActions = ProfilePostActions(
                            toggleLike = { postId, previous, remoteLiked ->
                                if (previous == "like" && !remoteLiked) {
                                    post("/api/post-react", JSONObject().put("postId", postId)
                                        .put("reaction", "like").put("remove", true))
                                } else {
                                    post("/api/post-like", JSONObject().put("postId", postId))
                                }
                            },
                            react = { postId, reaction ->
                                post("/api/post-react", JSONObject()
                                    .put("postId", postId).put("reaction", reaction))
                            },
                            fetchComments = { postId ->
                                get("/api/post-interactions?postId=${enc(postId)}&kind=comments&limit=50")
                            },
                            sendComment = { postId, message ->
                                post("/api/post-comment", JSONObject()
                                    .put("postId", postId).put("text", message))
                            },
                            sendReply = { postId, commentId, message ->
                                post("/api/comment-reply", JSONObject().put("postId", postId)
                                    .put("commentId", commentId).put("text", message))
                            },
                            pinComment = { postId, commentId, pinned ->
                                try {
                                    post("/api/post-comment-pin", JSONObject()
                                        .put("postId", postId)
                                        .put("commentId", commentId)
                                        .put("pinned", pinned))
                                } catch (e: Exception) {
                                    throw IllegalStateException(arabicApiError(e,
                                        "تعذر تغيير تثبيت التعليق؛ تحقق من الاتصال وحاول مجددًا."))
                                }
                            },
                            fetchReactors = { postId, offset ->
                                get("/api/post-interactions?postId=${enc(postId)}&kind=reactions&offset=$offset&limit=30")
                            },
                            share = { postId ->
                                post("/api/post-share", JSONObject()
                                    .put("postId", postId).put("text", ""))
                                profilePeer = ""; publicProfile = null
                                navigate("الرئيسية")
                                load("الرئيسية")
                                homeScrollTarget = 1
                                homeFirstPostRequest++
                            },
                            save = { postId ->
                                post("/api/post-save", JSONObject().put("postId", postId))
                            },
                            votePoll = { postId, optionId ->
                                post("/api/post-poll-vote", JSONObject()
                                    .put("postId", postId).put("optionId", optionId))
                            },
                            deletePost = { postId ->
                                if (adminRole == "super_admin")
                                    post("/api/admin/action", JSONObject()
                                        .put("action", "delete_post").put("postId", postId))
                                else post("/api/post-delete", JSONObject().put("postId", postId))
                                publicPosts = publicPosts.filter { it.optString("id") != postId }
                                posts = posts.filter { it.optString("id") != postId }
                                ownPosts = ownPosts.filter { it.optString("id") != postId }
                            }
                        )
                    )
                }
            }
            // مشغّل قسم يوتيوب مثل الموقع: في تبويب يوتيوب يملأ الشاشة
            // ويُسحب بين الفيديوهات، وخارج التبويب يصغر لمشغّل عائم، وفي
            // PiP يملأ النافذة. يبقى مركّبًا في موضع ثابت واحد فلا تنقطع
            // إعادة التشغيل عند التنقل بين هذه الأوضاع.
            if (token.isNotBlank() && youtubePlayRequested && youtubeId.isNotBlank() && activeYoutubePostId.isBlank()) {
                val swipeActive = tab == "يوتيوب" && profilePeer.isBlank() && !youtubePipMode
                val swipeVideos = remember(youtubeItems, youtubeId, youtubeSelectedTitle,
                    youtubeSelectedChannel, youtubeSelectedThumbnail) {
                    val listed = youtubeItems.mapNotNull { v ->
                        val listedId = v.optString("id")
                        if (listedId.matches(Regex("[A-Za-z0-9_-]{11}")))
                            AttaYouTubeSwipeVideo(listedId, v.optString("title"),
                                v.optString("channel"), v.optString("thumbnail"))
                        else null
                    }
                    if (listed.any { it.id == youtubeId }) listed
                    else listOf(AttaYouTubeSwipeVideo(youtubeId, youtubeSelectedTitle,
                        youtubeSelectedChannel, youtubeSelectedThumbnail)) + listed
                }
                FloatingVideoContainer(swipeActive, youtubePipMode, 0.dp) { hostModifier, containerDrag ->
                    AttaYouTubeSwipeStage(
                        videos = swipeVideos,
                        currentId = youtubeId,
                        swipeActive = swipeActive,
                        pipMode = youtubePipMode,
                        hostModifier = hostModifier,
                        containerDrag = containerDrag,
                        onSelect = { video ->
                            youtubeId = video.id
                            youtubeSelectedTitle = video.title
                            youtubeSelectedChannel = video.channel
                            youtubeSelectedThumbnail = video.thumbnail
                        },
                        onClose = { youtubePlayRequested = false; activeYoutubePostId = "" },
                        onExpand = { navigate("يوتيوب") }
                    ) { onMiniDrag, stretchToFill, showControls, onRotate ->
                        YouTubePlayer(youtubeId, onMiniDrag = onMiniDrag,
                            autoPlay = swipeActive, verticalSwipeDrag = swipeActive,
                            stretchToFill = stretchToFill, showControls = showControls,
                            onRotateRequest = onRotate)
                    }
                }
            }
            // A YouTube post is owned by the root screen, not by a recyclable LazyColumn item.
            // يبقى مركّبًا في PiP أيضًا حتى لا ينقطع التشغيل في الخلفية.
            if (token.isNotBlank() && activeYoutubePostId.isNotBlank() &&
                activeYoutubePostVideoId.isNotBlank()) {
                val landscapePost = LocalConfiguration.current.orientation == Configuration.ORIENTATION_LANDSCAPE
                val postContext = LocalContext.current
                // زر التدوير في شريط التحكم السفلي يبدّل الاتجاه فعليًا،
                // وتُستعاد الاتجاهات الطبيعية عند إغلاق الحوار حتى لا
                // يعلق التطبيق أفقيًا.
                var postForcedOrientation by remember { mutableStateOf<Int?>(null) }
                fun closeYoutubePost() {
                    if (postForcedOrientation != null) {
                        postContext.mediaActivity()?.requestedOrientation =
                            ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                        postForcedOrientation = null
                    }
                    activeYoutubePostId = ""; activeYoutubePostVideoId = ""
                }
                DisposableEffect(Unit) {
                    onDispose {
                        postContext.mediaActivity()?.requestedOrientation =
                            ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                    }
                }
                BackHandler { closeYoutubePost() }
                Column(Modifier.fillMaxSize().background(Color.Black).safeDrawingPadding()) {
                    if (!landscapePost && !youtubePipMode) Row(Modifier.fillMaxWidth().height(50.dp).padding(horizontal = 12.dp),
                        verticalAlignment = Alignment.CenterVertically) {
                        IconButton(onClick = { closeYoutubePost() }) {
                            SiteIcon("x", tint = Color.White, size = 25.dp)
                        }
                        Text(AttaLocale.tr("فيديو المنشور"), color = Color.White, fontSize = 16.sp,
                            fontWeight = FontWeight.Bold)
                    }
                    // نقر المنشور في الموجز قصد تشغيل: autoPlay حتى لا
                    // تُحجب أوامر التشغيل (mediaPlaybackRequiresUserGesture)
                    // فيقف على الصورة المصغرة بزر أحمر، وshowControls
                    // لشريط سفلي ظاهر (تشغيل/تقدم/وقت/تدوير)، وتمديد
                    // 85% طوليًا كمشغّل السحب فلا يظهر صغيرًا 16:9 في
                    // المنتصف. حشوة سفلية ترفع التحكم فوق شريط تنقل
                    // النظام، وsafeDrawingPadding فوقها.
                    Box(Modifier.weight(1f).fillMaxWidth().padding(bottom = 20.dp),
                        contentAlignment = Alignment.Center) {
                        YouTubePlayer(activeYoutubePostVideoId, portrait = landscapePost,
                            autoPlay = true,
                            stretchToFill = false, // طبيعي بلا تمديد (طلب عمر)
                            showControls = !youtubePipMode,
                            onRotateRequest = {
                                val target = attaRotateTargetOrientation(
                                    postForcedOrientation ==
                                        ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE || landscapePost)
                                postForcedOrientation = target
                                postContext.mediaActivity()?.let { activity ->
                                    activity.requestedOrientation = target
                                    val controller = WindowCompat.getInsetsController(
                                        activity.window, activity.window.decorView)
                                    if (target == ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE) {
                                        controller.systemBarsBehavior =
                                            androidx.core.view.WindowInsetsControllerCompat
                                                .BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                                        controller.hide(
                                            androidx.core.view.WindowInsetsCompat.Type.systemBars())
                                    } else controller.show(
                                        androidx.core.view.WindowInsetsCompat.Type.systemBars())
                                }
                            })
                    }
                }
            }
            // زر عائم أزرق على طرف الرئيسية: سحب عمودي وفتح متدرج
            // لأيقونات الأذكار والأحاديث والقرآن (طلب عمر 2026-12-18).
            if (tab == "الرئيسية" && token.isNotBlank() && !youtubePipMode && profilePeer.isBlank()) {
                FloatingKnowledgeBubble { destination -> navigate(destination) }
            }
            if (watchRoomActive && token.isNotBlank()) {
                if (youtubePipMode) WatchRoomController.room?.let { WatchVideoStage(it, WatchRoomController.engine, Modifier.fillMaxSize()) }
                else if (tab != "الرياضة" || !WatchRoomController.expanded) {
                    WatchRoomCallBubble { navigate("الرياضة") }
                }
            }
            activeCall?.let { session ->
                // أبقِ نظير WebRTC الأصلي وشاشته في Compose مركبين أثناء التصغير.
                // دورة حياة الكاميرا والعرض الأصلية المستقلة تتولى المكالمة.
                FloatingCallBubble(minimized = callMinimized) { callHost -> NativeCallScreen(
                    session = session, token = token, myUsername = myUsername,
                    minimized = callMinimized,
                    modifier = callHost,
                    onMinimize = { callMinimized = true },
                    onRestore = { callMinimized = false },
                    onClose = {
                        callMinimized = false; activeCall = null
                        if (AttaPush.activeCallId == session.callId) AttaPush.activeCallId = ""
                        if (tab == "الرسائل" && token.isNotBlank()) scope.launch {
                            try { load("الرسائل") } catch (_: Exception) { }
                        }
                    }
                ) }
            }
            }
        }
    }
}


/** عنوان مميز للمالك فقط؛ ويمنح الخادم الصلاحيات لا العلامات المحلية. */
@Composable
private fun AdminOwnerHero(accountName: String, avatarUrl: String, username: String) {
    Column(Modifier.fillMaxWidth()
        .background(Brush.linearGradient(listOf(Color(0xFFE7F3FF), Panel)),
            RoundedCornerShape(20.dp))
        .border(1.dp, Gold.copy(alpha = .68f), RoundedCornerShape(20.dp))
        .padding(17.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.size(62.dp).border(2.dp, GoldLight, CircleShape)
                .clip(CircleShape), contentAlignment = Alignment.Center) {
                if (avatarUrl.isNotBlank())
                    ProfileMediaImage(avatarUrl, "صورة المدير", Modifier.fillMaxSize(), profile = true)
                else SiteIcon("shield", size = 36.dp, tint = GoldLight)
            }
            Column(Modifier.weight(1f)) {
                Text(AttaLocale.tr("لوحة القيادة"), color = GoldLight,
                    fontWeight = FontWeight.ExtraBold, fontSize = 23.sp)
                Text(AttaLocale.tr("AL-ATTA • الإدارة الرئيسية"),
                    color = Muted, fontSize = 12.sp)
            }
        }
        HorizontalDivider(color = Gold.copy(alpha = .28f))
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(accountName.ifBlank { username }, color = White,
                    fontWeight = FontWeight.Bold, fontSize = 17.sp,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text("@$username", color = Muted, fontSize = 12.sp,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Column(Modifier.background(Gold.copy(alpha = .14f), RoundedCornerShape(12.dp))
                .border(1.dp, Gold.copy(alpha = .48f), RoundedCornerShape(12.dp))
                .padding(horizontal = 10.dp, vertical = 7.dp),
                horizontalAlignment = Alignment.CenterHorizontally) {
                Text(AttaLocale.tr("👑 المدير الرئيسي"), color = GoldLight,
                    fontWeight = FontWeight.Bold, fontSize = 12.sp)
                Text(AttaLocale.tr("وصول معتمد"), color = Muted, fontSize = 10.sp)
            }
        }
    }
}

@Composable
private fun AdminStatisticsPanel(summary: JSONObject) {
    val counts = summary.optJSONObject("counts") ?: JSONObject()
    val metrics = listOf(
        "المستخدمون" to "users", "المنشورات" to "posts",
        "مستخدمون جدد اليوم" to "usersToday", "منشورات اليوم" to "postsToday",
        "جدد خلال ٧ أيام" to "users7Days", "منشورات خلال ٧ أيام" to "posts7Days",
        "حسابات مفعّلة" to "active", "متصلون الآن" to "online",
        "حسابات محظورة" to "banned", "حسابات معطّلة" to "disabled",
        "بلاغات مفتوحة" to "reports", "منشورات مؤرشفة" to "archivedPosts"
    )
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        SiteIcon("chart", size = 21.dp, tint = GoldLight)
        Spacer(Modifier.width(8.dp))
        Text(AttaLocale.tr("نظرة عامة على المنصة"), color = GoldLight, fontSize = 18.sp,
            fontWeight = FontWeight.Bold)
    }
    metrics.chunked(2).forEach { pair ->
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(9.dp)) {
            pair.forEach { (label, key) ->
                Column(Modifier.weight(1f).padding(vertical = 4.dp)
                    .background(Panel, RoundedCornerShape(14.dp))
                    .border(.8.dp, Gold.copy(alpha = .25f), RoundedCornerShape(14.dp))
                    .padding(horizontal = 12.dp, vertical = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(counts.optInt(key).toString(), color = GoldLight,
                        fontSize = 25.sp, fontWeight = FontWeight.ExtraBold)
                    Text(label, color = Muted, fontSize = 12.sp, maxLines = 2)
                }
            }
        }
    }
    Text(AttaLocale.tr("آخر ٧ أيام • بتوقيت الرياض"), color = GoldLight, fontSize = 13.sp)
    Text(AttaLocale.tr("أزرق: مستخدمون جدد   •   أزرق فاتح: منشورات"), color = Muted, fontSize = 11.sp)
    val daily = summary.arr("daily")
    val maximum = daily.maxOfOrNull { maxOf(it.optInt("users"), it.optInt("posts")) }?.coerceAtLeast(1) ?: 1
    daily.forEach { day ->
        Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(day.optString("date").takeLast(5), color = Muted, fontSize = 11.sp, modifier = Modifier.width(46.dp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Box(Modifier.fillMaxWidth().height(6.dp).background(Color(0xFFE4E6EB), RoundedCornerShape(4.dp))) {
                    if (day.optInt("users") > 0) Box(Modifier.fillMaxWidth(day.optInt("users").toFloat() / maximum).height(6.dp).background(Gold, RoundedCornerShape(4.dp)))
                }
                Box(Modifier.fillMaxWidth().height(6.dp).background(Color(0xFFE4E6EB), RoundedCornerShape(4.dp))) {
                    if (day.optInt("posts") > 0) Box(Modifier.fillMaxWidth(day.optInt("posts").toFloat() / maximum).height(6.dp).background(Color(0xFF6DB8E7), RoundedCornerShape(4.dp)))
                }
            }
            Text("${day.optInt("users")} / ${day.optInt("posts")}", color = White, fontSize = 11.sp, modifier = Modifier.width(48.dp), textAlign = TextAlign.Center)
        }
    }
}
