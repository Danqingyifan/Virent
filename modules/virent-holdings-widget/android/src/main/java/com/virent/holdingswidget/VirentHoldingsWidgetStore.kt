package com.virent.holdingswidget

import android.content.Context
import android.content.Intent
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
)

data class HoldingWidgetPayload(
  val emptyText: String,
  val rows: List<HoldingWidgetRow>,
)

object VirentHoldingsWidgetStore {
  private const val PREFS_NAME = "virent_holdings_widget_prefs"
  private const val KEY_PAYLOAD = "payload_json"
  private const val DEFAULT_EMPTY_TEXT = "No holdings. Tap to open Virent."
  private const val DEFAULT_NEUTRAL_COLOR = "#71717A"

  fun saveRawPayload(context: Context, payloadJson: String) {
    context
      .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .edit()
      .putString(KEY_PAYLOAD, payloadJson)
      .apply()
  }

  fun loadPayload(context: Context): HoldingWidgetPayload {
    val raw = context
      .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .getString(KEY_PAYLOAD, null)
    if (raw.isNullOrBlank()) {
      return HoldingWidgetPayload(emptyText = DEFAULT_EMPTY_TEXT, rows = emptyList())
    }

    return try {
      val root = JSONObject(raw)
      val emptyText = root.optString("emptyText", DEFAULT_EMPTY_TEXT)
        .ifBlank { DEFAULT_EMPTY_TEXT }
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
          rows.add(
            HoldingWidgetRow(
              id = obj.optString("id", "row-$i"),
              title = obj.optString("title", ""),
              subtitle = obj.optString("subtitle", ""),
              valueText = obj.optString("valueText", ""),
              pnlText = obj.optString("pnlText", "--"),
              pnlColor = color,
            ),
          )
        }
      }
      HoldingWidgetPayload(emptyText = emptyText, rows = rows)
    } catch (_: Throwable) {
      HoldingWidgetPayload(emptyText = DEFAULT_EMPTY_TEXT, rows = emptyList())
    }
  }

  fun buildRowRemoteViews(packageName: String, row: HoldingWidgetRow): RemoteViews {
    val rv = RemoteViews(packageName, R.layout.virent_holdings_row)
    rv.setTextViewText(R.id.virent_row_title, row.title)
    rv.setTextViewText(R.id.virent_row_subtitle, row.subtitle)
    rv.setTextViewText(R.id.virent_row_value, row.valueText)
    rv.setTextViewText(R.id.virent_row_pnl, row.pnlText)
    rv.setTextColor(R.id.virent_row_pnl, row.pnlColor)
    rv.setOnClickFillInIntent(R.id.virent_holdings_row, Intent())
    return rv
  }
}
