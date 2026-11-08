package com.tickip.talaria

import android.content.Context
import android.net.Uri

/** Server address and the last page shown, so a cold start reopens where you were. */
class Prefs(context: Context) {
    private val sp = context.getSharedPreferences("talaria", Context.MODE_PRIVATE)

    var serverUrl: String?
        get() = sp.getString("server_url", null)
        set(value) = sp.edit().putString("server_url", value).remove("last_url").apply()

    var lastUrl: String?
        get() = sp.getString("last_url", null)
        set(value) = sp.edit().putString("last_url", value).apply()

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
