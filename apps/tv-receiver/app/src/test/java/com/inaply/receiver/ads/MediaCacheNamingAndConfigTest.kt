package com.inaply.receiver.ads

import com.inaply.receiver.config.ReceiverConfig
import com.inaply.receiver.config.ReceiverConfigResolver
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class MediaCacheNamingAndConfigTest {

    @Test
    fun `cacheFilenameFor preserves allowed image and video extensions and blocks path traversal`() {
        assertEquals(
            "ad-1.mp4",
            MediaCacheNaming.cacheFilenameFor("ad-1", "http://192.168.10.1/assets/promo.mp4?v=2")
        )
        assertEquals(
            "ad-2.webm",
            MediaCacheNaming.cacheFilenameFor("ad-2", "http://192.168.10.1/assets/promo.webm")
        )
        assertEquals(
            "ad-3.jpg",
            MediaCacheNaming.cacheFilenameFor("ad-3", "http://192.168.10.1/assets/banner.jpeg")
        )
        assertEquals(
            "ad-4.png",
            MediaCacheNaming.cacheFilenameFor("ad-4", "http://192.168.10.1/assets/logo.png#top")
        )
        assertEquals(
            "ad-5.webp",
            MediaCacheNaming.cacheFilenameFor("ad-5", "http://192.168.10.1/assets/hero", "image/webp")
        )

        val traversalSafe = MediaCacheNaming.cacheFilenameFor(
            "../../etc/passwd",
            "http://192.168.10.1/assets/evil.sh"
        )
        assertFalse(traversalSafe.contains(".."))
        assertFalse(traversalSafe.contains("/"))
        assertFalse(traversalSafe.contains("\\"))
        assertTrueExtensionAllowed(traversalSafe)
    }

    @Test
    fun `ReceiverConfigResolver prioritizes MDM managed values over local fallback and defaults`() {
        val resolvedFromMdm = ReceiverConfigResolver.resolve(
            managedValues = mapOf(
                "gateway_base_url" to "http://10.20.0.5:8080/",
                "device_id" to "tv-505-suite"
            ),
            localValues = mapOf(
                "gateway_base_url" to "http://192.168.1.99:8080",
                "device_id" to "tv-local-1"
            )
        )
        assertEquals(
            ReceiverConfig(
                gatewayBaseUrl = "http://10.20.0.5:8080",
                deviceId = "tv-505-suite"
            ),
            resolvedFromMdm
        )

        val resolvedFromLocal = ReceiverConfigResolver.resolve(
            managedValues = mapOf("gateway_base_url" to "  ", "device_id" to null),
            localValues = mapOf(
                "gateway_base_url" to "http://192.168.50.10:8080",
                "device_id" to "tv-302-main"
            )
        )
        assertEquals(
            ReceiverConfig(
                gatewayBaseUrl = "http://192.168.50.10:8080",
                deviceId = "tv-302-main"
            ),
            resolvedFromLocal
        )

        val resolvedDefaults = ReceiverConfigResolver.resolve(
            managedValues = emptyMap(),
            localValues = emptyMap()
        )
        assertEquals(
            ReceiverConfig(
                gatewayBaseUrl = "http://192.168.10.1:8080",
                deviceId = "tv-301-main"
            ),
            resolvedDefaults
        )
    }

    private fun assertTrueExtensionAllowed(filename: String) {
        val ext = filename.substringAfterLast('.', "")
        assertFalse(ext.isBlank())
        assertEquals(true, ext in setOf("mp4", "webm", "jpg", "png", "webp"))
    }
}
