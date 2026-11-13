package com.tickip.talaria.watch

import org.junit.Assert.assertEquals
import org.junit.Test

class WidgetSummaryTest {
    private val chats = listOf(
        LiveChat("a", "working", "Nightly run"),
        LiveChat("b", "idle", "Old chat"),
        LiveChat("c", "waiting", "Restart console?"),
        LiveChat("d", "starting", ""),
        LiveChat("e", "waiting", "Pick a color"),
    )

    @Test
    fun `needs-you chats come first, idle ones are left out, three at most`() {
        val lines = WidgetSummary.lines(chats)
        assertEquals(listOf("c", "e", "a"), lines.map { it.key })
        assertEquals(listOf(true, true, false), lines.map { it.needsYou })
    }

    @Test
    fun `headline counts what matters`() {
        assertEquals("2 need you · 2 working", WidgetSummary.headline(chats))
        assertEquals("1 needs you", WidgetSummary.headline(listOf(LiveChat("x", "waiting", "t"))))
        assertEquals("All quiet", WidgetSummary.headline(listOf(LiveChat("x", "idle", "t"))))
    }
}
