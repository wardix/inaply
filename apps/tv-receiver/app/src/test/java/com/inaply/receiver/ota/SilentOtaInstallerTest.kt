package com.inaply.receiver.ota

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.security.MessageDigest

class SilentOtaInstallerTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    private fun sha256Hex(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        return digest.joinToString("") { "%02x".format(it) }
    }

    @Test
    fun SilentOtaInstallerTest_VerifiesSha256BeforePackageInstall() {
        val apkBytes = "inaply-tv-receiver-v2.apk".toByteArray()
        val validSha = sha256Hex(apkBytes)

        val apkFile = File(tempFolder.root, "update.apk").apply { writeBytes(apkBytes) }
        var installCalled = 0

        val installer = SilentOtaInstaller { _ ->
            installCalled++
            true
        }

        // Invalid checksum -> rejected before PackageInstaller
        assertFalse(installer.installIfVerified(apkFile, "0000badsha256"))
        assertEquals(0, installCalled)

        // Valid checksum -> proceeds to PackageInstaller
        assertTrue(installer.installIfVerified(apkFile, validSha))
        assertEquals(1, installCalled)
    }

    @Test
    fun `SilentOtaInstallerTest_StreamsLargeFileWithoutReadBytes`() {
        val tempFile = File.createTempFile("ota-large-", ".apk").apply { deleteOnExit() }
        val chunk = ByteArray(64 * 1024) { 0x5A.toByte() }
        tempFile.outputStream().use { out ->
            repeat(20) { out.write(chunk) } // > 1 MB (1.28 MB)
        }
        val md = MessageDigest.getInstance("SHA-256")
        tempFile.inputStream().use { input ->
            val buf = ByteArray(8192)
            while (true) {
                val read = input.read(buf)
                if (read <= 0) break
                md.update(buf, 0, read)
            }
        }
        val expectedSha = md.digest().joinToString("") { "%02x".format(it) }

        var installed = false
        val installer = SilentOtaInstaller { _ ->
            installed = true
            true
        }
        assertTrue(installer.installIfVerified(tempFile, expectedSha))
        assertTrue(installed)
    }

    @Test
    fun `SilentOtaInstallerTest_RejectsWrongSigningCertificateEvenWhenSha256Matches`() {
        val apkBytes = "tampered-signer-v2.apk".toByteArray()
        val validSha = sha256Hex(apkBytes)
        val apkFile = File(tempFolder.root, "wrong-cert.apk").apply { writeBytes(apkBytes) }
        var installCalled = 0

        val installer = SilentOtaInstaller(
            installedVersionCode = 10L,
            trustedReleaseCertSha256 = "aa:bb:cc:dd:ee:ff",
            apkInspector = { ApkMetadata(signingCertSha256 = "11:22:33:44:55:66", versionCode = 11L) }
        ) { _ ->
            installCalled++
            true
        }

        assertFalse(installer.installIfVerified(apkFile, validSha))
        assertEquals(0, installCalled)
    }

    @Test
    fun `SilentOtaInstallerTest_RejectsVersionDowngrade`() {
        val apkBytes = "downgrade-v9.apk".toByteArray()
        val validSha = sha256Hex(apkBytes)
        val apkFile = File(tempFolder.root, "downgrade.apk").apply { writeBytes(apkBytes) }
        var installCalled = 0

        val installer = SilentOtaInstaller(
            installedVersionCode = 10L,
            trustedReleaseCertSha256 = "aabbccddeeff",
            apkInspector = { ApkMetadata(signingCertSha256 = "AA:BB:CC:DD:EE:FF", versionCode = 9L) }
        ) { _ ->
            installCalled++
            true
        }

        assertFalse(installer.installIfVerified(apkFile, validSha))
        assertEquals(0, installCalled)
    }

    @Test
    fun `SilentOtaInstallerTest_AcceptsValidSha256SigningCertAndHigherVersionCode`() {
        val apkBytes = "official-release-v11.apk".toByteArray()
        val validSha = sha256Hex(apkBytes)
        val apkFile = File(tempFolder.root, "valid-v11.apk").apply { writeBytes(apkBytes) }
        var installCalled = 0

        val installer = SilentOtaInstaller(
            installedVersionCode = 10L,
            trustedReleaseCertSha256 = "AA:BB:CC:DD:EE:FF",
            apkInspector = { ApkMetadata(signingCertSha256 = "aabbccddeeff", versionCode = 11L) }
        ) { _ ->
            installCalled++
            true
        }

        assertTrue(installer.installIfVerified(apkFile, validSha))
        assertEquals(1, installCalled)
    }
}
