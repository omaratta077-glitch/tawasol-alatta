package com.alatta.nativeapp

import android.content.Intent
import android.os.Bundle
import android.os.Build
import android.view.KeyEvent
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** لا تُفتح إلا لمن فعّل منبّه صلاة مجدولًا؛ ولا تتجاوز قفل شاشة الجهاز. */
class AdhanAlarmActivity : ComponentActivity() {
    override fun dispatchKeyEvent(event: KeyEvent): Boolean =
        AdhanPlaybackService.stopOnVolumeKey(this, event) || super.dispatchKeyEvent(event)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= 27) { setShowWhenLocked(true); setTurnScreenOn(true) }
        else @Suppress("DEPRECATION") window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
        setContent {
            val prayer by AdhanPlaybackService.activePrayer.collectAsState()
            LaunchedEffect(prayer) { if (prayer !in alarmPrayerIds) finish() }
            val settings = PrayerStore.read(this)
            MaterialTheme(colorScheme = lightColorScheme(primary = PremiumGold, onPrimary = Color.White, background = PremiumBackground, onBackground = Color(0xFF050505), surface = Color.White, onSurface = Color(0xFF050505))) {
                Column(Modifier.fillMaxSize().background(PremiumBackground).safeDrawingPadding().padding(28.dp),
                    verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                    AttaBlueLogo(Modifier.size(130.dp).clip(androidx.compose.foundation.shape.RoundedCornerShape(30.dp)))
                    Spacer(Modifier.height(28.dp))
                    Text(AttaLocale.tr("حان وقت صلاة ${prayerNames[prayer].orEmpty()}"), color = PremiumGold,
                        fontSize = 28.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
                    Spacer(Modifier.height(12.dp))
                    Text(settings.place.name, color = Color(0xFF65676B), fontSize = 18.sp, textAlign = TextAlign.Center)
                    Spacer(Modifier.height(36.dp))
                    Button(onClick = { stopService(Intent(this@AdhanAlarmActivity, AdhanPlaybackService::class.java)); finish() },
                        modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp), colors = ButtonDefaults.buttonColors(containerColor = PremiumGold, contentColor = Color.White)) {
                        Text(AttaLocale.tr("إيقاف الأذان"), fontSize = 19.sp)
                    }
                    TextButton(onClick = { finish() }, modifier = Modifier.fillMaxWidth()) { Text(AttaLocale.tr("إخفاء الشاشة ومتابعة الأذان"), color = PremiumGold) }
                }
            }
        }
    }
}
