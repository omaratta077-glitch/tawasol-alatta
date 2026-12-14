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

// هوية AL-ATTA: أزرق/أبيض مثل الموقع.
// ملحوظة: PremiumAuthTextField يُستخدم أيضًا في شاشات الإدارة، لذا الحقل
// مصمم للأسطح الفاتحة (خلفية #F0F2F5 ونص #050505) ويناسبها جميعًا.
private val AuthBlue = Color(0xFF1877F2) // الزر الأساسي الأزرق
private val AuthBlueDark = Color(0xFF166FE5) // الروابط والتركيز
private val AuthBorder = Color(0xFFCED0D4)
private val AuthPanel = Color(0xFFF0F2F5) // خلفية الحقول
private val AuthText = Color(0xFF050505)
private val AuthMuted = Color(0xFF65676B)
private val AuthGreyButton = Color(0xFFE4E6EB) // زر ثانوي بنص أساسي

@Composable
internal fun PremiumAuthTextField(value: String, onChange: (String) -> Unit, hint: String, password: Boolean = false) {
    OutlinedTextField(
        value = value, onValueChange = onChange,
        placeholder = { Text(AttaLocale.tr(hint), color = AuthMuted, fontSize = AttaSizes.inputPlaceholderFontSize, maxLines = 1) },
        textStyle = androidx.compose.ui.text.TextStyle(color = AuthText, fontSize = AttaSizes.inputFontSize),
        visualTransformation = if (password) PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
        singleLine = true, shape = RoundedCornerShape(AttaSizes.fieldRadius),
        colors = OutlinedTextFieldDefaults.colors(
            focusedBorderColor = AuthBlueDark, unfocusedBorderColor = AuthBorder,
            focusedContainerColor = AuthPanel, unfocusedContainerColor = AuthPanel,
            cursorColor = AuthBlueDark, focusedTextColor = AuthText, unfocusedTextColor = AuthText
        ),
        modifier = Modifier.fillMaxWidth().heightIn(min = AttaSizes.fieldMinHeight)
    )
}

@Composable
internal fun PremiumAuthPrimaryButton(label: String, enabled: Boolean, onClick: () -> Unit) {
    Button(onClick = onClick, enabled = enabled,
        modifier = Modifier.fillMaxWidth().height(AttaSizes.primaryButtonHeight).clip(RoundedCornerShape(AttaSizes.buttonRadius)),
        shape = RoundedCornerShape(AttaSizes.buttonRadius),
        colors = ButtonDefaults.buttonColors(containerColor = AuthBlue, contentColor = Color.White,
            disabledContainerColor = AuthGreyButton, disabledContentColor = AuthMuted)
    ) { Text(AttaLocale.tr(label), fontWeight = FontWeight.ExtraBold, fontSize = 18.sp) }
}

@Composable
internal fun PremiumAuthOutlineButton(label: String, onClick: () -> Unit) {
    OutlinedButton(onClick = onClick, modifier = Modifier.fillMaxWidth().height(AttaSizes.primaryButtonHeight),
        shape = RoundedCornerShape(AttaSizes.buttonRadius), border = BorderStroke(1.dp, AuthGreyButton),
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
        modifier = Modifier.fillMaxWidth().heightIn(min = AttaSizes.primaryButtonHeight),
        shape = RoundedCornerShape(AttaSizes.buttonRadius),
        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 9.dp),
        border = BorderStroke(1.dp, AuthBorder),
        colors = ButtonDefaults.outlinedButtonColors(
            containerColor = Color.White, contentColor = AuthText
        )
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(AttaSizes.circleButton).background(AuthPanel, CircleShape), contentAlignment = Alignment.Center) {
                Image(
                    painter = androidx.compose.ui.res.painterResource(R.drawable.google_g_mark),
                    contentDescription = "Google", modifier = Modifier.size(AttaSizes.iconHeader)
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
