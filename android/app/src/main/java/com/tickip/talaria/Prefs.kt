package com.tickip.talaria

import android.content.Context
import android.net.Uri

/** Server address, the last page shown (so a cold start reopens where you were), settings and the update check. */
class Prefs(context: Context) {
    private val sp = context.getSharedPreferences("talaria", Context.MODE_PRIVATE)

    var serverUrl: String?
        get() = sp.getString("server_url", null)
        set(value) = sp.edit().putString("server_url", value).remove("last_url").apply()

    var lastUrl: String?
        get() = sp.getString("last_url", null)
        set(value) = sp.edit().putString("last_url", value).apply()

    /** Ask for fingerprint / face / screen lock before showing the app. */
    var lockEnabled: Boolean
        get() = sp.getBoolean("lock_enabled", false)
        set(value) = sp.edit().putBoolean("lock_enabled", value).apply()

    /** How long the app may be away before it locks again (0 = every time). */
    var lockAfterMs: Long
        get() = sp.getLong("lock_after_ms", 60_000L)
        set(value) = sp.edit().putLong("lock_after_ms", value).apply()

    /** Notifications from a background watcher. */
    var notify: Boolean
        get() = sp.getBoolean("notify", true)
        set(value) = sp.edit().putBoolean("notify", value).apply()

    var notifyFinished: Boolean
        get() = sp.getBoolean("notify_finished", true)
        set(value) = sp.edit().putBoolean("notify_finished", value).apply()

    /** Asked for the notification permission once already. */
    var askedNotifyPermission: Boolean
        get() = sp.getBoolean("asked_notify_permission", false)
        set(value) = sp.edit().putBoolean("asked_notify_permission", value).apply()

    /** Hermes dashboard address the watcher talks to; empty = work it out from the server address. */
    var dashboardOverride: String
        get() = sp.getString("dashboard_url", "") ?: ""
        set(value) = sp.edit().putString("dashboard_url", value).apply()

    /** When the app last asked GitHub for a newer version (ms since epoch; 0 = never). */
    var lastUpdateCheck: Long
        get() = sp.getLong("update_checked_at", 0L)
        set(value) = sp.edit().putLong("update_checked_at", value).apply()

    /** The newest version seen on GitHub, kept so the bar can show between checks. */
    var availableVersionCode: Int
        get() = sp.getInt("update_code", 0)
        set(value) = sp.edit().putInt("update_code", value).apply()

    var availableVersionName: String?
        get() = sp.getString("update_name", null)
        set(value) = sp.edit().putString("update_name", value).apply()

    /** The version whose bar was dismissed; it stays hidden until a newer one is posted. */
    var dismissedVersionCode: Int
        get() = sp.getInt("update_dismissed", 0)
        set(value) = sp.edit().putInt("update_dismissed", value).apply()

    /** The dashboard the watcher should use, or null when there is no server yet. */
    val dashboardUrl: String?
        get() = dashboardOverride.takeIf { it.isNotBlank() }?.let { normalize(it) } ?: dashboardFor(serverUrl)

    companion object {
        /** "192.0.2.5:9120" → "http://192.0.2.5:9120/"; returns null when it is not a usable URL. */
        fun normalize(input: String): String? {
            var s = input.trim()
            if (s.isEmpty()) return null
            if (!s.contains("://")) s = "http://$s"
            val uri = Uri.parse(s)
            if (uri.scheme !in setOf("http", "https") || uri.host.isNullOrEmpty()) return null
            if (uri.path.isNullOrEmpty()) s += "/"
            return s
        }

        /**
         * Talaria lives inside the dashboard, so its address gives the dashboard
         * directly; for anything else (e.g. the Hermes Webapp on :9120) assume the
         * dashboard's usual port on the same machine.
         */
        fun dashboardFor(server: String?): String? {
            if (server == null) return null
            val i = server.indexOf("/dashboard-plugins/")
            if (i >= 0) return server.substring(0, i) + "/"
            val uri = Uri.parse(server)
            val host = uri.host ?: return null
            return "${uri.scheme ?: "http"}://$host:9119/"
        }

        /** scheme://host:port, used to decide what stays inside the app. */
        fun origin(url: String?): String? {
            if (url == null) return null
            val uri = Uri.parse(url)
            val scheme = uri.scheme ?: return null
            val host = uri.host ?: return null
            val port = if (uri.port != -1) uri.port else if (scheme == "https") 443 else 80
            return "$scheme://$host:$port".lowercase()
        }
    }
}
