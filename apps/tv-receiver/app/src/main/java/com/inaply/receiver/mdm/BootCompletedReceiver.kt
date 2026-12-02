package com.inaply.receiver.mdm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.inaply.receiver.ui.KioskBackdropActivity

/**
 * Automatically relaunches KioskBackdropActivity after device reboot or room power recovery.
 */
class BootCompletedReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val handler = BootAutoStartHandler {
            val launchIntent = Intent(context, KioskBackdropActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            }
            context.startActivity(launchIntent)
        }
        handler.handleAction(intent?.action)
    }
}
