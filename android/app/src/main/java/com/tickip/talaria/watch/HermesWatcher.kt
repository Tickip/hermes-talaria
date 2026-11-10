package com.tickip.talaria.watch

import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

/**
 * Keeps one light connection to the Hermes dashboard and reports the running
 * chats every few seconds (and right after Hermes announces a change).
 *
 * It only reads `session.active_list`. It does not declare that it can answer
 * prompts, so Hermes never sends approvals here: those stay with the app.
 *
 * All state lives on one thread; callbacks run on it too.
 */
class HermesWatcher(
    /** Dashboard root, e.g. "http://192.0.2.5:9119/" (trailing slash optional). */
    base: String,
    /** The dashboard login cookie, as the WebView stores it. */
    private val cookie: () -> String?,
    private val listener: Listener,
    private val pollMs: Long = 10_000,
    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .pingInterval(30, TimeUnit.SECONDS)
        .build(),
) {
    enum class State { CONNECTING, WATCHING, SIGNED_OUT, OFFLINE, STOPPED }

    interface Listener {
        fun onChats(chats: List<LiveChat>)
        fun onState(state: State, detail: String)

        /** Hermes pushed something that may change a chat; a check follows in under a second. */
        fun onActivity() {}
    }

    private val root = base.trimEnd('/') + "/"
    private val exec = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "hermes-watcher").apply { isDaemon = true } }

    private var ws: WebSocket? = null
    private var generation = 0
    private var pollTask: ScheduledFuture<*>? = null
    private var retryTask: ScheduledFuture<*>? = null
    private var soonTask: ScheduledFuture<*>? = null
    private var attempt = 0
    private var nextId = 1
    private var pendingId: String? = null
    private var pendingSince = 0L
    private var stopped = false
    var state = State.STOPPED
        private set

    fun start() {
        if (exec.isShutdown) return
        exec.execute { if (!stopped && ws == null && retryTask == null) connect() }
    }

    /** Network came back or the app was opened: try again right away. */
    fun nudge() {
        if (exec.isShutdown) return
        exec.execute { nudgeNow() }
    }

    private fun nudgeNow() {
        if (stopped) return
        if (state == State.WATCHING) pollNow() else {
            retryTask?.cancel(false); retryTask = null
            attempt = 0
            teardown()
            connect()
        }
    }

    fun stop() {
        if (exec.isShutdown) return
        exec.execute {
            stopped = true
            teardown()
            retryTask?.cancel(false)
            setState(State.STOPPED, "")
        }
        exec.shutdown()
    }

    // ── connection ─────────────────────────────────────────────────────

    private fun connect() {
        retryTask = null
        setState(State.CONNECTING, "")
        val gen = ++generation
        val req = Request.Builder()
            .url(root + "api/auth/ws-ticket")
            .post(ByteArray(0).toRequestBody("application/json".toMediaType()))
            .apply { cookie()?.takeIf { it.isNotBlank() }?.let { header("Cookie", it) } }
            .build()
        client.newCall(req).enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) = exec.execute {
                if (gen == generation) offline(e.message ?: "Can't reach Hermes")
            }

            override fun onResponse(call: Call, response: Response) {
                val code = response.code
                val body = response.use { runCatching { it.body?.string() }.getOrNull() }
                exec.execute {
                    if (gen != generation || stopped) return@execute
                    when {
                        code == 401 || code == 403 -> {
                            setState(State.SIGNED_OUT, "Open Talaria and sign in")
                            schedule(60_000)
                        }
                        code !in 200..299 -> offline("Hermes answered $code")
                        else -> {
                            val ticket = runCatching { JSONObject(body ?: "").getString("ticket") }.getOrNull()
                            if (ticket == null) offline("Unexpected answer from Hermes") else openSocket(gen, ticket)
                        }
                    }
                }
            }
        })
    }

    private fun openSocket(gen: Int, ticket: String) {
        val wsUrl = root.replaceFirst(Regex("^http"), "ws") + "api/ws?ticket=" + java.net.URLEncoder.encode(ticket, "UTF-8")
        ws = client.newWebSocket(Request.Builder().url(wsUrl).build(), object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) = exec.execute {
                if (gen != generation) return@execute
                attempt = 0
                setState(State.WATCHING, "")
                pollTask = exec.scheduleWithFixedDelay({ poll() }, 0, pollMs, TimeUnit.MILLISECONDS)
            }

            override fun onMessage(webSocket: WebSocket, text: String) = exec.execute {
                if (gen == generation) receive(text)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = exec.execute {
                if (gen == generation) offline("Connection closed")
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = exec.execute {
                if (gen == generation) offline(t.message ?: "Connection lost")
            }
        })
    }

    private fun offline(detail: String) {
        teardown()
        if (stopped) return
        setState(State.OFFLINE, detail)
        val delay = minOf(60_000L, 2_000L shl minOf(attempt, 5))
        attempt++
        schedule(delay)
    }

    private fun schedule(delayMs: Long) {
        retryTask?.cancel(false)
        retryTask = exec.schedule({ connect() }, delayMs, TimeUnit.MILLISECONDS)
    }

    private fun teardown() {
        generation++
        pollTask?.cancel(false); pollTask = null
        soonTask?.cancel(false); soonTask = null
        pendingId = null
        for (cb in askCallbacks.values.toList()) cb(null)
        askCallbacks.clear()
        ws?.cancel()
        ws = null
    }

    // ── what a waiting chat asks (read-only) ───────────────────────────

    private val askCallbacks = HashMap<String, (JSONObject?) -> Unit>()

    /**
     * The oldest open request of a running chat ({id, method, params}), or null.
     * `session.events.since` only reads: it does not join the chat, so Hermes
     * never routes the question here.
     */
    fun openRequest(liveId: String, callback: (JSONObject?) -> Unit) {
        if (exec.isShutdown || liveId.isBlank()) return callback(null)
        exec.execute {
            val socket = ws
            if (socket == null || state != State.WATCHING) return@execute callback(null)
            val id = "a${nextId++}"
            askCallbacks[id] = callback
            val params = JSONObject().put("session_id", liveId).put("last_seen", Int.MAX_VALUE)
            val frame = JSONObject().put("jsonrpc", "2.0").put("id", id).put("method", "session.events.since").put("params", params)
            if (!socket.send(frame.toString() + "\n")) askCallbacks.remove(id)?.invoke(null)
            exec.schedule({ askCallbacks.remove(id)?.invoke(null) }, 10, TimeUnit.SECONDS)
        }
    }

    // ── polling ────────────────────────────────────────────────────────

    private fun poll() {
        val socket = ws ?: return
        if (pendingId != null) {
            // Unanswered for a long time: the socket is probably dead.
            if (System.currentTimeMillis() - pendingSince > maxOf(30_000L, pollMs * 3)) offline("Hermes stopped answering")
            return
        }
        val id = "w${nextId++}"
        pendingId = id
        pendingSince = System.currentTimeMillis()
        val frame = JSONObject().put("jsonrpc", "2.0").put("id", id).put("method", "session.active_list").put("params", JSONObject())
        if (!socket.send(frame.toString() + "\n")) offline("Connection lost")
    }

    private fun pollNow() {
        soonTask?.cancel(false)
        soonTask = exec.schedule({ poll() }, 0, TimeUnit.MILLISECONDS)
    }

    private fun pollSoon() {
        if (soonTask?.isDone == false) return
        soonTask = exec.schedule({ poll() }, 800, TimeUnit.MILLISECONDS)
    }

    private fun receive(text: String) {
        for (line in text.split('\n')) {
            if (line.isBlank()) continue
            val msg = runCatching { JSONObject(line) }.getOrNull() ?: continue
            when {
                msg.optString("method") == "event" -> {
                    val type = msg.optJSONObject("params")?.optString("type") ?: ""
                    if (type.startsWith("session") || type == "message.complete" || type.startsWith("approval") ||
                        type.startsWith("clarify") || type.startsWith("sudo") || type.startsWith("secret")
                    ) {
                        listener.onActivity()
                        pollSoon()
                    }
                }
                msg.has("id") && askCallbacks.containsKey(msg.optString("id")) -> {
                    val cb = askCallbacks.remove(msg.optString("id"))
                    cb?.invoke(msg.optJSONObject("result")?.optJSONArray("open_requests")?.optJSONObject(0))
                }
                msg.has("id") && msg.optString("id") == pendingId -> {
                    pendingId = null
                    val sessions = msg.optJSONObject("result")?.optJSONArray("sessions") ?: continue
                    listener.onChats(parse(sessions))
                }
            }
        }
    }

    private fun setState(s: State, detail: String) {
        if (state == s && s != State.OFFLINE) return
        state = s
        listener.onState(s, detail)
    }

    companion object {
        fun parse(sessions: org.json.JSONArray): List<LiveChat> = (0 until sessions.length()).mapNotNull { i ->
            val r = sessions.optJSONObject(i) ?: return@mapNotNull null
            val key = r.optString("session_key").ifBlank { r.optString("id") }
            if (key.isBlank()) return@mapNotNull null
            LiveChat(
                key = key,
                status = r.optString("status").ifBlank { "idle" },
                title = if (r.isNull("title")) "" else r.optString("title"),
                messageCount = if (r.has("message_count")) r.optInt("message_count", -1) else -1,
                liveId = r.optString("id"),
            )
        }
    }
}
