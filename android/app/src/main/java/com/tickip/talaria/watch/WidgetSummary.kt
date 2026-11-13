package com.tickip.talaria.watch

/** What the home-screen widget shows, worked out from the running chats. */
object WidgetSummary {
    data class Line(val key: String, val title: String, val needsYou: Boolean)

    /** Chats that need you first, then chats Hermes is working on; at most [max]. */
    fun lines(chats: List<LiveChat>, max: Int = 3): List<Line> =
        chats.filter { it.status == Transitions.WAITING || it.status in Transitions.BUSY }
            .sortedBy { if (it.status == Transitions.WAITING) 0 else 1 }
            .take(max)
            .map { Line(it.key, it.title.ifBlank { "Untitled chat" }, it.status == Transitions.WAITING) }

    /** One short line on top, e.g. "2 need you · 1 working" or "All quiet". */
    fun headline(chats: List<LiveChat>): String {
        val needs = chats.count { it.status == Transitions.WAITING }
        val working = chats.count { it.status in Transitions.BUSY }
        return listOfNotNull(
            if (needs > 0) "$needs ${if (needs == 1) "needs" else "need"} you" else null,
            if (working > 0) "$working working" else null,
        ).joinToString(" · ").ifEmpty { "All quiet" }
    }
}
