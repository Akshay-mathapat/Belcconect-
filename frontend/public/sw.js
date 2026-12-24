// BelConnect Service Worker - PWA Caching & Web Push Notifications

const CACHE_NAME = "belconnect-cache-v4";
const STATIC_ASSETS = [
  "/offline.html",
  "/manifest.webmanifest",
  "/apple-touch-icon.png",
  "/belconnect.png",
  "/BelConnectLogo.png",
  "/icons/icon-192x192.png",
  "/icons/icon-512x512.png",
  "/icons/maskable-icon-512x512.png"
];

const PRIVATE_OR_SENSITIVE_PREFIXES = [
  "/api/",
  "/admin",
  "/auth",
  "/login",
  "/register",
  "/account",
  "/book",
  "/bookings",
  "/provider",
  "/job-provider",
  "/jobprovider",
  "/feedback",
  "/delete-account",
  "/jobs/applications"
];

const PUBLIC_CACHEABLE_HTML_ROUTES = new Set([
  "/",
  "/about",
  "/services",
  "/blog",
  "/careers",
  "/help",
  "/privacy",
  "/terms",
  "/offline.html"
]);

function isSensitivePath(pathname) {
  if (!pathname) return true;
  if (pathname.includes("socket.io") || pathname.includes("/livekit")) return true;
  return PRIVATE_OR_SENSITIVE_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

function sanitizeSameOriginPath(rawUrl) {
  if (typeof rawUrl !== "string") return "/";
  const trimmed = rawUrl.trim();
  // Only allow relative paths starting with a single "/" (block "//evil.com" and external URLs)
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed, self.location.origin);
    if (parsed.origin === self.location.origin) {
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    }
  } catch {
    // Ignore malformed URLs
  }
  return "/";
}

// Install Event - Pre-cache safe static assets & offline page
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS).catch((err) => {
        console.warn("[SW] Cache addAll warning:", err);
      });
    })
  );
  self.skipWaiting();
});

// Activate Event - Clean up old caches
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((cache) => {
          if (cache !== CACHE_NAME) {
            return caches.delete(cache);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// Allow client to trigger safe immediate activation on update
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

// Fetch Event - Strict privacy bypass + safe static/offline caching
self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);

  // 1. Ignore non-GET requests and cross-origin requests
  if (request.method !== "GET" || url.origin !== self.location.origin) {
    return;
  }

  // 2. Private APIs, Auth, Bookings, Account, Provider, Payments, Socket.IO, LiveKit & Next.js RSC payloads
  // STRICT BYPASS RULE: Never intercept or cache sensitive routes, API responses, or RSC payloads
  const acceptHeader = request.headers.get("accept") || "";
  const isRscRequest =
    url.searchParams.has("_rsc") ||
    request.headers.get("RSC") === "1" ||
    acceptHeader.includes("text/x-component");
  if (isSensitivePath(url.pathname) || isRscRequest) {
    return;
  }

  // 3. HTML / Navigation pages -> NETWORK-FIRST with offline.html fallback (never cache sensitive/private/no-store HTML)
  if (request.mode === "navigate" || acceptHeader.includes("text/html")) {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          const cacheControl = (networkResponse?.headers?.get("Cache-Control") || "").toLowerCase();
          const hasSetCookie = networkResponse?.headers?.has("Set-Cookie");
          const isCacheable =
            networkResponse &&
            networkResponse.status === 200 &&
            !cacheControl.includes("private") &&
            !cacheControl.includes("no-store") &&
            !hasSetCookie &&
            PUBLIC_CACHEABLE_HTML_ROUTES.has(url.pathname);
          if (isCacheable) {
            const responseClone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, responseClone));
          }
          return networkResponse;
        })
        .catch(async () => {
          const cachedResponse = await caches.match(request);
          if (cachedResponse) return cachedResponse;
          const offlineFallback = await caches.match("/offline.html");
          return (
            offlineFallback ||
            new Response("Offline", { status: 503, headers: { "Content-Type": "text/plain" } })
          );
        })
    );
    return;
  }

  // 4. Static Assets (Images, Fonts, CSS, JS, Icons) -> STALE-WHILE-REVALIDATE
  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      const fetchPromise = fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const responseClone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, responseClone));
          }
          return networkResponse;
        })
        .catch(() => cachedResponse || new Response(null, { status: 404 }));

      return cachedResponse || fetchPromise;
    })
  );
});

// =========================================================
// Web Push Notifications
// =========================================================
self.addEventListener("push", (event) => {
  if (!event.data) return;

  try {
    const payload = event.data.json();
    const notificationData = payload.data || payload || {};
    const type = notificationData.type || payload.type || "general";

    if (
      type === "call:cancelled" ||
      type === "call:ended" ||
      type === "call:missed" ||
      type === "call:timeout" ||
      type === "call_cancelled" ||
      type === "call_ended" ||
      type === "missed_call" ||
      type === "call_timeout"
    ) {
      const callId = notificationData.callId || payload.callId;
      const callTag = `call_${callId}`;
      event.waitUntil(
        self.registration.getNotifications({ tag: callTag }).then((notifications) => {
          notifications.forEach((notification) => notification.close());
        })
      );
      return;
    }

    if (type === "call:incoming" || type === "incoming_call") {
      const callId = String(notificationData.callId || payload.callId || "unknown");
      const safeCallId = encodeURIComponent(callId);
      // Lock-screen privacy: avoid exposing sensitive personal details on lock screen
      const displayTitle = "Incoming BelConnect Call";
      const displayBody = "Tap to open BelConnect and answer or decline.";
      const options = {
        body: displayBody,
        icon: "/icons/icon-192x192.png",
        badge: "/icons/icon-192x192.png",
        tag: `call_${callId}`,
        renotify: true,
        requireInteraction: true,
        timestamp: Date.now(),
        vibrate: [500, 200, 500, 200, 500, 200, 500],
        data: {
          type: "call:incoming",
          callId: callId,
          url: `/?activeCall=true&callId=${safeCallId}`
        },
        actions: [
          { action: "answer", title: "Answer" },
          { action: "decline", title: "Decline" }
        ]
      };

      event.waitUntil(self.registration.showNotification(displayTitle, options));
      return;
    }

    if (type === "chat:message") {
      const convId = notificationData.conversationId || "general";
      const options = {
        body: "You have a new message on BelConnect.",
        icon: "/icons/icon-192x192.png",
        badge: "/icons/icon-192x192.png",
        tag: `chat_${convId}`,
        renotify: true,
        data: {
          ...notificationData,
          url: sanitizeSameOriginPath(notificationData.url || "/")
        }
      };

      event.waitUntil(
        self.registration.showNotification(payload.title || "BelConnect Message", options)
      );
      return;
    }

    const defaultOptions = {
      body: payload.body || "New update from BelConnect",
      icon: "/icons/icon-192x192.png",
      badge: "/icons/icon-192x192.png",
      data: {
        ...notificationData,
        url: sanitizeSameOriginPath(notificationData.url || "/")
      }
    };
    event.waitUntil(
      self.registration.showNotification(payload.title || "BelConnect Alert", defaultOptions)
    );
  } catch (err) {
    console.error("[Service Worker] Push event error:", err);
  }
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const action = event.action;
  const data = event.notification.data || {};
  let targetUrl = sanitizeSameOriginPath(data.url || "/");

  if (action === "decline" && data.callId) {
    const safeCallId = encodeURIComponent(String(data.callId));
    event.waitUntil(
      fetch(`/api/calls/${safeCallId}/reject`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" }
      }).catch((e) => console.error("[Service Worker] Reject call error:", e))
    );
    return;
  }

  if (action === "answer" && data.callId) {
    const safeCallId = encodeURIComponent(String(data.callId));
    targetUrl = `/?activeCall=true&callId=${safeCallId}&autoAccept=true`;
  }

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url && "focus" in client) {
          if ("navigate" in client) {
            client.navigate(targetUrl);
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    }).catch((err) => {
      console.error("[Service Worker] notificationclick error:", err);
    })
  );
});
