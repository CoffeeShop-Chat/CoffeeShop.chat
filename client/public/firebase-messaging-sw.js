/* Firebase Cloud Messaging service worker (web push).
 * Config is passed via this worker's registration query string (see
 * client/src/lib/webPush.ts) so this committed file holds no project-specific
 * values. Firebase web config is public anyway (it ships in the client bundle).
 * The compat SDK version below MUST match the `firebase` npm major on the main thread. */
importScripts("https://www.gstatic.com/firebasejs/12.14.0/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/12.14.0/firebase-messaging-compat.js");

const params = new URLSearchParams(self.location.search);
const config = {
  apiKey: params.get("apiKey"),
  authDomain: params.get("authDomain"),
  projectId: params.get("projectId"),
  storageBucket: params.get("storageBucket"),
  messagingSenderId: params.get("messagingSenderId"),
  appId: params.get("appId"),
};

// Only initialize when the registration actually carried config (feature on).
if (config.projectId && config.messagingSenderId) {
  firebase.initializeApp(config);
  const messaging = firebase.messaging();
  messaging.onBackgroundMessage((payload) => {
    const title = (payload.notification && payload.notification.title) || "CoffeeShop";
    const options = {
      body: (payload.notification && payload.notification.body) || "",
      icon: "/favicon.png",
      data: payload.data || {},
    };
    self.registration.showNotification(title, options);
  });
}

// Registered unconditionally — safe: a notification can only exist if the Firebase
// block above initialized and showed it (i.e. config was present).
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      const existing = clients.find((c) => "focus" in c);
      if (existing) return existing.focus();
      return self.clients.openWindow("/");
    })
  );
});
