package com.tickip.talaria

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.view.View
import android.widget.RemoteViews
import com.tickip.talaria.watch.LiveChat
import com.tickip.talaria.watch.WidgetSummary
import org.json.JSONArray
import org.json.JSONObject
import java.text.DateFormat
import java.util.Date

/**
 * Home-screen widget: what needs you and what Hermes is working on, up to
 * three chats (tap one to open it). Filled in by the background watcher, so
 * it stays current only while notifications are on.
 */
class TalariaWidget : AppWidgetProvider() {

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = render(context)

    companion object {
        private const val KEY = "widget_state"
        private val LINE_IDS = intArrayOf(R.id.widget_line1, R.id.widget_line2, R.id.widget_line3)

        /** New chat states from the watcher. Only redraws when something visible changed (or a minute passed). */
        fun update(context: Context, chats: List<LiveChat>) {
            val lines = WidgetSummary.lines(chats)
            val state = JSONObject()
                .put("headline", WidgetSummary.headline(chats))
                .put("lines", JSONArray(lines.map { JSONObject().put("key", it.key).put("title", it.title).put("needs", it.needsYou) }))
                .put("problem", "")
            save(context, state)
        }

        /** The watcher can't reach Hermes, or is signed out: say so instead of showing stale chats as current. */
        fun problem(context: Context, text: String) {
            val prev = load(context) ?: JSONObject().put("headline", "").put("lines", JSONArray())
            save(context, prev.put("problem", text))
        }

        private fun save(context: Context, state: JSONObject) {
            val sp = context.getSharedPreferences("talaria", Context.MODE_PRIVATE)
            val old = sp.getString(KEY, null)?.let { runCatching { JSONObject(it) }.getOrNull() }
            val sameContent = old != null && old.optString("headline") == state.optString("headline") &&
                old.optString("lines") == state.optJSONArray("lines")?.toString() && old.optString("problem") == state.optString("problem")
            val now = System.currentTimeMillis()
            if (sameContent && now - (old?.optLong("at") ?: 0) < 60_000) return
            state.put("at", now)
            sp.edit().putString(KEY, state.toString()).apply()
            render(context)
        }

        private fun load(context: Context): JSONObject? =
            context.getSharedPreferences("talaria", Context.MODE_PRIVATE).getString(KEY, null)?.let { runCatching { JSONObject(it) }.getOrNull() }

        fun render(context: Context) {
            val manager = AppWidgetManager.getInstance(context) ?: return
            val ids = manager.getAppWidgetIds(ComponentName(context, TalariaWidget::class.java))
            if (ids.isEmpty()) return
            val views = RemoteViews(context.packageName, R.layout.widget_talaria)
            val state = load(context)
            val prefs = Prefs(context)
            views.setOnClickPendingIntent(R.id.widget_root, openApp(context, null, 0))
            val lines = state?.optJSONArray("lines") ?: JSONArray()
            for ((i, id) in LINE_IDS.withIndex()) {
                val line = lines.optJSONObject(i)
                if (line == null) {
                    views.setViewVisibility(id, View.GONE)
                    continue
                }
                val needs = line.optBoolean("needs")
                views.setTextViewText(id, (if (needs) "⚠  " else "⚙  ") + line.optString("title"))
                views.setTextColor(id, context.getColor(if (needs) R.color.accent else R.color.text))
                views.setViewVisibility(id, View.VISIBLE)
                views.setOnClickPendingIntent(id, openApp(context, line.optString("key"), 100 + i))
            }
            val problem = state?.optString("problem").orEmpty()
            val empty = when {
                !prefs.notify -> "Turn on notifications in Talaria's Server settings to fill this in."
                state == null -> "Waiting for Hermes…"
                problem.isNotEmpty() -> problem
                lines.length() == 0 -> "Nothing is running."
                else -> ""
            }
            views.setTextViewText(R.id.widget_empty, empty)
            views.setViewVisibility(R.id.widget_empty, if (empty.isEmpty()) View.GONE else View.VISIBLE)
            views.setTextViewText(R.id.widget_headline, if (problem.isNotEmpty()) "" else state?.optString("headline").orEmpty())
            val at = state?.optLong("at") ?: 0
            views.setTextViewText(R.id.widget_updated, if (at > 0) "Updated ${DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(at))}" else "")
            manager.updateAppWidget(ids, views)
        }

        private fun openApp(context: Context, chat: String?, requestCode: Int): PendingIntent {
            val intent = Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            if (chat != null) intent.setAction(MainActivity.ACTION_OPEN_CHAT).putExtra(MainActivity.EXTRA_CHAT, chat)
            return PendingIntent.getActivity(context, requestCode, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        }
    }
}
