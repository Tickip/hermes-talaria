package com.tickip.talaria

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.webkit.CookieManager
import com.tickip.talaria.watch.Alert
import com.tickip.talaria.watch.AskPreview
import com.tickip.talaria.watch.HermesWatcher
import com.tickip.talaria.watch.LiveChat
import com.tickip.talaria.watch.Transitions

/**
 * Watches Hermes in the background and notifies when a chat needs an answer
 * (approval, question, password) or a reply finishes.
 *
 * It talks to the dashboard directly over your network (the phone's VPN), using
 * the login the app already has. Nothing goes through Google or any other
 * service. Battery: the phone is kept awake only while Hermes is working on
 * something; otherwise it sleeps until Hermes pushes a change.
 */
class WatchService : Service(), HermesWatcher.Listener {

    companion object {
        private const val CH_SERVICE = "watching"
        private const val CH_NEEDS_YOU = "needs_you"
        private const val CH_FINISHED = "finished"
        private const val ID_SERVICE = 1
        private const val ACTION_NUDGE = "com.tickip.talaria.WATCH_NUDGE"

        /** Start, or poke, the watcher if notifications are on; stop it otherwise. */
        fun sync(context: Context) {
            val prefs = Prefs(context)
            val intent = Intent(context, WatchService::class.java)
            if (!prefs.notify || prefs.dashboardUrl == null || !canNotify(context)) {
                context.stopService(intent)
                return
            }
            intent.action = ACTION_NUDGE
            try {
                if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
            } catch (_: Exception) {
                // Android refuses background starts in some states; the next app open retries.
            }
        }

        fun canNotify(context: Context): Boolean =
            Build.VERSION.SDK_INT < 33 ||
                context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

        fun notificationId(key: String) = 1000 + (key.hashCode() and 0x3fffffff)

        /** Called when the app opens a chat: its notifications are no longer news. */
        fun clearFor(context: Context, key: String) {
            context.getSystemService(NotificationManager::class.java)?.cancel(notificationId(key))
        }
    }

    private lateinit var prefs: Prefs
    private lateinit var nm: NotificationManager
    private var watcher: HermesWatcher? = null
    private var watchedBase: String? = null
    private val transitions = Transitions()
    private val main = Handler(Looper.getMainLooper())
    private var wakeLock: PowerManager.WakeLock? = null
    private var awakeUntil = 0L
    private var netCallback: ConnectivityManager.NetworkCallback? = null
    private var statusText = "Connecting to Hermes…"

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        prefs = Prefs(this)
        // Initialise the WebView cookie store here, on the main thread; the watcher reads it later.
        runCatching { CookieManager.getInstance() }
        nm = getSystemService(NotificationManager::class.java)
        createChannels()
        wakeLock = getSystemService(PowerManager::class.java)
            ?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "talaria:watch")
            ?.apply { setReferenceCounted(false) }
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                watcher?.nudge()
            }
        }
        runCatching { getSystemService(ConnectivityManager::class.java)?.registerDefaultNetworkCallback(cb) }
            .onSuccess { netCallback = cb }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        goForeground()
        val base = prefs.dashboardUrl
        if (!prefs.notify || base == null) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (watcher == null || base != watchedBase) {
            watcher?.stop()
            transitions.reset()
            watchedBase = base
            watcher = HermesWatcher(base, cookie = { cookieFor(base) }, listener = this).also { it.start() }
        } else {
            watcher?.nudge()
        }
        return START_STICKY
    }

    override fun onDestroy() {
        watcher?.stop()
        watcher = null
        netCallback?.let { runCatching { getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(it) } }
        if (wakeLock?.isHeld == true) wakeLock?.release()
        super.onDestroy()
    }

    private fun cookieFor(base: String): String? =
        runCatching { CookieManager.getInstance().getCookie(base) }.getOrNull()

    // ── watcher callbacks (watcher thread) ─────────────────────────────

    override fun onChats(chats: List<LiveChat>) {
        // Hermes busy: stay awake so a question it asks mid-turn is noticed within seconds.
        if (chats.any { it.status in Transitions.BUSY }) stayAwake(30_000)
        TalariaWidget.update(this, chats)
        val alerts = transitions.update(chats)
        if (alerts.isNotEmpty()) main.post { show(alerts) }
    }

    override fun onActivity() = stayAwake(8_000)

    override fun onState(state: HermesWatcher.State, detail: String) {
        val text = when (state) {
            HermesWatcher.State.WATCHING -> "Watching Hermes for questions and finished replies"
            HermesWatcher.State.SIGNED_OUT -> "Signed out. Open Talaria and sign in to get notifications."
            HermesWatcher.State.OFFLINE -> "Can't reach Hermes right now; retrying. ${detail.take(80)}"
            HermesWatcher.State.CONNECTING -> "Connecting to Hermes…"
            HermesWatcher.State.STOPPED -> return
        }
        if (state == HermesWatcher.State.SIGNED_OUT) transitions.reset()
        when (state) {
            HermesWatcher.State.SIGNED_OUT -> TalariaWidget.problem(this, "Signed out. Open Talaria to sign in.")
            HermesWatcher.State.OFFLINE -> TalariaWidget.problem(this, "Can't reach Hermes right now.")
            else -> {}
        }
        main.post {
            statusText = text
            nm.notify(ID_SERVICE, serviceNotification())
        }
    }

    @Synchronized
    private fun stayAwake(ms: Long) {
        val lock = wakeLock ?: return
        val now = SystemClock.elapsedRealtime()
        val until = now + ms
        if (lock.isHeld && until <= awakeUntil) return
        awakeUntil = until
        lock.acquire(ms)
    }

    // ── notifications ──────────────────────────────────────────────────

    private fun show(alerts: List<Alert>) {
        for (a in alerts) {
            val id = notificationId(a.key)
            when (a) {
                is Alert.Answered -> {
                    waiting.remove(a.key)
                    nm.cancel(id)
                }
                is Alert.NeedsYou -> {
                    waiting.add(a.key)
                    if (!MainActivity.visible) {
                        post(id, CH_NEEDS_YOU, a.key, "Hermes needs you", titleOf(a.title), "Waiting for your answer: an approval, a question or a password.")
                        addPreview(id, a)
                    }
                }
                is Alert.Finished -> {
                    // Looking at the app already: the reply is on screen.
                    if (prefs.notifyFinished && !MainActivity.visible) post(id, CH_FINISHED, a.key, "Hermes finished", titleOf(a.title), "The reply is ready.")
                }
            }
        }
    }

    private fun titleOf(t: String) = t.ifBlank { "Untitled chat" }

    /** Chats with a "needs you" notification up (so a late preview never revives an answered one). */
    private val waiting = HashSet<String>()

    /** Swap the generic text for a short read-only summary of what is asked (no buttons: answer in the app). */
    private fun addPreview(id: Int, a: Alert.NeedsYou) {
        watcher?.openRequest(a.liveId) { request ->
            val preview = AskPreview.describe(request) ?: return@openRequest
            main.post {
                if (a.key !in waiting) return@post
                val body = listOf(preview.detail, "Open Talaria to read it in full before answering.").filter { it.isNotBlank() }.joinToString("\n")
                post(id, CH_NEEDS_YOU, a.key, preview.heading, titleOf(a.title), body, quiet = true)
            }
        }
    }

    private fun post(id: Int, channel: String, key: String, heading: String, chat: String, body: String, quiet: Boolean = false) {
        if (!canNotify(this)) return
        val n = builder(channel)
            .setSmallIcon(R.drawable.ic_notify)
            .setContentTitle("$heading · $chat")
            .setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setOnlyAlertOnce(quiet)
            .setContentIntent(openChat(key, id))
            .setCategory(if (channel == CH_NEEDS_YOU) Notification.CATEGORY_REMINDER else Notification.CATEGORY_MESSAGE)
            .build()
        nm.notify(id, n)
    }

    private fun openChat(key: String, requestCode: Int): PendingIntent {
        val intent = Intent(this, MainActivity::class.java)
            .setAction(MainActivity.ACTION_OPEN_CHAT)
            .putExtra(MainActivity.EXTRA_CHAT, key)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        return PendingIntent.getActivity(this, requestCode, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    private fun goForeground() {
        val n = serviceNotification()
        if (Build.VERSION.SDK_INT >= 34) startForeground(ID_SERVICE, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        else startForeground(ID_SERVICE, n)
    }

    private fun serviceNotification(): Notification {
        val open = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return builder(CH_SERVICE)
            .setSmallIcon(R.drawable.ic_notify)
            .setContentTitle("Talaria")
            .setContentText(statusText)
            .setOngoing(true)
            .setShowWhen(false)
            .setContentIntent(open)
            .build()
    }

    @Suppress("DEPRECATION")
    private fun builder(channel: String): Notification.Builder =
        if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, channel) else Notification.Builder(this)

    private fun createChannels() {
        if (Build.VERSION.SDK_INT < 26) return
        nm.createNotificationChannel(
            NotificationChannel(CH_NEEDS_YOU, "Hermes needs you", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "Approvals, questions and password prompts"
            },
        )
        nm.createNotificationChannel(
            NotificationChannel(CH_FINISHED, "Replies finished", NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "A chat finished working"
            },
        )
        nm.createNotificationChannel(
            NotificationChannel(CH_SERVICE, "Background connection", NotificationManager.IMPORTANCE_MIN).apply {
                description = "Shown while Talaria watches Hermes. You can hide this category."
                setShowBadge(false)
            },
        )
    }
}
