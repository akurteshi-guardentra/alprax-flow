// Network-only worker: intentionally no fetch handler, precache, or CacheStorage access.
// Historical caches are neither read nor deleted; their ownership needs a separate audit.
const appScope = new URL(self.registration.scope)
const appBase = appScope.pathname.endsWith('/') ? appScope.pathname : `${appScope.pathname}/`

function scopedUrl(value) {
  if (typeof value !== 'string' || !value || value !== value.trim()
      || /[\x00-\x1f\x7f]/.test(value)
      || value.startsWith('//') || value.includes('\\')) return null
  try {
    const url = new URL(value, appScope)
    const decoded = decodeURIComponent(url.pathname)
    if (!['https:', 'http:'].includes(url.protocol) || url.origin !== appScope.origin
        || url.username || url.password || !url.pathname.startsWith(appBase)
        || /[\x00-\x1f\x7f]/.test(decoded)
        || decoded.includes('\\') || /%2f|%5c/i.test(url.pathname)
        || decoded.split('/').some(segment => segment === '..' || segment === '.')) return null
    return url.href
  } catch { return null }
}

self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim())
})

// Only an explicit request from a client inside this worker's own scope may activate an update.
self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING' && scopedUrl(event.source?.url)) {
    event.waitUntil(self.skipWaiting())
  }
})

self.addEventListener('push', event => {
  if (!event.data) return
  let data
  try { data = event.data.json() } catch { return }
  if (!data || typeof data.title !== 'string' || !data.title.trim()) return
  const target = scopedUrl(data.url)
  const icon = new URL('favicon.ico', appScope).href
  event.waitUntil(self.registration.showNotification(data.title, {
    body: typeof data.body === 'string' ? data.body : '',
    icon,
    badge: icon,
    data: target,
    actions: target ? [{ action: 'view', title: 'View' }, { action: 'dismiss', title: 'Dismiss' }] : []
  }))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const target = scopedUrl(event.notification.data)
  if (event.action === 'view' && target) {
    event.waitUntil(self.clients.openWindow(target))
  }
})
