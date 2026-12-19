package com.alatta.nativeapp

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Log
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.draw.clip
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay

// ألوان الأحاديث نفس ألوان الأذكار بالضبط (أسود/أزرق فاتح) بطلب عمر:
// كروت الأحاديث مثل كروت الأذكار، لكن من غير العداد الدائري.
private val HadithBlue = Color(0xFF4FB3FF)
private val HadithBlueLight = Color(0xFFBFE6FF)
private val HadithBackground = Color(0xFF040506)
private val HadithPanelColor = Color(0xFF090A0A)
private val HadithMuted = Color(0xFFB6BBC0)
private val hadithCardShape = RoundedCornerShape(22.dp)

/** كارت الحديث مثل PrayerCard في الأذكار: أسود بإطار أزرق وزوايا 22. */
@Composable
private fun HadithPanel(content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth().clip(hadithCardShape).background(HadithPanelColor)
        .border(1.dp, HadithBlue, hadithCardShape).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp), content = content)
}

/** كبسولة العنوان المزخرفة نفس AzkarHeaderPlaque: خطوط ومعيّنات حول كبسولة زرقاء. */
@Composable
private fun HadithHeaderPlaque(modifier: Modifier = Modifier, label: String, inCard: Boolean = false) {
    @Composable fun Ornament() {
        Canvas(Modifier.size(20.dp, 20.dp)) {
            val cy = size.height / 2f
            val cx = size.width / 2f
            val thickness = 1.25.dp.toPx()
            drawLine(HadithBlue, Offset(0f, cy), Offset(size.width, cy), thickness)
            drawCircle(HadithBlueLight, radius = 3.2.dp.toPx(),
                center = Offset(cx, cy), style = Stroke(thickness))
            drawLine(HadithBlueLight, Offset(cx, cy - 5.dp.toPx()),
                Offset(cx + 4.dp.toPx(), cy), thickness)
            drawLine(HadithBlueLight, Offset(cx, cy + 5.dp.toPx()),
                Offset(cx - 4.dp.toPx(), cy), thickness)
        }
    }
    Row(modifier, verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(0.dp)) {
        Box(Modifier.weight(1f).height(1.dp).background(HadithBlue))
        Ornament()
        Box(Modifier.widthIn(max = if (inCard) 230.dp else 300.dp)
            .clip(RoundedCornerShape(50))
            .background(HadithPanelColor)
            .border(1.dp, HadithBlueLight, RoundedCornerShape(50))
            .padding(horizontal = if (inCard) 12.dp else 18.dp, vertical = 5.dp),
            contentAlignment = Alignment.Center) {
            Text(label, color = HadithBlueLight, fontWeight = FontWeight.Bold,
                fontSize = if (inCard) 15.sp else 18.sp,
                lineHeight = if (inCard) 20.sp else 23.sp,
                textAlign = TextAlign.Center,
                maxLines = if (inCard) 4 else 1,
                overflow = TextOverflow.Ellipsis)
        }
        Ornament()
        Box(Modifier.weight(1f).height(1.dp).background(HadithBlue))
    }
}

/** شارة رقم الحديث الدائرية مثل شارة ترتيب الذكر؛ تتسع قليلًا للأرقام الطويلة. */
@Composable
private fun HadithNumberBadge(number: Int, modifier: Modifier = Modifier) {
    Box(modifier.height(26.dp).widthIn(min = 26.dp).clip(RoundedCornerShape(50))
        .background(HadithPanelColor).border(1.dp, HadithBlue, RoundedCornerShape(50))
        .semantics(mergeDescendants = true) { contentDescription = "الحديث $number" }
        .padding(horizontal = 6.dp),
        contentAlignment = Alignment.Center) {
        Text("$number", color = HadithBlueLight, fontWeight = FontWeight.Bold,
            fontSize = 12.sp, maxLines = 1, softWrap = false)
    }
}

@Composable
internal fun HadithLibraryScreen(query: String, modifier: Modifier = Modifier,
    onClearQuery: () -> Unit, onSharePost: (String) -> Unit) {
    // ثيم داكن محلي بنفس قيم الأذكار، حتى لا تتسرب ألوان الواجهة
    // البيضاء/الزرقاء إلى الحوارات والحقول والتحديد داخل الشاشة.
    MaterialTheme(colorScheme = darkColorScheme(primary = HadithBlue, background = HadithBackground,
        surface = HadithPanelColor, onSurface = Color(0xFFF7F8F9), onBackground = Color(0xFFF7F8F9))) {
        HadithLibraryContent(query, modifier, onClearQuery, onSharePost)
    }
}

@Composable
private fun HadithLibraryContent(query: String, modifier: Modifier = Modifier,
    onClearQuery: () -> Unit, onSharePost: (String) -> Unit) {
    val context = LocalContext.current
    val hadithPrimaryColors = ButtonDefaults.buttonColors(containerColor = HadithBlue, contentColor = Color.Black, disabledContainerColor = HadithBlue.copy(alpha = .20f), disabledContentColor = HadithMuted)
    val hadithOutlineColors = ButtonDefaults.outlinedButtonColors(containerColor = HadithPanelColor, contentColor = HadithBlueLight, disabledContainerColor = HadithPanelColor, disabledContentColor = HadithMuted)
    val hadithTextColors = ButtonDefaults.textButtonColors(containerColor = HadithBlue.copy(alpha = .12f), contentColor = HadithBlueLight, disabledContainerColor = Color.Transparent, disabledContentColor = HadithMuted)
    val hadithIconColors = IconButtonDefaults.iconButtonColors(containerColor = HadithBlue.copy(alpha = .12f), contentColor = HadithBlueLight, disabledContainerColor = Color.Transparent, disabledContentColor = HadithMuted)
    val preferences = remember { context.getSharedPreferences("alatta_hadith", Context.MODE_PRIVATE) }
    var books by remember { mutableStateOf(emptyList<HadithBook>()) }
    var sections by remember { mutableStateOf(emptyList<HadithSection>()) }
    var bookId by rememberSaveable { mutableStateOf("") }
    var section by rememberSaveable { mutableIntStateOf(0) }
    var reading by rememberSaveable { mutableStateOf(false) }
    var page by rememberSaveable { mutableIntStateOf(0) }
    var previousQuery by rememberSaveable { mutableStateOf(query) }
    var result by remember { mutableStateOf<HadithPage?>(null) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf("") }
    var diagnostic by remember { mutableStateOf("") }
    var repairRequested by remember { mutableStateOf(false) }
    var notice by remember { mutableStateOf("") }
    var retry by remember { mutableIntStateOf(0) }
    var fontSize by remember { mutableIntStateOf(preferences.getInt("font_size", 22).coerceIn(17, 30)) }
    var showSources by remember { mutableStateOf(false) }
    var showJump by remember { mutableStateOf(false) }
    var jump by remember { mutableStateOf("") }
    var jumpError by remember { mutableStateOf("") }
    var bookmarkBook by remember { mutableStateOf(preferences.getString("bookmark_book", "").orEmpty()) }
    var bookmarkNumber by remember { mutableIntStateOf(preferences.getInt("bookmark_number", 0)) }
    var resumeNumber by rememberSaveable { mutableIntStateOf(0) }
    val listState = rememberLazyListState()
    val book = books.firstOrNull { it.id == bookId }
    val showReadings = query.isNotBlank() || reading

    fun back() {
        when {
            query.isNotBlank() -> { onClearQuery(); page = 0 }
            reading -> { reading = false; section = 0; page = 0 }
            else -> { bookId = ""; section = 0; page = 0 }
        }
    }
    fun readAt(selectedBook: String, number: Int) {
        onClearQuery(); bookId = selectedBook; section = 0; reading = true
        page = (number - 1).coerceAtLeast(0) / HADITH_PAGE_SIZE
        resumeNumber = number
    }
    BackHandler(enabled = bookId.isNotBlank() || query.isNotBlank() || reading) { back() }
    LaunchedEffect(retry) {
        loading = true; error = ""; diagnostic = ""
        try {
            if (repairRequested) {
                HadithLibrary.repair(context)
                repairRequested = false
            }
            books = HadithLibrary.books(context)
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (failure: Exception) {
            Log.e("AlattaHadith", "Library initialization failed on device", failure)
            // لا تُظهر المسارات الخاصة أو بيانات الجلسة في لقطة الشاشة أو الحافظة.
            val origin = generateSequence(failure as Throwable?) { it.cause }.last()
            val kind = when (origin) {
                is android.database.sqlite.SQLiteException -> "SQLite"
                is java.io.IOException -> "STORAGE"
                is SecurityException -> "ACCESS"
                else -> "INIT"
            }
            diagnostic = "Hadith ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE}) • ${(failure as? HadithPreparationException)?.stage ?: kind} • ${origin.javaClass.simpleName}"
            error = (failure as? HadithPreparationException)?.message
                ?: "تعذر فتح مكتبة الأحاديث ($kind). جرّب إعادة تجهيز المكتبة."
        } finally { loading = false }
    }
    LaunchedEffect(query) {
        if (previousQuery != query) { page = 0; previousQuery = query }
    }
    LaunchedEffect(books, bookId, section, query, reading, page, retry) {
        if (books.isEmpty()) return@LaunchedEffect
        loading = true; error = ""; result = null
        try {
            if (showReadings) {
                if (query.isNotBlank()) delay(300)
                result = HadithLibrary.page(context, bookId, section, query, page)
                result?.let { if (it.page != page) page = it.page }
            } else if (book != null) sections = HadithLibrary.sections(context, bookId)
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { error = "تعذر عرض الأحاديث. أعد المحاولة." }
        finally { loading = false }
    }
    LaunchedEffect(result?.entries?.firstOrNull()?.id, query, bookId, section) {
        val entries = result?.entries ?: return@LaunchedEffect
        val anchor = entries.indexOfFirst { it.number == resumeNumber }.coerceAtLeast(0)
        if (entries.isNotEmpty()) listState.scrollToItem(anchor)
        resumeNumber = 0
    }

    Column(modifier.fillMaxSize().background(HadithBackground).padding(horizontal = 12.dp)) {
        Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            if (bookId.isNotBlank() || query.isNotBlank() || reading) IconButton(onClick = { back() }, modifier = Modifier.clip(CircleShape), colors = hadithIconColors) { SiteIcon("arrow-left", tint = HadithBlueLight, size = 22.dp) }
            HadithHeaderPlaque(Modifier.weight(1f), label = book?.title ?: "مكتبة الأحاديث")
            TextButton(onClick = { showSources = true }, modifier = Modifier.clip(RoundedCornerShape(14.dp)), colors = hadithTextColors, shape = RoundedCornerShape(14.dp)) { Text(AttaLocale.tr("المصادر"), color = HadithBlueLight, fontSize = 12.sp) }
        }
        Spacer(Modifier.fillMaxWidth().height(1.dp).background(HadithBlue.copy(alpha = .35f)))
        Spacer(Modifier.height(6.dp))
        if (notice.isNotBlank()) Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(notice, Modifier.weight(1f), color = HadithBlueLight, fontSize = 12.sp)
            TextButton(onClick = { notice = "" }, modifier = Modifier.clip(RoundedCornerShape(14.dp)), colors = hadithTextColors, shape = RoundedCornerShape(14.dp)) { Text(AttaLocale.tr("تم"), color = HadithMuted) }
        }
        if (book != null) {
            Text(book.edition, color = HadithMuted, fontSize = 11.sp)
            if (!showReadings) Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                TextButton(onClick = { reading = true; section = 0; page = 0 }, modifier = Modifier.weight(1f).clip(RoundedCornerShape(14.dp)), colors = hadithTextColors, shape = RoundedCornerShape(14.dp)) { Text(AttaLocale.tr("قراءة كل الأحاديث"), color = HadithBlueLight) }
                TextButton(onClick = { jump = ""; jumpError = ""; showJump = true }, modifier = Modifier.weight(1f).clip(RoundedCornerShape(14.dp)), colors = hadithTextColors, shape = RoundedCornerShape(14.dp)) { Text(AttaLocale.tr("انتقال لرقم حديث"), color = HadithBlueLight) }
            }
        }
        if (loading) LinearProgressIndicator(Modifier.fillMaxWidth().padding(vertical = 6.dp), color = HadithBlue, trackColor = Color.White.copy(alpha = .10f))
        if (error.isNotBlank()) {
            Text(error, color = Color(0xFFFFB4AB), modifier = Modifier.padding(12.dp))
            if (diagnostic.isNotBlank()) Text(diagnostic, color = HadithMuted, fontSize = 11.sp)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                TextButton(onClick = { retry++ }, modifier = Modifier.clip(RoundedCornerShape(14.dp)), colors = hadithTextColors, shape = RoundedCornerShape(14.dp)) { Text(AttaLocale.tr("إعادة المحاولة"), color = HadithBlueLight) }
                TextButton(onClick = {
                    repairRequested = true
                    retry++
                }, modifier = Modifier.clip(RoundedCornerShape(14.dp)), colors = hadithTextColors, shape = RoundedCornerShape(14.dp)) { Text(AttaLocale.tr("إعادة تجهيز المكتبة"), color = HadithBlueLight) }
            }
            if (diagnostic.isNotBlank()) TextButton(onClick = {
                (context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager)
                    .setPrimaryClip(ClipData.newPlainText("تشخيص الأحاديث", diagnostic))
                notice = "تم نسخ تشخيص المشكلة"
            }, modifier = Modifier.clip(RoundedCornerShape(14.dp)), colors = hadithTextColors, shape = RoundedCornerShape(14.dp)) { Text(AttaLocale.tr("نسخ التشخيص"), color = HadithBlueLight, fontSize = 12.sp) }
        }
        when {
            books.isEmpty() -> Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
                if (error.isBlank()) Text(AttaLocale.tr("جارٍ تجهيز الكتب على الهاتف…"), color = HadithMuted)
            }
            showReadings -> {
                result?.let { data ->
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text("${data.total} حديثًا • ${if (query.isNotBlank()) "نتائج البحث" else if (section > 0) "مجموعة القراءة $section" else "كل الكتاب"}", Modifier.weight(1f), color = HadithMuted, fontSize = 12.sp)
                        Box(Modifier.size(44.dp).clickable {
                            fontSize = (fontSize - 1).coerceAtLeast(17)
                            preferences.edit().putInt("font_size", fontSize).apply()
                        }.semantics { contentDescription = "تصغير خط الحديث" },
                            contentAlignment = Alignment.Center) {
                            Box(Modifier.size(34.dp).clip(CircleShape).background(HadithPanelColor)
                                .border(1.dp, HadithBlue, CircleShape),
                                contentAlignment = Alignment.Center) {
                                Text(AttaLocale.tr("أ−"), color = HadithBlueLight,
                                    fontWeight = FontWeight.Bold, fontSize = 13.sp, maxLines = 1)
                            }
                        }
                        Box(Modifier.size(44.dp).clickable {
                            fontSize = (fontSize + 1).coerceAtMost(30)
                            preferences.edit().putInt("font_size", fontSize).apply()
                        }.semantics { contentDescription = "تكبير خط الحديث" },
                            contentAlignment = Alignment.Center) {
                            Box(Modifier.size(34.dp).clip(CircleShape).background(HadithPanelColor)
                                .border(1.dp, HadithBlue, CircleShape),
                                contentAlignment = Alignment.Center) {
                                Text(AttaLocale.tr("أ+"), color = HadithBlueLight,
                                    fontWeight = FontWeight.Bold, fontSize = 13.sp, maxLines = 1)
                            }
                        }
                    }
                }
                LazyColumn(Modifier.weight(1f), state = listState, contentPadding = PaddingValues(vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    val data = result
                    if (!loading && data?.entries?.isEmpty() == true) item { Text(AttaLocale.tr("لا توجد نتائج. جرّب كلمة أخرى أو رقم الحديث من هذه النسخة."), color = HadithMuted) }
                    items(data?.entries.orEmpty(), key = { it.id }) { entry ->
                        val sourceBook = books.first { it.id == entry.bookId }
                        HadithPanel {
                            val badgePadding = maxOf(32, 20 + entry.number.toString().length * 7).dp
                            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                                HadithHeaderPlaque(
                                    modifier = Modifier.fillMaxWidth().padding(horizontal = badgePadding),
                                    label = sourceBook.title,
                                    inCard = true
                                )
                                HadithNumberBadge(entry.number, Modifier.align(Alignment.CenterStart))
                            }
                            SelectionContainer { Text(entry.body, color = Color.White, fontSize = fontSize.sp,
                                lineHeight = (fontSize * 1.8f).sp, textAlign = TextAlign.Start, modifier = Modifier.fillMaxWidth()) }
                            Text(sourceBook.edition, color = HadithMuted, fontSize = 11.sp)
                            val sharedText = "${entry.body}\n\n${sourceBook.title} • الحديث ${entry.number}\n${sourceBook.edition}"
                            OutlinedButton(onClick = { onSharePost(sharedText) }, modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)), border = BorderStroke(1.dp, HadithBlue), colors = hadithOutlineColors, shape = RoundedCornerShape(14.dp)) {
                                Text(AttaLocale.tr("مشاركة كمنشور في AL-ATTA"), color = HadithBlueLight, fontSize = 14.sp)
                            }
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                TextButton(onClick = {
                                    (context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText("حديث", sharedText))
                                    notice = "تم نسخ الحديث ومرجعه"
                                }, modifier = Modifier.clip(RoundedCornerShape(14.dp)), colors = hadithTextColors, shape = RoundedCornerShape(14.dp)) { Text(AttaLocale.tr("نسخ"), color = HadithBlueLight) }
                                TextButton(onClick = {
                                    context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, sharedText), "مشاركة الحديث"))
                                }, modifier = Modifier.clip(RoundedCornerShape(14.dp)), colors = hadithTextColors, shape = RoundedCornerShape(14.dp)) { Text(AttaLocale.tr("مشاركة"), color = HadithBlueLight) }
                                TextButton(onClick = {
                                    bookmarkBook = entry.bookId; bookmarkNumber = entry.number
                                    preferences.edit().putString("bookmark_book", entry.bookId).putInt("bookmark_number", entry.number).apply()
                                    notice = "تم حفظ موضع القراءة"
                                }, modifier = Modifier.clip(RoundedCornerShape(14.dp)), colors = hadithTextColors, shape = RoundedCornerShape(14.dp)) { Text(AttaLocale.tr("حفظ الموضع"), color = HadithBlueLight, fontSize = 12.sp) }
                            }
                        }
                    }
                }
                result?.takeIf { it.pages > 0 }?.let { data ->
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        TextButton(enabled = !loading && data.page > 0, onClick = { page = 0 }, contentPadding = PaddingValues(4.dp), modifier = Modifier.clip(RoundedCornerShape(14.dp)), colors = hadithTextColors, shape = RoundedCornerShape(14.dp)) { Text(AttaLocale.tr("الأولى"), fontSize = 12.sp) }
                        TextButton(enabled = !loading && data.page > 0, onClick = { page = data.page - 1 }, contentPadding = PaddingValues(4.dp), modifier = Modifier.clip(RoundedCornerShape(14.dp)), colors = hadithTextColors, shape = RoundedCornerShape(14.dp)) { Text(AttaLocale.tr("السابق"), fontSize = 12.sp) }
                        Text("${data.page + 1}/${data.pages}", color = HadithBlueLight, fontSize = 12.sp)
                        TextButton(enabled = !loading && data.page < data.pages - 1, onClick = { page = data.page + 1 }, contentPadding = PaddingValues(4.dp), modifier = Modifier.clip(RoundedCornerShape(14.dp)), colors = hadithTextColors, shape = RoundedCornerShape(14.dp)) { Text(AttaLocale.tr("التالي"), fontSize = 12.sp) }
                        TextButton(enabled = !loading && data.page < data.pages - 1, onClick = { page = data.pages - 1 }, contentPadding = PaddingValues(4.dp), modifier = Modifier.clip(RoundedCornerShape(14.dp)), colors = hadithTextColors, shape = RoundedCornerShape(14.dp)) { Text(AttaLocale.tr("الأخيرة"), fontSize = 12.sp) }
                    }
                }
            }
            book != null -> key(bookId) {
                LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    item { Text(AttaLocale.tr("فهرس القراءة • مجموعات حتى 100 حديث، وليست أسماء أبواب الكتاب الأصلية"), color = HadithMuted, fontSize = 12.sp) }
                    items(sections, key = { it.id }) { part ->
                        OutlinedButton(onClick = { section = part.id; reading = true; page = 0 }, modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)), colors = hadithOutlineColors, shape = RoundedCornerShape(14.dp), border = BorderStroke(1.dp, HadithBlue)) {
                            Text(part.title, color = HadithBlueLight, modifier = Modifier.weight(1f), textAlign = TextAlign.Start)
                            Text("${part.count}", color = HadithMuted, fontSize = 12.sp)
                        }
                    }
                }
            }
            else -> LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                item { Text(AttaLocale.tr("النصوص العربية محفوظة دون إنترنت. ابحث بالكلمات أو برقم الحديث من الشريط العلوي."), color = HadithMuted, fontSize = 13.sp) }
                val savedBook = books.firstOrNull { it.id == bookmarkBook }
                if (savedBook != null && bookmarkNumber in 1..savedBook.count) item {
                    Button(onClick = { readAt(savedBook.id, bookmarkNumber) }, modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)), colors = hadithPrimaryColors, shape = RoundedCornerShape(14.dp)) {
                        Text(AttaLocale.tr("متابعة ${savedBook.title} • الحديث $bookmarkNumber"))
                    }
                }
                items(books, key = { it.id }) { collection ->
                    HadithPanel {
                        HadithHeaderPlaque(Modifier.fillMaxWidth(), label = collection.title, inCard = true)
                        Text(collection.author, color = Color.White, fontSize = 13.sp)
                        Text(AttaLocale.tr("${collection.count} حديثًا في النسخة المضمنة"), color = HadithMuted, fontSize = 12.sp)
                        Button(onClick = { bookId = collection.id; section = 0; reading = false; page = 0 }, modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)), colors = hadithPrimaryColors, shape = RoundedCornerShape(14.dp)) { Text(AttaLocale.tr("فتح الكتاب")) }
                    }
                }
            }
        }
    }
    if (showJump && book != null) AlertDialog(onDismissRequest = { showJump = false }, containerColor = HadithBackground, titleContentColor = HadithBlueLight, textContentColor = HadithMuted, shape = RoundedCornerShape(22.dp), title = { Text(AttaLocale.tr("الانتقال إلى حديث")) }, text = {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(AttaLocale.tr("أدخل رقمًا من 1 إلى ${book.count} حسب ترقيم النسخة المضمنة."), fontSize = 13.sp)
            OutlinedTextField(jump, onValueChange = { jump = it.take(8); jumpError = "" }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), singleLine = true, label = { Text(AttaLocale.tr("رقم الحديث")) }, colors = OutlinedTextFieldDefaults.colors(focusedTextColor = Color.White, unfocusedTextColor = Color.White, focusedContainerColor = HadithPanelColor, unfocusedContainerColor = HadithPanelColor, cursorColor = HadithBlue, focusedBorderColor = HadithBlue, unfocusedBorderColor = HadithBlue.copy(alpha = .55f), focusedLabelColor = HadithBlueLight, unfocusedLabelColor = HadithMuted))
            if (jumpError.isNotBlank()) Text(jumpError, color = Color(0xFFFFB4AB))
        }
    }, confirmButton = { TextButton(onClick = {
        val number = normalizeHadithSearch(jump).toIntOrNull()
        if (number != null && number in 1..book.count) { readAt(book.id, number); showJump = false }
        else jumpError = "اكتب رقم حديث صحيحًا من هذه النسخة"
    }, modifier = Modifier.clip(RoundedCornerShape(14.dp)), colors = hadithTextColors, shape = RoundedCornerShape(14.dp)) { Text(AttaLocale.tr("انتقال")) } }, dismissButton = { TextButton(onClick = { showJump = false }, modifier = Modifier.clip(RoundedCornerShape(14.dp)), colors = hadithTextColors, shape = RoundedCornerShape(14.dp)) { Text(AttaLocale.tr("رجوع")) } })
    if (showSources) AlertDialog(onDismissRequest = { showSources = false }, containerColor = HadithBackground, titleContentColor = HadithBlueLight, textContentColor = HadithMuted, shape = RoundedCornerShape(22.dp), title = { Text(AttaLocale.tr("مصادر مكتبة الأحاديث")) }, text = {
        Column(Modifier.heightIn(max = 440.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(AttaLocale.tr("النصوص كاملة كما في النسخ المصدرية المبيّنة. تختلف طريقة جمع الروايات وترقيمها بين الطبعات. فهرس القراءة يقسّم النص إلى مجموعات للتصفح."), color = HadithMuted, fontSize = 13.sp)
            books.forEach { collection ->
                Text(collection.title, color = HadithBlueLight, fontWeight = FontWeight.Bold)
                Text(collection.source, color = Color.White, fontSize = 12.sp)
                Text(collection.edition, color = HadithMuted, fontSize = 12.sp)
                TextButton(onClick = { runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(collection.sourceUrl))) } }, modifier = Modifier.clip(RoundedCornerShape(14.dp)), colors = hadithTextColors, shape = RoundedCornerShape(14.dp)) { Text(AttaLocale.tr("عرض المصدر")) }
            }
        }
    }, confirmButton = { TextButton(onClick = { showSources = false }, modifier = Modifier.clip(RoundedCornerShape(14.dp)), colors = hadithTextColors, shape = RoundedCornerShape(14.dp)) { Text(AttaLocale.tr("تم")) } })
}
