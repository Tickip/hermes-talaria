package com.tickip.talaria

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject

/**
 * Turns an Android "Share" (text, a link, pictures, files) into the JSON that
 * Talaria picks up: {text, files: [{name, mime, base64}], skipped: [names]}.
 */
object ShareReader {
    private const val MAX_FILE = 25L * 1024 * 1024
    private const val MAX_TOTAL = 40L * 1024 * 1024

    fun isShare(intent: Intent?) = intent?.action == Intent.ACTION_SEND || intent?.action == Intent.ACTION_SEND_MULTIPLE

    /** Reads the shared content (call off the main thread: files can be large). */
    fun read(context: Context, intent: Intent): JSONObject {
        val text = listOfNotNull(
            intent.getStringExtra(Intent.EXTRA_SUBJECT)?.trim()?.takeIf { it.isNotEmpty() },
            intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.trim()?.takeIf { it.isNotEmpty() },
        ).distinct().joinToString("\n\n")
        val files = JSONArray()
        val skipped = JSONArray()
        var total = 0L
        for (uri in uris(intent)) {
            val (name, size) = describe(context, uri)
            if (size > MAX_FILE || total + maxOf(size, 0) > MAX_TOTAL) {
                skipped.put(name)
                continue
            }
            val bytes = runCatching {
                context.contentResolver.openInputStream(uri)?.use { input ->
                    val out = java.io.ByteArrayOutputStream()
                    val buf = ByteArray(64 * 1024)
                    var read: Int
                    var count = 0L
                    while (input.read(buf).also { read = it } != -1) {
                        count += read
                        if (count > MAX_FILE || total + count > MAX_TOTAL) return@use null
                        out.write(buf, 0, read)
                    }
                    out.toByteArray()
                }
            }.getOrNull()
            if (bytes == null) {
                skipped.put(name)
                continue
            }
            total += bytes.size
            val mime = context.contentResolver.getType(uri) ?: intent.type?.takeIf { !it.endsWith("/*") } ?: "application/octet-stream"
            files.put(JSONObject().put("name", name).put("mime", mime).put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP)))
        }
        return JSONObject().put("text", text).put("files", files).put("skipped", skipped)
    }

    @Suppress("DEPRECATION")
    private fun uris(intent: Intent): List<Uri> {
        val out = ArrayList<Uri>()
        if (intent.action == Intent.ACTION_SEND_MULTIPLE) {
            val list = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
            else intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)
            list?.let { out.addAll(it) }
        } else {
            val one = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
            else intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
            one?.let { out.add(it) }
        }
        if (out.isEmpty()) intent.clipData?.let { clip -> for (i in 0 until clip.itemCount) clip.getItemAt(i).uri?.let { out.add(it) } }
        return out.distinct()
    }

    private fun describe(context: Context, uri: Uri): Pair<String, Long> {
        var name = uri.lastPathSegment?.substringAfterLast('/') ?: "shared-file"
        var size = -1L
        runCatching {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    c.getColumnIndex(OpenableColumns.DISPLAY_NAME).takeIf { it >= 0 }?.let { c.getString(it) }?.let { name = it }
                    c.getColumnIndex(OpenableColumns.SIZE).takeIf { it >= 0 && !c.isNull(it) }?.let { size = c.getLong(it) }
                }
            }
        }
        return name to size
    }
}
