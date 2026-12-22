package com.alatta.nativeapp

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.time.LocalDate
import java.time.ZoneId

@Composable
internal fun FootballPanel(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Surface(modifier, color = PremiumPanel, shape = RoundedCornerShape(16.dp), border = BorderStroke(.7.dp, PremiumBorder)) {
        Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(7.dp), content = content)
    }
}

@Composable
internal fun FootballScreen(query: String, modifier: Modifier = Modifier,
    isAdmin: Boolean = false, token: String = "", owner: String = "", onManage: () -> Unit = {}, callInProgress: Boolean = false,
    onBeforePlayback: () -> Unit, onYoutube: (String) -> Unit) {
    val context = LocalContext.current
    if (isAdmin && owner.isNotBlank() && token.isNotBlank()) {
        var alert by remember(owner, token) { mutableStateOf<Pair<Long,String>?>(null) }
        LaunchedEffect(owner, token) {
            while (true) {
                alert = YtvPhoneCatalog.pendingNotice(context, owner)
                kotlinx.coroutines.delay(5000L)
            }
        }
        alert?.let { (stamp, details) ->
            val acknowledge = {
                YtvPhoneCatalog.markRead(context, owner, stamp)
                alert = null
            }
            AlertDialog(onDismissRequest = acknowledge,
                title = { Text("تم تحديث قنوات العطا ميديا") },
                text = { LazyColumn(Modifier.heightIn(max = 360.dp)) {
                    item { androidx.compose.foundation.text.selection.SelectionContainer {
                        Text(details)
                    } }
                } },
                confirmButton = { TextButton(onClick = acknowledge) { Text("تم الاطلاع") } })
        }
    }
    val playbackScope = rememberCoroutineScope()
    var openingChannel by remember { mutableStateOf(false) }
    val preferences = remember { context.getSharedPreferences("alatta_football", Context.MODE_PRIVATE) }
    var favorites by remember { mutableStateOf(preferences.getStringSet("favorites", emptySet()).orEmpty().toSet()) }
    var recent by remember { mutableStateOf(preferences.getString("recent", "").orEmpty().split(',').filter(String::isNotBlank)) }
    var catalog by remember { mutableStateOf(FootballCatalog()) }
    var reload by remember { mutableIntStateOf(0) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf("") }
    var selected by remember { mutableStateOf<FootballChannel?>(null) }
    var nativeSession by remember { mutableStateOf<NativePlaybackSession?>(null) }
    var lastChannelReport by remember { mutableStateOf<String?>(null) }
    var playerFailure by remember { mutableStateOf<YtvPlayer.Failure?>(null) }
    var watchEntryRequest by remember { mutableIntStateOf(0) }
    var broadcastExpanded by rememberSaveable { mutableStateOf(false) }
    val generation = CatalogAutoUpdater.generation
    LaunchedEffect(reload, generation) {
        // التحديث المتكرر لا يمسح القنوات المعروضة أو يوقف المشغّل عند كل فحص.
        if (catalog.channels.isEmpty()) loading = true
        try {
            val next = FootballRepository.load()
            if (next != catalog) catalog = next
            if (selected != null && next.channels.none { it.id == selected?.id && it.enabled }) selected = null
            error = ""
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) {
            if (catalog.channels.isEmpty()) error = "تعذر تحديث القائمة. يمكنك إعادة المحاولة."
        } finally { loading = false }
    }
    LaunchedEffect(Unit) {
        val lifecycle = context.mediaActivity()?.lifecycle
        // Refresh published list for other users, never pull source IDs in the background.
        while (true) { delay(CatalogAutoUpdater.FOREGROUND_REFRESH_MS); if (lifecycle?.currentState?.isAtLeast(Lifecycle.State.STARTED) == true) reload++ }
    }
    // القنوات المعتادة تفتح بالمشغّل السابق؛ تجربة Media3 داخل تبويب البث المباشر فقط.
    fun play(channel: FootballChannel, nativePlayback: Boolean = false) {
        if (openingChannel) return
        openingChannel = true
        playbackScope.launch {
        try {
            when (channel.format) {
                "youtube" -> onYoutube(requireNotNull(footballYoutubeId(channel.streamUrl)))
                "external" -> {
                    WatchRoomPip.enterAndWait(context)?.let { playerFailure = it.playerFailure(); return@launch }
                    val request = Intent(Intent.ACTION_VIEW, Uri.parse(channel.streamUrl))
                    context.startActivity(if (WatchRoomController.active) WatchRoomPip.playerIntent(request) else request)
                }
                "ytv" -> {
                    if (callInProgress) { error = "أنهِ المكالمة أولًا لتشغيل القناة."; return@launch }
                    // Prefer a validated per-user ID fetched by this phone. The
                    // published, previously working ID is the safe offline fallback.
                    if (owner.isNotBlank() && token.isNotBlank() &&
                        YtvPhoneCatalog.needsSelectionRefresh(context, owner, channel)) {
                        try {
                            kotlinx.coroutines.withTimeoutOrNull(12_000L) {
                                YtvPhoneCatalog.refresh(context.applicationContext, token, owner,
                                    onSelection = true)
                            }
                        } catch (cancelled: CancellationException) { throw cancelled }
                        catch (_: Exception) { /* Retain last known-good channel ID. */ }
                    }
                    val local = YtvPhoneCatalog.cachedId(context, owner, channel)
                    val id = YtvPlayer.channelId(local ?: channel.streamUrl)
                    if (id == null) {
                        error = "رقم القناة غير صالح؛ سيتم إعادة فحص القائمة تلقائيًا."
                        return@launch
                    }
                    error = ""
                    val failure = YtvPlayer.openWithWatchRoom(context, id, onBeforePlayback)
                    lastChannelReport = JSONObject()
                        .put("mode", if (local != null) "AUTO_PHONE_CATALOG" else "PUBLISHED_FALLBACK")
                        .put("channel", channel.name)
                        .put("catalogRevision", catalog.revision)
                        .put("channelId", id)
                        .put("handoff", if (failure == null) "ACTIVITY_LAUNCHED_NOT_PLAYBACK_CONFIRMED" else failure.name)
                        .toString(2)
                    if (failure != null) { playerFailure = failure; return@launch }
                }
                "hls", "dash" -> {
                    if (nativePlayback) {
                        if (callInProgress) { error = "أنهِ المكالمة أولًا لتشغيل القناة."; return@launch }
                        val sources = NativeChannelPlayback.fromPublishedChannel(channel)
                        onBeforePlayback(); nativeSession = NativePlaybackSession(channel, sources)
                    } else { onBeforePlayback(); selected = channel }
                }
                else -> { onBeforePlayback(); selected = channel }
            }
            recent = footballRecent(recent, channel.id)
            preferences.edit().putString("recent", recent.joinToString(",")).apply()
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (failure: AttaApiException) { error = failure.message ?: "تعذر جلب بيانات التشغيل." }
        catch (_: Exception) { error = "تعذر تشغيل القناة. حدّث القائمة وحاول مجددًا." }
        finally { openingChannel = false }
        }
    }
    fun playManualId(value: String) {
        if (!isAdmin || openingChannel) return
        val id = YtvPlayer.channelId(value)
        if (id == null) { error = "رقم القناة اليدوي غير صحيح."; return }
        if (callInProgress) { error = "أنهِ المكالمة أولًا لتجربة القناة."; return }
        openingChannel = true
        playbackScope.launch {
            try {
                error = ""
                // Manual test bypasses catalog storage and server refresh completely.
                val failure = YtvPlayer.openWithWatchRoom(context, id, onBeforePlayback)
                lastChannelReport = JSONObject()
                    .put("mode", "MANUAL_CHANNEL_TEST")
                    .put("channelId", id)
                    .put("handoff", if (failure == null) "ACTIVITY_LAUNCHED_NOT_PLAYBACK_CONFIRMED" else failure.name)
                    .toString(2)
                if (failure != null) playerFailure = failure
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { error = "تعذر فتح المشغّل بالرقم اليدوي." }
            finally { openingChannel = false }
        }
    }
    fun refreshVisibleChannels() {
        if (!isAdmin || token.isBlank() || owner.isBlank()) { reload++; return }
        if (openingChannel) return
        openingChannel = true
        playbackScope.launch {
            try {
                error = ""
                // Original v203/v206 path: fetch categories and channel rows on the owner's phone;
                // persist them through the existing protected admin saveChannels endpoint.
                val result = CatalogAutoUpdater.refresh(context.applicationContext, token, owner, force = true)
                val updated = result?.catalog
                if (updated != null) catalog = updated
                else catalog = FootballRepository.load()
                error = result?.message ?: "تعذر طلب التحديث من الهاتف؛ القائمة المحفوظة كما هي."
                if (result != null && result.checked > 0 && result.changed >= 0 &&
                    !result.message.startsWith("تعذر")) {
                    android.widget.Toast.makeText(context, result.message, android.widget.Toast.LENGTH_LONG).show()
                    error = ""
                }
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (failure: Exception) {
                error = "تعذر تحديث القنوات من الهاتف: ${failure.message ?: "فشل الاتصال بالمصدر"}"
            } finally { openingChannel = false }
        }
    }
    FootballContent(catalog, query, favorites, recent, loading || openingChannel, error, isAdmin, callInProgress, modifier,
        onReload = { refreshVisibleChannels() }, onManage = onManage, onPlay = { play(it) }, onPlayDirect = { play(it, nativePlayback = true) },
        onPlayManualId = { playManualId(it) },
        reportAvailable = lastChannelReport != null, onCopyReport = {
            val report = lastChannelReport ?: return@FootballContent
            val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
            clipboard.setPrimaryClip(android.content.ClipData.newPlainText("تقرير ربط القناة", report))
            android.widget.Toast.makeText(context, "تم نسخ تقرير ربط القناة", android.widget.Toast.LENGTH_SHORT).show()
        },
        onFavorite = { id ->
            favorites = if (id in favorites) favorites - id else favorites + id
            preferences.edit().putStringSet("favorites", favorites.toSet()).apply()
        }, onWatch = { watchEntryRequest++ },
        watchEnabled = token.isNotBlank() && !callInProgress && !WatchRoomController.closing,
        onBroadcast = { broadcastExpanded = !broadcastExpanded }, broadcastExpanded = broadcastExpanded,
        livePanel = {
            WatchRoomPanel(token, catalog.channels, callInProgress, entryRequest = watchEntryRequest,
                onPlay = { play(it) }, onBeforeJoin = onBeforePlayback)
            SportsLivePanel(token = token, isAdmin = isAdmin, expanded = broadcastExpanded,
                onExpandedChange = { broadcastExpanded = it })
        })
    playerFailure?.let { YtvPlayerErrorDialog(it, onDismiss = { playerFailure = null }) }
    nativeSession?.let { session -> key(session.id) {
        NativeChannelPlaybackDialog(session, onDismiss = { if (nativeSession?.id == session.id) nativeSession = null },
            onFinalReport = { lastChannelReport = it })
    } }
    selected?.let { channel ->
        val posts = remember(channel) { listOf(JSONObject().put("id", channel.id).put("video", channel.streamUrl)) }
        AttaPostMediaViewer(posts, channel.id, "video", onDismiss = { selected = null },
            live = LivePlayback(channel.name, channel.provider, footballMime(channel.format)))
    }
}

/** تُستخدم واجهة الرياضة الفعلية في اختبار الجهاز من دون بدائل للشبكة أو المشغّل. */
@Composable
internal fun FootballContent(catalog: FootballCatalog, query: String, favorites: Set<String>, recent: List<String>,
    loading: Boolean, error: String, isAdmin: Boolean, callInProgress: Boolean, modifier: Modifier = Modifier,
    onReload: () -> Unit, onManage: () -> Unit, onPlay: (FootballChannel) -> Unit, onFavorite: (String) -> Unit,
    livePanel: @Composable () -> Unit = {}, onWatch: () -> Unit = {}, watchEnabled: Boolean = true,
    onBroadcast: () -> Unit = {}, broadcastExpanded: Boolean = false,
    onPlayDirect: ((FootballChannel) -> Unit)? = null,
    onPlayManualId: (String) -> Unit = {},
    reportAvailable: Boolean = false, onCopyReport: () -> Unit = {}) {
    var tab by rememberSaveable { mutableStateOf("القنوات") }
    val satelliteTab = tab == "فضائية"
    var manualExpanded by rememberSaveable { mutableStateOf(false) }
    var manualChannelId by rememberSaveable { mutableStateOf("") }
    var showSchedule by rememberSaveable { mutableStateOf(false) }
    var category by rememberSaveable { mutableStateOf("") }
    var day by rememberSaveable { mutableIntStateOf(0) }
    val terms = remember(query) { normalizeHadithSearch(query).split(' ').filter(String::isNotBlank) }
    val directTab = tab == "البث المباشر"
    val playVisible = if (directTab) onPlayDirect ?: onPlay else onPlay
    val visible = catalog.channels.filter { it.enabled && (!directTab || it.format in setOf("hls", "dash") || it.format == "ytv") }
    val categories = visible.map { footballChannelCategory(it) }.distinct().sorted()
    LaunchedEffect(categories) { if (category.isNotBlank() && category !in categories) category = "" }
    val channels = visible.filter { c -> terms.all { normalizeHadithSearch(c.name + " " + footballChannelCategory(c)).contains(it) } }
        .filter { c -> when (tab) { "المفضلة" -> c.id in favorites; "آخر مشاهدة" -> c.id in recent; else -> category.isBlank() || footballChannelCategory(c) == category } }
        .sortedWith(if (tab == "آخر مشاهدة") compareBy { recent.indexOf(it.id) } else footballChannelOrder())
    Column(modifier.fillMaxSize().background(PremiumBackground).padding(horizontal = 10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            listOf("القنوات", "فضائية", "البث المباشر", "المفضلة", "آخر مشاهدة").forEach { name ->
                FilterChip(selected = tab == name, onClick = { tab = name }, label = { Text(name, fontSize = 12.sp) },
                    colors = FilterChipDefaults.filterChipColors(selectedContainerColor = PremiumGold,
                        selectedLabelColor = Color.White, containerColor = Color(0xFFE4E6EB), labelColor = Color(0xFF050505)))
            }
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
            OutlinedButton(onClick = onWatch, enabled = watchEnabled,
                modifier = Modifier.weight(1f).height(40.dp).semantics { contentDescription = "شاهد مع أصحابك" },
                contentPadding = PaddingValues(horizontal = 7.dp, vertical = 4.dp), shape = RoundedCornerShape(12.dp)) {
                SiteIcon("users", size = 16.dp, tint = PremiumGold)
                Spacer(Modifier.width(4.dp))
                Text(AttaLocale.tr("شاهد مع أصحابك"), color = PremiumGold, fontSize = 11.sp, lineHeight = 14.sp,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            IconButton(onClick = onBroadcast, modifier = Modifier.size(40.dp)
                .background(PremiumPanel, RoundedCornerShape(12.dp)).semantics {
                    contentDescription = if (broadcastExpanded) "تصغير لوحة البث" else "فتح لوحة البث"
                }) { SiteIcon("video", tint = PremiumGold, size = 18.dp) }
            IconButton(enabled = !loading, onClick = onReload, modifier = Modifier.size(40.dp)
                .background(PremiumPanel, RoundedCornerShape(12.dp)).semantics { contentDescription = "تحديث القنوات والمباريات" }) {
                SiteIcon("repeat", tint = PremiumGold, size = 18.dp)
            }
            if (isAdmin) IconButton(onClick = onManage, modifier = Modifier.size(40.dp)
                .background(PremiumPanel, RoundedCornerShape(12.dp)).semantics { contentDescription = "إدارة القنوات والمباريات" }) {
                SiteIcon("menu", tint = PremiumGold, size = 18.dp)
            }
        }
        if (isAdmin) {
            TextButton(onClick = { manualExpanded = !manualExpanded }, enabled = !loading) {
                Text(AttaLocale.tr(if (manualExpanded) "إخفاء تجربة الرقم اليدوي" else "تجربة رقم قناة يدويًا"), color = PremiumGold, fontSize = 12.sp)
            }
            if (manualExpanded) FootballPanel {
                Text(AttaLocale.tr("تجربة مؤقتة: الرقم يذهب للمشغّل مباشرة دون حفظ أو تغيير أرقام Cloudflare."),
                    color = PremiumMuted, fontSize = 12.sp)
                OutlinedTextField(
                    value = manualChannelId,
                    onValueChange = { next ->
                        manualChannelId = next.mapNotNull { char ->
                            Character.digit(char, 10).takeIf { it in 0..9 }?.digitToChar()
                        }.take(19).joinToString("")
                    },
                    label = { Text(AttaLocale.tr("رقم القناة")) },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    modifier = Modifier.fillMaxWidth(),
                    enabled = !loading
                )
                val validManualId = YtvPlayer.channelId(manualChannelId)
                if (manualChannelId.isNotBlank() && validManualId == null) {
                    Text(AttaLocale.tr("أدخل رقمًا صحيحًا في نطاق أرقام القنوات."), color = Color(0xFFB3261E), fontSize = 12.sp)
                }
                Button(onClick = { validManualId?.let(onPlayManualId) },
                    enabled = validManualId != null && !loading && !callInProgress,
                    modifier = Modifier.fillMaxWidth()) {
                    Text(AttaLocale.tr("تشغيل الرقم في AL-ATTA TV"))
                }
            }
        }
        if (reportAvailable) TextButton(onClick = onCopyReport) {
            Text(AttaLocale.tr("نسخ تقرير ربط القناة"), color = PremiumGold, fontSize = 12.sp)
        }
        if (!satelliteTab) livePanel()
        if (satelliteTab) {
            SatelliteCandidatePanel(query = query, modifier = Modifier.weight(1f))
        }
        if (!satelliteTab && loading) LinearProgressIndicator(Modifier.fillMaxWidth(), color = PremiumGold)
        if (error.isNotBlank()) Text(error, color = Color(0xFFB3261E), fontSize = 12.sp)
        if (satelliteTab) return@Column
        if (directTab) Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            FilterChip(selected = !showSchedule, onClick = { showSchedule = false }, label = { Text(AttaLocale.tr("بث القنوات"), fontSize = 12.sp) })
            FilterChip(selected = showSchedule, onClick = { showSchedule = true }, label = { Text(AttaLocale.tr("جدول اليوم"), fontSize = 12.sp) })
        }
        if (directTab && showSchedule) {
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                listOf("اليوم", "غدًا", "كل المواعيد").forEachIndexed { index, label ->
                    FilterChip(selected = day == index, onClick = { day = index }, label = { Text(label, fontSize = 12.sp) })
                }
            }
            Text(AttaLocale.tr("المواعيد بتوقيت جهازك • ${ZoneId.systemDefault().id}"), color = PremiumMuted, fontSize = 11.sp)
            val date = if (day == 2) null else LocalDate.now().plusDays(day.toLong())
            val matches = footballMatchesOn(catalog.matches, date, query)
            LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (!loading && matches.isEmpty()) item { FootballPanel { Text(AttaLocale.tr("لا توجد مباريات لهذا الموعد"), color = PremiumMuted) } }
                items(matches, key = { it.id }) { match ->
                    val channel = visible.firstOrNull { it.id == match.channelId }
                    FootballPanel {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text(match.league, Modifier.weight(1f), color = PremiumMuted, fontSize = 12.sp)
                            Text(footballStatus(match.status), color = PremiumGold, fontSize = 12.sp)
                        }
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            Text(match.home, Modifier.weight(1f), color = Color(0xFF050505), fontSize = 15.sp)
                            Text(if (match.homeScore != null && match.awayScore != null) "${match.homeScore} : ${match.awayScore}" else footballTime(match.startsAt),
                                color = PremiumGold, modifier = Modifier.padding(horizontal = 8.dp), fontSize = 17.sp)
                            Text(match.away, Modifier.weight(1f), color = Color(0xFF050505), fontSize = 15.sp)
                        }
                        if (day == 2) Text(footballDate(match.startsAt).toString(), color = PremiumMuted, fontSize = 12.sp)
                        if (channel != null) OutlinedButton(onClick = { playVisible(channel) }, enabled = channel.format != "ytv" || !callInProgress,
                            modifier = Modifier.fillMaxWidth()) { Text(AttaLocale.tr("مشاهدة • ${channel.name}"), color = PremiumGold) }
                    }
                }
            }
        } else {
            if ((tab == "القنوات" || directTab) && categories.size > 1) Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                (listOf("") + categories).forEach { value -> FilterChip(selected = category == value, onClick = { category = value },
                    label = { Text(value.ifBlank { "كل القنوات" }, fontSize = 11.sp) }) }
            }
            LazyVerticalGrid(columns = GridCells.Adaptive(145.dp), modifier = Modifier.weight(1f),
                contentPadding = PaddingValues(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (!loading && channels.isEmpty()) item(key = "empty", span = { GridItemSpan(maxLineSpan) }) { FootballPanel {
                    Text(when (tab) { "المفضلة" -> "لم تحفظ قنوات في المفضلة بعد"; "آخر مشاهدة" -> "ستظهر القنوات التي تشغّلها هنا"; else -> "لا توجد قنوات مطابقة" }, color = PremiumMuted)
                } }
                items(channels, key = { it.id }) { channel ->
                    FootballChannelCard(channel, channel.id in favorites, channel.format != "ytv" || !callInProgress,
                        onPlay = { playVisible(channel) }, onFavorite = { onFavorite(channel.id) })
                }
            }
        }
    }
}

@Composable
internal fun FootballChannelCard(channel: FootballChannel, favorite: Boolean, enabled: Boolean,
    onPlay: () -> Unit, onFavorite: () -> Unit) {
    val bein = footballIsBein(channel.name)
    Surface(Modifier.fillMaxWidth().clickable(enabled = enabled, onClick = onPlay).semantics {
        contentDescription = "تشغيل ${channel.name}"
    }, color = PremiumPanel, shape = RoundedCornerShape(18.dp), border = BorderStroke(.7.dp, PremiumBorder)) {
        Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.fillMaxWidth().height(112.dp).background(
                Brush.linearGradient(if (bein) listOf(Color(0xFF6D3495), Color(0xFF351154)) else listOf(Color(0xFFE7F3FF), Color(0xFFF0F2F5))), RoundedCornerShape(12.dp)),
                contentAlignment = Alignment.Center) {
                if (bein) Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("beIN", color = Color.White, fontSize = 34.sp, fontWeight = FontWeight.Medium, maxLines = 1)
                    Text(channel.name.replace(Regex("(?i)^beIN\\s*"), "").replace(Regex("(?i)SPORTS(?=\\d)"), "SPORTS "),
                        color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                } else SiteIcon("play", size = 34.dp, tint = PremiumGold)
                IconButton(onClick = onFavorite, modifier = Modifier.align(Alignment.TopEnd).size(32.dp).semantics {
                    contentDescription = if (favorite) "إزالة ${channel.name} من المفضلة" else "إضافة ${channel.name} للمفضلة"
                }) { SiteIcon("heart", size = 18.dp, tint = if (favorite) PremiumGold else if (bein) Color.White else Color(0xFF65676B)) }
            }
            if (!bein) Text(channel.name, color = PremiumGold, fontSize = 14.sp, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    SiteIcon("play", size = 16.dp, tint = PremiumGold)
                    Text(AttaLocale.tr("تشغيل"), color = PremiumGold, fontSize = 12.sp)
                }
                footballQuality(channel.category).takeIf { it.isNotBlank() }?.let { Text(it, color = PremiumMuted, fontSize = 11.sp) }
            }
        }
    }
}

/** Official broadcast pages in the existing AL-ATTA Media sports tab. */
@Composable
internal fun SatelliteCandidatePanel(query: String, modifier: Modifier = Modifier) {
    var region by rememberSaveable { mutableStateOf("الكل") }
    var viewer by remember { mutableStateOf<SatelliteCandidate?>(null) }
    val terms = remember(query) { normalizeHadithSearch(query).split(' ').filter(String::isNotBlank) }
    val entries = SatelliteCandidates.all.filter { candidate ->
        (region == "الكل" || candidate.region == region) &&
            terms.all { normalizeHadithSearch(candidate.name + " " + candidate.category).contains(it) }
    }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("القنوات الفضائية العربية والأوروبية", color = PremiumGold, fontSize = 16.sp, fontWeight = FontWeight.Bold)
        Text("المشاهدة من مشغّل الناشر الرسمي داخل العطا ميديا؛ توافر البث خاضع للبلد والسماح بالتضمين.",
            color = PremiumMuted, fontSize = 12.sp)
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            listOf("الكل", "العربية", "الأوروبية").forEach { item ->
                FilterChip(selected = region == item, onClick = { region = item },
                    label = { Text(item, fontSize = 12.sp) })
            }
        }
        LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp), contentPadding = PaddingValues(bottom = 12.dp)) {
            items(entries, key = { it.id }) { candidate ->
                FootballPanel {
                    Text(candidate.name, color = PremiumGold, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                    Text("${candidate.region} • ${candidate.category}", color = PremiumMuted, fontSize = 12.sp)
                    Text(if (candidate.youtubeVideoId != null) "مشغّل YouTube الرسمي • يتطلب توافر البث"
                        else "صفحة البث الرسمية داخل التطبيق • قد يحتاج اختيار القناة",
                        color = PremiumMuted, fontSize = 11.sp)
                    OutlinedButton(onClick = { viewer = candidate }, modifier = Modifier.fillMaxWidth()) {
                        Text("مشاهدة داخل العطا ميديا", color = PremiumGold, fontSize = 12.sp)
                    }
                }
            }
            if (entries.isEmpty()) item { FootballPanel { Text("لا توجد قنوات مطابقة", color = PremiumMuted) } }
        }
    }
    viewer?.let { channel -> key(channel.id) {
        SatelliteChannelViewer(channel, onDismiss = { viewer = null })
    } }
}
