package com.virent.holdingswidget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.widget.RemoteViews

/**
 * Pure native Android ListView AppWidgetProvider.
 * Declares ListView directly in the root layout (scrollbars="none"), attaches NO
 * click listener to the root container, and binds rows via Android 12+
 * RemoteViews.RemoteCollectionItems so Pixel / AOSP launchers detect scrolling
 * natively instead of opening the app drawer.
 */
open class VirentHoldingsWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetIds: IntArray,
  ) {
    super.onUpdate(context, appWidgetManager, appWidgetIds)
    for (widgetId in appWidgetIds) {
      renderWidget(context, appWidgetManager, widgetId)
    }
  }

  companion object {
    private const val WIDGET_CLASS_SUFFIX = ".widget.CSHoldingsWidget"

    fun updateAllWidgets(context: Context) {
      val manager = AppWidgetManager.getInstance(context)
      val component = ComponentName(context, context.packageName + WIDGET_CLASS_SUFFIX)
      val ids = manager.getAppWidgetIds(component)
      for (id in ids) {
        renderWidget(context, manager, id)
      }
    }

    @Suppress("DEPRECATION")
    private fun renderWidget(
      context: Context,
      appWidgetManager: AppWidgetManager,
      appWidgetId: Int,
    ) {
      val payload = VirentHoldingsWidgetStore.loadPayload(context)
      val isDark = VirentHoldingsWidgetStore.resolveIsDark(context, payload.themePreference)
      val layoutId = if (isDark) {
        R.layout.virent_holdings_widget
      } else {
        R.layout.virent_holdings_widget_light
      }
      val views = RemoteViews(context.packageName, layoutId)

      views.setTextViewText(R.id.virent_holdings_empty, payload.emptyText)
      views.setEmptyView(R.id.virent_holdings_list, R.id.virent_holdings_empty)

      val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)
      if (launchIntent != null) {
        launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)

        val mutableFlags = PendingIntent.FLAG_UPDATE_CURRENT or
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
        val templateIntent = PendingIntent.getActivity(
          context,
          appWidgetId,
          Intent(launchIntent),
          mutableFlags,
        )
        views.setPendingIntentTemplate(R.id.virent_holdings_list, templateIntent)

        val immutableFlags = PendingIntent.FLAG_UPDATE_CURRENT or
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
        val emptyIntent = PendingIntent.getActivity(
          context,
          appWidgetId + 100_000,
          Intent(launchIntent),
          immutableFlags,
        )
        views.setOnClickPendingIntent(R.id.virent_holdings_empty, emptyIntent)
      }

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val builder = RemoteViews.RemoteCollectionItems.Builder()
          .setViewTypeCount(1)
          .setHasStableIds(true)
        val usedIds = HashSet<Long>(payload.rows.size)
        for ((index, row) in payload.rows.withIndex()) {
          var itemId = row.id.hashCode().toLong() and 0xFFFFFFFFL
          if (!usedIds.add(itemId)) {
            itemId = (1L shl 33) + index.toLong()
            usedIds.add(itemId)
          }
          builder.addItem(
            itemId,
            VirentHoldingsWidgetStore.buildRowRemoteViews(context.packageName, row, isDark),
          )
        }
        views.setRemoteAdapter(R.id.virent_holdings_list, builder.build())
        appWidgetManager.updateAppWidget(appWidgetId, views)
      } else {
        val serviceIntent = Intent(context, VirentHoldingsWidgetService::class.java).apply {
          putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId)
          data = Uri.parse(toUri(Intent.URI_INTENT_SCHEME))
        }
        views.setRemoteAdapter(R.id.virent_holdings_list, serviceIntent)
        appWidgetManager.updateAppWidget(appWidgetId, views)
        appWidgetManager.notifyAppWidgetViewDataChanged(appWidgetId, R.id.virent_holdings_list)
      }
    }
  }
}
