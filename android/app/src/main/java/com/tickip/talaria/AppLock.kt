package com.tickip.talaria

import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import android.os.SystemClock
import android.annotation.TargetApi
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Optional lock: Talaria can approve commands on your server, so it can ask
 * for your fingerprint, face or screen lock before showing anything. Uses
 * Android's own prompt (no extra libraries). The connection to Hermes keeps
 * running underneath while locked, so notifications still arrive.
 */
class AppLock(private val activity: Activity, private val prefs: Prefs) {

    companion object {
        const val REQ_CONFIRM = 21

        /** Whether this phone has a screen lock at all (the lock can't work without one). */
        fun deviceSecure(context: Context): Boolean =
            context.getSystemService(KeyguardManager::class.java)?.isDeviceSecure == true
    }

    private var overlay: View? = null
    private var prompting = false
    /** Elapsed-realtime when the app was last in use (so a short switch-away doesn't re-lock). */
    private var lastUsed = 0L
    private var unlockedOnce = false

    val locked: Boolean get() = overlay != null

    /** Call when the app leaves the screen. */
    fun onHidden() {
        if (!locked) lastUsed = SystemClock.elapsedRealtime()
    }

    /** Call when the app comes on screen: locks (and asks) if it has been away long enough. */
    fun onShown() {
        if (!prefs.lockEnabled || !deviceSecure(activity)) {
            hide()
            return
        }
        val away = SystemClock.elapsedRealtime() - lastUsed
        if (!unlockedOnce || away >= prefs.lockAfterMs) show()
        if (locked) ask()
    }

    private fun show() {
        if (overlay != null) return
        val root = activity.findViewById<ViewGroup>(android.R.id.content)
        val panel = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(activity.getColor(R.color.bg))
            isClickable = true // swallow touches meant for the page underneath
            isFocusable = true
            val pad = (32 * resources.displayMetrics.density).toInt()
            setPadding(pad, pad, pad, pad)
            addView(TextView(activity).apply {
                text = "🔒  Talaria is locked"
                textSize = 22f
                setTextColor(activity.getColor(R.color.text))
                gravity = Gravity.CENTER
            })
            addView(TextView(activity).apply {
                text = "Unlock with your fingerprint, face or screen lock."
                textSize = 15f
                setTextColor(activity.getColor(R.color.text_dim))
                gravity = Gravity.CENTER
                setPadding(0, (12 * resources.displayMetrics.density).toInt(), 0, (24 * resources.displayMetrics.density).toInt())
            })
            addView(Button(activity).apply {
                text = "Unlock"
                setOnClickListener { ask() }
            })
        }
        root.addView(panel, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        overlay = panel
        if (Build.VERSION.SDK_INT >= 33) activity.setRecentsScreenshotEnabled(false)
    }

    private fun hide() {
        val v = overlay ?: return
        (v.parent as? ViewGroup)?.removeView(v)
        overlay = null
    }

    private fun unlocked() {
        prompting = false
        unlockedOnce = true
        lastUsed = SystemClock.elapsedRealtime()
        hide()
    }

    /** Shows Android's own unlock prompt. */
    fun ask() {
        if (prompting || !locked) return
        prompting = true
        if (Build.VERSION.SDK_INT >= 30) {
            val prompt = BiometricPrompt.Builder(activity)
                .setTitle("Unlock Talaria")
                .setSubtitle("It can approve commands on your Hermes server")
                .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK or BiometricManager.Authenticators.DEVICE_CREDENTIAL)
                .build()
            prompt.authenticate(CancellationSignal(), activity.mainExecutor, callback())
        } else if (Build.VERSION.SDK_INT == 29) {
            @Suppress("DEPRECATION")
            val prompt = BiometricPrompt.Builder(activity)
                .setTitle("Unlock Talaria")
                .setDeviceCredentialAllowed(true)
                .build()
            prompt.authenticate(CancellationSignal(), activity.mainExecutor, callback())
        } else {
            @Suppress("DEPRECATION")
            val intent: Intent? = activity.getSystemService(KeyguardManager::class.java)
                ?.createConfirmDeviceCredentialIntent("Unlock Talaria", "It can approve commands on your Hermes server")
            if (intent == null) unlocked() else activity.startActivityForResult(intent, REQ_CONFIRM)
        }
    }

    @TargetApi(29)
    private fun callback() = object : BiometricPrompt.AuthenticationCallback() {
        override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult?) = unlocked()
        override fun onAuthenticationError(errorCode: Int, errString: CharSequence?) {
            prompting = false // stays locked; the Unlock button asks again
        }
    }

    /** Result of the pre-Android-10 screen-lock confirmation. */
    fun onActivityResult(requestCode: Int, resultCode: Int): Boolean {
        if (requestCode != REQ_CONFIRM) return false
        if (resultCode == Activity.RESULT_OK) unlocked() else prompting = false
        return true
    }
}
