package com.alatta.nativeapp

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties

// هوية كرت الاتصال الموحّدة: أسود/ذهبي في الحوار والتراكب وشاشة القفل والإشعار.
internal val CallCardBlack = Color(0xFF050709)
internal val CallCardGold = Color(0xFFE6B94E)
internal val CallAnswerGreen = Color(0xFF1E9E57)
internal val CallRejectRed = Color(0xFFD32F2F)

/**
 * كرت مكالمة واردة. لا يُغلق باللمس الخارجي ولا بزر الرجوع: الرد أو الرفض فقط
 * (أو انتهاء المكالمة من الطرف الآخر). [avatar] اختيارية؛ بدونها يظهر حرف
 * المتصل داخل دائرة بإطار ذهبي.
 */
@Composable internal fun IncomingCallDialog(
    callerName: String,
    type: String,
    onClick: () -> Unit,
    onReject: () -> Unit,
    avatar: String = ""
) {
    Dialog(
        onDismissRequest = {},
        properties = DialogProperties(
            usePlatformDefaultWidth = false,
            dismissOnBackPress = false,
            dismissOnClickOutside = false
        )
    ) {
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
            Surface(
                Modifier.padding(16.dp).widthIn(max = 380.dp).fillMaxWidth(),
                shape = RoundedCornerShape(24.dp),
                color = CallCardBlack,
                border = BorderStroke(1.dp, CallCardGold.copy(alpha = 0.85f)),
                shadowElevation = 12.dp
            ) {
                Column(
                    Modifier.padding(horizontal = 20.dp, vertical = 22.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Box(
                        Modifier.size(88.dp).clip(CircleShape)
                            .background(Color(0xFF10151C))
                            .border(2.dp, CallCardGold, CircleShape),
                        contentAlignment = Alignment.Center
                    ) {
                        when {
                            avatar.isNotBlank() -> ProfileMediaImage(
                                avatar, callerName,
                                Modifier.fillMaxSize().clip(CircleShape),
                                ContentScale.Crop, profile = true
                            )
                            callerName.isNotBlank() -> Text(
                                callerName.trim().take(1),
                                color = CallCardGold, fontSize = 38.sp, fontWeight = FontWeight.Bold
                            )
                            else -> Image(
                                painterResource(R.drawable.logo_premium), "AL-ATTA MEDIA",
                                Modifier.size(56.dp)
                            )
                        }
                    }
                    Text(
                        callerName.ifBlank { "مستخدم" },
                        color = Color.White, fontSize = 25.sp, fontWeight = FontWeight.Bold,
                        textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis
                    )
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Icon(
                            painterResource(
                                if (type == "video") R.drawable.atta_ic_video else R.drawable.atta_ic_phone
                            ),
                            contentDescription = null, tint = CallCardGold, modifier = Modifier.size(19.dp)
                        )
                        Text(
                            if (type == "video") "مكالمة فيديو واردة" else "مكالمة صوتية واردة",
                            color = CallCardGold, fontSize = 15.sp
                        )
                    }
                    Text("تواصل العطا • AL-ATTA", color = Color(0xFF9AA3AF), fontSize = 12.sp)
                    Spacer(Modifier.height(6.dp))
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Button(
                            onClick = onClick,
                            modifier = Modifier.weight(1f).heightIn(min = 56.dp),
                            shape = RoundedCornerShape(16.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = CallAnswerGreen, contentColor = Color.White
                            )
                        ) {
                            Icon(
                                painterResource(R.drawable.atta_ic_phone), contentDescription = null,
                                modifier = Modifier.size(22.dp)
                            )
                            Spacer(Modifier.width(8.dp))
                            Text("رد", fontSize = 17.sp, fontWeight = FontWeight.Bold)
                        }
                        Button(
                            onClick = onReject,
                            modifier = Modifier.weight(1f).heightIn(min = 56.dp),
                            shape = RoundedCornerShape(16.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = CallRejectRed, contentColor = Color.White
                            )
                        ) {
                            Icon(
                                painterResource(R.drawable.atta_ic_phone_off), contentDescription = null,
                                modifier = Modifier.size(22.dp)
                            )
                            Spacer(Modifier.width(8.dp))
                            Text("رفض", fontSize = 17.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }
        }
    }
}
