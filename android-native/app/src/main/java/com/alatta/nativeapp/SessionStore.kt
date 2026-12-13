package com.alatta.nativeapp

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import java.util.concurrent.atomic.AtomicBoolean
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Phase 1: the session token is encrypted at rest with an Android Keystore
 * AES-GCM key (same pattern as CatalogFormatSettings) instead of being kept
 * as plaintext in SharedPreferences. A legacy plaintext token from an older
 * version is migrated and then removed. If encryption is unavailable we
 * keep the session in memory only rather than falling back to plaintext
 * storage for new logins.
 *
 * Reads are frequent and often on the main thread (call overlay refresh,
 * push session checks), so a decrypted token is cached in memory keyed by
 * its exact ciphertext, and legacy migration runs on a background thread:
 * first-time AndroidKeyStore key generation must never stall ringing or
 * the UI. The cache is only trusted while the stored ciphertext is
 * unchanged, so logout/account switches (which rewrite or clear the
 * stored value) can never resurrect a stale session.
 */
internal object SessionStore {
    private const val PREFS = "alatta_native"
    private const val LEGACY_TOKEN = "token"
    private const val ENCRYPTED_TOKEN = "token_enc_v1"
    private const val ALIAS = "alatta.session.v1"

    @Volatile private var cachedCiphertext: String? = null
    @Volatile private var cachedToken: String? = null
    private val migrationRunning = AtomicBoolean(false)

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
            if (iv == null || iv.size != 12) return false
            val payload = iv + cipher.doFinal(token.toByteArray(Charsets.UTF_8))
            val encoded = Base64.encodeToString(payload, Base64.NO_WRAP)
            val stored = prefs(context).edit()
                .putString(ENCRYPTED_TOKEN, encoded)
                .remove(LEGACY_TOKEN)
                .commit()
            if (stored) {
                cachedCiphertext = encoded
                cachedToken = token
            }
            stored
        } catch (_: Exception) {
            false
        }
    }

    fun read(context: Context): String {
        val values = prefs(context)
        val encrypted = values.getString(ENCRYPTED_TOKEN, null)
        if (!encrypted.isNullOrBlank()) {
            if (cachedCiphertext == encrypted) cachedToken?.takeIf { it.isNotBlank() }?.let { return it }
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
            if (!token.isNullOrBlank()) {
                cachedCiphertext = encrypted
                cachedToken = token
                return token
            }
            // Unreadable ciphertext (e.g. key invalidated): drop it. A legacy
            // plaintext value, if one is also present, is still the user's
            // session from before encryption and is migrated below instead
            // of being ignored in favour of a forced logout.
            cachedCiphertext = null
            cachedToken = null
            values.edit().remove(ENCRYPTED_TOKEN).apply()
        }
        val legacy = values.getString(LEGACY_TOKEN, "").orEmpty()
        if (legacy.isNotBlank()) {
            // Return immediately; migrate off the caller's thread so first
            // key generation cannot stall ringing or the UI. save() removes
            // the plaintext copy on success. If encryption is unavailable
            // (e.g. Robolectric, which has no AndroidKeyStore) the legacy
            // value is left for a later launch rather than logging the
            // user out mid-upgrade.
            scheduleMigration(context, legacy)
            return legacy
        }
        cachedCiphertext = null
        cachedToken = null
        return ""
    }

    private fun scheduleMigration(context: Context, legacy: String) {
        if (!migrationRunning.compareAndSet(false, true)) return
        val appContext = context.applicationContext
        Thread {
            try {
                // Only migrate the exact value we read, and only while no
                // encrypted session has appeared meanwhile (logout or a
                // fresh login must win over a stale migration).
                val values = prefs(appContext)
                if (values.getString(ENCRYPTED_TOKEN, null).isNullOrBlank() &&
                    values.getString(LEGACY_TOKEN, "") == legacy
                ) {
                    save(appContext, legacy)
                }
            } catch (_: Exception) {
                // Best effort only; the legacy value remains for next launch.
            } finally {
                migrationRunning.set(false)
            }
        }.apply { isDaemon = true; name = "atta-session-migration" }.start()
    }

    fun clear(context: Context) {
        cachedCiphertext = null
        cachedToken = null
        prefs(context).edit().remove(ENCRYPTED_TOKEN).remove(LEGACY_TOKEN).apply()
    }
}
