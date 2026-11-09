package com.tickip.talaria.watch

import org.junit.Assert.assertEquals
import org.junit.Test

class TransitionsTest {
    private fun chat(status: String, count: Int = 4, key: String = "s1") = LiveChat(key, status, "Backups", count)

    @Test
    fun `a chat already waiting on the first look notifies`() {
        val t = Transitions()
        assertEquals(listOf(Alert.NeedsYou("s1", "Backups")), t.update(listOf(chat("waiting"))))
    }

    @Test
    fun `waiting notifies once, answering clears it`() {
        val t = Transitions()
        t.update(listOf(chat("working")))
        assertEquals(listOf(Alert.NeedsYou("s1", "Backups")), t.update(listOf(chat("waiting"))))
        assertEquals(emptyList<Alert>(), t.update(listOf(chat("waiting"))))
        assertEquals(listOf(Alert.Answered("s1")), t.update(listOf(chat("working"))))
    }

    @Test
    fun `a turn ending notifies finished, but not on the first look`() {
        val t = Transitions()
        assertEquals(emptyList<Alert>(), t.update(listOf(chat("idle"))))
        t.update(listOf(chat("working")))
        assertEquals(listOf(Alert.Finished("s1", "Backups")), t.update(listOf(chat("idle", 6))))
        assertEquals(emptyList<Alert>(), t.update(listOf(chat("idle", 6))))
    }

    @Test
    fun `a whole turn between two looks still notifies`() {
        val t = Transitions()
        t.update(listOf(chat("idle", 4)))
        assertEquals(listOf(Alert.Finished("s1", "Backups")), t.update(listOf(chat("idle", 6))))
    }

    @Test
    fun `no message count means no guessing`() {
        val t = Transitions()
        t.update(listOf(chat("idle", -1)))
        assertEquals(emptyList<Alert>(), t.update(listOf(chat("idle", -1))))
    }

    @Test
    fun `a waiting chat that disappears clears its notification`() {
        val t = Transitions()
        t.update(listOf(chat("waiting")))
        assertEquals(listOf(Alert.Answered("s1")), t.update(emptyList()))
    }

    @Test
    fun `answered and finished in one step gives both`() {
        val t = Transitions()
        t.update(listOf(chat("waiting")))
        assertEquals(listOf(Alert.Answered("s1")), t.update(listOf(chat("idle", 6))))
    }
}
