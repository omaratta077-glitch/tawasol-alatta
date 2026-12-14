package com.alatta.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class MessengerReadTest {
    @Test fun openingConversationMarksRead() {
        // Opening/viewing a thread fetches with markRead=1 so the server
        // zeroes unreadCount and stamps read/readAt.
        assertEquals(
            "/api/conversation?with=bob&markRead=1",
            conversationPath("bob", markRead = true)
        )
    }

    @Test fun backgroundAndInboxFetchesNeverMarkRead() {
        // Inbox/list and background fetches must not mark messages the
        // user has not actually opened as read.
        val path = conversationPath("bob", markRead = false)
        assertEquals("/api/conversation?with=bob", path)
        assertFalse(path.contains("markRead"))
    }
}
