package com.inaply.receiver.ui

import android.content.pm.ActivityInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Bundle
import android.util.Log
import android.view.KeyEvent
import android.widget.VideoView
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.inaply.receiver.ads.AdCtaQr
import com.inaply.receiver.ads.AdPlaylistScheduler
import com.inaply.receiver.ads.MediaCacheManager
import com.inaply.receiver.ads.MediaCacheNaming
import com.inaply.receiver.cec.HdmiCecController
import com.inaply.receiver.cec.HdmiCecDebounceController
import com.inaply.receiver.config.ReceiverConfigResolver
import com.inaply.receiver.mdm.DeviceOwnerManager
import com.inaply.receiver.mdm.KioskKeyPolicy
import com.inaply.receiver.messaging.MessageDeduplicator
import com.inaply.receiver.messaging.MessageOverlayReducer
import com.inaply.receiver.messaging.PairingWidgetState
import com.inaply.receiver.mirror.MirrorSessionManager
import com.inaply.receiver.network.BackdropAd
import com.inaply.receiver.network.BackdropMessage
import com.inaply.receiver.network.GatewaySyncClient
import com.inaply.receiver.network.OtaMetadata
import com.inaply.receiver.ota.SilentOtaInstaller
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

/**
 * Home Launcher Kiosk Activity for Inaply Android TV Receiver.
 * Coordinates GatewaySyncClient polling, BackdropViewModel, AdPlaylistScheduler,
 * MediaCacheManager, BackdropCoordinator, MirrorSessionManager, SilentOtaInstaller, and HDMI-CEC.
 */
class KioskBackdropActivity : ComponentActivity() {

    private val viewModel = BackdropViewModel()
    private val keyPolicy = KioskKeyPolicy(kioskLocked = true)
    private val overlayReducer = MessageOverlayReducer()
    private val deduplicator = MessageDeduplicator()
    private val adScheduler = AdPlaylistScheduler()

    private lateinit var mirrorSessionManager: MirrorSessionManager
    private lateinit var cecController: HdmiCecController
    private lateinit var cecDebounce: HdmiCecDebounceController

    private lateinit var deviceOwnerManager: DeviceOwnerManager
    private lateinit var gatewaySyncClient: GatewaySyncClient
    private lateinit var mediaCacheManager: MediaCacheManager
    private lateinit var otaInstaller: SilentOtaInstaller
    private lateinit var coordinator: BackdropCoordinator
    private var executor: ScheduledExecutorService? = null

    private var cachedAdFiles: Map<String, File> = emptyMap()
    private var lastAttemptedOtaVersion: String? = null

    private var uiState by mutableStateOf(BackdropUiState())
    private var currentAd by mutableStateOf<BackdropAd?>(null)
    private var currentAdFile by mutableStateOf<File?>(null)
    private var logoFile by mutableStateOf<File?>(null)
    private var currentOverlay by mutableStateOf<BackdropMessage?>(null)
    private var isEmergencyOverlay by mutableStateOf(false)
    private var pairingWidgetState by mutableStateOf(
        PairingWidgetState.fromGateway(0, "", "")
    )

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val config = ReceiverConfigResolver.resolveFromContext(this)
        deviceOwnerManager = DeviceOwnerManager(this)
        gatewaySyncClient = GatewaySyncClient(config.gatewayBaseUrl, config.deviceId)
        mediaCacheManager = MediaCacheManager(File(cacheDir, "ads")) { url, dest ->
            URL(url).openStream().use { input ->
                dest.outputStream().use { output -> input.copyTo(output) }
            }
        }
        otaInstaller = SilentOtaInstaller { apkFile ->
            Log.i("InaplyOTA", "Verified OTA APK ready for install: ${apkFile.name}")
            true
        }
        mirrorSessionManager = MirrorSessionManager(initialEpoch = 0L) {
            Log.i("InaplyMirror", "Active mirroring session terminated on checkout reset")
        }
        cecController = HdmiCecController(this)
        cecDebounce = HdmiCecDebounceController(debounceWindowMs = 5_000L) {
            cecController.requestActiveSource("emergency_overlay")
        }
        coordinator = BackdropCoordinator(
            deduplicator = deduplicator,
            overlayReducer = overlayReducer
        )

        deviceOwnerManager.applyHospitalityRestrictions(this)
        uiState = viewModel.uiState
        startSyncLoop()

        setContent {
            MaterialTheme {
                KioskWelcomeScreen(
                    state = uiState,
                    currentAd = currentAd,
                    currentAdFile = currentAdFile,
                    logoFile = logoFile,
                    currentOverlay = currentOverlay,
                    isEmergency = isEmergencyOverlay,
                    pairingWidget = pairingWidgetState
                )
            }
        }
    }

    private fun currentAppVersion(): String = runCatching {
        packageManager.getPackageInfo(packageName, 0).versionName ?: "1.0.0"
    }.getOrDefault("1.0.0")

    private fun handleOtaIfNeeded(ota: OtaMetadata?, appVersion: String) {
        if (ota == null || ota.version == appVersion || ota.version == lastAttemptedOtaVersion) {
            return
        }
        lastAttemptedOtaVersion = ota.version
        runCatching {
            val otaDir = File(cacheDir, "ota").apply { mkdirs() }
            val safeVersion = ota.version.replace(Regex("[^a-zA-Z0-9._-]"), "_")
            val tempApk = File.createTempFile("ota-$safeVersion", ".apk.tmp", otaDir)
            val targetApk = File(otaDir, "receiver-$safeVersion.apk")
            try {
                URL(ota.apkUrl).openStream().use { input ->
                    tempApk.outputStream().use { output -> input.copyTo(output) }
                }
                if (targetApk.exists()) targetApk.delete()
                if (!tempApk.renameTo(targetApk)) {
                    tempApk.copyTo(targetApk, overwrite = true)
                    tempApk.delete()
                }
                otaInstaller.installIfVerified(targetApk, ota.sha256)
            } finally {
                if (tempApk.exists()) tempApk.delete()
            }
        }
    }

    private fun startSyncLoop() {
        val pool = Executors.newSingleThreadScheduledExecutor()
        executor = pool
        val appVersion = currentAppVersion()

        pool.scheduleAtFixedRate({
            try {
                val state = gatewaySyncClient.fetchState()
                viewModel.onGatewayState(state)
                adScheduler.updatePlaylist(state.ads)

                val nextCached = mutableMapOf<String, File>()
                val keepFiles = mutableSetOf<String>()
                state.ads.forEach { ad ->
                    val filename = MediaCacheNaming.cacheFilenameFor(ad.id, ad.mediaUrl, ad.mimeType)
                    keepFiles.add(filename)
                    runCatching {
                        nextCached[ad.id] = mediaCacheManager.ensureCached(filename, ad.mediaUrl)
                    }
                }
                val resolvedLogoFile = if (viewModel.uiState.logoUrl.isNotBlank()) {
                    val logoName = MediaCacheNaming.cacheFilenameFor(
                        "hotel-logo",
                        viewModel.uiState.logoUrl,
                        "image/png"
                    )
                    keepFiles.add(logoName)
                    runCatching {
                        mediaCacheManager.ensureCached(logoName, viewModel.uiState.logoUrl)
                    }.getOrNull()
                } else {
                    null
                }
                mediaCacheManager.pruneExcept(keepFiles)
                cachedAdFiles = nextCached

                coordinator.onMessagesPolled(state.messages)
                coordinator.onPairingChanged(
                    activePairedDevices = state.activePairedDevices,
                    pairingPin = state.pairingPin,
                    pairingUrl = state.pairingUrl
                )
                if (!state.mirrorSessionId.isNullOrBlank() || state.deviceStatus == "mirroring") {
                    mirrorSessionManager.startSession(
                        sessionId = state.mirrorSessionId ?: "active-mirror",
                        protocol = state.mirrorProtocol ?: "webrtc"
                    )
                }
                coordinator.onResetEpochPolled(state.resetEpoch)
                mirrorSessionManager.onResetEpoch(state.resetEpoch)
                handleOtaIfNeeded(state.ota, appVersion)

                val heartbeatStatus = if (mirrorSessionManager.isMirroringActive()) {
                    "mirroring"
                } else {
                    state.deviceStatus
                }
                gatewaySyncClient.sendHeartbeat(
                    status = heartbeatStatus,
                    appVersion = appVersion,
                    hdmiCecAttached = cecController.isCecAttached()
                )

                if (overlayReducer.isFullScreenEmergency()) {
                    cecDebounce.requestActiveSource()
                }

                runOnUiThread {
                    uiState = viewModel.uiState
                    val targetOrientation = if (uiState.orientation == "portrait") {
                        ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
                    } else {
                        ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
                    }
                    if (requestedOrientation != targetOrientation) {
                        requestedOrientation = targetOrientation
                    }
                    val activeAd = adScheduler.currentAd()
                    currentAd = activeAd
                    currentAdFile = activeAd?.let { cachedAdFiles[it.id] }
                    logoFile = resolvedLogoFile
                    currentOverlay = coordinator.currentOverlay
                    isEmergencyOverlay = overlayReducer.isFullScreenEmergency()
                    pairingWidgetState = coordinator.pairingWidgetState
                }
            } catch (_: Exception) {
                adScheduler.onGatewayUnreachable()
                gatewaySyncClient.sendHeartbeat(
                    status = "error",
                    appVersion = appVersion,
                    hdmiCecAttached = cecController.isCecAttached()
                )
            }
        }, 0L, 5L, TimeUnit.SECONDS)

        pool.scheduleAtFixedRate({
            adScheduler.advanceSeconds(1)
            coordinator.tickOverlay(1)
            runOnUiThread {
                val activeAd = adScheduler.currentAd()
                currentAd = activeAd
                currentAdFile = activeAd?.let { cachedAdFiles[it.id] }
                currentOverlay = coordinator.currentOverlay
                isEmergencyOverlay = overlayReducer.isFullScreenEmergency()
            }
        }, 1L, 1L, TimeUnit.SECONDS)
    }

    override fun onDestroy() {
        executor?.shutdownNow()
        executor = null
        super.onDestroy()
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (keyPolicy.shouldBlockKey(keyCode)) {
            return true
        }
        return super.onKeyDown(keyCode, event)
    }

    override fun onKeyUp(keyCode: Int, event: KeyEvent?): Boolean {
        if (keyPolicy.shouldBlockKey(keyCode)) {
            return true
        }
        return super.onKeyUp(keyCode, event)
    }
}

@Composable
private fun CachedBitmapImage(
    file: File,
    contentDescription: String,
    modifier: Modifier = Modifier,
    contentScale: ContentScale = ContentScale.Fit
) {
    var bitmap by remember(file.absolutePath) { mutableStateOf<Bitmap?>(null) }
    LaunchedEffect(file.absolutePath) {
        bitmap = withContext(Dispatchers.IO) {
            runCatching { BitmapFactory.decodeFile(file.absolutePath) }.getOrNull()
        }
    }
    val bmp = bitmap
    if (bmp != null) {
        Image(
            bitmap = bmp.asImageBitmap(),
            contentDescription = contentDescription,
            modifier = modifier,
            contentScale = contentScale
        )
    }
}

@Composable
fun KioskWelcomeScreen(
    state: BackdropUiState,
    currentAd: BackdropAd? = null,
    currentAdFile: File? = null,
    logoFile: File? = null,
    currentOverlay: BackdropMessage? = null,
    isEmergency: Boolean = false,
    pairingWidget: PairingWidgetState = PairingWidgetState.fromGateway(0, "", "")
) {
    val bgColor = runCatching {
        Color(android.graphics.Color.parseColor(state.themeColor))
    }.getOrElse { Color(0xFF1E293B) }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(bgColor)
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(48.dp),
            verticalArrangement = Arrangement.SpaceBetween
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (logoFile != null && logoFile.exists()) {
                        CachedBitmapImage(
                            file = logoFile,
                            contentDescription = state.hotelName.ifBlank { "Hotel Logo" },
                            modifier = Modifier.size(56.dp),
                            contentScale = ContentScale.Fit
                        )
                        Spacer(modifier = Modifier.width(16.dp))
                    }
                    Text(
                        text = state.hotelName.ifBlank { "Inaply Hospitality" },
                        style = MaterialTheme.typography.headlineMedium,
                        color = Color.White
                    )
                }
                Text(
                    text = state.localTime,
                    style = MaterialTheme.typography.headlineSmall,
                    color = Color.White.copy(alpha = 0.85f)
                )
            }

            Column {
                Text(
                    text = state.greetingTitle.ifBlank { "Welcome" },
                    style = MaterialTheme.typography.displayMedium,
                    color = Color.White
                )
                Spacer(modifier = Modifier.height(12.dp))
                Text(
                    text = state.welcomeSubtitle.ifBlank { "Connect to Wi-Fi to cast from your device" },
                    style = MaterialTheme.typography.titleLarge,
                    color = Color.White.copy(alpha = 0.8f)
                )

                if (currentAd != null) {
                    Spacer(modifier = Modifier.height(20.dp))
                    val ctaQr = AdCtaQr.fromAd(currentAd)
                    Surface(color = Color.Black.copy(alpha = 0.35f)) {
                        Row(
                            modifier = Modifier.padding(16.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            if (currentAdFile != null && currentAdFile.exists()) {
                                Box(
                                    modifier = Modifier
                                        .width(240.dp)
                                        .height(135.dp)
                                ) {
                                    if (MediaCacheNaming.isVideoFilename(currentAdFile.name)) {
                                        AndroidView(
                                            modifier = Modifier.fillMaxSize(),
                                            factory = { ctx ->
                                                VideoView(ctx).apply {
                                                    setOnPreparedListener { mp ->
                                                        mp.isLooping = true
                                                        start()
                                                    }
                                                }
                                            },
                                            update = { videoView ->
                                                val uri = Uri.fromFile(currentAdFile)
                                                if (videoView.tag != uri.toString()) {
                                                    videoView.tag = uri.toString()
                                                    videoView.setVideoURI(uri)
                                                }
                                            }
                                        )
                                    } else {
                                        CachedBitmapImage(
                                            file = currentAdFile,
                                            contentDescription = currentAd.title,
                                            modifier = Modifier.fillMaxSize(),
                                            contentScale = ContentScale.Crop
                                        )
                                    }
                                }
                                Spacer(modifier = Modifier.width(16.dp))
                            }
                            Column {
                                Text(
                                    text = "Featured: ${currentAd.title}",
                                    style = MaterialTheme.typography.titleMedium,
                                    color = Color.White
                                )
                                if (ctaQr != null) {
                                    Text(
                                        text = "Scan QR: ${ctaQr.payload}",
                                        style = MaterialTheme.typography.bodyMedium,
                                        color = Color.White.copy(alpha = 0.85f)
                                    )
                                }
                            }
                        }
                    }
                }
            }

            if (state.mode != "signage") {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.Bottom
                ) {
                    Text(
                        text = "Wi-Fi: ${state.wifiSsid.ifBlank { "Hotel-Guest" }}  •  Room ${state.roomNumber}",
                        style = MaterialTheme.typography.titleMedium,
                        color = Color.White.copy(alpha = 0.9f)
                    )
                    Column(horizontalAlignment = Alignment.End) {
                        if (pairingWidget.showFullQrWidget && pairingWidget.pairingPin.isNotBlank()) {
                            Text(
                                text = "Pair PIN: ${pairingWidget.pairingPin}  •  ${pairingWidget.pairingUrl}",
                                style = MaterialTheme.typography.titleMedium,
                                color = Color.White
                            )
                        }
                        Text(
                            text = "Paired Devices: ${state.activePairedDevices}",
                            style = MaterialTheme.typography.titleMedium,
                            color = Color.White.copy(alpha = 0.9f)
                        )
                    }
                }
            }
        }

        if (currentOverlay != null) {
            val overlayBg = if (isEmergency) Color(0xFFB91C1C) else Color.Black.copy(alpha = 0.85f)
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(overlayBg)
                    .padding(48.dp),
                contentAlignment = Alignment.Center
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(
                        text = currentOverlay.title,
                        style = MaterialTheme.typography.displaySmall,
                        color = Color.White
                    )
                    Spacer(modifier = Modifier.height(16.dp))
                    Text(
                        text = currentOverlay.body,
                        style = MaterialTheme.typography.headlineSmall,
                        color = Color.White.copy(alpha = 0.9f)
                    )
                }
            }
        }
    }
}
