package com.alatta.nativeapp

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * كارت المنشور النصي القصير الملوّن مثل فيسبوك، وشريط تفاعل المنشور
 * المشترك بين الرئيسية والملف الشخصي.
 *
 * اللون: يختاره الناشر في المنشئ ويُرسل `cardColor` (0-7) مع
 * POST /api/posts فيحفظه الخادم ويعيده في المنشور. إن غاب الحقل
 * (منشورات قديمة أو بلا اختيار) يُشتق اللون ثابتًا من hash لمعرف
 * المنشور + نصه modulo 8، فيظهر نفسه عند الجميع وفي كل مرة.
 */
internal val attaCardGradients: List<Pair<Color, Color>> = listOf(
    Color(0xFF1877F2) to Color(0xFF7B2FF7),
    Color(0xFFF02849) to Color(0xFFF5533D),
    Color(0xFF0BA360) to Color(0xFF3CBA92),
    Color(0xFFF7971E) to Color(0xFFFFD200),
    Color(0xFF8E2DE2) to Color(0xFFFF6A95),
    Color(0xFF11998E) to Color(0xFF38EF7D),
    Color(0xFFFC4A1A) to Color(0xFFF7B733),
    Color(0xFF232526) to Color(0xFF414345)
)

internal const val ATTA_COLORED_POST_MAX_CHARS = 130

/** FNV-1a ثابت عبر الأجهزة والجلسات؛ لا يعتمد على hashCode وقت التشغيل. */
internal fun attaDerivedCardColorIndex(postId: String, text: String): Int {
    var hash = -375076303 // 0x811C9DC5
    for (ch in postId + "\n" + text) {
        hash = hash xor ch.code
        hash *= 16777619 // FNV prime
    }
    return (hash and Int.MAX_VALUE) % attaCardGradients.size
}

internal fun attaCardColorIndex(post: JSONObject?, visibleText: String): Int {
    if (post != null && post.has("cardColor") && !post.isNull("cardColor")) {
        val saved = post.optInt("cardColor", -1)
        if (saved in attaCardGradients.indices) return saved
    }
    val rawText = post?.optString("text").orEmpty().ifBlank { visibleText }
    return attaDerivedCardColorIndex(post?.optString("id").orEmpty(), rawText)
}

/**
 * الكارت للنص القصير وحده: بلا صورة/فيديو/استطلاع/مشاركة داخلية،
 * وبلا مرفق مضمّن في النص (يوتيوب/سوشيال/مصحف) له عرضه الخاص.
 */
internal fun isAttaColoredTextPost(post: JSONObject, visibleText: String): Boolean {
    val trimmed = visibleText.trim()
    if (trimmed.isEmpty() || trimmed.length > ATTA_COLORED_POST_MAX_CHARS) return false
    if (post.optString("image").isNotBlank() || post.optString("video").isNotBlank()) return false
    if (post.optJSONObject("poll") != null || post.optJSONObject("sharedPost") != null) return false
    val rawText = post.optString("text")
    if (youtubePostId(rawText) != null || socialVideoInPost(rawText) != null) return false
    if (parseMushafPostAttachment(rawText, ATTA_API_BASE) != null) return false
    return true
}

@Composable
internal fun AttaColoredTextPostCard(
    text: String,
    colorIndex: Int,
    modifier: Modifier = Modifier,
    onProfile: ((String) -> Unit)? = null
) {
    val index = colorIndex.coerceIn(attaCardGradients.indices)
    val (start, end) = attaCardGradients[index]
    val trimmed = text.trim()
    val fontSize = when {
        trimmed.length <= 40 -> 32.sp
        trimmed.length <= 80 -> 27.sp
        else -> 23.sp
    }
    // التدرج الأصفر فاتح؛ نص داكن عليه أوضح من الأبيض.
    val textColor = if (index == 3) Color(0xFF1C1E21) else Color.White
    Box(
        modifier.fillMaxWidth().heightIn(min = 240.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(Brush.linearGradient(listOf(start, end)))
            .padding(horizontal = 24.dp, vertical = 28.dp),
        contentAlignment = Alignment.Center
    ) {
        AttaMentionText(
            trimmed,
            color = textColor,
            modifier = Modifier.fillMaxWidth(),
            fontSize = fontSize,
            lineHeight = fontSize * 1.4f,
            fontWeight = FontWeight.Bold,
            textAlign = TextAlign.Center,
            onProfile = onProfile,
            mentionColor = textColor
        )
    }
}

/**
 * ألوان الكارت لا تظهر في المنشئ إلا بعد كتابة نص قصير فعلي،
 * وتختفي بلا نص أو مع أي مرفق (صورة/فيديو/استطلاع/يوتيوب/مصحف)
 * لأن الكارت للنصي القصير وحده.
 */
internal fun shouldShowAttaCardColorPicker(text: String, hasAttachment: Boolean): Boolean =
    !hasAttachment && text.trim().length in 1..ATTA_COLORED_POST_MAX_CHARS

/** ألوان الكارت الجاهزة في المنشئ؛ أول دائرة «تلقائي» (لون مشتق). */
@Composable
internal fun AttaCardColorPicker(
    selected: Int?,
    onSelect: (Int?) -> Unit,
    modifier: Modifier = Modifier
) {
    Column(modifier.fillMaxWidth()) {
        Text(
            AttaLocale.tr("لون الكارت"),
            color = attaMutedColor, fontSize = 12.sp, fontWeight = FontWeight.SemiBold,
            modifier = Modifier.padding(bottom = 6.dp)
        )
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                Modifier.size(38.dp).clip(CircleShape)
                    .background(attaPanelColor)
                    .border(
                        if (selected == null) 3.dp else 1.dp,
                        if (selected == null) attaBlue else attaBorderColor,
                        CircleShape
                    )
                    .clickable { onSelect(null) }
                    .semantics { contentDescription = "لون تلقائي" },
                contentAlignment = Alignment.Center
            ) {
                Text(
                    if (selected == null) "✓" else "✕",
                    color = attaMutedColor, fontSize = 15.sp, fontWeight = FontWeight.Bold
                )
            }
            attaCardGradients.forEachIndexed { index, (start, end) ->
                Box(
                    Modifier.size(38.dp).clip(CircleShape)
                        .background(Brush.linearGradient(listOf(start, end)))
                        .border(
                            if (selected == index) 3.dp else 1.dp,
                            if (selected == index) attaBlue else attaBorderColor,
                            CircleShape
                        )
                        .clickable { onSelect(index) }
                        .semantics { contentDescription = "لون الكارت ${index + 1}" },
                    contentAlignment = Alignment.Center
                ) {
                    if (selected == index) Text(
                        "✓",
                        color = if (index == 3) Color(0xFF1C1E21) else Color.White,
                        fontSize = 16.sp, fontWeight = FontWeight.Bold
                    )
                }
            }
        }
    }
}

/**
 * شريط تفاعل المنشور الواحد للرئيسية والملف الشخصي: إعجاب/تفاعلات،
 * تعليق، مشاركة، حفظ. الحالة التفاؤلية للإعجاب والحفظ هنا، وتتراجع
 * عند فشل الخادم؛ أما طلبات الشبكة فيمررها المستدعي.
 */
@Composable
internal fun AttaPostActionBar(
    post: JSONObject,
    commentCount: Int = post.optInt("commentCount"),
    shareCount: Int = post.optInt("shareCount"),
    onToggleLike: suspend (previousReaction: String, remoteLiked: Boolean) -> Unit,
    onReact: suspend (reaction: String) -> Unit,
    onComments: () -> Unit,
    onShare: suspend () -> Unit,
    onSave: (suspend () -> Unit)? = null,
    onShowPeople: (() -> Unit)? = null,
    onError: (Exception) -> Unit = {}
) {
    val postId = post.optString("id")
    val scope = rememberCoroutineScope()
    val remoteLiked = post.optBoolean("likedByMe")
    val remoteReaction = post.optString("myReaction")
    val serverReaction = if (remoteReaction.isNotBlank()) remoteReaction
        else if (remoteLiked) "like" else ""
    val reactionCounts = post.optJSONObject("reactionCounts") ?: JSONObject()
    val reactionTotal = listOf("like", "love", "haha", "wow", "sad", "angry", "dislike")
        .sumOf { reactionCounts.optInt(it) }
    // للمستخدم تفاعل واحد؛ فإجماليات الخادم تزيل
    // تكرار الإعجابات القديمة والتفاعلات الحديثة.
    val baseTotal = post.optInt("reactionCount", post.optInt("likeCount") + reactionTotal)
    var selectedReaction by remember(postId, serverReaction) { mutableStateOf(serverReaction) }
    val visibleLikeCount = (baseTotal +
        (if (selectedReaction.isNotBlank()) 1 else 0) -
        (if (serverReaction.isNotBlank()) 1 else 0)).coerceAtLeast(0)
    var savedNow by remember(postId, post.optBoolean("savedByMe")) {
        mutableStateOf(post.optBoolean("savedByMe"))
    }
    Row(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Row(
            Modifier.weight(1f).horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(5.dp)
        ) {
            PremiumReactionAction(
                count = visibleLikeCount,
                liked = selectedReaction == "like",
                selectedReaction = selectedReaction,
                onShowPeople = onShowPeople,
                onLike = {
                    val previous = selectedReaction
                    selectedReaction = if (previous == "like") "" else "like"
                    scope.launch {
                        try {
                            onToggleLike(previous, remoteLiked)
                        } catch (cancelled: CancellationException) {
                            throw cancelled
                        } catch (e: Exception) {
                            selectedReaction = previous
                            onError(e)
                        }
                    }
                },
                onReact = { reaction ->
                    val previous = selectedReaction
                    selectedReaction = reaction
                    scope.launch {
                        try {
                            onReact(reaction)
                        } catch (cancelled: CancellationException) {
                            throw cancelled
                        } catch (e: Exception) {
                            selectedReaction = previous
                            onError(e)
                        }
                    }
                }
            )
            PremiumPostAction("message-circle", "تعليق $commentCount", attaMutedColor) {
                onComments()
            }
            // أسهم «إعادة» في الموقع هي عنصر المشاركة الوحيد حصريًا.
            PremiumPostAction("repeat", "مشاركة $shareCount", attaMutedColor) {
                scope.launch {
                    try {
                        onShare()
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (e: Exception) {
                        onError(e)
                    }
                }
            }
        }
        if (onSave != null) PremiumPostAction(
            "bookmark", if (savedNow) "محفوظ" else "حفظ", attaMutedColor
        ) {
            val previous = savedNow
            savedNow = !previous
            scope.launch {
                try {
                    onSave()
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (e: Exception) {
                    savedNow = previous
                    onError(e)
                }
            }
        }
    }
}
