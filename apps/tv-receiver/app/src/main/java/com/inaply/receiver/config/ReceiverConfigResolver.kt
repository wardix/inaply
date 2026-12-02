package com.inaply.receiver.config

import android.content.Context
import android.content.RestrictionsManager

data class ReceiverConfig(
    val gatewayBaseUrl: String,
    val deviceId: String
)

object ReceiverConfigResolver {
    private const val PREFS_NAME = "inaply_receiver_config"
    const val KEY_GATEWAY_BASE_URL = "gateway_base_url"
    const val KEY_DEVICE_ID = "device_id"

    val DEFAULT_CONFIG = ReceiverConfig(
        gatewayBaseUrl = "http://192.168.10.1:8080",
        deviceId = "tv-301-main"
    )

    fun resolve(
        managedValues: Map<String, String?>,
        localValues: Map<String, String?>,
        defaults: ReceiverConfig = DEFAULT_CONFIG
    ): ReceiverConfig {
        val rawUrl = firstNonBlank(
            managedValues[KEY_GATEWAY_BASE_URL],
            localValues[KEY_GATEWAY_BASE_URL],
            defaults.gatewayBaseUrl
        )
        val deviceId = firstNonBlank(
            managedValues[KEY_DEVICE_ID],
            localValues[KEY_DEVICE_ID],
            defaults.deviceId
        )
        return ReceiverConfig(
            gatewayBaseUrl = rawUrl.trimEnd('/'),
            deviceId = deviceId
        )
    }

    fun resolveFromContext(context: Context): ReceiverConfig {
        val managedValues = mutableMapOf<String, String?>()
        runCatching {
            val rm = context.getSystemService(Context.RESTRICTIONS_SERVICE) as? RestrictionsManager
            val bundle = rm?.applicationRestrictions
            if (bundle != null) {
                managedValues[KEY_GATEWAY_BASE_URL] = bundle.getString(KEY_GATEWAY_BASE_URL)
                managedValues[KEY_DEVICE_ID] = bundle.getString(KEY_DEVICE_ID)
            }
        }

        val localValues = mutableMapOf<String, String?>()
        runCatching {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            localValues[KEY_GATEWAY_BASE_URL] = prefs.getString(KEY_GATEWAY_BASE_URL, null)
            localValues[KEY_DEVICE_ID] = prefs.getString(KEY_DEVICE_ID, null)
        }

        return resolve(managedValues = managedValues, localValues = localValues)
    }

    private fun firstNonBlank(vararg candidates: String?): String {
        for (candidate in candidates) {
            val trimmed = candidate?.trim()
            if (!trimmed.isNullOrEmpty()) {
                return trimmed
            }
        }
        return ""
    }
}
