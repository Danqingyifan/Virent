package com.virent.ocr

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

private data class OcrLineRecord(
  val text: String,
  val x: Double,
  val y: Double,
  val w: Double,
  val h: Double,
)

class VirentOcrModule : Module() {
  private val recognizer by lazy {
    TextRecognition.getClient(ChineseTextRecognizerOptions.Builder().build())
  }

  override fun definition() = ModuleDefinition {
    Name("VirentOcr")

    Function("isSupported") {
      true
    }

    AsyncFunction("recognizeImage") { uriStr: String ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("React context unavailable")
      val bitmap = decodeBitmapFromUri(context, uriStr)
        ?: throw IllegalArgumentException("Unable to decode image from URI")

      try {
        val totalW = bitmap.width
        val totalH = bitmap.height
        if (totalW <= 0 || totalH <= 0) {
          throw IllegalArgumentException("Invalid image dimensions")
        }

        val collected = mutableListOf<OcrLineRecord>()
        // Automatically tile tall scrolling screenshots so ML Kit reads small text at crisp resolution
        val maxSingleTileH = max(1600, (totalW * 2.2).toInt())
        if (totalH <= maxSingleTileH) {
          recognizeTile(bitmap, 0, totalW, totalH, collected)
        } else {
          val tileH = max(1400, (totalW * 1.9).toInt())
          val overlap = min(220, tileH / 6)
          var offsetY = 0
          while (offsetY < totalH) {
            val sliceH = min(tileH, totalH - offsetY)
            if (sliceH < 40) break
            val tile = Bitmap.createBitmap(bitmap, 0, offsetY, totalW, sliceH)
            try {
              recognizeTile(tile, offsetY, totalW, totalH, collected)
            } finally {
              if (tile !== bitmap) tile.recycle()
            }
            if (offsetY + sliceH >= totalH) break
            offsetY += (tileH - overlap)
          }
        }

        val deduped = deduplicateLines(collected)
        val linesJson = JSONArray()
        for (line in deduped) {
          val obj = JSONObject()
          obj.put("text", line.text)
          obj.put("x", line.x)
          obj.put("y", line.y)
          obj.put("w", line.w)
          obj.put("h", line.h)
          linesJson.put(obj)
        }

        val root = JSONObject()
        root.put("width", totalW)
        root.put("height", totalH)
        root.put("lines", linesJson)
        root.toString()
      } finally {
        bitmap.recycle()
      }
    }
  }

  private fun recognizeTile(
    tile: Bitmap,
    offsetY: Int,
    totalW: Int,
    totalH: Int,
    out: MutableList<OcrLineRecord>,
  ) {
    val inputImage = InputImage.fromBitmap(tile, 0)
    val visionText = Tasks.await(recognizer.process(inputImage))
    val wDenom = max(1, totalW).toDouble()
    val hDenom = max(1, totalH).toDouble()

    for (block in visionText.textBlocks) {
      for (line in block.lines) {
        val text = line.text.trim()
        if (text.isEmpty()) continue
        val box = line.boundingBox ?: continue
        val normX = (box.left.toDouble() / wDenom).coerceIn(0.0, 1.0)
        val normY = ((box.top + offsetY).toDouble() / hDenom).coerceIn(0.0, 1.0)
        val normW = (box.width().toDouble() / wDenom).coerceIn(0.0, 1.0)
        val normH = (box.height().toDouble() / hDenom).coerceIn(0.0, 1.0)
        out.add(OcrLineRecord(text, normX, normY, normW, normH))
      }
    }
  }

  private fun deduplicateLines(lines: List<OcrLineRecord>): List<OcrLineRecord> {
    val sorted = lines.sortedWith(compareBy<OcrLineRecord> { it.y }.thenBy { it.x })
    val result = mutableListOf<OcrLineRecord>()
    for (candidate in sorted) {
      val normText = candidate.text.replace("\\s+".toRegex(), "")
      val isDup = result.any { existing ->
        val yClose = abs(existing.y - candidate.y) < max(0.004, min(existing.h, candidate.h) * 0.65)
        val xClose = abs(existing.x - candidate.x) < 0.06
        if (!yClose || !xClose) return@any false
        val existingNorm = existing.text.replace("\\s+".toRegex(), "")
        existingNorm == normText ||
          (normText.length >= 4 && existingNorm.contains(normText)) ||
          (existingNorm.length >= 4 && normText.contains(existingNorm))
      }
      if (!isDup) {
        result.add(candidate)
      }
    }
    return result
  }

  private fun decodeBitmapFromUri(context: android.content.Context, uriStr: String): Bitmap? {
    val uri = Uri.parse(uriStr)
    val openStream: () -> InputStream? = {
      if (uri.scheme == "file" || uri.scheme.isNullOrEmpty()) {
        val path = uri.path ?: uriStr
        val file = File(path)
        if (file.exists()) file.inputStream() else null
      } else {
        context.contentResolver.openInputStream(uri)
      }
    }

    // Measure first so ultra-wide images stay within ~1440px width while preserving tall height
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    openStream()?.use { BitmapFactory.decodeStream(it, null, bounds) }
    val rawW = bounds.outWidth
    if (rawW <= 0) return null

    var sampleSize = 1
    while (rawW / (sampleSize * 2) >= 1200) {
      sampleSize *= 2
    }

    val decodeOpts = BitmapFactory.Options().apply {
      inSampleSize = sampleSize
      inPreferredConfig = Bitmap.Config.ARGB_8888
    }
    val decoded = openStream()?.use { BitmapFactory.decodeStream(it, null, decodeOpts) }
      ?: return null

    // Apply EXIF rotation when needed
    val orientation = try {
      openStream()?.use { stream ->
        androidx.exifinterface.media.ExifInterface(stream).getAttributeInt(
          androidx.exifinterface.media.ExifInterface.TAG_ORIENTATION,
          androidx.exifinterface.media.ExifInterface.ORIENTATION_NORMAL,
        )
      } ?: androidx.exifinterface.media.ExifInterface.ORIENTATION_NORMAL
    } catch (_: Throwable) {
      androidx.exifinterface.media.ExifInterface.ORIENTATION_NORMAL
    }

    val degrees = when (orientation) {
      androidx.exifinterface.media.ExifInterface.ORIENTATION_ROTATE_90 -> 90f
      androidx.exifinterface.media.ExifInterface.ORIENTATION_ROTATE_180 -> 180f
      androidx.exifinterface.media.ExifInterface.ORIENTATION_ROTATE_270 -> 270f
      else -> 0f
    }
    if (degrees == 0f) return decoded
    val matrix = Matrix().apply { postRotate(degrees) }
    val rotated = Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true)
    if (rotated !== decoded) decoded.recycle()
    return rotated
  }
}
