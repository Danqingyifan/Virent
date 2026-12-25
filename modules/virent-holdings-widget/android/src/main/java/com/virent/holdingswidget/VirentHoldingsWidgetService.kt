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

  override fun onCreate() {
    rows = VirentHoldingsWidgetStore.loadPayload(context).rows
  }

  override fun onDataSetChanged() {
    rows = VirentHoldingsWidgetStore.loadPayload(context).rows
  }

  override fun onDestroy() {
    rows = emptyList()
  }

  override fun getCount(): Int = rows.size

  override fun getViewAt(position: Int): RemoteViews? {
    val row = rows.getOrNull(position) ?: return null
    return VirentHoldingsWidgetStore.buildRowRemoteViews(context.packageName, row)
  }

  override fun getLoadingView(): RemoteViews? = null

  override fun getViewTypeCount(): Int = 1

  override fun getItemId(position: Int): Long = position.toLong()

  override fun hasStableIds(): Boolean = true
}
