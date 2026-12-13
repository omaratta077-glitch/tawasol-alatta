package com.alatta.nativeapp

import androidx.compose.foundation.BorderStroke
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

// هوية AL-ATTA: ذهبي/أسود على أسطح فاتحة مثل الموقع.
// ملحوظة: PremiumAuthTextField يُستخدم أيضًا في شاشات الإدارة، لذا الحقل
// مصمم للأسطح الفاتحة (خلفية #F0F2F5 ونص #050505) ويناسبها جميعًا.
private val AuthGold = Color(0xFFE6B94E) // الزر الأساسي الذهبي
private val AuthGoldDark = Color(0xFF9A7114) // الروابط والتركيز
private val AuthBorder = Color(0xFFCED0D4)
private val AuthPanel = Color(0xFFF0F2F5) // خلفية الحقول
private val AuthText = Color(0xFF050505)
private val AuthMuted = Color(0xFF65676B)
private val AuthGreyButton = Color(0xFFE4E6EB) // زر ثانوي بنص أساسي

@Composable
internal fun PremiumAuthTextField(value: String, onChange: (String) -> Unit, hint: String, password: Boolean = false) {
    OutlinedTextField(
        value = value, onValueChange = onChange,
        placeholder = { Text(AttaLocale.tr(hint), color = AuthMuted, fontSize = 14.sp, maxLines = 1) },
        textStyle = androidx.compose.ui.text.TextStyle(color = AuthText, fontSize = 15.sp),
        visualTransformation = if (password) PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
        singleLine = true, shape = RoundedCornerShape(14.dp),
        colors = OutlinedTextFieldDefaults.colors(
            focusedBorderColor = AuthGoldDark, unfocusedBorderColor = AuthBorder,
            focusedContainerColor = AuthPanel, unfocusedContainerColor = AuthPanel,
            cursorColor = AuthGoldDark, focusedTextColor = AuthText, unfocusedTextColor = AuthText
        ),
        modifier = Modifier.fillMaxWidth().heightIn(min = 64.dp)
    )
}

@Composable
internal fun PremiumAuthGoldButton(label: String, enabled: Boolean, onClick: () -> Unit) {
    Button(onClick = onClick, enabled = enabled,
        modifier = Modifier.fillMaxWidth().height(54.dp).clip(RoundedCornerShape(18.dp)),
        shape = RoundedCornerShape(18.dp),
        colors = ButtonDefaults.buttonColors(containerColor = AuthGold, contentColor = Color(0xFF171109),
            disabledContainerColor = AuthGreyButton, disabledContentColor = AuthMuted)
    ) { Text(AttaLocale.tr(label), fontWeight = FontWeight.ExtraBold, fontSize = 18.sp) }
}

@Composable
internal fun PremiumAuthOutlineButton(label: String, onClick: () -> Unit) {
    OutlinedButton(onClick = onClick, modifier = Modifier.fillMaxWidth().height(52.dp),
        shape = RoundedCornerShape(24.dp), border = BorderStroke(1.dp, AuthGreyButton),
        colors = ButtonDefaults.outlinedButtonColors(containerColor = AuthGreyButton, contentColor = AuthText)) {
        Text(AttaLocale.tr(label), fontSize = 16.sp, fontWeight = FontWeight.Bold)
    }
}

@Composable
internal fun PremiumGoogleButton(enabled: Boolean = true, label: String = "المواصلة باستخدام جوجل", onClick: () -> Unit) {
    // في RTL تبقى الأيقونة على اليمين. ويمكن أن يلتف العنوان بدلًا من
    // قصه بصمت عند استخدام حجم خط كبير على هاتف ارتفاعه 47dp.
    OutlinedButton(
        onClick = onClick,
        enabled = enabled,
        modifier = Modifier.fillMaxWidth().heightIn(min = 62.dp),
        shape = RoundedCornerShape(25.dp),
        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 9.dp),
        border = BorderStroke(1.dp, AuthBorder),
        colors = ButtonDefaults.outlinedButtonColors(
            containerColor = Color.White, contentColor = AuthText
        )
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(28.dp).background(AuthPanel, CircleShape), contentAlignment = Alignment.Center) {
                Image(
                    painter = androidx.compose.ui.res.painterResource(R.drawable.google_g_mark),
                    contentDescription = "Google", modifier = Modifier.size(22.dp)
                )
            }
            Spacer(Modifier.width(9.dp))
            Text(
                text = label,
                modifier = Modifier.weight(1f),
                fontSize = 14.sp,
                lineHeight = 18.sp,
                maxLines = 2,
                softWrap = true,
                overflow = TextOverflow.Clip,
                textAlign = TextAlign.Center,
                fontWeight = FontWeight.SemiBold,
                color = AuthText
            )
        }
    }
}
