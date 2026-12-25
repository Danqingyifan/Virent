package com.virent.holdingswidget

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class VirentHoldingsWidgetModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("VirentHoldingsWidget")

    Function("updateHoldingsWidget") { payloadJson: String ->
      val context = appContext.reactContext ?: return@Function false
      try {
        VirentHoldingsWidgetStore.saveRawPayload(context, payloadJson)
        VirentHoldingsWidgetProvider.updateAllWidgets(context)
        true
      } catch (_: Throwable) {
        false
      }
    }
  }
}
