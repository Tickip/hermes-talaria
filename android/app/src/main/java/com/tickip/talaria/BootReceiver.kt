package com.tickip.talaria

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Restarts the background watcher after the phone reboots or the app updates. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED -> WatchService.sync(context)
        }
    }
}
