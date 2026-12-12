package com.alatta.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ProfileMediaPolicyTest {
    @Test fun legitimateProfileImagesKeepWorking() {
        assertTrue(profileMedia("/media/avatar/alice-1.jpg").endsWith("/media/avatar/alice-1.jpg"))
        assertEquals(
            "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
            profileMedia("data:image/jpeg;base64,/9j/4AAQSkZJRg==")
        )
        assertEquals(
            "https://lh3.googleusercontent.com/a/photo=s96-c",
            profileMedia("https://lh3.googleusercontent.com/a/photo=s96-c")
        )
        assertEquals(
            "https://tawasol-alatta.omaratta077-4fd.workers.dev/media/avatar/a.jpg",
            profileMedia("https://tawasol-alatta.omaratta077-4fd.workers.dev/media/avatar/a.jpg")
        )
    }

    @Test fun arbitraryAndActiveProfileImagesAreRejected() {
        for (value in listOf(
            "https://tracker.example/pixel.jpg",
            "http://lh3.googleusercontent.com/a/photo",
            "data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+",
            "javascript:alert(1)",
            "x\" onerror=\"alert(1)",
            "/media/../secret",
            "//evil.example/a.jpg",
            ""
        )) {
            assertEquals("rejected: $value", "", profileMedia(value))
        }
    }
}
