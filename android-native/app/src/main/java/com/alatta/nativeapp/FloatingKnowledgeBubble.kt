package com.alatta.nativeapp

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.roundToInt

// زر عائم أزرق على طرف الرئيسية (طلب عمر 2026-12-18): يتحرك بالإصبع
// فوق وتحت على الطرف ويبقى في مكانه، والضغط عليه يفتح أيقونات
// الأذكار والأحاديث والقرآن بحركة منبثقة متدرجة حوله ويتحول لعلامة
// إغلاق ×، والضغط ثانية يقفلها بنفس الحركة.
@Composable
internal fun FloatingKnowledgeBubble(onNavigate: (String) -> Unit) {
    var expanded by rememberSaveable { mutableStateOf(false) }
    var offsetY by rememberSaveable { mutableFloatStateOf(0f) }
    val density = LocalDensity.current
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val maxDragPx = with(density) { (maxHeight / 2 - 90.dp).toPx() }.coerceAtLeast(0f)
        Column(
            Modifier
                .align(Alignment.CenterStart)
                .padding(start = 10.dp)
                .offset { IntOffset(0, offsetY.roundToInt()) },
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            val items = listOf(
                Triple("الأذكار", "hand-heart", 0),
                Triple("الأحاديث", "book-text", 70),
                Triple("القرآن", "book-open", 140)
            )
            items.forEach { (label, icon, delay) ->
                AnimatedVisibility(
                    visible = expanded,
                    enter = scaleIn(tween(220, delayMillis = delay)) +
                        fadeIn(tween(220, delayMillis = delay)),
                    exit = scaleOut(tween(160, delayMillis = 140 - delay)) +
                        fadeOut(tween(160, delayMillis = 140 - delay))
                ) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Box(
                            Modifier.size(52.dp).shadow(6.dp, CircleShape)
                                .clip(CircleShape).background(Color.White)
                                .clickable { expanded = false; onNavigate(label) },
                            contentAlignment = Alignment.Center
                        ) {
                            SiteIcon(icon, size = 26.dp, tint = attaBlue,
                                contentDescription = label)
                        }
                        Text(
                            AttaLocale.tr(label), color = Color.White, fontSize = 11.sp,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.padding(top = 3.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .background(attaBlue).padding(horizontal = 7.dp, vertical = 1.dp)
                        )
                    }
                }
            }
            Box(
                Modifier.size(58.dp).shadow(8.dp, CircleShape)
                    .clip(CircleShape).background(attaBlue)
                    .pointerInput(maxDragPx) {
                        detectVerticalDragGestures { change, dragAmount ->
                            change.consume()
                            offsetY = (offsetY + dragAmount)
                                .coerceIn(-maxDragPx, maxDragPx)
                        }
                    }
                    .clickable { expanded = !expanded },
                contentAlignment = Alignment.Center
            ) {
                SiteIcon(
                    if (expanded) "x" else "book-open",
                    size = 28.dp, tint = Color.White,
                    contentDescription = if (expanded) "إغلاق" else "الأذكار والأحاديث والقرآن"
                )
            }
        }
    }
}
