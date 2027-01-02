package com.coffeeshopmobile

import com.facebook.react.modules.network.CustomClientBuilder
import com.facebook.react.modules.network.NetworkingModule
import okhttp3.Interceptor
import okhttp3.Response

/**
 * Tells the app which address answered `GET /api/server-info`.
 *
 * React Native on Android reports the address that was asked for, even after a
 * redirect (NetworkingModule.kt, 0.82), so JavaScript cannot see that
 * www.example.org led to example.org. The app would then keep the address that
 * only redirects, where a POST arrives as a GET and sign-up fails. This puts
 * the final address in a response header; `fetchServerInfo` in
 * services/serverStore.ts reads it on Android only.
 *
 * It sits under every request the app makes, so all others pass untouched and
 * nothing here may throw: an exception other than an IOException would crash the
 * app. That is why the query and fragment are dropped. A fragment may hold
 * characters a header refuses.
 */
object ServerInfoAddressInterceptor : Interceptor {
  private const val PATH = "/api/server-info"
  private const val HEADER = "X-App-Final-Url"

  /**
   * Call before React Native starts. React Native holds ONE custom client
   * builder; nothing else in the app or its packages sets it (checked
   * 2027-01-02). A second user must be combined with this one.
   */
  fun install() {
    // An application interceptor wraps the whole redirect chain. A network
    // interceptor would run once per hop.
    NetworkingModule.setCustomClientBuilder(
      CustomClientBuilder { builder -> builder.addInterceptor(this) },
    )
  }

  override fun intercept(chain: Interceptor.Chain): Response {
    val asked = chain.request()
    val response = chain.proceed(asked)
    if (asked.url.encodedPath != PATH) {
      return response
    }
    val answered = response.request.url.newBuilder().query(null).fragment(null).build()
    // header() replaces, so a server cannot send its own.
    return response.newBuilder().header(HEADER, answered.toString()).build()
  }
}
