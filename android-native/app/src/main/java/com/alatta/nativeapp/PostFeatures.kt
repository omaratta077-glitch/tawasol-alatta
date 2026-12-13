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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import java.time.OffsetDateTime

/**
 * مزايا المنشورات: استطلاعات الرأي، التثبيت، كتم المؤلف، نسخ/مشاركة الرابط،
 * ومسودة نص المنشور. الهوية هنا سوداء/ذهبية صراحة كما طلبت الحزمة،
 * ولا تعتمد على ألوان الثيم العام المتغيرة في MainActivity.
 */
private val PollBlack = Color(0xFF111111)
private val PollPanel = Color(0xFF1B1B1B)
private val PollGold = Color(0xFFD4AF37)
private val PollGoldLight = Color(0xFFF3D27A)
private val PollMuted = Color(0xFFB8B0A0)
private val PollError = Color(0xFFFF8A80)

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
        clipboard.setPrimaryClip(ClipData.newPlainText("رابط منشور تواصل العطا", postShareUrl(postId)))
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
            putExtra(Intent.EXTRA_SUBJECT, "منشور من تواصل العطا")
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
        color = PollGoldLight,
        fontSize = 11.sp,
        fontWeight = FontWeight.Bold,
        modifier = Modifier
            .clip(RoundedCornerShape(8.dp))
            .background(PollBlack)
            .border(0.7.dp, PollGold.copy(alpha = 0.75f), RoundedCornerShape(8.dp))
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
                .background(PollBlack)
                .border(1.dp, PollGold.copy(alpha = 0.65f), RoundedCornerShape(14.dp))
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text("استطلاع رأي", color = PollGold, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.weight(1f))
                val remaining = pollRemainingLabel(summary.endsAtMillis, nowMillis)
                if (remaining.isNotEmpty()) Text(remaining, color = PollMuted, fontSize = 11.sp)
            }
            Text(
                summary.question,
                color = Color.White,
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
                        .background(PollPanel)
                        .border(
                            if (mine) 1.4.dp else 0.7.dp,
                            if (mine) PollGold else PollMuted.copy(alpha = 0.45f),
                            RoundedCornerShape(11.dp)
                        )
                        .drawBehind {
                            if (showResults && percent > 0) {
                                val barWidth = size.width * percent / 100f
                                drawRect(
                                    color = PollGold.copy(alpha = if (mine) 0.38f else 0.20f),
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
                            color = Color.White,
                            fontSize = 14.sp,
                            fontWeight = if (mine) FontWeight.Bold else FontWeight.Normal,
                            modifier = Modifier.weight(1f)
                        )
                        if (votingId == option.id.toString()) {
                            CircularProgressIndicator(
                                color = PollGold, strokeWidth = 2.dp,
                                modifier = Modifier.size(18.dp)
                            )
                        }
                        if (mine) Text("✓ صوتك", color = PollGoldLight, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        if (showResults) {
                            Text(
                                "${option.count} • $percent%",
                                color = PollGoldLight, fontSize = 12.sp, fontWeight = FontWeight.SemiBold
                            )
                        }
                    }
                }
            }
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "إجمالي الأصوات: ${summary.totalVotes}",
                    color = PollMuted, fontSize = 12.sp
                )
                Spacer(Modifier.weight(1f))
                Text(
                    when {
                        ended -> "التصويت مغلق"
                        summary.myVote != null -> "يمكنك تغيير صوتك قبل الانتهاء"
                        else -> "اضغط خيارًا للتصويت"
                    },
                    color = PollMuted, fontSize = 11.sp
                )
            }
            if (failure.isNotEmpty()) Text(failure, color = PollError, fontSize = 12.sp)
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
                .background(PollBlack)
                .border(1.dp, PollGold.copy(alpha = 0.65f), RoundedCornerShape(14.dp))
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(5.dp)
        ) {
            Text("استطلاع رأي • ${pollDurationLabel(draft.durationHours)}",
                color = PollGold, fontSize = 12.sp, fontWeight = FontWeight.Bold)
            Text(draft.question, color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.Bold)
            draft.options.forEach { option ->
                Text("• $option", color = PollGoldLight, fontSize = 13.sp)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                TextButton(onClick = onEdit, enabled = enabled) {
                    Text("تعديل الاستطلاع", color = PollGoldLight)
                }
                TextButton(onClick = onRemove, enabled = enabled) {
                    Text("إزالة الاستطلاع", color = PollError)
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
        focusedTextColor = Color.White,
        unfocusedTextColor = Color.White,
        focusedContainerColor = PollPanel,
        unfocusedContainerColor = PollPanel,
        cursorColor = PollGold,
        focusedBorderColor = PollGold,
        unfocusedBorderColor = PollMuted.copy(alpha = 0.55f),
        focusedLabelColor = PollGoldLight,
        unfocusedLabelColor = PollMuted
    )

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
            Column(
                Modifier.fillMaxWidth().padding(horizontal = 14.dp)
                    .heightIn(max = 640.dp)
                    .clip(RoundedCornerShape(18.dp))
                    .background(PollBlack)
                    .border(1.dp, PollGold.copy(alpha = 0.7f), RoundedCornerShape(18.dp))
                    .padding(16.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text(
                    if (initial == null) "إنشاء استطلاع رأي" else "تعديل استطلاع الرأي",
                    color = PollGoldLight, fontSize = 19.sp, fontWeight = FontWeight.Bold
                )
                OutlinedTextField(
                    value = question,
                    onValueChange = { question = it.take(280); failure = "" },
                    label = { Text("سؤال الاستطلاع") },
                    placeholder = { Text("ما رأيك في…؟", color = PollMuted) },
                    modifier = Modifier.fillMaxWidth(),
                    colors = fieldColors,
                    shape = RoundedCornerShape(12.dp)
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
                            modifier = Modifier.weight(1f),
                            colors = fieldColors,
                            shape = RoundedCornerShape(12.dp)
                        )
                        if (options.size > 2) {
                            TextButton(onClick = { options.removeAt(index) }) {
                                Text("حذف", color = PollError)
                            }
                        }
                    }
                }
                if (options.size < 4) {
                    TextButton(onClick = { options.add("") }) {
                        Text("+ إضافة خيار", color = PollGoldLight, fontWeight = FontWeight.Bold)
                    }
                }
                Text("مدة الاستطلاع", color = PollGoldLight, fontSize = 14.sp, fontWeight = FontWeight.Bold)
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
                                containerColor = PollPanel,
                                labelColor = PollMuted,
                                selectedContainerColor = PollGold,
                                selectedLabelColor = PollBlack
                            )
                        )
                    }
                }
                if (failure.isNotEmpty()) Text(failure, color = PollError, fontSize = 13.sp)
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
                            containerColor = PollGold, contentColor = PollBlack
                        ),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.weight(1f).height(46.dp)
                    ) {
                        Text(
                            if (initial == null) "إضافة الاستطلاع" else "حفظ الاستطلاع",
                            fontWeight = FontWeight.Bold
                        )
                    }
                    TextButton(onClick = onDismiss) {
                        Text("إلغاء", color = PollMuted)
                    }
                }
                Spacer(Modifier.width(1.dp))
            }
        }
    }
}
