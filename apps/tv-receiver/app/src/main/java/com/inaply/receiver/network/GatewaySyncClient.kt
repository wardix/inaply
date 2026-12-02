package com.inaply.receiver.network

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

data class BackdropAd(
    val id: String,
    val title: String,
    val mediaUrl: String,
    val ctaUrl: String?,
    val durationSec: Int,
    val mimeType: String? = null
)

data class BackdropMessage(
    val id: String,
    val title: String,
    val body: String,
    val priority: String,
    val showAsOverlay: Boolean
)

data class OtaMetadata(
    val version: String,
    val apkUrl: String,
    val sha256: String
)

data class TVBackdropState(
    val roomNumber: String,
    val deviceId: String,
    val occupied: Boolean = false,
    val guestName: String = "",
    val hotelName: String,
    val welcomeTitle: String,
    val welcomeSubtitle: String,
    val wifiSsid: String,
    val pairingPin: String,
    val pairingUrl: String,
    val activePairedDevices: Int,
    val resetEpoch: Long,
    val mode: String = "room_tv",
    val orientation: String = "landscape",
    val deviceStatus: String = "idle",
    val mirrorSessionId: String? = null,
    val mirrorProtocol: String? = null,
    val ota: OtaMetadata? = null,
    val ads: List<BackdropAd> = emptyList(),
    val messages: List<BackdropMessage> = emptyList()
)

/**
 * Syncs receiver state with the On-Premise Gateway over hotel LAN.
 * Watches `resetEpoch` to immediately terminate sessions when checkout occurs.
 */
class GatewaySyncClient(
    private val gatewayBaseUrl: String,
    private val deviceId: String,
    private val postJson: (url: String, body: String) -> Int = ::defaultPostJson
) {
    fun fetchRawStateJson(): String {
        val url = URL("$gatewayBaseUrl/api/v1/tv/state?device_id=$deviceId")
        val conn = (url.openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 3000
            readTimeout = 3000
        }
        return conn.inputStream.bufferedReader().use { it.readText() }
    }

    fun fetchState(): TVBackdropState = parseStateJson(fetchRawStateJson())

    fun sendHeartbeat(
        status: String,
        appVersion: String,
        hdmiCecAttached: Boolean
    ): Boolean {
        val payload = JSONObject().apply {
            put("device_id", deviceId)
            put("status", status)
            put("app_version", appVersion)
            put("hdmi_cec_attached", hdmiCecAttached)
        }
        return runCatching {
            val code = postJson("$gatewayBaseUrl/api/v1/tv/heartbeat", payload.toString())
            code in 200..299
        }.getOrDefault(false)
    }

    companion object {
        private fun defaultPostJson(targetUrl: String, body: String): Int {
            val conn = (URL(targetUrl).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 3000
                readTimeout = 3000
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
            }
            conn.outputStream.bufferedWriter().use { it.write(body) }
            return conn.responseCode
        }

        fun parseStateJson(json: String): TVBackdropState {
            val obj = JSONObject(json)
            val adsList = mutableListOf<BackdropAd>()
            val adsArr = obj.optJSONArray("ads")
            if (adsArr != null) {
                for (i in 0 until adsArr.length()) {
                    val item = adsArr.getJSONObject(i)
                    adsList.add(
                        BackdropAd(
                            id = item.optString("id", ""),
                            title = item.optString("title", ""),
                            mediaUrl = item.optString("media_url", ""),
                            ctaUrl = if (item.isNull("cta_url")) null else item.optString("cta_url", "").ifBlank { null },
                            durationSec = item.optInt("duration_sec", 15),
                            mimeType = if (item.isNull("mime_type")) null else item.optString("mime_type", "").ifBlank { null }
                        )
                    )
                }
            }

            val msgList = mutableListOf<BackdropMessage>()
            val msgArr = obj.optJSONArray("messages")
            if (msgArr != null) {
                for (i in 0 until msgArr.length()) {
                    val item = msgArr.getJSONObject(i)
                    msgList.add(
                        BackdropMessage(
                            id = item.optString("id", ""),
                            title = item.optString("title", ""),
                            body = item.optString("body", ""),
                            priority = item.optString("priority", "normal"),
                            showAsOverlay = item.optBoolean("show_as_overlay", false)
                        )
                    )
                }
            }

            val otaObj = obj.optJSONObject("ota")
            val otaMeta = if (otaObj != null) {
                val ver = otaObj.optString("version", "")
                val apkUrl = otaObj.optString("apk_url", "")
                val sha = otaObj.optString("sha256", "")
                if (ver.isNotBlank() && apkUrl.isNotBlank() && sha.isNotBlank()) {
                    OtaMetadata(version = ver, apkUrl = apkUrl, sha256 = sha)
                } else {
                    null
                }
            } else {
                null
            }

            return TVBackdropState(
                roomNumber = obj.optString("room_number", ""),
                deviceId = obj.optString("device_id", ""),
                occupied = obj.optBoolean("occupied", false),
                guestName = obj.optString("guest_name", ""),
                hotelName = obj.optString("hotel_name", ""),
                welcomeTitle = obj.optString("welcome_title", ""),
                welcomeSubtitle = obj.optString("welcome_subtitle", ""),
                wifiSsid = obj.optString("wifi_ssid", ""),
                pairingPin = obj.optString("pairing_pin", ""),
                pairingUrl = obj.optString("pairing_url", ""),
                activePairedDevices = obj.optInt("active_paired_devices", 0),
                resetEpoch = obj.optLong("reset_epoch", 0L),
                mode = obj.optString("mode", "room_tv").ifBlank { "room_tv" },
                orientation = obj.optString("orientation", "landscape").ifBlank { "landscape" },
                deviceStatus = obj.optString("device_status", "idle").ifBlank { "idle" },
                mirrorSessionId = if (obj.isNull("mirror_session_id")) null else obj.optString("mirror_session_id", "").ifBlank { null },
                mirrorProtocol = if (obj.isNull("mirror_protocol")) null else obj.optString("mirror_protocol", "").ifBlank { null },
                ota = otaMeta,
                ads = adsList,
                messages = msgList
            )
        }
    }
}
