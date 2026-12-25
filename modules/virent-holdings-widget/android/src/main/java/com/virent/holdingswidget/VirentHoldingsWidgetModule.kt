package com.virent.holdingswidget

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class VirentHoldingsWidgetModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("VirentHoldingsWidget")

    AsyncFunction("updateHoldingsWidget") { payloadJson: String ->
      val context = appContext.reactContext ?: return@AsyncFunction false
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
