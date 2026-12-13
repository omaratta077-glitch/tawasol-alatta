package com.alatta.nativeapp

import android.webkit.WebSettings
import android.webkit.WebView
import java.net.URI

/**
 * Phase 1: one hardening baseline for every WebView in the app (YouTube
 * player, social embeds, satellite publisher pages, legal documents).
 * No WebView in this app uses a JavaScript bridge, and none needs file or
 * content access or mixed HTTP content.
 */
internal fun WebView.hardenWebView() {
    settings.allowFileAccess = false
    settings.allowContentAccess = false
    settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
    settings.javaScriptCanOpenWindowsAutomatically = false
    settings.setSupportMultipleWindows(false)
}

/** Host of an https URL, or null for anything else. Pure for unit tests. */
internal fun httpsHost(url: String): String? {
    val uri = runCatching { URI(url.trim()) }.getOrNull() ?: return null
    if (!uri.scheme.equals("https", ignoreCase = true)) return null
    return uri.host?.lowercase()?.takeIf { it.isNotBlank() }
}

/**
 * Main-frame navigation policy: stay on the expected hosts (exact host or a
 * subdomain of an allowed host). about:blank is always allowed so teardown
 * and player resets keep working.
 */
internal fun webNavigationAllowed(url: String, allowedHosts: Set<String>): Boolean {
    if (url == "about:blank") return true
    val host = httpsHost(url) ?: return false
    return allowedHosts.any { allowed ->
        host == allowed || host.endsWith(".$allowed")
    }
}

/** Same-site check for publisher pages that redirect between www/apex hosts. */
internal fun sameSiteNavigation(url: String, initialUrl: String): Boolean {
    if (url == "about:blank") return true
    val host = httpsHost(url)?.removePrefix("www.") ?: return false
    val initial = httpsHost(initialUrl)?.removePrefix("www.") ?: return false
    return host == initial || host.endsWith(".$initial") || initial.endsWith(".$host")
}
