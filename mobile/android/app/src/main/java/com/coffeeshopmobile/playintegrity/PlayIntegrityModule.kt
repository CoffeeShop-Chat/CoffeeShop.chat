package com.coffeeshopmobile.playintegrity

import android.util.Base64
import com.coffeeshopmobile.BuildConfig
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.google.android.play.core.integrity.IntegrityManagerFactory
import com.google.android.play.core.integrity.IntegrityTokenRequest
import java.security.MessageDigest

class PlayIntegrityModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {
  override fun getName() = "PlayIntegrity"

  @ReactMethod
  fun requestIntegrityToken(userId: String, duelId: String, promise: Promise) {
    try {
      // nonce = base64url(SHA-256("userId:duelId")), no padding — MUST match the server's
      // createHash('sha256').update(`${userId}:${duelId}`).digest('base64url').
      val digest = MessageDigest.getInstance("SHA-256").digest("$userId:$duelId".toByteArray(Charsets.UTF_8))
      val nonce = Base64.encodeToString(digest, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
      val manager = IntegrityManagerFactory.create(reactApplicationContext)
      manager.requestIntegrityToken(
        IntegrityTokenRequest.builder()
          .setNonce(nonce)
          .setCloudProjectNumber(BuildConfig.PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER)
          .build()
      )
        .addOnSuccessListener { response -> promise.resolve(response.token()) }
        .addOnFailureListener { e -> promise.reject("PLAY_INTEGRITY_ERROR", e.message, e) }
    } catch (e: Exception) {
      promise.reject("PLAY_INTEGRITY_ERROR", e.message, e)
    }
  }
}
