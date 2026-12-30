package com.virent.holdingswidget

import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import android.widget.RemoteViewsService

/**
 * Fallback RemoteViewsService for Android versions below API 31 (Android 12).
 * API 31+ uses RemoteViews.RemoteCollectionItems directly with zero service latency.
 */
class VirentHoldingsWidgetService : RemoteViewsService() {
  override fun onGetViewFactory(intent: Intent): RemoteViewsFactory {
    return VirentHoldingsFactory(applicationContext)
  }
}

private class VirentHoldingsFactory(
  private val context: Context,
) : RemoteViewsService.RemoteViewsFactory {
  private var rows: List<HoldingWidgetRow> = emptyList()
  private var stableIds: LongArray = LongArray(0)
  private var isDark: Boolean = true

  private fun reloadRows() {
    val payload = VirentHoldingsWidgetStore.loadPayload(context)
    isDark = VirentHoldingsWidgetStore.resolveIsDark(context, payload.themePreference)
    val loaded = payload.rows
    val ids = LongArray(loaded.size)
    val used = HashSet<Long>(loaded.size)
    for ((index, row) in loaded.withIndex()) {
      var itemId = row.id.hashCode().toLong() and 0xFFFFFFFFL
      if (!used.add(itemId)) {
        itemId = (1L shl 33) + index.toLong()
        used.add(itemId)
      }
      ids[index] = itemId
    }
    rows = loaded
    stableIds = ids
  }

  override fun onCreate() {
    reloadRows()
  }

  override fun onDataSetChanged() {
    reloadRows()
  }

  override fun onDestroy() {
    rows = emptyList()
    stableIds = LongArray(0)
  }

  override fun getCount(): Int = rows.size

  override fun getViewAt(position: Int): RemoteViews? {
    val row = rows.getOrNull(position) ?: return null
    return VirentHoldingsWidgetStore.buildRowRemoteViews(context.packageName, row, isDark)
  }

  override fun getLoadingView(): RemoteViews? = null

  override fun getViewTypeCount(): Int = 1

  override fun getItemId(position: Int): Long =
    stableIds.getOrElse(position) { position.toLong() }

  override fun hasStableIds(): Boolean = true
}
