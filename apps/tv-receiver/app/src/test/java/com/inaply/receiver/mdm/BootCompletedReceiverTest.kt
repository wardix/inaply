package com.inaply.receiver.mdm

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BootCompletedReceiverTest {

    @Test
    fun `BootCompletedReceiver launches KioskBackdropActivity only for ACTION_BOOT_COMPLETED`() {
        var launchCount = 0
        val handler = BootAutoStartHandler { launchCount++ }

        // Non-boot or null intents must be ignored
        assertFalse(handler.handleAction(null))
        assertFalse(handler.handleAction(""))
        assertFalse(handler.handleAction("android.intent.action.MY_PACKAGE_REPLACED"))
        assertFalse(handler.handleAction("android.intent.action.SCREEN_ON"))
        assertEquals(0, launchCount)

        // Exact ACTION_BOOT_COMPLETED must trigger Kiosk launch
        assertTrue(handler.handleAction(BootAutoStartHandler.ACTION_BOOT_COMPLETED))
        assertEquals(1, launchCount)
    }
}
