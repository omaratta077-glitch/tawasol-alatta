package com.alatta.nativeapp

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties

internal fun needsPostReader(text: String) = text.length > 320 || text.count { it == '\n' } > 5
internal fun postTextPreview(text: String): String = text.take(320).let {
    if (it.lastOrNull()?.isHighSurrogate() == true) it.dropLast(1) else it
}.lineSequence().take(6).joinToString("\n").trimEnd()

/**
 * معاينة موجز مدمجة؛ ويبقى النص الكامل الأصلي داخل قارئه الخاص.
 * منشن @username أزرق قابل للنقر لبروفايل صاحبه (Features3.kt)،
 * والنقر خارج المنشن على منشور طويل يفتح القارئ كما كان.
 * اللون الافتراضي من طبقة الثيم فيتبع الوضع الليلي/النهاري.
 */
@Composable internal fun PostTextContent(
    text: String,
    modifier: Modifier = Modifier,
    color: Color = PremiumGoldLight,
    onProfile: ((String) -> Unit)? = null
) {
    var reading by remember(text) { mutableStateOf(false) }
    val long = needsPostReader(text)
    if (text.isNotBlank()) Column(modifier) {
        AttaMentionText(
            if (long) postTextPreview(text) else text,
            color = color,
            fontSize = AttaSizes.postTextFont,
            maxLines = if (long) 6 else Int.MAX_VALUE,
            onProfile = onProfile,
            onOtherClick = if (long) ({ reading = true }) else null
        )
        if (long) TextButton(onClick = { reading = true }) { Text("عرض المزيد", color = PremiumGold) }
    }
    if (reading) Dialog(onDismissRequest = { reading = false }, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Column(Modifier.fillMaxSize().background(PremiumBackground).safeDrawingPadding().padding(16.dp)) {
            Row(Modifier.fillMaxWidth()) {
                Text("المنشور كاملًا", Modifier.weight(1f).padding(vertical = 12.dp), color = PremiumGold, fontSize = 20.sp)
                TextButton(onClick = { reading = false }) { Text("إغلاق", color = PremiumGold) }
            }
            LazyColumn(Modifier.weight(1f).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                items(text.split("\n\n")) { paragraph ->
                    AttaMentionText(paragraph, color = PremiumGoldLight, fontSize = 18.sp,
                        onProfile = onProfile?.let { profile ->
                            { username -> reading = false; profile(username) }
                        })
                }
            }
        }
    }
}
