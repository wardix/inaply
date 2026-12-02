package com.inaply.receiver.network

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

class GatewaySyncClientHeartbeatTest {

    @Test
    fun `sendHeartbeat sends contract-compliant payload to tv heartbeat endpoint`() {
        var capturedUrl: String? = null
        var capturedBody: String? = null
        val client = GatewaySyncClient(
            gatewayBaseUrl = "http://192.168.10.1:8080",
            deviceId = "tv-301-main",
            postJson = { url, body ->
                capturedUrl = url
                capturedBody = body
                200
            }
        )

        val ok = client.sendHeartbeat(
            status = "mirroring",
            appVersion = "1.2.3",
            hdmiCecAttached = true
        )

        assertTrue(ok)
        assertEquals("http://192.168.10.1:8080/api/v1/tv/heartbeat", capturedUrl)
        val json = JSONObject(capturedBody!!)
        assertEquals("tv-301-main", json.getString("device_id"))
        assertEquals("mirroring", json.getString("status"))
        assertEquals("1.2.3", json.getString("app_version"))
        assertTrue(json.getBoolean("hdmi_cec_attached"))
    }

    @Test
    fun `sendHeartbeat handles network exception and non-2xx responses without throwing`() {
        val throwingClient = GatewaySyncClient(
            gatewayBaseUrl = "http://192.168.10.1:8080",
            deviceId = "tv-301-main",
            postJson = { _, _ -> throw IOException("gateway unreachable") }
        )
        assertFalse(
            throwingClient.sendHeartbeat(
                status = "idle",
                appVersion = "1.0.0",
                hdmiCecAttached = false
            )
        )

        val errorStatusClient = GatewaySyncClient(
            gatewayBaseUrl = "http://192.168.10.1:8080",
            deviceId = "tv-301-main",
            postJson = { _, _ -> 503 }
        )
        assertFalse(
            errorStatusClient.sendHeartbeat(
                status = "error",
                appVersion = "1.0.0",
                hdmiCecAttached = false
            )
        )
    }

    @Test
    fun `parseStateJson parses optional ota metadata and mirror session fields`() {
        val json = """
            {
              "room_number": "301",
              "device_id": "tv-301",
              "device_status": "mirroring",
              "mirror_session_id": "mir-99",
              "mirror_protocol": "airplay",
              "hotel_name": "Grand Inaply",
              "welcome_title": "Welcome",
              "welcome_subtitle": "",
              "wifi_ssid": "Hotel",
              "pairing_pin": "",
              "pairing_url": "",
              "active_paired_devices": 1,
              "reset_epoch": 2,
              "ota": {
                "version": "1.1.0",
                "apk_url": "http://192.168.10.1:8080/assets/receiver-1.1.0.apk",
                "sha256": "abc123def456"
              }
            }
        """.trimIndent()

        val state = GatewaySyncClient.parseStateJson(json)
        assertEquals("mirroring", state.deviceStatus)
        assertEquals("mir-99", state.mirrorSessionId)
        assertEquals("airplay", state.mirrorProtocol)
        assertEquals("1.1.0", state.ota?.version)
        assertEquals("http://192.168.10.1:8080/assets/receiver-1.1.0.apk", state.ota?.apkUrl)
        assertEquals("abc123def456", state.ota?.sha256)
    }
}
