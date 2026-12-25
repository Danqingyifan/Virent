package com.virent.webviewprofile

import androidx.webkit.Profile
import androidx.webkit.ProfileStore
import androidx.webkit.WebViewFeature
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class VirentWebViewProfileModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("VirentWebViewProfile")

    Function("isMultiProfileSupported") {
      try {
        WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)
      } catch (_: Throwable) {
        false
      }
    }

    Function("prepareNextProfile") { profileName: String? ->
      val clean = profileName?.trim().orEmpty()
      System.setProperty("virent.webview.pendingProfile", clean)
      true
    }

    Function("clearPendingProfileIfMatches") { profileName: String? ->
      val clean = profileName?.trim().orEmpty()
      val current = System.getProperty("virent.webview.pendingProfile", "").orEmpty()
      if (current == clean) {
        System.setProperty("virent.webview.pendingProfile", "")
        true
      } else {
        false
      }
    }

    Function("getLastBoundProfile") {
      System.getProperty("virent.webview.lastBoundProfile", "Default") ?: "Default"
    }

    Function("getLastBindError") {
      System.getProperty("virent.webview.lastBindError", "") ?: ""
    }

    AsyncFunction("deleteProfile") { profileName: String ->
      val clean = profileName.trim()
      if (clean.isEmpty() || clean == Profile.DEFAULT_PROFILE_NAME) {
        return@AsyncFunction false
      }
      val supported = try {
        WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)
      } catch (_: Throwable) {
        false
      }
      if (!supported) {
        return@AsyncFunction false
      }
      try {
        ProfileStore.getInstance().deleteProfile(clean)
      } catch (_: Throwable) {
        false
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("listProfiles") {
      val supported = try {
        WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)
      } catch (_: Throwable) {
        false
      }
      if (!supported) {
        return@AsyncFunction emptyList<String>()
      }
      try {
        ProfileStore.getInstance().allProfileNames
      } catch (_: Throwable) {
        emptyList<String>()
      }
    }.runOnQueue(Queues.MAIN)
  }
}
