package com.tickip.talaria

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText
import android.widget.Switch
import android.widget.TextView

class SettingsActivity : Activity() {
    private lateinit var prefs: Prefs

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_settings)
        prefs = Prefs(this)

        val url = findViewById<EditText>(R.id.url)
        val error = findViewById<TextView>(R.id.error)
        url.setText(prefs.serverUrl ?: "")

        fun host(): String {
            val current = Prefs.normalize(url.text.toString()) ?: Prefs.normalize(getString(R.string.settings_hint))!!
            return Uri.parse(current).host ?: "192.0.2.10"
        }
        findViewById<Button>(R.id.preset_webapp).setOnClickListener {
            url.setText("http://${host()}:9120/")
        }
        findViewById<Button>(R.id.preset_talaria).setOnClickListener {
            url.setText("http://${host()}:9119/dashboard-plugins/talaria/app/index.html")
        }

        val notify = findViewById<Switch>(R.id.notify)
        val finished = findViewById<Switch>(R.id.notify_finished)
        val dashboard = findViewById<EditText>(R.id.dashboard)
        notify.isChecked = prefs.notify
        finished.isChecked = prefs.notifyFinished
        finished.isEnabled = prefs.notify
        dashboard.setText(prefs.dashboardOverride)
        dashboard.hint = Prefs.dashboardFor(prefs.serverUrl) ?: "http://192.0.2.10:9119/"
        notify.setOnCheckedChangeListener { _, on ->
            prefs.notify = on
            finished.isEnabled = on
            if (on && !WatchService.canNotify(this) && Build.VERSION.SDK_INT >= 33) {
                requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
            }
            WatchService.sync(this)
            refreshStatus()
        }
        finished.setOnCheckedChangeListener { _, on -> prefs.notifyFinished = on }
        findViewById<Button>(R.id.battery).setOnClickListener { askBatteryExemption() }

        fun save() {
            prefs.dashboardOverride = dashboard.text.toString().trim().let { if (it.isEmpty()) "" else Prefs.normalize(it) ?: "" }
            val normalized = Prefs.normalize(url.text.toString())
            if (normalized == null) {
                error.text = "Enter an address like http://192.0.2.10:9120"
                error.visibility = View.VISIBLE
                return
            }
            prefs.serverUrl = normalized
            startActivity(
                Intent(this, MainActivity::class.java)
                    .setAction(MainActivity.ACTION_SERVER_CHANGED)
                    .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP),
            )
            finish()
        }
        findViewById<Button>(R.id.save).setOnClickListener { save() }
        url.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_DONE || actionId == EditorInfo.IME_ACTION_GO) {
                save(); true
            } else false
        }

        dashboard.setOnFocusChangeListener { _, focused ->
            if (!focused) {
                prefs.dashboardOverride = dashboard.text.toString().trim().let { if (it.isEmpty()) "" else Prefs.normalize(it) ?: "" }
                WatchService.sync(this)
            }
        }
    }

    override fun onResume() {
        super.onResume()
        refreshStatus()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        WatchService.sync(this)
        refreshStatus()
    }

    private fun ignoringBattery(): Boolean =
        getSystemService(PowerManager::class.java)?.isIgnoringBatteryOptimizations(packageName) == true

    @SuppressLint("BatteryLife")
    private fun askBatteryExemption() {
        if (ignoringBattery()) return
        val direct = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName"))
        try {
            startActivity(direct)
        } catch (_: Exception) {
            runCatching { startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) }
        }
    }

    private fun refreshStatus() {
        val status = findViewById<TextView>(R.id.notify_status)
        val battery = findViewById<Button>(R.id.battery)
        val on = prefs.notify
        status.visibility = View.GONE
        if (on && !WatchService.canNotify(this)) {
            status.text = getString(R.string.notify_denied)
            status.visibility = View.VISIBLE
        }
        battery.visibility = if (on) View.VISIBLE else View.GONE
        battery.isEnabled = !ignoringBattery()
        battery.text = getString(if (ignoringBattery()) R.string.notify_battery_done else R.string.notify_battery)
    }
}
