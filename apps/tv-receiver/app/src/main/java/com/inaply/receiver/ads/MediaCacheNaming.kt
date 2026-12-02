package com.inaply.receiver.ads

object MediaCacheNaming {
    private val ALLOWED_EXTENSIONS = setOf("mp4", "webm", "jpg", "png", "webp")
    private val VIDEO_EXTENSIONS = setOf("mp4", "webm")
    private val IMAGE_EXTENSIONS = setOf("jpg", "png", "webp")

    private val MIME_TO_EXT = mapOf(
        "video/mp4" to "mp4",
        "video/webm" to "webm",
        "image/jpeg" to "jpg",
        "image/jpg" to "jpg",
        "image/png" to "png",
        "image/webp" to "webp"
    )

    fun cacheFilenameFor(
        adId: String,
        mediaUrl: String,
        mimeType: String? = null
    ): String {
        val safeId = sanitizeId(adId)
        val ext = resolveSafeExtension(mediaUrl, mimeType)
        return "$safeId.$ext"
    }

    fun isVideoFilename(filename: String): Boolean =
        filename.substringAfterLast('.', "").lowercase() in VIDEO_EXTENSIONS

    fun isImageFilename(filename: String): Boolean =
        filename.substringAfterLast('.', "").lowercase() in IMAGE_EXTENSIONS

    private fun sanitizeId(rawId: String): String {
        val cleaned = rawId
            .replace("..", "_")
            .replace(Regex("[^a-zA-Z0-9_-]"), "_")
            .trim('_')
        return cleaned.ifBlank { "ad" }
    }

    private fun resolveSafeExtension(mediaUrl: String, mimeType: String?): String {
        val cleanUrl = mediaUrl.substringBefore('?').substringBefore('#')
        val lastSegment = cleanUrl.substringAfterLast('/', "")
        val rawUrlExt = if ('.' in lastSegment) {
            lastSegment.substringAfterLast('.', "").lowercase()
        } else {
            ""
        }
        val normalizedUrlExt = if (rawUrlExt == "jpeg") "jpg" else rawUrlExt
        if (normalizedUrlExt in ALLOWED_EXTENSIONS) {
            return normalizedUrlExt
        }

        val mimeExt = mimeType?.trim()?.lowercase()?.let { MIME_TO_EXT[it] }
        if (mimeExt != null && mimeExt in ALLOWED_EXTENSIONS) {
            return mimeExt
        }

        return "mp4"
    }
}
