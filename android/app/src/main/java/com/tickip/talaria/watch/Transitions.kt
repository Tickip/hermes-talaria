package com.tickip.talaria.watch

/** One running chat as `session.active_list` reports it. */
data class LiveChat(
    /** Stored session id (what Talaria's `#/s/<id>` route uses). */
    val key: String,
    val status: String,
    val title: String,
    /** -1 when Hermes does not report it. */
    val messageCount: Int = -1,
    /** Hermes's live id for the running chat (what its RPCs take). */
    val liveId: String = "",
)

sealed class Alert {
    abstract val key: String

    /** Hermes is waiting on an approval, a question or a password. */
    data class NeedsYou(override val key: String, val title: String, val liveId: String = "") : Alert()

    /** A turn finished. */
    data class Finished(override val key: String, val title: String) : Alert()

    /** The chat stopped waiting (answered somewhere): drop its "needs you" notification. */
    data class Answered(override val key: String) : Alert()
}

/**
 * Turns successive snapshots of the running chats into notifications.
 *
 *  - waiting (and was not)            → NeedsYou, also on the very first snapshot
 *  - was waiting, now anything else   → Answered
 *  - working/starting → idle          → Finished
 *  - idle → idle with more messages   → Finished (a whole turn happened between two polls)
 */
class Transitions {
    private val last = HashMap<String, LiveChat>()
    private var primed = false

    fun update(chats: List<LiveChat>): List<Alert> {
        val out = ArrayList<Alert>()
        val seen = HashSet<String>()
        for (c in chats) {
            seen += c.key
            val prev = last[c.key]
            val was = prev?.status
            when {
                c.status == WAITING && was != WAITING -> out += Alert.NeedsYou(c.key, c.title, c.liveId)
                was == WAITING && c.status != WAITING -> out += Alert.Answered(c.key)
            }
            if (primed && prev != null && c.status == IDLE) {
                val turnEnded = was in BUSY
                val turnBetweenPolls = was == IDLE && prev.messageCount >= 0 && c.messageCount > prev.messageCount
                if (turnEnded || turnBetweenPolls) out += Alert.Finished(c.key, c.title)
            }
            last[c.key] = c
        }
        for (key in last.keys - seen) {
            if (last[key]?.status == WAITING) out += Alert.Answered(key)
            last.remove(key)
        }
        primed = true
        return out
    }

    /** Forget everything (e.g. after signing in again): the next snapshot is a fresh start. */
    fun reset() {
        last.clear()
        primed = false
    }

    companion object {
        const val WAITING = "waiting"
        const val IDLE = "idle"
        val BUSY = setOf("working", "starting")
    }
}
