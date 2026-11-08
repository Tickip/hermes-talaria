package com.tickip.talaria

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText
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

        fun save() {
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
    }
}
