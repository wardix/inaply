package com.inaply.receiver.mdm

/**
 * Pure policy handler deciding whether a broadcast action should auto-launch KioskBackdropActivity.
 */
class BootAutoStartHandler(
    private val launchKiosk: () -> Unit
) {
    fun handleAction(action: String?): Boolean {
        if (action != ACTION_BOOT_COMPLETED) {
            return false
        }
        launchKiosk()
        return true
    }

    companion object {
        const val ACTION_BOOT_COMPLETED = "android.intent.action.BOOT_COMPLETED"
    }
}
