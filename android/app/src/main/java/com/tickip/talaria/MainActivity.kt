package com.tickip.talaria

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Message
import android.provider.MediaStore
import android.provider.Settings
import android.util.Base64
import android.view.View
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import java.io.File

/**
 * A full-screen WebView around the Hermes web app (or Talaria).
 *
 * What it adds over a browser tab: one icon that always reopens the same
 * session, the last page restored after Android kills the app, picture
 * uploads, downloads that carry the login cookie, and the back button.
 * It also updates itself: a bar at the top offers a newer build of this app
 * from GitHub (the page itself comes from the server and is not affected).
 */
class MainActivity : Activity() {

    companion object {
        const val ACTION_SERVER_CHANGED = "com.tickip.talaria.SERVER_CHANGED"
        const val ACTION_RELOAD = "com.tickip.talaria.RELOAD"
        const val ACTION_OPEN_CHAT = "com.tickip.talaria.OPEN_CHAT"
        const val ACTION_CHECK_UPDATE = "com.tickip.talaria.CHECK_UPDATE"
        const val ACTION_INSTALL_UPDATE = "com.tickip.talaria.INSTALL_UPDATE"
        const val EXTRA_CHAT = "chat"

        /** How long "You're up to date" and "Couldn't check" stay on the bar. */
        private const val MESSAGE_MS = 4000L
        private const val REQ_FILES = 10
        private const val REQ_AUDIO = 11
        private const val REQ_NOTIFY = 12

        /** The app is on screen (the watcher skips notifications for what you can already see). */
        @Volatile
        var visible = false
            private set
    }

    private lateinit var prefs: Prefs
    private lateinit var web: WebView
    private lateinit var progress: ProgressBar
    private lateinit var errorView: View
    private lateinit var errorDetail: TextView

    private var loadedServer: String? = null
    private lateinit var lock: AppLock
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var pendingPermission: PermissionRequest? = null

    private lateinit var updateBar: View
    private lateinit var updateText: TextView
    private lateinit var updateAction: Button
    private lateinit var updateDismiss: Button

    /** A "Check for updates" from the shortcut is showing "Checking…" on the bar. */
    private var manualCheckRunning = false

    /** Sent to Android's "Install unknown apps" screen; carry on when the user comes back. */
    private var waitingForInstallPermission = false

    /** A downloaded, checked APK held back until install permission is given. */
    private var readyApk: File? = null

    private val hideMessage = Runnable { showUpdateBarIfNeeded() }

    private val installListener = object : UpdateInstall.Listener {
        override fun onProgress(percent: Int) {
            val text = if (percent < 0) getString(R.string.update_downloading)
            else getString(R.string.update_downloading_percent, percent)
            showBar(text, action = R.string.update_cancel, dismiss = false)
        }

        override fun onDone(result: UpdateInstall.Result) {
            if (isFinishing || isDestroyed) return
            when (result) {
                is UpdateInstall.Result.Ready -> install(result.file)
                is UpdateInstall.Result.Failed -> showBar(getString(result.messageRes), action = R.string.update_download)
                UpdateInstall.Result.Cancelled -> showUpdateBarIfNeeded()
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = Prefs(this)
        setContentView(R.layout.activity_main)
        lock = AppLock(this, prefs)
        web = findViewById(R.id.web)
        progress = findViewById(R.id.progress)
        errorView = findViewById(R.id.error)
        errorDetail = findViewById(R.id.error_detail)
        findViewById<Button>(R.id.retry).setOnClickListener { retry() }
        findViewById<Button>(R.id.change_server).setOnClickListener { openSettings() }
        updateBar = findViewById(R.id.update_bar)
        updateText = findViewById(R.id.update_text)
        updateAction = findViewById(R.id.update_download)
        updateDismiss = findViewById(R.id.update_dismiss)
        updateAction.setOnClickListener { if (UpdateInstall.isRunning) UpdateInstall.cancel() else startUpdate() }
        updateDismiss.setOnClickListener { dismissUpdate() }

        configureWebView()

        // A fresh start: APKs from earlier updates are no longer needed.
        val restored = savedInstanceState != null
        if (!restored) UpdateInstall.cleanUp(this)
        showUpdateBarIfNeeded()
        // Re-attaches a download that was running while this screen was gone.
        UpdateInstall.listener = installListener
        // The automatic check runs in onResume, which follows at once.
        if (!restored) when (intent?.action) {
            ACTION_CHECK_UPDATE -> checkForUpdate(manual = true)
            ACTION_INSTALL_UPDATE -> startUpdate()
        }

        val server = prefs.serverUrl
        if (server == null) {
            openSettings()
            return
        }
        val chat = intent?.takeIf { it.action == ACTION_OPEN_CHAT }?.getStringExtra(EXTRA_CHAT)
        if (chat != null && chatUrl(chat) != null) {
            loadedServer = server
            openChat(chat)
        } else if (savedInstanceState != null && web.restoreState(savedInstanceState) != null) {
            loadedServer = server
        } else {
            loadStart(server)
        }
        setUpNotifications()
        handleShare(intent)
    }

    // ── notifications ──────────────────────────────────────────────────

    /** Ask once for permission to notify (Android 13+), then start the background watcher. */
    private fun setUpNotifications() {
        if (prefs.notify && !WatchService.canNotify(this) && !prefs.askedNotifyPermission && Build.VERSION.SDK_INT >= 33) {
            prefs.askedNotifyPermission = true
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQ_NOTIFY)
            return
        }
        WatchService.sync(this)
    }

    /** Talaria's address for one chat, or null when the app shows something without chat links. */
    private fun chatUrl(key: String): String? {
        val server = prefs.serverUrl ?: return null
        if (!server.contains("/dashboard-plugins/talaria/")) return null
        return server.substringBefore('#') + "#/s/" + Uri.encode(key)
    }

    private fun openChat(key: String) {
        WatchService.clearFor(this, key)
        val target = chatUrl(key) ?: return
        val current = web.url
        if (current != null && current.substringBefore('#') == target.substringBefore('#')) {
            hideError()
            web.evaluateJavascript("location.hash = ${jsString("#/s/" + Uri.encode(key))}", null)
        } else {
            hideError()
            web.loadUrl(target)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        when (intent.action) {
            ACTION_RELOAD -> retry()
            ACTION_SERVER_CHANGED -> {
                prefs.serverUrl?.let { loadStart(it, ignoreLast = true) }
                setUpNotifications()
            }
            ACTION_OPEN_CHAT -> intent.getStringExtra(EXTRA_CHAT)?.let { openChat(it) }
            Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE -> handleShare(intent)
            ACTION_CHECK_UPDATE -> checkForUpdate(manual = true)
            ACTION_INSTALL_UPDATE -> startUpdate()
        }
    }

    override fun onStart() {
        super.onStart()
        lock.onShown()
    }

    override fun onStop() {
        lock.onHidden()
        super.onStop()
    }

    override fun onResume() {
        super.onResume()
        visible = true
        web.onResume()
        WatchService.sync(this)
        resumeUpdate()
        val server = prefs.serverUrl
        if (server != null && Prefs.origin(server) != Prefs.origin(loadedServer)) loadStart(server, ignoreLast = true)
    }

    override fun onPause() {
        visible = false
        // Keep JS timers running: the page keeps its live connection while backgrounded
        // and re-syncs itself when it becomes visible again.
        web.onPause()
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    override fun onDestroy() {
        if (UpdateInstall.listener === installListener) UpdateInstall.listener = null
        updateBar.removeCallbacks(hideMessage)
        web.destroy()
        super.onDestroy()
    }

    @Deprecated("Activity back handling; targetSdk 34 still delivers it")
    override fun onBackPressed() {
        when {
            lock.locked -> moveTaskToBack(true)
            errorView.visibility == View.VISIBLE && web.canGoBack() -> { hideError(); web.goBack() }
            web.canGoBack() -> web.goBack()
            // Keep the app (and its connection) alive instead of finishing it.
            else -> moveTaskToBack(true)
        }
    }

    // ── loading ────────────────────────────────────────────────────────

    private fun loadStart(server: String, ignoreLast: Boolean = false) {
        loadedServer = server
        hideError()
        val last = prefs.lastUrl
        val target = if (!ignoreLast && last != null && Prefs.origin(last) == Prefs.origin(server)) last else server
        web.loadUrl(target)
    }

    private fun retry() {
        hideError()
        val current = web.url
        if (current.isNullOrEmpty() || current == "about:blank") prefs.serverUrl?.let { loadStart(it) } else web.reload()
    }

    private fun openSettings() {
        startActivity(Intent(this, SettingsActivity::class.java))
    }

    private fun isInternal(url: String?): Boolean =
        url != null && Prefs.origin(url) != null && Prefs.origin(url) == Prefs.origin(prefs.serverUrl)

    private fun openExternally(uri: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, "No app can open $uri", Toast.LENGTH_SHORT).show()
        }
    }

    private fun showError(detail: String) {
        errorDetail.text = "${prefs.serverUrl}\n$detail"
        errorView.visibility = View.VISIBLE
    }

    private fun hideError() {
        errorView.visibility = View.GONE
    }

    // ── newer version of this app on GitHub ────────────────────────────

    /** Back in the app: carry on after the install-permission screen, refresh the bar, check (gated). */
    private fun resumeUpdate() {
        if (waitingForInstallPermission) {
            waitingForInstallPermission = false
            val apk = readyApk
            readyApk = null
            if (packageManager.canRequestPackageInstalls()) {
                if (apk != null && apk.exists()) install(apk) else startUpdate()
                return
            }
        }
        if (!isBarBusy()) showUpdateBarIfNeeded()
        checkForUpdate(manual = false)
    }

    private fun isBarBusy() = manualCheckRunning || UpdateInstall.isRunning

    /**
     * Ask GitHub for version.json on a background thread. Automatic checks run at most
     * once an hour and fail silently; a [manual] one (the shortcut) always runs, shows
     * "Checking…", then the result, and brings back a dismissed version.
     */
    private fun checkForUpdate(manual: Boolean) {
        val now = System.currentTimeMillis()
        if (!UpdateCheck.isDue(now, prefs.lastUpdateCheck, manual)) return
        if (manual && UpdateInstall.isRunning) return
        prefs.lastUpdateCheck = now
        if (manual) {
            manualCheckRunning = true
            showBar(getString(R.string.update_checking), action = null, dismiss = false)
        }
        UpdateCheck.request(prefs) { remote ->
            if (isFinishing || isDestroyed) return@request
            if (manual) manualCheckRunning = false
            if (UpdateInstall.isRunning || manualCheckRunning) return@request
            when {
                !manual -> showUpdateBarIfNeeded()
                remote == null -> showMessage(getString(R.string.update_check_failed))
                remote.versionCode > BuildConfig.VERSION_CODE -> {
                    prefs.dismissedVersionCode = 0
                    showUpdateBarIfNeeded()
                }
                else -> showMessage(getString(R.string.update_up_to_date, BuildConfig.VERSION_NAME))
            }
        }
    }

    private fun showUpdateBarIfNeeded() {
        updateBar.removeCallbacks(hideMessage)
        val code = prefs.availableVersionCode
        val name = prefs.availableVersionName
        if (name != null && UpdateCheck.shouldShow(code, BuildConfig.VERSION_CODE, prefs.dismissedVersionCode)) {
            showBar(getString(R.string.update_available, name), action = R.string.update_download)
        } else {
            updateBar.visibility = View.GONE
        }
    }

    /** The bar with [text], an optional action button ([action] = its label) and the × when [dismiss]. */
    private fun showBar(text: String, action: Int?, dismiss: Boolean = true) {
        updateBar.removeCallbacks(hideMessage)
        updateText.text = text
        if (action != null) updateAction.setText(action)
        updateAction.visibility = if (action != null) View.VISIBLE else View.GONE
        updateDismiss.visibility = if (dismiss) View.VISIBLE else View.GONE
        updateBar.visibility = View.VISIBLE
    }

    /** A short note on the bar that goes away by itself. */
    private fun showMessage(text: String) {
        showBar(text, action = null)
        updateBar.postDelayed(hideMessage, MESSAGE_MS)
    }

    /** × on the bar: hide it until a newer version than this one is posted. */
    private fun dismissUpdate() {
        prefs.dismissedVersionCode = prefs.availableVersionCode
        updateBar.removeCallbacks(hideMessage)
        updateBar.visibility = View.GONE
    }

    /** "Update": download, check and install; asks for install permission first if needed. */
    private fun startUpdate() {
        if (UpdateInstall.isRunning) return
        if (!packageManager.canRequestPackageInstalls()) {
            askInstallPermission()
            return
        }
        showBar(getString(R.string.update_downloading), action = R.string.update_cancel, dismiss = false)
        UpdateInstall.start(this)
    }

    /** Android's own install screen; the user confirms there (it cannot be skipped for a sideloaded app). */
    private fun install(apk: File) {
        if (!packageManager.canRequestPackageInstalls()) {
            readyApk = apk
            askInstallPermission()
            return
        }
        try {
            startActivity(UpdateInstall.installIntent(this, apk))
            showUpdateBarIfNeeded()
        } catch (_: Exception) {
            showBar(getString(R.string.update_no_installer), action = R.string.update_download)
        }
    }

    /** Android asks once per app: "Install unknown apps" for Talaria. */
    private fun askInstallPermission() {
        Toast.makeText(this, R.string.update_allow_installs, Toast.LENGTH_LONG).show()
        try {
            startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")))
            waitingForInstallPermission = true
        } catch (_: ActivityNotFoundException) {
            showBar(getString(R.string.update_no_installer), action = R.string.update_download)
        }
    }

    // ── WebView setup ──────────────────────────────────────────────────

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) WebView.setWebContentsDebuggingEnabled(true)
        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            @Suppress("DEPRECATION")
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = true
            builtInZoomControls = false
            allowFileAccess = false
            allowContentAccess = true
            userAgentString = "$userAgentString TalariaShell/${BuildConfig.VERSION_NAME}"
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true)
        web.addJavascriptInterface(DownloadBridge(), "TalariaShell")
        web.addJavascriptInterface(ShellBridge(), "TalariaNotify")

        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val uri = request.url
                return when {
                    isInternal(uri.toString()) -> false
                    uri.scheme == "http" || uri.scheme == "https" -> { openExternally(uri); true }
                    uri.scheme == "about" || uri.scheme == "data" || uri.scheme == "blob" -> false
                    else -> { openExternally(uri); true }
                }
            }

            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                progress.visibility = View.VISIBLE
            }

            override fun onPageFinished(view: WebView, url: String?) {
                progress.visibility = View.GONE
                rememberUrl(url)
            }

            override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
                // Single-page apps change routes without page loads; remember those too.
                rememberUrl(url)
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) {
                    progress.visibility = View.GONE
                    showError(error.description?.toString() ?: "Connection failed")
                }
            }
        }

        web.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView, newProgress: Int) {
                progress.progress = newProgress
                if (newProgress >= 100) progress.visibility = View.GONE
            }

            override fun onShowFileChooser(
                webView: WebView,
                filePathCallback: ValueCallback<Array<Uri>>,
                fileChooserParams: FileChooserParams,
            ): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = filePathCallback
                val intent = fileChooserParams.createIntent().apply {
                    if (fileChooserParams.mode == FileChooserParams.MODE_OPEN_MULTIPLE) {
                        putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                    }
                }
                return try {
                    startActivityForResult(Intent.createChooser(intent, null), REQ_FILES)
                    true
                } catch (_: ActivityNotFoundException) {
                    fileCallback = null
                    false
                }
            }

            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread {
                    val wantsAudio = request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                    if (!wantsAudio) {
                        request.deny()
                    } else if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                        request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                    } else {
                        pendingPermission = request
                        requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), REQ_AUDIO)
                    }
                }
            }

            /** window.open / target=_blank: same-server pages load here, others go to the browser. */
            override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
                val probe = WebView(this@MainActivity)
                probe.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(v: WebView, request: WebResourceRequest): Boolean {
                        val url = request.url
                        if (isInternal(url.toString())) web.loadUrl(url.toString()) else openExternally(url)
                        v.destroy()
                        return true
                    }
                }
                val transport = resultMsg.obj as WebView.WebViewTransport
                transport.webView = probe
                resultMsg.sendToTarget()
                return true
            }
        }

        web.setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            val name = URLUtil.guessFileName(url, contentDisposition, mimeType)
            when {
                url.startsWith("blob:") -> downloadBlob(url, name, mimeType)
                url.startsWith("data:") -> saveDataUrl(url, name)
                else -> downloadHttp(url, userAgent, name, mimeType)
            }
        }
    }

    private fun rememberUrl(url: String?) {
        if (url != null && isInternal(url)) prefs.lastUrl = url
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (lock.onActivityResult(requestCode, resultCode)) return
        if (requestCode == REQ_FILES) {
            val callback = fileCallback
            fileCallback = null
            if (callback == null) return
            val uris = mutableListOf<Uri>()
            if (resultCode == RESULT_OK && data != null) {
                val clip = data.clipData
                if (clip != null) for (i in 0 until clip.itemCount) uris.add(clip.getItemAt(i).uri)
                else data.data?.let { uris.add(it) }
            }
            callback.onReceiveValue(if (uris.isEmpty()) null else uris.toTypedArray())
            return
        }
        super.onActivityResult(requestCode, resultCode, data)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        if (requestCode == REQ_NOTIFY) {
            WatchService.sync(this)
            return
        }
        if (requestCode == REQ_AUDIO) {
            val request = pendingPermission
            pendingPermission = null
            if (request != null) {
                if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) {
                    request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                } else request.deny()
            }
            return
        }
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    }

    // ── downloads ──────────────────────────────────────────────────────

    /** Regular links: Android's download manager, carrying the login cookie. */
    private fun downloadHttp(url: String, userAgent: String?, name: String, mimeType: String?) {
        try {
            val request = DownloadManager.Request(Uri.parse(url)).apply {
                CookieManager.getInstance().getCookie(url)?.let { addRequestHeader("Cookie", it) }
                userAgent?.let { addRequestHeader("User-Agent", it) }
                if (!mimeType.isNullOrEmpty()) setMimeType(mimeType)
                setTitle(name)
                setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
            }
            (getSystemService(DOWNLOAD_SERVICE) as DownloadManager).enqueue(request)
            Toast.makeText(this, "Downloading $name", Toast.LENGTH_SHORT).show()
        } catch (e: Exception) {
            Toast.makeText(this, "Download failed: ${e.message}", Toast.LENGTH_LONG).show()
        }
    }

    /** blob: URLs only exist inside the page, so the page reads them and hands us the bytes. */
    private fun downloadBlob(url: String, name: String, mimeType: String?) {
        val js = """
            (async () => {
              try {
                const blob = await (await fetch(${jsString(url)})).blob();
                const reader = new FileReader();
                reader.onloadend = () => TalariaShell.saveDataUrl(${jsString(name)}, ${jsString(mimeType ?: "")}, reader.result);
                reader.readAsDataURL(blob);
              } catch (e) { TalariaShell.failed(String(e)); }
            })();
        """.trimIndent()
        web.evaluateJavascript(js, null)
    }

    private fun saveDataUrl(dataUrl: String, name: String, mimeType: String? = null) {
        val comma = dataUrl.indexOf(',')
        if (comma < 0) return
        val meta = dataUrl.substring(5, comma)
        val mime = mimeType?.takeIf { it.isNotEmpty() } ?: meta.substringBefore(';').ifEmpty { "application/octet-stream" }
        val payload = dataUrl.substring(comma + 1)
        val bytes = if (meta.endsWith(";base64")) Base64.decode(payload, Base64.DEFAULT) else Uri.decode(payload).toByteArray()
        saveBytes(name, mime, bytes)
    }

    private fun saveBytes(name: String, mime: String, bytes: ByteArray) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, name)
                    put(MediaStore.Downloads.MIME_TYPE, mime)
                }
                val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                    ?: throw IllegalStateException("no Downloads folder")
                contentResolver.openOutputStream(uri)!!.use { it.write(bytes) }
            } else {
                @Suppress("DEPRECATION")
                val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                dir.mkdirs()
                File(dir, name).writeBytes(bytes)
            }
            Toast.makeText(this, "Saved $name to Downloads", Toast.LENGTH_SHORT).show()
        } catch (e: Exception) {
            Toast.makeText(this, "Could not save $name: ${e.message}", Toast.LENGTH_LONG).show()
        }
    }

    private fun jsString(s: String): String =
        "'" + s.replace("\\", "\\\\").replace("'", "\\'").replace("\n", "\\n") + "'"

    /** Talaria tells the shell which chat is open, so its notification can be cleared. */
    inner class ShellBridge {
        @JavascriptInterface
        fun chatOpened(key: String) {
            runOnUiThread { WatchService.clearFor(this@MainActivity, key) }
        }

        /** Talaria takes what was shared to it ("" when nothing is waiting). */
        @JavascriptInterface
        fun takeShare(): String {
            val s = pendingShare ?: return ""
            pendingShare = null
            return s
        }
    }

    // ── share to Talaria ───────────────────────────────────────────────

    @Volatile
    private var pendingShare: String? = null

    private fun handleShare(intent: Intent?) {
        if (!ShareReader.isShare(intent)) return
        val server = prefs.serverUrl
        if (server == null || !server.contains("/dashboard-plugins/talaria/")) {
            Toast.makeText(this, "Sharing works when the app opens Talaria (not the Hermes Webapp).", Toast.LENGTH_LONG).show()
            return
        }
        Toast.makeText(this, "Preparing what you shared…", Toast.LENGTH_SHORT).show()
        val shared = intent!!
        Thread {
            val json = runCatching { ShareReader.read(this, shared).toString() }.getOrNull()
            runOnUiThread {
                if (json == null) {
                    Toast.makeText(this, "Could not read what was shared", Toast.LENGTH_LONG).show()
                    return@runOnUiThread
                }
                pendingShare = json
                // Talaria listens for this and pulls the share; a page still loading pulls it on start.
                web.evaluateJavascript("window.dispatchEvent(new Event('talaria-share'))", null)
            }
        }.start()
    }

    inner class DownloadBridge {
        @JavascriptInterface
        fun saveDataUrl(name: String, mimeType: String, dataUrl: String) {
            runOnUiThread { this@MainActivity.saveDataUrl(dataUrl, name, mimeType) }
        }

        @JavascriptInterface
        fun failed(message: String) {
            runOnUiThread { Toast.makeText(this@MainActivity, "Download failed: $message", Toast.LENGTH_LONG).show() }
        }
    }
}
