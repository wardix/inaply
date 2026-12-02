package com.inaply.receiver.ota

import java.io.File
import java.security.MessageDigest

/**
 * Extracted APK signing certificate SHA-256 fingerprint and versionCode for OTA verification.
 */
data class ApkMetadata(
    val signingCertSha256: String?,
    val versionCode: Long
)

/**
 * Verifies APK SHA-256 checksum, official release signing certificate, and anti-downgrade
 * versionCode before invoking Device Owner PackageInstaller.
 */
class SilentOtaInstaller(
    private val installedVersionCode: Long = 0L,
    private val trustedReleaseCertSha256: String? = null,
    private val apkInspector: ((apkFile: File) -> ApkMetadata?)? = null,
    private val packageInstaller: (apkFile: File) -> Boolean
) {
    fun installIfVerified(apkFile: File, expectedSha256: String): Boolean {
        if (!apkFile.exists() || expectedSha256.isBlank()) return false

        val md = MessageDigest.getInstance("SHA-256")
        apkFile.inputStream().use { input ->
            val buffer = ByteArray(8192)
            while (true) {
                val read = input.read(buffer)
                if (read <= 0) break
                md.update(buffer, 0, read)
            }
        }
        val digest = md.digest()
        val actualSha256 = digest.joinToString("") { "%02x".format(it) }
        if (!actualSha256.equals(expectedSha256.trim(), ignoreCase = true)) {
            return false
        }

        val requireCertCheck = !trustedReleaseCertSha256.isNullOrBlank()
        if (requireCertCheck || apkInspector != null) {
            val metadata = apkInspector?.invoke(apkFile) ?: return false

            if (requireCertCheck) {
                val expectedCert = normalizeFingerprint(trustedReleaseCertSha256!!)
                val actualCert = metadata.signingCertSha256?.let { normalizeFingerprint(it) }
                if (actualCert.isNullOrEmpty() || !actualCert.equals(expectedCert, ignoreCase = true)) {
                    return false
                }
            }

            if (metadata.versionCode < installedVersionCode) {
                return false
            }
        }

        return packageInstaller(apkFile)
    }

    private fun normalizeFingerprint(raw: String): String {
        return raw.trim().replace(":", "")
    }
}
