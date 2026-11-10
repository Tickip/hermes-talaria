package com.tickip.talaria.watch

import org.json.JSONObject

/**
 * A short, read-only summary of what Hermes is waiting on, for the notification.
 * Never a way to answer: the full request is read in the app before deciding.
 */
object AskPreview {
    private const val MAX = 160

    /** [request] is one entry of `open_requests` ({id, method, params}). */
    fun describe(request: JSONObject?): Preview? {
        if (request == null) return null
        val p = request.optJSONObject("params") ?: JSONObject()
        fun s(key: String) = if (p.isNull(key)) "" else p.optString(key).trim()
        return when (request.optString("method")) {
            "approval" -> {
                val command = firstLine(s("command"))
                val why = firstLine(s("description"))
                Preview("Approve: ${why.ifBlank { "run a command" }}", command.ifBlank { why })
            }
            "clarify" -> {
                val qs = p.optJSONArray("questions")
                val first = qs?.optJSONObject(0)?.let { if (it.isNull("question")) "" else it.optString("question") } ?: ""
                val count = qs?.length() ?: 0
                Preview(if (count > 1) "Hermes has $count questions" else "Hermes has a question", firstLine(first.ifBlank { s("question") }))
            }
            "sudo", "display.install.sudo" -> Preview("Sudo password needed", firstLine(s("command")))
            "secret" -> Preview("A secret is needed", firstLine(s("prompt").ifBlank { s("env_var") }))
            "vault.unlock_prompt" -> Preview("Password manager is locked", firstLine(s("display_name").ifBlank { s("backend") }))
            "vault.code" -> Preview("One-time code needed", firstLine(listOf(s("site"), s("hint")).filter { it.isNotBlank() }.joinToString(" — ")))
            else -> null
        }
    }

    private fun firstLine(text: String): String {
        val line = text.lineSequence().map { it.trim() }.firstOrNull { it.isNotEmpty() } ?: ""
        val more = text.trim().contains('\n')
        val cut = if (line.length > MAX) line.take(MAX - 1).trimEnd() + "…" else line
        return if (more && !cut.endsWith("…")) "$cut …" else cut
    }

    data class Preview(val heading: String, val detail: String)
}
