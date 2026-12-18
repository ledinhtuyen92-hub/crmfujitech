/* eslint-disable no-restricted-globals */
/**
 * Service Worker cho Fujitech Hub CRM (PWA + Web Push API cho iOS/Android/Desktop).
 */

self.addEventListener('install', (event) => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

function normalizeTargetUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '/dashboard'
  try {
    const parsed = new URL(rawUrl, self.location.origin)
    const path = parsed.pathname || '/'
    if (path.startsWith('/orders/')) return '/orders'
    if (path.startsWith('/customers/')) return '/customers'
    if (path.startsWith('/inventory/')) return '/inventory'
    if (path.startsWith('/zalo/inbox/')) return '/zalo/inbox'
    if (path.startsWith('/facebook/inbox/')) return '/facebook/inbox'
    return parsed.pathname + parsed.search
  } catch (_) {
    return '/dashboard'
  }
}

self.addEventListener('push', (event) => {
  let payload = {
    title: 'Fujitech Hub CRM',
    body: 'Bạn có thông báo mới.',
    url: '/dashboard',
    tag: 'crm-notification',
    icon: '/pwa-192x192.png',
    badge: '/pwa-badge-72x72.png',
  }

  if (event.data) {
    try {
      const parsed = event.data.json()
      payload = { ...payload, ...parsed }
    } catch (_) {
      payload.body = event.data.text() || payload.body
    }
  }

  const options = {
    body: payload.body,
    icon: payload.icon || '/pwa-192x192.png',
    badge: payload.badge || '/pwa-badge-72x72.png',
    tag: payload.tag || 'crm-notification',
    renotify: true,
    vibrate: [150, 80, 150],
    data: {
      url: normalizeTargetUrl(payload.url),
    },
  }

  const notifPromise = self.registration.showNotification(payload.title || 'Fujitech Hub CRM', options)

  let badgePromise = Promise.resolve()
  if (self.navigator && 'setAppBadge' in self.navigator) {
    const badgeCount = typeof payload.badge_count === 'number' ? payload.badge_count : 1
    badgePromise =
      badgeCount > 0
        ? self.navigator.setAppBadge(badgeCount).catch(() => {})
        : self.navigator.clearAppBadge
          ? self.navigator.clearAppBadge().catch(() => {})
          : Promise.resolve()
  }

  event.waitUntil(Promise.all([notifPromise, badgePromise]))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const targetPath = normalizeTargetUrl(event.notification?.data?.url || '/dashboard')
  const fullTargetUrl = new URL(targetPath, self.location.origin).href

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          return client.focus().then((focusedClient) => {
            if (focusedClient && 'navigate' in focusedClient) {
              return focusedClient.navigate(fullTargetUrl).catch(() => focusedClient)
            }
            return focusedClient
          })
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(fullTargetUrl)
      }
      return null
    })
  )
})

