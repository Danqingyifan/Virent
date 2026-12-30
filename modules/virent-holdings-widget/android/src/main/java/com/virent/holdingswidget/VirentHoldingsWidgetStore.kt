package com.virent.holdingswidget

import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.widget.RemoteViews
import org.json.JSONObject

data class HoldingWidgetRow(
  val id: String,
  val title: String,
  val subtitle: String,
  val valueText: String,
  val pnlText: String,
  val pnlColor: Int,
  val pnlTone: String,
)

data class HoldingWidgetPayload(
  val emptyText: String,
  val themePreference: String,
  val rows: List<HoldingWidgetRow>,
)

object VirentHoldingsWidgetStore {
  private const val PREFS_NAME = "virent_holdings_widget_prefs"
  private const val KEY_PAYLOAD = "payload_json"
  private const val DEFAULT_EMPTY_TEXT = "No holdings. Tap to open Virent."
  private const val DEFAULT_THEME_PREF = "system"
  private const val DEFAULT_NEUTRAL_COLOR = "#71717A"

  private val DARK_TEXT_PRIMARY = Color.parseColor("#FAFAFA")
  private val DARK_TEXT_MUTED = Color.parseColor("#71717A")
  private val DARK_GREEN = Color.parseColor("#22C55E")
  private val DARK_RED = Color.parseColor("#EF4444")

  private val LIGHT_TEXT_PRIMARY = Color.parseColor("#09090B")
  private val LIGHT_TEXT_MUTED = Color.parseColor("#71717A")
  private val LIGHT_GREEN = Color.parseColor("#059669")
  private val LIGHT_RED = Color.parseColor("#DC2626")

  fun saveRawPayload(context: Context, payloadJson: String) {
    context
      .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .edit()
      .putString(KEY_PAYLOAD, payloadJson)
      .apply()
  }

  fun resolveIsDark(context: Context, themePreference: String): Boolean {
    return when (themePreference) {
      "light" -> false
      "dark" -> true
      else -> {
        val uiMode = context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
        uiMode == Configuration.UI_MODE_NIGHT_YES
      }
    }
  }

  fun loadPayload(context: Context): HoldingWidgetPayload {
    val raw = context
      .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .getString(KEY_PAYLOAD, null)
    if (raw.isNullOrBlank()) {
      return HoldingWidgetPayload(
        emptyText = DEFAULT_EMPTY_TEXT,
        themePreference = DEFAULT_THEME_PREF,
        rows = emptyList(),
      )
    }

    return try {
      val root = JSONObject(raw)
      val emptyText = root.optString("emptyText", DEFAULT_EMPTY_TEXT)
        .ifBlank { DEFAULT_EMPTY_TEXT }
      val themePref = root.optString("themePreference", DEFAULT_THEME_PREF)
        .ifBlank { DEFAULT_THEME_PREF }
      val array = root.optJSONArray("holdings")
      val rows = ArrayList<HoldingWidgetRow>(array?.length() ?: 0)
      if (array != null) {
        for (i in 0 until array.length()) {
          val obj = array.optJSONObject(i) ?: continue
          val colorStr = obj.optString("pnlColor", DEFAULT_NEUTRAL_COLOR)
          val color = try {
            Color.parseColor(colorStr)
          } catch (_: Throwable) {
            Color.parseColor(DEFAULT_NEUTRAL_COLOR)
          }
          val tone = obj.optString("pnlTone", "").ifBlank {
            when (colorStr.uppercase()) {
              "#22C55E", "#10B981", "#059669" -> "up"
              "#EF4444", "#DC2626" -> "down"
              else -> "flat"
            }
          }
          rows.add(
            HoldingWidgetRow(
              id = obj.optString("id", "row-$i"),
              title = obj.optString("title", ""),
              subtitle = obj.optString("subtitle", ""),
              valueText = obj.optString("valueText", ""),
              pnlText = obj.optString("pnlText", "--"),
              pnlColor = color,
              pnlTone = tone,
            ),
          )
        }
      }
      HoldingWidgetPayload(
        emptyText = emptyText,
        themePreference = themePref,
        rows = rows,
      )
    } catch (_: Throwable) {
      HoldingWidgetPayload(
        emptyText = DEFAULT_EMPTY_TEXT,
        themePreference = DEFAULT_THEME_PREF,
        rows = emptyList(),
      )
    }
  }

  fun buildRowRemoteViews(
    packageName: String,
    row: HoldingWidgetRow,
    isDark: Boolean,
  ): RemoteViews {
    val rv = RemoteViews(packageName, R.layout.virent_holdings_row)
    val primaryColor = if (isDark) DARK_TEXT_PRIMARY else LIGHT_TEXT_PRIMARY
    val mutedColor = if (isDark) DARK_TEXT_MUTED else LIGHT_TEXT_MUTED
    val pnlColor = when (row.pnlTone) {
      "up" -> if (isDark) DARK_GREEN else LIGHT_GREEN
      "down" -> if (isDark) DARK_RED else LIGHT_RED
      else -> mutedColor
    }
    rv.setTextViewText(R.id.virent_row_title, row.title)
    rv.setTextColor(R.id.virent_row_title, primaryColor)
    rv.setTextViewText(R.id.virent_row_subtitle, row.subtitle)
    rv.setTextColor(R.id.virent_row_subtitle, mutedColor)
    rv.setTextViewText(R.id.virent_row_value, row.valueText)
    rv.setTextColor(R.id.virent_row_value, primaryColor)
    rv.setTextViewText(R.id.virent_row_pnl, row.pnlText)
    rv.setTextColor(R.id.virent_row_pnl, pnlColor)
    rv.setOnClickFillInIntent(R.id.virent_holdings_row, Intent())
    return rv
  }
}
