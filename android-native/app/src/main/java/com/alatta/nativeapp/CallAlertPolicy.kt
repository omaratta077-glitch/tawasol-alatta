package com.alatta.nativeapp

internal enum class CallAlertDecision { IGNORE, KEEP, SILENT, RING }

/** أقصى عدد لمعرّفات المكالمات المنتهية/المنبّهة المحفوظة لمنع رنين التكرار المتأخر. */
internal const val MAX_REMEMBERED_CALL_IDS = 20

/** تبقى المعرّفات المنتهية/المنبّهة صالحة لمنع الرنين هذه المدة بعد تسجيلها. */
internal const val REMEMBERED_CALL_ID_MAX_AGE_MS = 10 * 60_000L

/** عمر دعوة المكالمة المقبول للرنين/العرض. */
internal const val INCOMING_CALL_MAX_AGE_MS = 45_000L

/** انحراف ساعة مسموح: قد يبدو createdAt في المستقبل حتى هذه المدة. */
internal const val CALL_CLOCK_SKEW_MS = 120_000L

/** رفض من الإشعار يبقى مقبولًا حتى هذا العمر إذا طابق pending والحساب والجلسة. */
internal const val CALL_REJECT_MAX_AGE_MS = 90_000L

/**
 * عمر الدعوة صالح إذا كان بين ‎-120s‎ (ساعة الجهاز متأخرة عن الخادم) و[maxAgeMs].
 * المدة المتبقية للعرض تُقصّ دائمًا عند [INCOMING_CALL_MAX_AGE_MS] فلا يطول الرنين
 * بسبب انحراف الساعة (انظر remainingIncomingCallMillis).
 */
internal fun callAgeValid(createdAt: Long, now: Long, maxAgeMs: Long = INCOMING_CALL_MAX_AGE_MS): Boolean =
    createdAt > 0L && now - createdAt in -CALL_CLOCK_SKEW_MS..maxAgeMs

/**
 * مجموعة محدودة من معرّفات المكالمات مع وقت تسجيل كل معرّف: تحتفظ بأحدث
 * [MAX_REMEMBERED_CALL_IDS] معرّفًا فقط، وتسقط ما تجاوز عمره
 * [REMEMBERED_CALL_ID_MAX_AGE_MS]. تُستخدم للمنتهية والمنبّهة معًا بحيث لا يرنّ
 * تكرار متأخر لأي مكالمة منتهية حديثًا، لا الأخيرة فقط.
 */
internal fun pruneCallIds(ids: Map<String, Long>, now: Long): Map<String, Long> =
    ids.filter { (id, at) -> id.isNotBlank() && now - at <= REMEMBERED_CALL_ID_MAX_AGE_MS }
        .entries.sortedByDescending { it.value }
        .take(MAX_REMEMBERED_CALL_IDS)
        .associate { it.key to it.value }

internal fun rememberCallId(ids: Map<String, Long>, id: String, now: Long): Map<String, Long> =
    if (id.isBlank()) pruneCallIds(ids, now) else pruneCallIds(ids + (id to now), now)

/** ترميز ثابت للتخزين في SharedPreferences: سطر لكل معرّف بصيغة "الوقت\tالمعرّف". */
internal fun encodeCallIds(ids: Map<String, Long>): String =
    ids.entries.sortedByDescending { it.value }
        .joinToString("\n") { "${it.value}\t${it.key}" }

internal fun decodeCallIds(raw: String?): Map<String, Long> =
    raw.orEmpty().lineSequence().mapNotNull { line ->
        val tab = line.indexOf('\t')
        if (tab <= 0) null else {
            val at = line.substring(0, tab).toLongOrNull()
            val id = line.substring(tab + 1).trim()
            if (at == null || id.isBlank()) null else id to at
        }
    }.toMap()

/**
 * قرار رنين موحّد: مكالمة منتهية لا ترنّ أبدًا، وإشعار قائم لا يُنشر مرتين،
 * ومكالمة سبق تنبيهها تُعاد بصمت، وغير ذلك يرنّ.
 */
internal fun callAlertDecision(
    id: String,
    alerted: Set<String>,
    ended: Set<String>,
    notificationPresent: Boolean
): CallAlertDecision = when {
    id in ended -> CallAlertDecision.IGNORE
    notificationPresent -> CallAlertDecision.KEEP
    id in alerted -> CallAlertDecision.SILENT
    else -> CallAlertDecision.RING
}

/** توافق مع التوقيع القديم ذي القيمة المفردة. */
internal fun callAlertDecision(id: String, lastAlerted: String, ended: String, notificationPresent: Boolean): CallAlertDecision =
    callAlertDecision(
        id,
        if (lastAlerted.isBlank()) emptySet() else setOf(lastAlerted),
        if (ended.isBlank()) emptySet() else setOf(ended),
        notificationPresent
    )

/**
 * هل توجد مكالمة مختلفة ترنّ في الواجهة أو نشطة أو معلّقة؟ عندها تُرفض الواردة
 * الجديدة تلقائيًا بسبب busy بدل الرنين فوق القائمة.
 */
internal fun isBusyWithDifferentCall(
    id: String,
    foregroundRingCallId: String,
    activeCallId: String,
    pendingCallId: String?
): Boolean = listOf(foregroundRingCallId, activeCallId, pendingCallId.orEmpty())
    .any { it.isNotBlank() && it != id }

/**
 * يجب أن يطابق سجل الخادم تلميح الدعوة في الطرفين؛ أي اختلاف (أو غياب) يعني أن
 * التأكيد لا يخص هذه الدعوة فيُرفض ولا يُعتمد.
 */
internal fun serverCallMatchesHint(serverFrom: String, serverTo: String, hintFrom: String, hintTo: String): Boolean =
    serverFrom.trim().lowercase() == hintFrom.trim().lowercase() &&
        serverTo.trim().lowercase() == hintTo.trim().lowercase() &&
        hintFrom.isNotBlank() && hintTo.isNotBlank()
