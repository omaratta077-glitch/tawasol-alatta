package com.alatta.nativeapp

import android.content.Context
import androidx.compose.foundation.background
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.ClickableText
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder

/**
 * حزمة مزايا AL-ATTA الثالثة (أندرويد):
 * بحث متقدم بفلاتر، وضع ليلي/نهاري، مجموعات المنشورات المحفوظة،
 * تخصيص التنبيهات، منشن @username قابل للنقر، ومساعد حذف القصة.
 *
 * عقد الخادم (يُنفذ بالتوازي):
 * GET /api/search-advanced?q=&type=all|posts|people|videos|photos
 * POST /api/story-delete {id}
 * GET/POST /api/saved-collections؛ POST /api/saved-collections-assign
 * {postId,collectionId|null}؛ POST /api/saved-collections-delete {id}؛
 * GET /api/saved-posts يضم collectionId لكل منشور وcollections.
 * GET/POST /api/notification-prefs {prefs:{types:{...},mutedUsers:[]}}
 *
 * الهوية زرقاء AL-ATTA بالإنجليزية فقط، وRTL كما بقية التطبيق،
 * ولا أيقونات جديدة: تُعاد أيقونات الموقع الحالية عند الحاجة.
 */

// ---------------------------------------------------------------------------
// الوضع الليلي/النهاري: طبقة ألوان مركزية واحدة
// ---------------------------------------------------------------------------

/**
 * حالة الثيم المركزية. كل ثوابت الألوان التاريخية في MainActivity
 * وPremiumChrome وPostFeatures أصبحت getters تقرأ هذه الحالة، فقراءتها
 * أثناء التركيب (composition) تشترك في الحالة ويُعاد التركيب عند التبديل.
 *
 * حدّ التعميم صراحة: يشمل الأسطح الرئيسية التي تمر عبر هذه الثوابت
 * (خلفية الصفحة، البطاقات، النصوص، الهيدر، شريط التبويبات، القوائم،
 * الحوارات المشتركة، الإشعارات، البحث، المحفوظة). الشاشات ذات الألوان
 * الثابتة المقصودة لا تتغير: الريلز ويوتيوب والمكالمات (داكنة أصلًا)،
 * والمصحف/الأذكار/الأحاديث/الرياضة بهوياتها الخاصة، وأي لون ثابت
 * متناثر داخل شاشة فرعية قد يبقى فاتحًا حتى يُمرَّر عبر هذه الطبقة.
 */
internal object AttaThemeState {
    var dark by mutableStateOf(false)
}

internal val attaDarkTheme: Boolean get() = AttaThemeState.dark

// الأزرق الأساسي ثابت الهوية؛ في الليلي درجة أفتح قليلًا لتباين آمن.
internal val attaBlue: Color get() = if (attaDarkTheme) Color(0xFF2D88FF) else Color(0xFF1877F2)
internal val attaBackground: Color get() = if (attaDarkTheme) Color(0xFF18191A) else Color(0xFFF0F2F5)
internal val attaPanelColor: Color get() = if (attaDarkTheme) Color(0xFF242526) else Color(0xFFFFFFFF)
internal val attaTextColor: Color get() = if (attaDarkTheme) Color(0xFFE4E6EB) else Color(0xFF050505)
internal val attaMutedColor: Color get() = if (attaDarkTheme) Color(0xFFB0B3B8) else Color(0xFF65676B)
internal val attaBorderColor: Color get() = if (attaDarkTheme) Color(0xFF3E4042) else Color(0xFFCED0D4)
internal val attaCircleColor: Color get() = if (attaDarkTheme) Color(0xFF3A3B3C) else Color(0xFFE4E6EB)
internal val attaBlueSoftColor: Color get() = if (attaDarkTheme) Color(0xFF263951) else Color(0xFFE7F0FE)

internal const val ATTA_DARK_THEME_PREF = "atta_dark_theme"

internal fun attaLoadDarkTheme(context: Context): Boolean =
    context.getSharedPreferences("alatta_native", 0).getBoolean(ATTA_DARK_THEME_PREF, false)

internal fun attaSaveDarkTheme(context: Context, dark: Boolean) {
    context.getSharedPreferences("alatta_native", 0).edit()
        .putBoolean(ATTA_DARK_THEME_PREF, dark).apply()
}

/** صف تبديل الوضع الليلي في القائمة/الإعدادات، بلا أيقونة جديدة. */
@Composable
internal fun AttaThemeToggleRow(dark: Boolean, onToggle: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable { onToggle(!dark) }.padding(horizontal = 10.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Box(
            Modifier.size(AttaSizes.circleButton).clip(CircleShape).background(attaCircleColor),
            contentAlignment = Alignment.Center
        ) {
            // أيقونة موجودة أصلًا (قمر/شمس غير موجودتين في أيقونات الموقع).
            SiteIcon("globe", size = AttaSizes.iconMenuEntry, tint = attaTextColor)
        }
        Column(Modifier.weight(1f)) {
            Text("الوضع الليلي", color = attaTextColor, fontSize = 15.sp, fontWeight = FontWeight.Medium)
            Text(
                if (dark) "مفعّل الآن — اضغط للرجوع للنهاري" else "خلفية داكنة مريحة للعين",
                color = attaMutedColor, fontSize = 12.sp
            )
        }
        Switch(
            checked = dark,
            onCheckedChange = onToggle,
            colors = SwitchDefaults.colors(
                checkedThumbColor = Color.White,
                checkedTrackColor = attaBlue,
                uncheckedThumbColor = attaMutedColor,
                uncheckedTrackColor = attaCircleColor,
                uncheckedBorderColor = attaBorderColor
            )
        )
    }
}

// ---------------------------------------------------------------------------
// منشن @username
// ---------------------------------------------------------------------------

// اسم مستخدم لاتيني بعد @، لا يسبقه حرف/رقم/@ حتى لا تُلوَّن الإيميلات.
internal val attaMentionRegex = Regex("""(?<![A-Za-z0-9_@])@([A-Za-z0-9_]{2,32})""")

internal fun attaMentionUsernames(text: String): List<String> =
    attaMentionRegex.findAll(text).map { it.groupValues[1] }.toList()

/**
 * نص منشور/تعليق مع منشن أزرق قابل للنقر يفتح بروفايل صاحبه.
 * النقر خارج المنشن يذهب إلى [onOtherClick] إن وُجد (مثل قارئ
 * المنشور الطويل)، وبدونهما يُرسم نص عادي.
 */
@Suppress("DEPRECATION") // ClickableText مستقر هنا ويعطي إزاحة النقر مباشرة.
@Composable
internal fun AttaMentionText(
    text: String,
    color: Color,
    modifier: Modifier = Modifier,
    fontSize: TextUnit = 15.sp,
    fontWeight: FontWeight? = null,
    textAlign: TextAlign? = null,
    maxLines: Int = Int.MAX_VALUE,
    onProfile: ((String) -> Unit)? = null,
    onOtherClick: (() -> Unit)? = null,
    // فوق كارت ملوّن يكون المنشن بلون نص الكارت لا الأزرق.
    mentionColor: Color = attaBlue,
    lineHeight: TextUnit = TextUnit.Unspecified
) {
    val mentions = remember(text) { attaMentionRegex.findAll(text).toList() }
    if ((mentions.isEmpty() || onProfile == null) && onOtherClick == null) {
        Text(
            text, color = color, fontSize = fontSize, fontWeight = fontWeight,
            textAlign = textAlign, maxLines = maxLines, lineHeight = lineHeight,
            overflow = TextOverflow.Ellipsis, modifier = modifier
        )
        return
    }
    val annotated = remember(text, attaDarkTheme, mentionColor) {
        buildAnnotatedString {
            var cursor = 0
            for (match in mentions) {
                if (match.range.first > cursor) append(text.substring(cursor, match.range.first))
                pushStringAnnotation("mention", match.groupValues[1])
                withStyle(SpanStyle(color = mentionColor, fontWeight = FontWeight.SemiBold)) {
                    append(match.value)
                }
                pop()
                cursor = match.range.last + 1
            }
            if (cursor < text.length) append(text.substring(cursor))
        }
    }
    ClickableText(
        text = annotated,
        modifier = modifier,
        // textAlign في منشئ TextStyle غير قابل للـnull (افتراضيه Unspecified)،
        // وتمرير TextAlign? يكسر تجميع Kotlin؛ null هنا تعني Unspecified.
        style = TextStyle(
            color = color, fontSize = fontSize, fontWeight = fontWeight,
            textAlign = textAlign ?: TextAlign.Unspecified, lineHeight = lineHeight
        ),
        maxLines = maxLines,
        overflow = TextOverflow.Ellipsis,
        onClick = { offset ->
            val username = annotated.getStringAnnotations("mention", offset, offset)
                .firstOrNull()?.item
            if (username != null && onProfile != null) onProfile(username)
            else onOtherClick?.invoke()
        }
    )
}

// ---------------------------------------------------------------------------
// البحث المتقدم
// ---------------------------------------------------------------------------

internal val attaSearchFilters = listOf(
    "all" to "الكل",
    "posts" to "منشورات",
    "people" to "أشخاص",
    "videos" to "فيديوهات",
    "photos" to "صور"
)

internal fun attaAdvancedSearchPath(query: String, type: String): String {
    val safeType = if (attaSearchFilters.any { it.first == type }) type else "all"
    return "/api/search-advanced?q=${URLEncoder.encode(query.trim(), "UTF-8")}&type=$safeType"
}

/** شريط فلاتر البحث المتقدم في شاشة الاستكشاف/البحث الحالية. */
@Composable
internal fun AttaSearchFilterRow(selected: String, onSelect: (String) -> Unit) {
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())
            .padding(horizontal = 11.dp, vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        attaSearchFilters.forEach { (type, label) ->
            FilterChip(
                selected = selected == type,
                onClick = { onSelect(type) },
                label = { Text(label, fontSize = 13.sp) },
                colors = FilterChipDefaults.filterChipColors(
                    selectedContainerColor = attaBlue,
                    selectedLabelColor = Color.White,
                    containerColor = attaPanelColor,
                    labelColor = attaTextColor
                ),
                border = FilterChipDefaults.filterChipBorder(
                    enabled = true,
                    selected = selected == type,
                    borderColor = attaBorderColor,
                    selectedBorderColor = attaBlue
                )
            )
        }
    }
}

// ---------------------------------------------------------------------------
// مجموعات المنشورات المحفوظة
// ---------------------------------------------------------------------------

internal data class AttaSavedCollection(val id: String, val name: String, val count: Int = 0)

/** يقرأ collections من استجابة /api/saved-posts أو /api/saved-collections. */
internal fun attaParseSavedCollections(response: JSONObject?): List<AttaSavedCollection> {
    val array = response?.optJSONArray("collections") ?: return emptyList()
    return (0 until array.length()).mapNotNull { index ->
        val item = array.optJSONObject(index) ?: return@mapNotNull null
        val id = item.optString("id").takeIf { it.isNotBlank() && it != "null" }
            ?: return@mapNotNull null
        AttaSavedCollection(
            id = id,
            name = item.optString("name").ifBlank { "مجموعة" },
            count = item.optInt("count", item.optInt("postCount", 0))
        )
    }
}

internal fun attaPostCollectionId(post: JSONObject): String {
    val direct = post.optString("collectionId")
    if (direct.isNotBlank() && direct != "null") return direct
    val nested = post.optJSONObject("collection")?.optString("id").orEmpty()
    return if (nested == "null") "" else nested
}

/** filter: "all" الكل، "none" بدون مجموعة، أو معرّف مجموعة بعينها. */
internal fun attaFilterSavedPosts(posts: List<JSONObject>, filter: String): List<JSONObject> =
    when (filter) {
        "all" -> posts
        "none" -> posts.filter { attaPostCollectionId(it).isBlank() }
        else -> posts.filter { attaPostCollectionId(it) == filter }
    }

/** شريط مجموعات المحفوظة: فلترة + إنشاء + حذف المجموعة المحددة. */
@Composable
internal fun AttaSavedCollectionsBar(
    collections: List<AttaSavedCollection>,
    posts: List<JSONObject>,
    selected: String,
    onSelect: (String) -> Unit,
    onCreate: () -> Unit,
    onDeleteSelected: () -> Unit
) {
    Column(Modifier.fillMaxWidth()) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                "مجموعات المحفوظة", color = attaTextColor, fontSize = 16.sp,
                fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f)
            )
            TextButton(onClick = onCreate) {
                SiteIcon("plus", size = AttaSizes.iconInline, tint = attaBlue)
                Spacer(Modifier.width(4.dp))
                Text("مجموعة جديدة", color = attaBlue, fontSize = 13.sp)
            }
        }
        val chips = listOf(
            "all" to "الكل (${posts.size})",
            "none" to "بدون مجموعة (${attaFilterSavedPosts(posts, "none").size})"
        ) + collections.map { collection ->
            val local = posts.count { attaPostCollectionId(it) == collection.id }
            collection.id to "${collection.name} (${maxOf(local, collection.count)})"
        }
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            chips.forEach { (id, label) ->
                FilterChip(
                    selected = selected == id,
                    onClick = { onSelect(id) },
                    label = { Text(label, fontSize = 13.sp, maxLines = 1) },
                    colors = FilterChipDefaults.filterChipColors(
                        selectedContainerColor = attaBlue,
                        selectedLabelColor = Color.White,
                        containerColor = attaPanelColor,
                        labelColor = attaTextColor
                    ),
                    border = FilterChipDefaults.filterChipBorder(
                        enabled = true,
                        selected = selected == id,
                        borderColor = attaBorderColor,
                        selectedBorderColor = attaBlue
                    )
                )
            }
        }
        if (selected != "all" && selected != "none") {
            TextButton(onClick = onDeleteSelected) {
                Text("حذف هذه المجموعة", color = Color(0xFFE41E3F), fontSize = 13.sp)
            }
        }
    }
}

@Composable
internal fun AttaCreateCollectionDialog(onDismiss: () -> Unit, onCreate: (String) -> Unit) {
    var name by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = attaPanelColor,
        title = { Text("مجموعة محفوظة جديدة", color = attaTextColor, fontWeight = FontWeight.Bold) },
        text = {
            OutlinedTextField(
                value = name,
                onValueChange = { name = it.take(60) },
                label = { Text("اسم المجموعة", color = attaMutedColor) },
                singleLine = true,
                modifier = Modifier.fillMaxWidth().heightIn(min = AttaSizes.fieldMinHeight),
                textStyle = androidx.compose.ui.text.TextStyle(fontSize = AttaSizes.inputFontSize),
                shape = RoundedCornerShape(AttaSizes.fieldRadius),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedTextColor = attaTextColor, unfocusedTextColor = attaTextColor,
                    cursorColor = attaBlue, focusedBorderColor = attaBlue,
                    unfocusedBorderColor = attaBorderColor
                )
            )
        },
        confirmButton = {
            TextButton(onClick = { onCreate(name.trim()) }, enabled = name.isNotBlank()) {
                Text("إنشاء", color = attaBlue, fontWeight = FontWeight.Bold)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("إلغاء", color = attaMutedColor) }
        }
    )
}

/** نقل منشور محفوظ إلى مجموعة أو إخراجه منها (null = بدون مجموعة). */
@Composable
internal fun AttaAssignCollectionDialog(
    collections: List<AttaSavedCollection>,
    currentId: String,
    onDismiss: () -> Unit,
    onAssign: (String?) -> Unit,
    onCreateNew: () -> Unit
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = attaPanelColor,
        title = { Text("نقل إلى مجموعة", color = attaTextColor, fontWeight = FontWeight.Bold) },
        text = {
            Column(
                Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(2.dp)
            ) {
                AttaCollectionChoiceRow("بدون مجموعة", currentId.isBlank()) { onAssign(null) }
                collections.forEach { collection ->
                    AttaCollectionChoiceRow(collection.name, currentId == collection.id) {
                        onAssign(collection.id)
                    }
                }
                HorizontalDivider(color = attaBorderColor.copy(alpha = .6f))
                AttaCollectionChoiceRow("إنشاء مجموعة جديدة…", false, onCreateNew)
            }
        },
        confirmButton = {},
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("إلغاء", color = attaMutedColor) }
        }
    )
}

@Composable
private fun AttaCollectionChoiceRow(label: String, selected: Boolean, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).clickable(onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        SiteIcon("bookmark", size = AttaSizes.iconInline, tint = if (selected) attaBlue else attaMutedColor)
        Spacer(Modifier.width(10.dp))
        Text(
            label, color = attaTextColor, fontSize = 15.sp, modifier = Modifier.weight(1f),
            fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal
        )
        if (selected) SiteIcon("check", size = AttaSizes.iconInline, tint = attaBlue)
    }
}

// ---------------------------------------------------------------------------
// تخصيص التنبيهات
// ---------------------------------------------------------------------------

internal val attaNotificationTypes = listOf(
    "like" to "الإعجابات",
    "comment" to "التعليقات على منشوراتي",
    "comment-reply" to "الردود على تعليقاتي",
    "mention" to "الإشارات إليّ @",
    "friend" to "طلبات وقبول الصداقة",
    "post" to "منشورات الأصدقاء",
    "message" to "الرسائل"
)

internal data class AttaNotificationPrefs(
    val types: Map<String, Boolean>,
    val mutedUsers: List<String>
) {
    fun typeEnabled(key: String): Boolean = types[key] ?: true
    fun withType(key: String, enabled: Boolean): AttaNotificationPrefs =
        copy(types = types + (key to enabled))
    fun withMuted(username: String): AttaNotificationPrefs {
        val clean = username.trim().removePrefix("@").lowercase()
        return if (clean.isBlank() || mutedUsers.any { it.equals(clean, true) }) this
        else copy(mutedUsers = mutedUsers + clean)
    }
    fun withoutMuted(username: String): AttaNotificationPrefs =
        copy(mutedUsers = mutedUsers.filterNot { it.equals(username, true) })
}

internal fun attaParseNotificationPrefs(response: JSONObject?): AttaNotificationPrefs {
    val prefs = response?.optJSONObject("prefs") ?: response
    val typesJson = prefs?.optJSONObject("types")
    val types = attaNotificationTypes.associate { (key, _) ->
        key to (typesJson?.optBoolean(key, true) ?: true)
    }
    val mutedArray = prefs?.optJSONArray("mutedUsers")
    val muted = (0 until (mutedArray?.length() ?: 0)).mapNotNull { index ->
        val raw = mutedArray?.opt(index)
        val name = when (raw) {
            is JSONObject -> raw.optString("username")
            else -> raw?.toString().orEmpty()
        }.trim().removePrefix("@").lowercase()
        name.takeIf { it.isNotBlank() && it != "null" }
    }.distinct()
    return AttaNotificationPrefs(types, muted)
}

internal fun attaNotificationPrefsJson(prefs: AttaNotificationPrefs): JSONObject =
    JSONObject().put(
        "prefs",
        JSONObject()
            .put("types", JSONObject(prefs.types))
            .put("mutedUsers", JSONArray(prefs.mutedUsers))
    )

/**
 * حوار تخصيص التنبيهات: مفاتيح الأنواع السبعة وكتم تنبيهات مستخدم،
 * يُحمَّل ويُحفظ عبر عقد /api/notification-prefs بمصادقة التطبيق الحالية.
 * الحفظ فوري عند كل تبديل، وعند الفشل يرجع العرض للقيمة السابقة.
 */
@Composable
internal fun AttaNotificationPrefsDialog(
    get: suspend (String) -> JSONObject,
    post: suspend (String, JSONObject) -> JSONObject,
    onDismiss: () -> Unit,
    onMessage: (String) -> Unit
) {
    val scope = rememberCoroutineScope()
    var prefs by remember { mutableStateOf<AttaNotificationPrefs?>(null) }
    var loading by remember { mutableStateOf(true) }
    var saving by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf("") }
    var muteInput by remember { mutableStateOf("") }

    LaunchedEffect(Unit) {
        try {
            prefs = attaParseNotificationPrefs(get("/api/notification-prefs"))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            failure = error.message ?: "تعذر تحميل تفضيلات التنبيهات"
        } finally {
            loading = false
        }
    }

    fun save(next: AttaNotificationPrefs) {
        val previous = prefs
        prefs = next
        saving = true
        failure = ""
        scope.launch {
            try {
                post("/api/notification-prefs", attaNotificationPrefsJson(next))
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                prefs = previous
                failure = error.message ?: "تعذر حفظ تفضيلات التنبيهات"
            } finally {
                saving = false
            }
        }
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = attaPanelColor,
        title = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "تخصيص التنبيهات", color = attaTextColor, fontWeight = FontWeight.Bold,
                    modifier = Modifier.weight(1f)
                )
                if (saving) CircularProgressIndicator(
                    color = attaBlue, strokeWidth = 2.dp, modifier = Modifier.size(AttaSizes.iconInline)
                )
            }
        },
        text = {
            Column(
                Modifier.heightIn(max = 540.dp).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                if (loading) {
                    Row(
                        Modifier.fillMaxWidth().padding(vertical = 18.dp),
                        horizontalArrangement = Arrangement.Center
                    ) { CircularProgressIndicator(color = attaBlue) }
                }
                if (failure.isNotBlank()) Text(
                    failure, color = Color(0xFFE41E3F), fontSize = 13.sp,
                    modifier = Modifier.padding(vertical = 6.dp)
                )
                val current = prefs
                if (current != null) {
                    Text(
                        "اختر ما يصلك تنبيه عنه. يُحفظ اختيارك فورًا على حسابك.",
                        color = attaMutedColor, fontSize = 12.sp
                    )
                    attaNotificationTypes.forEach { (key, label) ->
                        Row(
                            Modifier.fillMaxWidth().clickable(enabled = !saving) {
                                save(current.withType(key, !current.typeEnabled(key)))
                            }.padding(vertical = 7.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                label, color = attaTextColor, fontSize = 15.sp,
                                modifier = Modifier.weight(1f)
                            )
                            Switch(
                                checked = current.typeEnabled(key),
                                onCheckedChange = { save(current.withType(key, it)) },
                                enabled = !saving,
                                colors = SwitchDefaults.colors(
                                    checkedThumbColor = Color.White,
                                    checkedTrackColor = attaBlue,
                                    uncheckedThumbColor = attaMutedColor,
                                    uncheckedTrackColor = attaCircleColor,
                                    uncheckedBorderColor = attaBorderColor
                                )
                            )
                        }
                    }
                    HorizontalDivider(color = attaBorderColor.copy(alpha = .6f))
                    Spacer(Modifier.height(4.dp))
                    Text(
                        "كتم تنبيهات مستخدم", color = attaTextColor, fontSize = 15.sp,
                        fontWeight = FontWeight.Bold
                    )
                    Text(
                        "لن تصلك تنبيهات من هذا المستخدم حتى تلغي الكتم.",
                        color = attaMutedColor, fontSize = 12.sp
                    )
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        OutlinedTextField(
                            value = muteInput,
                            onValueChange = { muteInput = it.take(40) },
                            label = { Text("اسم المستخدم @", color = attaMutedColor) },
                            singleLine = true,
                            modifier = Modifier.weight(1f).heightIn(min = AttaSizes.fieldMinHeight),
                            textStyle = androidx.compose.ui.text.TextStyle(fontSize = AttaSizes.inputFontSize),
                            shape = RoundedCornerShape(AttaSizes.fieldRadius),
                            colors = OutlinedTextFieldDefaults.colors(
                                focusedTextColor = attaTextColor, unfocusedTextColor = attaTextColor,
                                cursorColor = attaBlue, focusedBorderColor = attaBlue,
                                unfocusedBorderColor = attaBorderColor
                            )
                        )
                        Spacer(Modifier.width(8.dp))
                        TextButton(
                            enabled = !saving && muteInput.isNotBlank(),
                            onClick = {
                                val clean = muteInput.trim().removePrefix("@")
                                save(current.withMuted(clean))
                                muteInput = ""
                                onMessage("تم كتم تنبيهات @$clean")
                            }
                        ) { Text("كتم", color = attaBlue, fontWeight = FontWeight.Bold) }
                    }
                    if (current.mutedUsers.isEmpty()) {
                        Text(
                            "لا يوجد مستخدمون مكتومون.", color = attaMutedColor, fontSize = 13.sp,
                            modifier = Modifier.padding(vertical = 6.dp)
                        )
                    } else {
                        current.mutedUsers.forEach { username ->
                            Row(
                                Modifier.fillMaxWidth().padding(vertical = 5.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                SiteIcon("user", size = AttaSizes.iconInline, tint = attaMutedColor)
                                Spacer(Modifier.width(8.dp))
                                Text(
                                    "@$username", color = attaTextColor, fontSize = 14.sp,
                                    modifier = Modifier.weight(1f)
                                )
                                TextButton(enabled = !saving, onClick = {
                                    save(current.withoutMuted(username))
                                    onMessage("أُلغي كتم تنبيهات @$username")
                                }) { Text("إلغاء الكتم", color = attaBlue, fontSize = 13.sp) }
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text("تم", color = attaBlue, fontWeight = FontWeight.Bold)
            }
        }
    )
}

// ---------------------------------------------------------------------------
// القصص: صاحب القصة (لحذف قصتي من العارض)
// ---------------------------------------------------------------------------

internal fun attaStoryAuthor(story: JSONObject): String =
    story.optString("author").ifBlank { story.optString("username") }
        .ifBlank { story.optJSONObject("authorInfo")?.optString("username").orEmpty() }

internal fun attaIsMyStory(story: JSONObject, myUsername: String): Boolean =
    myUsername.isNotBlank() && attaStoryAuthor(story).equals(myUsername, ignoreCase = true)
