package com.alatta.nativeapp

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutLinearInEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.absoluteOffset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin

// زر عائم أزرق على الرئيسية (طلب عمر 2026-12-18): يتحرك بالإصبع بحرية
// في كل الشاشة ويبقى حيث يُترك، والضغط عليه يفتح أيقونات الأذكار
// والأحاديث والقرآن منبثقة من مركز الزر نفسه في قوس ربع/نصف دائرة
// باتجاه داخل الشاشة، بحركة مرنة ناعمة متتابعة (نفس أرقام الموقع:
// تتابع 55ms، نابض خفيف بتجاوز بسيط، تكبير وشفافية، وتسمية تتأخر
// حتى تستقر الأيقونة)، ويتحول الزر لعلامة إغلاق × بدوران سلس،
// والضغط ثانية يقفلها بالعكس.
@Composable
internal fun FloatingKnowledgeBubble(onNavigate: (String) -> Unit) {
    var expanded by rememberSaveable { mutableStateOf(false) }
    // موضع الزر بالبكسل من أعلى يسار الشاشة؛ -1 يعني الموضع الافتراضي.
    var posX by rememberSaveable { mutableFloatStateOf(-1f) }
    var posY by rememberSaveable { mutableFloatStateOf(-1f) }
    val density = LocalDensity.current
    // تقدّم فتح الزر الرئيسي: يدير الأيقونة ويعمّق الظل بسلاسة.
    val mainProgress by animateFloatAsState(
        targetValue = if (expanded) 1f else 0f,
        animationSpec = spring(dampingRatio = 0.7f, stiffness = 380f),
        label = "floatingMain"
    )
    // التطبيق RTL وModifier.offset يعكس الاتجاه الأفقي فيتحرك الزر عكس
    // الإصبع؛ نثبّت اتجاه هذا الزر LTR ونستخدم absoluteOffset فتطابق
    // الإحداثيات الفيزيائية حركة الإصبع تمامًا.
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val widthPx = with(density) { maxWidth.toPx() }
        val heightPx = with(density) { maxHeight.toPx() }
        val mainPx = with(density) { 48.dp.toPx() }
        val itemPx = with(density) { 54.dp.toPx() }
        val radiusPx = with(density) { 84.dp.toPx() }
        val marginPx = with(density) { 6.dp.toPx() }
        val x = if (posX < 0f) with(density) { 10.dp.toPx() } else posX
        val y = if (posY < 0f) (heightPx - mainPx) / 2f else posY
        val curX by rememberUpdatedState(x)
        val curY by rememberUpdatedState(y)
        LaunchedEffect(widthPx, heightPx) {
            if (posX >= 0f) posX = posX.coerceIn(marginPx, (widthPx - mainPx - marginPx).coerceAtLeast(marginPx))
            if (posY >= 0f) posY = posY.coerceIn(marginPx, (heightPx - mainPx - marginPx).coerceAtLeast(marginPx))
        }
        val cx = x + mainPx / 2f
        val cy = y + mainPx / 2f
        // اتجاه القوس نحو منتصف الشاشة حتى لا تخرج الأيقونات عنها.
        val baseAngle = atan2(heightPx / 2f - cy, widthPx / 2f - cx)
        val items = listOf(
            "الأذكار" to "hand-heart",
            "الأحاديث" to "book-text",
            "القرآن" to "book-open"
        )
        items.forEachIndexed { index, (label, icon) ->
            val angle = baseAngle + Math.toRadians((index - 1) * 55.0).toFloat()
            val targetX = (cx + radiusPx * cos(angle) - itemPx / 2f)
                .coerceIn(marginPx, (widthPx - itemPx - marginPx).coerceAtLeast(marginPx))
            val targetY = (cy + radiusPx * sin(angle) - itemPx / 2f)
                .coerceIn(marginPx, (heightPx - itemPx - marginPx).coerceAtLeast(marginPx))
            // الأيقونة تبدأ من مركز الزر نفسه وتسافر لموضعها في القوس؛
            // النابض يتجاوز الهدف قليلًا ثم يستقر، فلا قفز ولا ظهور مفاجئ.
            val progress = remember { Animatable(0f) }
            LaunchedEffect(expanded) {
                if (expanded) {
                    delay(index * 55L)
                    progress.animateTo(
                        1f,
                        spring(dampingRatio = 0.68f, stiffness = 320f)
                    )
                } else {
                    delay((items.lastIndex - index) * 40L)
                    progress.animateTo(
                        0f,
                        tween(260, easing = FastOutLinearInEasing)
                    )
                }
            }
            val p = progress.value
            if (p > 0.01f) {
                val startX = cx - itemPx / 2f
                val startY = cy - itemPx / 2f
                val itemX = startX + (targetX - startX) * p
                val itemY = startY + (targetY - startY) * p
                val itemScale = (0.3f + 0.7f * p).coerceAtLeast(0.3f)
                val itemAlpha = (p * 2.2f).coerceIn(0f, 1f)
                // التسمية تظهر متأخرة وتنزلق لمكانها حتى لا تزحم الحركة.
                val labelAlpha = ((p - 0.55f) / 0.45f).coerceIn(0f, 1f)
                Column(
                    Modifier
                        .absoluteOffset { IntOffset(itemX.roundToInt(), itemY.roundToInt()) }
                        .size(54.dp)
                        .graphicsLayer {
                            scaleX = itemScale
                            scaleY = itemScale
                            alpha = itemAlpha
                        },
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Box(
                        Modifier.size(44.dp).shadow(10.dp, CircleShape)
                            .clip(CircleShape).background(Color.White)
                            .border(1.dp, attaBlue.copy(alpha = 0.14f), CircleShape)
                            .clickable(enabled = expanded) {
                                expanded = false; onNavigate(label)
                            },
                        contentAlignment = Alignment.Center
                    ) {
                        SiteIcon(icon, size = 22.dp, tint = attaBlue,
                            contentDescription = label)
                    }
                    Text(
                        AttaLocale.tr(label), color = Color.White, fontSize = 11.sp,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier.padding(top = 3.dp)
                            .graphicsLayer {
                                alpha = labelAlpha
                                translationY = (1f - labelAlpha) *
                                    with(density) { 4.dp.toPx() }
                            }
                            .clip(RoundedCornerShape(8.dp))
                            .background(attaBlue).padding(horizontal = 7.dp, vertical = 1.dp)
                    )
                }
            }
        }
        Box(
            Modifier
                .absoluteOffset { IntOffset(x.roundToInt(), y.roundToInt()) }
                .size(48.dp)
                .shadow((8f + 4f * mainProgress).dp, CircleShape)
                .clip(CircleShape)
                .background(
                    Brush.verticalGradient(
                        listOf(Color(0xFF2E8CFF), attaBlue)
                    )
                )
                .border(1.dp, Color.White.copy(alpha = 0.35f), CircleShape)
                .pointerInput(Unit) {
                    detectTapGestures(onTap = { expanded = !expanded })
                }
                .pointerInput(widthPx, heightPx) {
                    var startPos = Offset.Zero
                    var totalDrag = Offset.Zero
                    detectDragGestures(
                        onDragStart = { startPos = Offset(curX, curY); totalDrag = Offset.Zero },
                        onDrag = { change, dragAmount ->
                            change.consume()
                            totalDrag += dragAmount
                            posX = (startPos.x + totalDrag.x)
                                .coerceIn(marginPx, (widthPx - mainPx - marginPx).coerceAtLeast(marginPx))
                            posY = (startPos.y + totalDrag.y)
                                .coerceIn(marginPx, (heightPx - mainPx - marginPx).coerceAtLeast(marginPx))
                        }
                    )
                },
            contentAlignment = Alignment.Center
        ) {
            Box(
                Modifier.graphicsLayer {
                    rotationZ = mainProgress * 90f
                    val s = 1f + 0.04f * mainProgress
                    scaleX = s
                    scaleY = s
                }
            ) {
                SiteIcon(
                    if (expanded) "x" else "book-open",
                    size = 24.dp, tint = Color.White,
                    contentDescription = if (expanded) "إغلاق" else "الأذكار والأحاديث والقرآن"
                )
            }
        }
    }
    }
}
