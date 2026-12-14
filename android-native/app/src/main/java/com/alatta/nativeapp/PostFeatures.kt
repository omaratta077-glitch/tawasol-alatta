package com.alatta.nativeapp

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDefaults
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.TimePickerDefaults
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * مزايا المنشورات: استطلاعات الرأي، التثبيت، كتم المؤلف، نسخ/مشاركة الرابط،
 * مسودة نص المنشور، تعديل/إخفاء المنشور، تثبيت التعليق، وجدولة النشر.
 * الهوية زرقاء/بيضاء موحدة مع الموقع (الأزرق الأساسي #1877F2)،
 * وتتبع طبقة ألوان الثيم المركزية (ليلي/نهاري) في Features3.kt.
 */
// ألوان عبر طبقة الثيم المركزية في Features3.kt حتى تتبع حوارات
// وبطاقات مزايا المنشورات الوضع الليلي/النهاري مثل بقية الأسطح.
private val AttaSurface: Color get() = attaPanelColor
private val AttaPanel: Color get() = attaBackground
private val AttaBlue: Color get() = attaBlue
private val AttaBlueDark: Color get() = if (attaDarkTheme) Color(0xFF2D88FF) else Color(0xFF0B5ED7)
private val AttaBlueSoft: Color get() = attaBlueSoftColor
private val AttaText: Color get() = attaTextColor
private val AttaMuted: Color get() = attaMutedColor
private val AttaBorder: Color get() = attaBorderColor
private val AttaError = Color(0xFFE41E3F)

internal const val POST_SHARE_BASE = "https://tawasol-alatta.omaratta077-4fd.workers.dev"

// ---------------------------------------------------------------------------
// منطق نقي قابل للاختبار
// ---------------------------------------------------------------------------

internal data class PollDraft(
    val question: String,
    val options: List<String>,
    val durationHours: Int
) {
    fun toJson(): JSONObject = JSONObject()
        .put("question", question)
        .put("options", JSONArray(options))
        .put("durationHours", durationHours)
}

/** رسالة خطأ عربية عند عدم صحة الاستطلاع، أو null عند صحته. */
internal fun pollDraftError(question: String, options: List<String>, durationHours: Int): String? {
    val cleanQuestion = question.trim()
    val cleanOptions = options.map { it.trim() }.filter { it.isNotEmpty() }
    return when {
        cleanQuestion.isEmpty() -> "اكتب سؤال الاستطلاع أولًا."
        cleanQuestion.length > 280 -> "سؤال الاستطلاع طويل؛ اختصره إلى 280 حرفًا أو أقل."
        cleanOptions.size !in 2..4 -> "أضف من خيارين إلى أربعة خيارات للاستطلاع."
        cleanOptions.any { it.length > 80 } -> "كل خيار يجب ألا يتجاوز 80 حرفًا."
        cleanOptions.map { it.lowercase() }.distinct().size != cleanOptions.size ->
            "خيارات الاستطلاع مكررة؛ اجعل كل خيار مختلفًا."
        durationHours !in 1..168 -> "مدة الاستطلاع يجب أن تكون بين ساعة و7 أيام."
        else -> null
    }
}

internal fun normalizedPollDraft(question: String, options: List<String>, durationHours: Int): PollDraft? =
    if (pollDraftError(question, options, durationHours) != null) null
    else PollDraft(question.trim(), options.map { it.trim() }.filter { it.isNotEmpty() }, durationHours)

internal fun pollDurationLabel(durationHours: Int): String = when (durationHours) {
    1 -> "ساعة واحدة"
    2 -> "ساعتان"
    in 3..10 -> "$durationHours ساعات"
    24 -> "يوم واحد"
    48 -> "يومان"
    72 -> "3 أيام"
    168 -> "7 أيام"
    else -> "$durationHours ساعة"
}

/**
 * معرّف الخيار قد يصل من الخادم رقمًا أو نصًا؛ نحتفظ بنوعه الأصلي
 * حتى يعود في طلب التصويت كما أرسله الخادم تمامًا.
 */
internal data class PollOptionSummary(val id: Any, val text: String, val count: Int)

internal data class PollSummary(
    val question: String,
    val endsAtMillis: Long,
    val totalVotes: Int,
    val myVote: Any?,
    val options: List<PollOptionSummary>
) {
    fun isEnded(nowMillis: Long): Boolean = endsAtMillis > 0 && nowMillis >= endsAtMillis
    fun isMyVote(option: PollOptionSummary): Boolean =
        myVote != null && myVote.toString() == option.id.toString()
}

/** يقبل endsAt كمللي ثانية أو ثوانٍ منذ epoch أو نص ISO-8601 أو نص رقمي. */
internal fun parsePollEndsAt(raw: Any?): Long {
    fun fromNumber(value: Long): Long = when {
        value <= 0 -> 0L
        value >= 100_000_000_000L -> value          // مللي ثانية
        value >= 100_000_000L -> value * 1000L      // ثوانٍ
        else -> 0L
    }
    return when (raw) {
        null, JSONObject.NULL -> 0L
        is Number -> fromNumber(raw.toLong())
        is String -> {
            val text = raw.trim()
            text.toLongOrNull()?.let { return fromNumber(it) }
            runCatching { Instant.parse(text).toEpochMilli() }.getOrNull()
                ?: runCatching { OffsetDateTime.parse(text).toInstant().toEpochMilli() }.getOrNull()
                ?: 0L
        }
        else -> 0L
    }
}

/** تحليل آمن لملخص الاستطلاع؛ أي شكل غير متوقع يعيد null بدل الانهيار. */
internal fun parsePollSummary(poll: JSONObject?): PollSummary? {
    if (poll == null) return null
    val question = poll.optString("question").trim()
    val rawOptions = poll.optJSONArray("options") ?: return null
    val options = (0 until rawOptions.length()).mapNotNull { index ->
        val option = rawOptions.optJSONObject(index) ?: return@mapNotNull null
        val text = option.optString("text").trim()
        if (text.isEmpty()) return@mapNotNull null
        val rawId = option.opt("id")
        val id: Any = when {
            rawId == null || rawId == JSONObject.NULL -> index
            rawId is Number -> rawId.toLong()
            else -> rawId.toString()
        }
        PollOptionSummary(id, text, option.optInt("count").coerceAtLeast(0))
    }
    if (question.isEmpty() || options.size < 2) return null
    val rawMyVote = poll.opt("myVote")
    val myVote: Any? = when {
        rawMyVote == null || rawMyVote == JSONObject.NULL -> null
        rawMyVote is Number -> rawMyVote.toLong()
        rawMyVote.toString().isBlank() -> null
        else -> rawMyVote.toString()
    }
    val counted = options.sumOf { it.count }
    val total = poll.optInt("totalVotes", counted).coerceAtLeast(counted)
    return PollSummary(question, parsePollEndsAt(poll.opt("endsAt")), total, myVote, options)
}

internal fun pollPercent(count: Int, totalVotes: Int): Int =
    if (totalVotes <= 0 || count <= 0) 0 else ((count * 100.0) / totalVotes).toInt().coerceIn(0, 100)

internal fun pollRemainingLabel(endsAtMillis: Long, nowMillis: Long): String {
    if (endsAtMillis <= 0) return ""
    val remaining = endsAtMillis - nowMillis
    if (remaining <= 0) return "انتهى الاستطلاع"
    val minutes = (remaining / 60_000L).coerceAtLeast(1)
    val hours = minutes / 60
    val days = hours / 24
    return when {
        days >= 2 -> "ينتهي خلال $days أيام"
        days == 1L -> "ينتهي خلال يوم"
        hours >= 2 -> "ينتهي خلال $hours ساعة"
        hours == 1L -> "ينتهي خلال ساعة"
        minutes >= 2 -> "ينتهي خلال $minutes دقيقة"
        else -> "ينتهي خلال دقيقة"
    }
}

/** رابط مشاركة عام للمنشور، بلا أي توكن أو بيانات جلسة. */
internal fun postShareUrl(postId: String): String =
    POST_SHARE_BASE + "/?post=" + URLEncoder.encode(postId.trim(), "UTF-8").replace("+", "%20")

/** مفتاح مسودة نص المنشور مرتبط بالمستخدم؛ بلا مستخدم لا تُحفظ مسودة. */
internal fun postDraftKey(username: String): String? {
    val clean = username.trim().lowercase()
    return if (clean.isEmpty() || clean == "null") null else "post_draft_$clean"
}

/** قائمة المكتومين قد تكون نصوصًا أو كائنات فيها username. */
internal fun parseMutedUsers(response: JSONObject?): Set<String> {
    val array = response?.optJSONArray("muted") ?: return emptySet()
    return (0 until array.length()).mapNotNull { index ->
        when (val item = array.opt(index)) {
            is String -> item
            is JSONObject -> item.optString("username")
                .ifBlank { item.optString("author") }
                .ifBlank { item.optString("name") }
            else -> null
        }?.trim()?.lowercase()?.takeIf { it.isNotEmpty() && it != "null" }
    }.toSet()
}


// ---------------------------------------------------------------------------
// تعديل/إخفاء المنشور، تثبيت التعليق، جدولة النشر (منطق نقي قابل للاختبار)
// ---------------------------------------------------------------------------

/** أي طابع زمني من الخادم: مللي ثانية أو ثوانٍ أو ISO-8601 أو نص رقمي. */
internal fun parseTimestampMillis(raw: Any?): Long = parsePollEndsAt(raw)

/** المنشور المعدَّل يحمل editedAt؛ قد يصل طابعًا زمنيًا أو true من خادم أقدم. */
internal fun postWasEdited(post: JSONObject?): Boolean {
    val raw = post?.opt("editedAt") ?: return false
    return raw == true || parseTimestampMillis(raw) > 0
}

internal fun postHiddenByMe(post: JSONObject?): Boolean =
    post?.optBoolean("hiddenByMe") == true

internal fun commentIsPinned(comment: JSONObject?): Boolean =
    comment?.optBoolean("pinned") == true

/**
 * تحقق نص التعديل قبل الإرسال. إفراغ النص مسموح فقط إن بقي محتوى آخر
 * (وسائط/استطلاع) حتى لا يتحول المنشور إلى فراغ كامل.
 */
internal fun editedPostError(text: String, hasOtherContent: Boolean): String? = when {
    text.isBlank() && !hasOtherContent -> "اكتب نص المنشور أولًا؛ لا يمكن حفظ منشور فارغ."
    text.length > 50_000 -> "نص المنشور طويل جدًا؛ اختصره إلى 50000 حرف أو أقل."
    else -> null
}

/** استبدال نسخة المنشور المعدَّلة في القائمة محليًا من دون إعادة تحميل الموجز. */
internal fun replacePostInList(posts: List<JSONObject>, updated: JSONObject): List<JSONObject> {
    val id = updated.optString("id")
    if (id.isBlank()) return posts
    return posts.map { if (it.optString("id") == id) updated else it }
}

internal fun removePostFromList(posts: List<JSONObject>, postId: String): List<JSONObject> =
    posts.filter { it.optString("id") != postId }

/** نسخة جديدة من المنشور بعلم الإخفاء محدّثًا، حتى تلاحظ Compose التغيير. */
internal fun postWithHiddenFlag(post: JSONObject, hidden: Boolean): JSONObject =
    JSONObject(post.toString()).put("hiddenByMe", hidden)

/**
 * في الرئيسية يختفي المنشور المخفي فورًا (محليًا أو بعلم الخادم)، بينما
 * يبقى ظاهرًا في المحفوظات/الاستكشاف مع إجراء «إظهار المنشور» في قائمته.
 */
internal fun visiblePostsForTab(
    posts: List<JSONObject>,
    locallyHiddenIds: Set<String>,
    isHomeFeed: Boolean
): List<JSONObject> = if (!isHomeFeed) posts else posts.filter {
    it.optString("id") !in locallyHiddenIds && !postHiddenByMe(it)
}

/** المثبّت أولًا مع الحفاظ على ترتيب الباقي (الخادم يرتّب، وهذا تأكيد محلي بعد التبديل). */
internal fun sortCommentsPinnedFirst(comments: List<JSONObject>): List<JSONObject> =
    comments.filter { commentIsPinned(it) } + comments.filter { !commentIsPinned(it) }

/** أقل مهلة جدولة عملية: دقيقة من الآن حتى لا يصبح الموعد ماضيًا أثناء الإرسال. */
internal const val SCHEDULE_MIN_LEAD_MILLIS = 60_000L

internal fun scheduleError(publishAtMillis: Long, nowMillis: Long): String? = when {
    publishAtMillis <= 0 -> "اختر تاريخ ووقت النشر أولًا."
    publishAtMillis < nowMillis + SCHEDULE_MIN_LEAD_MILLIS ->
        "اختر وقتًا في المستقبل بعد دقيقة على الأقل من الآن."
    else -> null
}

/**
 * منتقي تاريخ Compose يعيد منتصف ليل UTC؛ نركّب اليوم المختار مع الساعة
 * والدقيقة بتوقيت الجهاز المحلي حتى يُنشر في الوقت الذي رآه المستخدم.
 */
internal fun combineScheduleMillis(
    selectedDateMillisUtc: Long,
    hour: Int,
    minute: Int,
    zone: ZoneId
): Long {
    val date: LocalDate = Instant.ofEpochMilli(selectedDateMillisUtc)
        .atZone(ZoneOffset.UTC).toLocalDate()
    return date.atTime(hour.coerceIn(0, 23), minute.coerceIn(0, 59))
        .atZone(zone).toInstant().toEpochMilli()
}

/** منتصف ليل UTC لليوم المحلي الحالي/المختار، كما يتوقعه منتقي تاريخ Compose. */
internal fun scheduleDatePickerMillis(publishAtMillis: Long, zone: ZoneId): Long =
    Instant.ofEpochMilli(publishAtMillis).atZone(zone).toLocalDate()
        .atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()

internal fun scheduleLabel(publishAtMillis: Long, zone: ZoneId = ZoneId.systemDefault()): String {
    if (publishAtMillis <= 0) return ""
    val formatter = DateTimeFormatter.ofPattern("EEEE d MMMM yyyy • h:mm a", Locale.forLanguageTag("ar-EG"))
    return Instant.ofEpochMilli(publishAtMillis).atZone(zone).format(formatter)
}

internal data class ScheduledPostSummary(
    val id: String,
    val text: String,
    val publishAtMillis: Long,
    val hasMediaOrPoll: Boolean
)

/**
 * قائمة المجدولة قد تصل تحت posts أو scheduled أو scheduledPosts، وموعدها
 * publishAt (أو scheduledAt احتياطًا)؛ تُرتَّب بالأقرب نشرًا أولًا.
 */
internal fun parseScheduledPosts(response: JSONObject?): List<ScheduledPostSummary> {
    val array = response?.optJSONArray("posts")
        ?: response?.optJSONArray("scheduled")
        ?: response?.optJSONArray("scheduledPosts")
        ?: return emptyList()
    return (0 until array.length()).mapNotNull { index ->
        val post = array.optJSONObject(index) ?: return@mapNotNull null
        val id = post.optString("id").ifBlank { post.optString("postId") }
        if (id.isBlank() || id == "null") return@mapNotNull null
        val publishAt = parseTimestampMillis(post.opt("publishAt"))
            .takeIf { it > 0 } ?: parseTimestampMillis(post.opt("scheduledAt"))
        ScheduledPostSummary(
            id = id,
            text = post.optString("text").trim(),
            publishAtMillis = publishAt,
            hasMediaOrPoll = post.optString("image").isNotBlank() ||
                post.optString("video").isNotBlank() || post.optJSONObject("poll") != null
        )
    }.sortedBy { if (it.publishAtMillis > 0) it.publishAtMillis else Long.MAX_VALUE }
}

/** رسالة الخادم العربية كما هي، وإلا رسالة عربية عامة بدل رموز HTTP. */
internal fun arabicApiError(error: Throwable?, fallback: String): String {
    val message = error?.message?.trim().orEmpty()
    val hasArabic = message.any { it in '\u0600'..'\u06FF' }
    return if (hasArabic) message.take(240) else fallback
}

// ---------------------------------------------------------------------------
// نسخ ومشاركة خارجية (بلا أذونات جديدة)
// ---------------------------------------------------------------------------

internal fun copyPostLink(context: Context, postId: String): Boolean {
    if (postId.isBlank()) return false
    return try {
        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clipboard.setPrimaryClip(ClipData.newPlainText("رابط منشور AL-ATTA", postShareUrl(postId)))
        true
    } catch (_: Exception) {
        false
    }
}

internal fun sharePostExternally(context: Context, postId: String): Boolean {
    if (postId.isBlank()) return false
    return try {
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_SUBJECT, "منشور من AL-ATTA")
            putExtra(Intent.EXTRA_TEXT, postShareUrl(postId))
        }
        val chooser = Intent.createChooser(send, "مشاركة رابط المنشور")
        if (context !is Activity) chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(chooser)
        true
    } catch (_: Exception) {
        false
    }
}

// ---------------------------------------------------------------------------
// واجهة الاستطلاع
// ---------------------------------------------------------------------------

@Composable
internal fun AttaPinnedBadge() {
    Text(
        "مثبت",
        color = AttaBlueDark,
        fontSize = 11.sp,
        fontWeight = FontWeight.Bold,
        modifier = Modifier
            .clip(RoundedCornerShape(8.dp))
            .background(AttaBlueSoft)
            .border(0.7.dp, AttaBlue.copy(alpha = 0.55f), RoundedCornerShape(8.dp))
            .padding(horizontal = 7.dp, vertical = 2.dp)
    )
}

@Composable
internal fun AttaPollCard(
    postId: String,
    poll: JSONObject?,
    onVote: suspend (Any) -> JSONObject,
    modifier: Modifier = Modifier
) {
    val pollKey = poll?.toString().orEmpty()
    var current by remember(postId, pollKey) { mutableStateOf(parsePollSummary(poll)) }
    var votingId by remember(postId) { mutableStateOf<String?>(null) }
    var failure by remember(postId) { mutableStateOf("") }
    var nowMillis by remember(postId) { mutableLongStateOf(System.currentTimeMillis()) }
    val scope = rememberCoroutineScope()
    val summary = current ?: return

    LaunchedEffect(postId, summary.endsAtMillis) {
        while (summary.endsAtMillis > System.currentTimeMillis()) {
            val remaining = summary.endsAtMillis - System.currentTimeMillis()
            delay(remaining.coerceIn(1_000L, 60_000L))
            nowMillis = System.currentTimeMillis()
        }
        nowMillis = System.currentTimeMillis()
    }

    val ended = summary.isEnded(nowMillis)
    val showResults = ended || summary.myVote != null

    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
        Column(
            modifier.fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(AttaSurface)
                .border(1.dp, AttaBlue.copy(alpha = 0.65f), RoundedCornerShape(14.dp))
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text("استطلاع رأي", color = AttaBlue, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.weight(1f))
                val remaining = pollRemainingLabel(summary.endsAtMillis, nowMillis)
                if (remaining.isNotEmpty()) Text(remaining, color = AttaMuted, fontSize = 11.sp)
            }
            Text(
                summary.question,
                color = AttaText,
                fontSize = 16.sp,
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Start,
                modifier = Modifier.fillMaxWidth()
            )
            summary.options.forEach { option ->
                val mine = summary.isMyVote(option)
                val percent = pollPercent(option.count, summary.totalVotes)
                val enabled = !ended && votingId == null && !mine && postId.isNotBlank()
                Box(
                    Modifier.fillMaxWidth()
                        .clip(RoundedCornerShape(11.dp))
                        .background(AttaPanel)
                        .border(
                            if (mine) 1.4.dp else 0.7.dp,
                            if (mine) AttaBlue else AttaMuted.copy(alpha = 0.45f),
                            RoundedCornerShape(11.dp)
                        )
                        .drawBehind {
                            if (showResults && percent > 0) {
                                val barWidth = size.width * percent / 100f
                                drawRect(
                                    color = AttaBlue.copy(alpha = if (mine) 0.38f else 0.20f),
                                    topLeft = Offset(size.width - barWidth, 0f),
                                    size = androidx.compose.ui.geometry.Size(barWidth, size.height)
                                )
                            }
                        }
                        .clickable(enabled = enabled) {
                            votingId = option.id.toString()
                            failure = ""
                            scope.launch {
                                try {
                                    val response = onVote(option.id)
                                    val updated = parsePollSummary(response.optJSONObject("poll"))
                                    if (updated != null) current = updated
                                    else failure = "وصل التصويت لكن تعذر تحديث النتيجة؛ حدّث الصفحة."
                                } catch (cancelled: CancellationException) {
                                    throw cancelled
                                } catch (error: Exception) {
                                    failure = arabicApiError(error, "تعذر تسجيل صوتك؛ تحقق من الاتصال وحاول مجددًا.")
                                } finally {
                                    votingId = null
                                }
                            }
                        }
                ) {
                    Row(
                        Modifier.fillMaxWidth().heightIn(min = 48.dp)
                            .padding(horizontal = 11.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Text(
                            option.text,
                            color = AttaText,
                            fontSize = 14.sp,
                            fontWeight = if (mine) FontWeight.Bold else FontWeight.Normal,
                            modifier = Modifier.weight(1f)
                        )
                        if (votingId == option.id.toString()) {
                            CircularProgressIndicator(
                                color = AttaBlue, strokeWidth = 2.dp,
                                modifier = Modifier.size(AttaSizes.iconInline)
                            )
                        }
                        if (mine) Text("✓ صوتك", color = AttaBlueDark, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        if (showResults) {
                            Text(
                                "${option.count} • $percent%",
                                color = AttaBlueDark, fontSize = 12.sp, fontWeight = FontWeight.SemiBold
                            )
                        }
                    }
                }
            }
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "إجمالي الأصوات: ${summary.totalVotes}",
                    color = AttaMuted, fontSize = 12.sp
                )
                Spacer(Modifier.weight(1f))
                Text(
                    when {
                        ended -> "التصويت مغلق"
                        summary.myVote != null -> "يمكنك تغيير صوتك قبل الانتهاء"
                        else -> "اضغط خيارًا للتصويت"
                    },
                    color = AttaMuted, fontSize = 11.sp
                )
            }
            if (failure.isNotEmpty()) Text(failure, color = AttaError, fontSize = 12.sp)
        }
    }
}

@Composable
internal fun AttaPollDraftPreview(
    draft: PollDraft,
    enabled: Boolean,
    onEdit: () -> Unit,
    onRemove: () -> Unit
) {
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
        Column(
            Modifier.fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(AttaSurface)
                .border(1.dp, AttaBlue.copy(alpha = 0.65f), RoundedCornerShape(14.dp))
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(5.dp)
        ) {
            Text("استطلاع رأي • ${pollDurationLabel(draft.durationHours)}",
                color = AttaBlue, fontSize = 12.sp, fontWeight = FontWeight.Bold)
            Text(draft.question, color = AttaText, fontSize = 15.sp, fontWeight = FontWeight.Bold)
            draft.options.forEach { option ->
                Text("• $option", color = AttaBlueDark, fontSize = 13.sp)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                TextButton(onClick = onEdit, enabled = enabled) {
                    Text("تعديل الاستطلاع", color = AttaBlueDark)
                }
                TextButton(onClick = onRemove, enabled = enabled) {
                    Text("إزالة الاستطلاع", color = AttaError)
                }
            }
        }
    }
}

@Composable
internal fun AttaPollComposerDialog(
    initial: PollDraft?,
    onDismiss: () -> Unit,
    onSave: (PollDraft) -> Unit
) {
    var question by remember(initial) { mutableStateOf(initial?.question.orEmpty()) }
    val options = remember(initial) {
        mutableStateListOf<String>().apply {
            addAll(initial?.options ?: listOf("", ""))
            while (size < 2) add("")
        }
    }
    var durationHours by remember(initial) { mutableStateOf(initial?.durationHours ?: 24) }
    var failure by remember(initial) { mutableStateOf("") }
    val fieldColors = OutlinedTextFieldDefaults.colors(
        focusedTextColor = AttaText,
        unfocusedTextColor = AttaText,
        focusedContainerColor = AttaPanel,
        unfocusedContainerColor = AttaPanel,
        cursorColor = AttaBlue,
        focusedBorderColor = AttaBlue,
        unfocusedBorderColor = AttaMuted.copy(alpha = 0.55f),
        focusedLabelColor = AttaBlueDark,
        unfocusedLabelColor = AttaMuted
    )

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
            Column(
                Modifier.fillMaxWidth().padding(horizontal = 14.dp)
                    .heightIn(max = 640.dp)
                    .clip(RoundedCornerShape(18.dp))
                    .background(AttaSurface)
                    .border(1.dp, AttaBlue.copy(alpha = 0.7f), RoundedCornerShape(18.dp))
                    .padding(16.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text(
                    if (initial == null) "إنشاء استطلاع رأي" else "تعديل استطلاع الرأي",
                    color = AttaBlueDark, fontSize = 19.sp, fontWeight = FontWeight.Bold
                )
                OutlinedTextField(
                    value = question,
                    onValueChange = { question = it.take(280); failure = "" },
                    label = { Text("سؤال الاستطلاع") },
                    placeholder = { Text("ما رأيك في…؟", color = AttaMuted) },
                    modifier = Modifier.fillMaxWidth().heightIn(min = AttaSizes.fieldMinHeight),
                    colors = fieldColors,
                    textStyle = androidx.compose.ui.text.TextStyle(fontSize = AttaSizes.inputFontSize),
                    shape = RoundedCornerShape(AttaSizes.fieldRadius)
                )
                options.forEachIndexed { index, option ->
                    Row(
                        Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        OutlinedTextField(
                            value = option,
                            onValueChange = { options[index] = it.take(80); failure = "" },
                            label = { Text("الخيار ${index + 1}") },
                            singleLine = true,
                            modifier = Modifier.weight(1f).heightIn(min = AttaSizes.fieldMinHeight),
                            colors = fieldColors,
                            textStyle = androidx.compose.ui.text.TextStyle(fontSize = AttaSizes.inputFontSize),
                            shape = RoundedCornerShape(AttaSizes.fieldRadius)
                        )
                        if (options.size > 2) {
                            TextButton(onClick = { options.removeAt(index) }) {
                                Text("حذف", color = AttaError)
                            }
                        }
                    }
                }
                if (options.size < 4) {
                    TextButton(onClick = { options.add("") }) {
                        Text("+ إضافة خيار", color = AttaBlueDark, fontWeight = FontWeight.Bold)
                    }
                }
                Text("مدة الاستطلاع", color = AttaBlueDark, fontSize = 14.sp, fontWeight = FontWeight.Bold)
                Row(
                    Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    listOf(1, 6, 24, 72, 168).forEach { hours ->
                        FilterChip(
                            selected = durationHours == hours,
                            onClick = { durationHours = hours; failure = "" },
                            label = { Text(pollDurationLabel(hours), fontSize = 12.sp) },
                            colors = FilterChipDefaults.filterChipColors(
                                containerColor = AttaPanel,
                                labelColor = AttaMuted,
                                selectedContainerColor = AttaBlue,
                                selectedLabelColor = Color.White
                            )
                        )
                    }
                }
                if (failure.isNotEmpty()) Text(failure, color = AttaError, fontSize = 13.sp)
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Button(
                        onClick = {
                            val error = pollDraftError(question, options.toList(), durationHours)
                            if (error != null) failure = error
                            else normalizedPollDraft(question, options.toList(), durationHours)
                                ?.let(onSave)
                        },
                        colors = ButtonDefaults.buttonColors(
                            containerColor = AttaBlue, contentColor = Color.White
                        ),
                        shape = RoundedCornerShape(AttaSizes.buttonRadius),
                        modifier = Modifier.weight(1f).height(AttaSizes.dialogButtonHeight)
                    ) {
                        Text(
                            if (initial == null) "إضافة الاستطلاع" else "حفظ الاستطلاع",
                            fontWeight = FontWeight.Bold
                        )
                    }
                    TextButton(onClick = onDismiss) {
                        Text("إلغاء", color = AttaMuted)
                    }
                }
                Spacer(Modifier.width(1.dp))
            }
        }
    }
}


// ---------------------------------------------------------------------------
// واجهة تعديل/إخفاء المنشور والجدولة (أزرق/أبيض، RTL)
// ---------------------------------------------------------------------------

@Composable
private fun attaFieldColors() = OutlinedTextFieldDefaults.colors(
    focusedTextColor = AttaText,
    unfocusedTextColor = AttaText,
    focusedContainerColor = AttaPanel,
    unfocusedContainerColor = AttaPanel,
    cursorColor = AttaBlue,
    focusedBorderColor = AttaBlue,
    unfocusedBorderColor = AttaBorder,
    focusedLabelColor = AttaBlueDark,
    unfocusedLabelColor = AttaMuted
)

@Composable
private fun AttaSmallBadge(text: String) {
    Text(
        text,
        color = AttaBlueDark,
        fontSize = 11.sp,
        fontWeight = FontWeight.Bold,
        modifier = Modifier
            .clip(RoundedCornerShape(8.dp))
            .background(AttaBlueSoft)
            .border(0.7.dp, AttaBlue.copy(alpha = 0.55f), RoundedCornerShape(8.dp))
            .padding(horizontal = 7.dp, vertical = 2.dp)
    )
}

/** علامة «تم التعديل» على بطاقة المنشور المعدَّل. */
@Composable
internal fun AttaEditedBadge() = AttaSmallBadge("تم التعديل")

/** علامة المنشور المخفي عني حيثما يظهر (محفوظات/استكشاف) مع إجراء الإظهار. */
@Composable
internal fun AttaHiddenBadge() = AttaSmallBadge("مخفي عنك")

/** حوار تعديل نص منشوري؛ الحفظ عبر onSave ولا يُغلق إلا بعد نجاحه. */
@Composable
internal fun AttaEditPostDialog(
    initialText: String,
    hasOtherContent: Boolean,
    onDismiss: () -> Unit,
    onSave: suspend (String) -> Unit
) {
    var text by remember(initialText) { mutableStateOf(initialText) }
    var saving by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    Dialog(onDismissRequest = { if (!saving) onDismiss() },
        properties = DialogProperties(usePlatformDefaultWidth = false)) {
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
            Column(
                Modifier.fillMaxWidth().padding(horizontal = 14.dp)
                    .heightIn(max = 640.dp)
                    .clip(RoundedCornerShape(18.dp))
                    .background(AttaSurface)
                    .border(1.dp, AttaBlue.copy(alpha = 0.55f), RoundedCornerShape(18.dp))
                    .padding(16.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text("تعديل المنشور", color = AttaText, fontSize = 19.sp, fontWeight = FontWeight.Bold)
                OutlinedTextField(
                    value = text,
                    onValueChange = { text = it; failure = "" },
                    label = { Text("نص المنشور") },
                    placeholder = { Text("اكتب نص المنشور…", color = AttaMuted) },
                    modifier = Modifier.fillMaxWidth().heightIn(min = 120.dp),
                    colors = attaFieldColors(),
                    textStyle = androidx.compose.ui.text.TextStyle(fontSize = AttaSizes.inputFontSize),
                    shape = RoundedCornerShape(AttaSizes.fieldRadius),
                    enabled = !saving
                )
                if (failure.isNotEmpty()) Text(failure, color = AttaError, fontSize = 13.sp)
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Button(
                        onClick = {
                            val clean = text.trim()
                            val error = editedPostError(clean, hasOtherContent)
                            if (error != null) {
                                failure = error
                            } else if (!saving) {
                                saving = true; failure = ""
                                scope.launch {
                                    try {
                                        onSave(clean)
                                        onDismiss()
                                    } catch (cancelled: CancellationException) {
                                        throw cancelled
                                    } catch (error2: Exception) {
                                        failure = arabicApiError(error2,
                                            "تعذر حفظ تعديل المنشور؛ تحقق من الاتصال وحاول مجددًا.")
                                    } finally {
                                        saving = false
                                    }
                                }
                            }
                        },
                        enabled = !saving,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = AttaBlue, contentColor = Color.White
                        ),
                        shape = RoundedCornerShape(AttaSizes.buttonRadius),
                        modifier = Modifier.weight(1f).height(AttaSizes.dialogButtonHeight)
                    ) {
                        if (saving) {
                            CircularProgressIndicator(
                                color = Color.White, strokeWidth = 2.dp,
                                modifier = Modifier.size(AttaSizes.iconInline)
                            )
                            Spacer(Modifier.width(8.dp))
                        }
                        Text("حفظ التعديل", fontWeight = FontWeight.Bold)
                    }
                    TextButton(onClick = onDismiss, enabled = !saving) {
                        Text("إلغاء", color = AttaMuted)
                    }
                }
            }
        }
    }
}

/** معاينة موعد الجدولة داخل المؤلّف مع تغييره أو إلغائه قبل النشر. */
@Composable
internal fun AttaSchedulePreview(
    publishAtMillis: Long,
    enabled: Boolean,
    onChange: () -> Unit,
    onClear: () -> Unit
) {
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
        Column(
            Modifier.fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(AttaBlueSoft)
                .border(1.dp, AttaBlue.copy(alpha = 0.55f), RoundedCornerShape(14.dp))
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            Text("منشور مجدول", color = AttaBlueDark, fontSize = 12.sp, fontWeight = FontWeight.Bold)
            Text("سيُنشر: ${scheduleLabel(publishAtMillis)}",
                color = AttaText, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                TextButton(onClick = onChange, enabled = enabled) {
                    Text("تغيير الموعد", color = AttaBlueDark)
                }
                TextButton(onClick = onClear, enabled = enabled) {
                    Text("إلغاء الجدولة", color = AttaError)
                }
            }
        }
    }
}

/**
 * منتقي جدولة Compose على خطوتين: تاريخ ثم وقت، بتوقيت الجهاز.
 * لا يُقبل موعد ماضٍ أو أقرب من دقيقة، وتظهر رسالة عربية واضحة.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun AttaSchedulePickerDialog(
    initialPublishAtMillis: Long?,
    onDismiss: () -> Unit,
    onPick: (Long) -> Unit
) {
    val zone = remember { ZoneId.systemDefault() }
    val initial = remember(initialPublishAtMillis) {
        initialPublishAtMillis?.takeIf { it > System.currentTimeMillis() }
            ?: (System.currentTimeMillis() + 60 * 60_000L)
    }
    var pickingTime by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf("") }
    val dateState = rememberDatePickerState(
        initialSelectedDateMillis = scheduleDatePickerMillis(initial, zone)
    )
    val initialTime = remember(initial) { Instant.ofEpochMilli(initial).atZone(zone) }
    val timeState = rememberTimePickerState(
        initialHour = initialTime.hour,
        initialMinute = initialTime.minute,
        is24Hour = false
    )
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
        if (!pickingTime) {
            DatePickerDialog(
                onDismissRequest = onDismiss,
                colors = DatePickerDefaults.colors(containerColor = AttaSurface),
                confirmButton = {
                    TextButton(onClick = {
                        if (dateState.selectedDateMillis == null) {
                            failure = "اختر تاريخ النشر أولًا."
                        } else {
                            failure = ""
                            pickingTime = true
                        }
                    }) { Text("التالي: الوقت", color = AttaBlueDark, fontWeight = FontWeight.Bold) }
                },
                dismissButton = {
                    TextButton(onClick = onDismiss) { Text("إلغاء", color = AttaMuted) }
                }
            ) {
                Column {
                    DatePicker(
                        state = dateState,
                        title = {
                            Text("تاريخ نشر المنشور", color = AttaText,
                                fontWeight = FontWeight.Bold,
                                modifier = Modifier.padding(horizontal = 24.dp, vertical = 12.dp))
                        },
                        colors = DatePickerDefaults.colors(
                            containerColor = AttaSurface,
                            titleContentColor = AttaText,
                            headlineContentColor = AttaText,
                            selectedDayContainerColor = AttaBlue,
                            selectedDayContentColor = Color.White,
                            todayContentColor = AttaBlueDark,
                            todayDateBorderColor = AttaBlue
                        )
                    )
                    if (failure.isNotEmpty()) {
                        Text(failure, color = AttaError, fontSize = 13.sp,
                            modifier = Modifier.padding(horizontal = 24.dp, vertical = 8.dp))
                    }
                }
            }
        } else {
            AlertDialog(
                onDismissRequest = onDismiss,
                containerColor = AttaSurface,
                title = { Text("وقت نشر المنشور", color = AttaText, fontWeight = FontWeight.Bold) },
                text = {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        TimePicker(
                            state = timeState,
                            colors = TimePickerDefaults.colors(
                                clockDialColor = AttaPanel,
                                selectorColor = AttaBlue,
                                clockDialSelectedContentColor = Color.White,
                                clockDialUnselectedContentColor = AttaText,
                                periodSelectorSelectedContainerColor = AttaBlueSoft,
                                periodSelectorSelectedContentColor = AttaBlueDark,
                                timeSelectorSelectedContainerColor = AttaBlueSoft,
                                timeSelectorSelectedContentColor = AttaBlueDark
                            )
                        )
                        if (failure.isNotEmpty()) Text(failure, color = AttaError, fontSize = 13.sp)
                    }
                },
                confirmButton = {
                    TextButton(onClick = {
                        val dateMillis = dateState.selectedDateMillis
                        if (dateMillis == null) {
                            failure = "اختر تاريخ النشر أولًا."
                            pickingTime = false
                        } else {
                            val publishAt = combineScheduleMillis(
                                dateMillis, timeState.hour, timeState.minute, zone
                            )
                            val error = scheduleError(publishAt, System.currentTimeMillis())
                            if (error != null) failure = error else onPick(publishAt)
                        }
                    }) { Text("جدولة النشر", color = AttaBlueDark, fontWeight = FontWeight.Bold) }
                },
                dismissButton = {
                    Row {
                        TextButton(onClick = { failure = ""; pickingTime = false }) {
                            Text("رجوع للتاريخ", color = AttaMuted)
                        }
                        TextButton(onClick = onDismiss) { Text("إلغاء", color = AttaMuted) }
                    }
                }
            )
        }
    }
}

/** قائمة منشوراتي المجدولة بمواعيدها وإلغاء أي منها قبل موعده. */
@Composable
internal fun AttaScheduledPostsDialog(
    scheduled: List<ScheduledPostSummary>,
    loading: Boolean,
    failure: String,
    onDismiss: () -> Unit,
    onRefresh: () -> Unit,
    onCancel: suspend (String) -> Unit
) {
    var cancellingId by remember { mutableStateOf("") }
    var cancelFailure by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    Dialog(onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)) {
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
            Column(
                Modifier.fillMaxWidth().padding(horizontal = 14.dp)
                    .heightIn(max = 640.dp)
                    .clip(RoundedCornerShape(18.dp))
                    .background(AttaSurface)
                    .border(1.dp, AttaBlue.copy(alpha = 0.55f), RoundedCornerShape(18.dp))
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text("منشوراتي المجدولة", color = AttaText, fontSize = 19.sp,
                        fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                    TextButton(onClick = onRefresh, enabled = !loading) {
                        Text("تحديث", color = AttaBlueDark)
                    }
                    TextButton(onClick = onDismiss) { Text("إغلاق", color = AttaMuted) }
                }
                if (loading) {
                    Row(verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        CircularProgressIndicator(color = AttaBlue, strokeWidth = 2.dp,
                            modifier = Modifier.size(AttaSizes.iconInline))
                        Text("جارٍ تحميل المنشورات المجدولة…", color = AttaMuted, fontSize = 13.sp)
                    }
                }
                if (failure.isNotEmpty()) Text(failure, color = AttaError, fontSize = 13.sp)
                if (cancelFailure.isNotEmpty()) Text(cancelFailure, color = AttaError, fontSize = 13.sp)
                if (!loading && scheduled.isEmpty() && failure.isEmpty()) {
                    Text("لا توجد منشورات مجدولة حاليًا.", color = AttaMuted, fontSize = 14.sp)
                }
                LazyColumn(
                    Modifier.fillMaxWidth().heightIn(max = 460.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    items(scheduled, key = { it.id }) { post ->
                        Column(
                            Modifier.fillMaxWidth()
                                .clip(RoundedCornerShape(14.dp))
                                .background(AttaPanel)
                                .border(0.7.dp, AttaBorder, RoundedCornerShape(14.dp))
                                .padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp)
                        ) {
                            Text(
                                post.text.ifBlank {
                                    if (post.hasMediaOrPoll) "منشور بوسائط أو استطلاع" else "منشور مجدول"
                                },
                                color = AttaText, fontSize = 14.sp,
                                maxLines = 3, overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                if (post.publishAtMillis > 0)
                                    "سيُنشر: ${scheduleLabel(post.publishAtMillis)}"
                                else "موعد النشر غير معروف",
                                color = AttaBlueDark, fontSize = 12.sp, fontWeight = FontWeight.SemiBold
                            )
                            TextButton(
                                onClick = {
                                    if (cancellingId.isEmpty()) {
                                        cancellingId = post.id; cancelFailure = ""
                                        scope.launch {
                                            try {
                                                onCancel(post.id)
                                            } catch (cancelled: CancellationException) {
                                                throw cancelled
                                            } catch (error: Exception) {
                                                cancelFailure = arabicApiError(error,
                                                    "تعذر إلغاء جدولة المنشور؛ تحقق من الاتصال وحاول مجددًا.")
                                            } finally {
                                                cancellingId = ""
                                            }
                                        }
                                    }
                                },
                                enabled = cancellingId.isEmpty()
                            ) {
                                if (cancellingId == post.id) {
                                    CircularProgressIndicator(color = AttaError, strokeWidth = 2.dp,
                                        modifier = Modifier.size(AttaSizes.iconSmall))
                                    Spacer(Modifier.width(6.dp))
                                }
                                Text("إلغاء الجدولة", color = AttaError, fontWeight = FontWeight.Bold)
                            }
                        }
                    }
                }
            }
        }
    }
}
