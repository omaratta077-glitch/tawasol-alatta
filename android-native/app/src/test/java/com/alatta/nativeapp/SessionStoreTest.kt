package com.alatta.nativeapp

import android.app.Application
import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * Robolectric has no AndroidKeyStore provider, so encryption is unavailable
 * here: these tests pin the fallback contract (legacy session survives,
 * unreadable ciphertext does not force a logout, clear really clears).
 * The encrypted round-trip itself is covered on device by the same
 * Keystore pattern as CatalogFormatSettingsDeviceTest.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = Application::class)
class SessionStoreTest {
    private val context get() = RuntimeEnvironment.getApplication()
    private val prefs get() = context.getSharedPreferences("alatta_native", Context.MODE_PRIVATE)

    @Before fun setup() {
        SessionStore.clear(context)
        prefs.edit().clear().commit()
    }

    @Test fun legacyPlaintextSessionSurvivesReadsWithoutKeystore() {
        prefs.edit().putString("token", "legacy-session").commit()
        assertEquals("legacy-session", SessionStore.read(context))
        // Repeated reads (call overlay refresh) stay stable and never
        // lose the session while migration cannot run.
        assertEquals("legacy-session", SessionStore.read(context))
    }

    @Test fun unreadableCiphertextFallsBackToLegacySession() {
        prefs.edit()
            .putString("token_enc_v1", "not-valid-ciphertext!!")
            .putString("token", "legacy-session")
            .commit()
        assertEquals("legacy-session", SessionStore.read(context))
    }

    @Test fun clearRemovesEveryStoredSession() {
        prefs.edit()
            .putString("token_enc_v1", "not-valid-ciphertext!!")
            .putString("token", "legacy-session")
            .commit()
        SessionStore.clear(context)
        assertEquals("", SessionStore.read(context))
    }
}
