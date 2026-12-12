package com.alatta.nativeapp

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Phase 1: the session token is encrypted at rest with an Android Keystore
 * AES-GCM key (same pattern as CatalogFormatSettings) instead of being kept
 * as plaintext in SharedPreferences. A legacy plaintext token from an older
 * version is migrated on first read and then removed. If encryption is
 * unavailable we keep the session in memory only rather than falling back
 * to plaintext storage.
 */
internal object SessionStore {
    private const val PREFS = "alatta_native"
    private const val LEGACY_TOKEN = "token"
    private const val ENCRYPTED_TOKEN = "token_enc_v1"
    private const val ALIAS = "alatta.session.v1"

    private fun prefs(context: Context) =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(
                KeyGenParameterSpec.Builder(
                    ALIAS,
                    KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
                )
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setRandomizedEncryptionRequired(true).build()
            )
        }.generateKey()
    }

    fun save(context: Context, token: String): Boolean {
        if (token.isBlank()) {
            clear(context)
            return true
        }
        return try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
                init(Cipher.ENCRYPT_MODE, key())
            }
            val iv = cipher.iv
            if (iv.size != 12) return false
            val payload = iv + cipher.doFinal(token.toByteArray(Charsets.UTF_8))
            prefs(context).edit()
                .putString(ENCRYPTED_TOKEN, Base64.encodeToString(payload, Base64.NO_WRAP))
                .remove(LEGACY_TOKEN)
                .commit()
        } catch (_: Exception) {
            false
        }
    }

    fun read(context: Context): String {
        val values = prefs(context)
        val encrypted = values.getString(ENCRYPTED_TOKEN, null)
        if (!encrypted.isNullOrBlank()) {
            val token = try {
                val payload = Base64.decode(encrypted, Base64.NO_WRAP)
                if (payload.size <= 12) null else {
                    val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
                        init(
                            Cipher.DECRYPT_MODE, key(),
                            GCMParameterSpec(128, payload.copyOfRange(0, 12))
                        )
                    }
                    String(cipher.doFinal(payload.copyOfRange(12, payload.size)), Charsets.UTF_8)
                }
            } catch (_: Exception) {
                null
            }
            if (!token.isNullOrBlank()) return token
            // Unreadable ciphertext (e.g. key invalidated): drop it and require
            // a fresh login instead of trusting anything else on disk.
            values.edit().remove(ENCRYPTED_TOKEN).apply()
            return ""
        }
        val legacy = values.getString(LEGACY_TOKEN, "").orEmpty()
        if (legacy.isNotBlank()) {
            // One-time migration; save() removes the plaintext copy on success.
            // If encryption fails the legacy value is left for the next launch
            // rather than logging the user out mid-upgrade.
            save(context, legacy)
        }
        return legacy
    }

    fun clear(context: Context) {
        prefs(context).edit().remove(ENCRYPTED_TOKEN).remove(LEGACY_TOKEN).apply()
    }
}
