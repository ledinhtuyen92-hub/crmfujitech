import api from './api'

/**
 * Kiểm tra thiết bị có phải iPhone / iPad / iPod không (bao gồm iPadOS chế độ Desktop).
 */
export function isIosDevice() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false
  const ua = navigator.userAgent || ''
  const isClassicIos = /iPhone|iPad|iPod/i.test(ua)
  const isIpadOs = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1
  return isClassicIos || isIpadOs
}

/**
 * Kiểm tra app đang mở từ biểu tượng Màn hình chính (PWA standalone) hay từ trình duyệt thường.
 */
export function isStandalonePwa() {
  if (typeof window === 'undefined') return false
  return (
    window.matchMedia?.('(display-mode: standalone)')?.matches === true ||
    window.navigator?.standalone === true
  )
}

/**
 * Kiểm tra trình duyệt/PWA hiện tại có hỗ trợ Web Push API không.
 */
export function isWebPushSupported() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

/**
 * Nhận diện tên thiết bị thân thiện để lưu ở Backend.
 */
export function detectDeviceLabel() {
  if (typeof navigator === 'undefined') return 'Thiết bị Web'
  const ua = navigator.userAgent || ''
  const standaloneSuffix = isStandalonePwa() ? ' (App MH chính)' : ' (Trình duyệt)'
  if (/iPhone/i.test(ua)) return `iPhone${standaloneSuffix}`
  if (/iPad/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
    return `iPad${standaloneSuffix}`
  }
  if (/Android/i.test(ua)) return `Android${standaloneSuffix}`
  if (/Windows/i.test(ua)) return `Windows${standaloneSuffix}`
  if (/Macintosh/i.test(ua)) return `Mac${standaloneSuffix}`
  return `Thiết bị${standaloneSuffix}`
}

/**
 * Chuyển VAPID public key dạng Base64URL sang Uint8Array cho PushManager.subscribe.
 */
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = window.atob(base64)
  const outputArray = new Uint8Array(rawData.length)
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i)
  }
  return outputArray
}

/**
 * Đăng ký Service Worker `/sw.js`.
 */
export async function registerServiceWorker() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null
  const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' })
  await navigator.serviceWorker.ready
  return reg
}

/**
 * Lấy PushSubscription hiện có trên thiết bị (nếu đã đăng ký).
 */
export async function getExistingPushSubscription() {
  if (!isWebPushSupported()) return null
  const reg = await navigator.serviceWorker.getRegistration('/')
  if (!reg) return null
  return reg.pushManager.getSubscription()
}

/**
 * Lấy trạng thái chi tiết Web Push của thiết bị hiện tại.
 */
export async function getWebPushStatus() {
  const ios = isIosDevice()
  const standalone = isStandalonePwa()
  const supported = isWebPushSupported()
  const permission = typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'

  let subscription = null
  let serverSubscribed = false
  let deviceCount = 0
  let preferences = null

  if (supported) {
    try {
      subscription = await getExistingPushSubscription()
      const { data } = await api.get('/notifications/push/status/', {
        params: subscription?.endpoint ? { endpoint: subscription.endpoint } : {},
      })
      serverSubscribed = !!data?.subscribed
      deviceCount = data?.device_count || 0
      preferences = data?.preferences || null
    } catch {
      // Bỏ qua nếu chưa đăng nhập hoặc lỗi mạng tạm thời
    }
  }

  return {
    isIos: ios,
    isStandalone: standalone,
    needsIosInstall: ios && !standalone,
    supported,
    permission,
    hasBrowserSub: !!subscription,
    subscribed: !!subscription && serverSubscribed && permission === 'granted',
    deviceCount,
    endpoint: subscription?.endpoint || null,
    preferences,
  }
}

export async function getWebPushPreferences() {
  const { data } = await api.get('/notifications/push/preferences/')
  return data?.preferences || {}
}

export async function updateWebPushPreferences(preferences) {
  const { data } = await api.patch('/notifications/push/preferences/', { preferences })
  return data?.preferences || preferences
}

/**
 * Kích hoạt Web Push (phải gọi từ sự kiện click/tap trực tiếp của người dùng để iOS Safari chấp nhận).
 */
export async function subscribeDeviceToPush() {
  if (isIosDevice() && !isStandalonePwa()) {
    throw new Error('Trên iPhone/iPad, vui lòng chọn Chia sẻ -> "Thêm vào MH chính" rồi mở ứng dụng từ màn hình chính trước khi bật thông báo.')
  }

  if (!isWebPushSupported()) {
    throw new Error('Trình duyệt hoặc phiên bản hệ điều hành này chưa hỗ trợ Web Push (iPhone yêu cầu iOS 16.4 trở lên).')
  }

  const permission = await Notification.requestPermission()
  if (permission !== 'granted') {
    if (permission === 'denied') {
      throw new Error('Quyền thông báo đang bị chặn. Vui lòng vào Cài đặt thông báo của thiết bị/trình duyệt để cho phép lại.')
    }
    throw new Error('Bạn chưa cấp quyền hiển thị thông báo.')
  }

  const reg = await registerServiceWorker()
  if (!reg) {
    throw new Error('Không thể khởi tạo Service Worker trên thiết bị này.')
  }

  const { data: vapidData } = await api.get('/notifications/push/vapid-public-key/')
  const publicKey = vapidData?.public_key
  if (!publicKey) {
    throw new Error('Hệ thống chưa có VAPID Public Key.')
  }

  let sub = await reg.pushManager.getSubscription()
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    })
  }

  const subJson = sub.toJSON()
  await api.post('/notifications/push/subscribe/', {
    endpoint: subJson.endpoint,
    keys: subJson.keys,
    device_label: detectDeviceLabel(),
  })

  return subJson
}

/**
 * Tắt Web Push trên thiết bị hiện tại.
 */
export async function unsubscribeDeviceFromPush() {
  const sub = await getExistingPushSubscription()
  if (sub) {
    try {
      await api.post('/notifications/push/unsubscribe/', { endpoint: sub.endpoint })
    } catch {
      // Bỏ qua lỗi mạng khi đăng xuất
    }
    try {
      await sub.unsubscribe()
    } catch {
      // Bỏ qua lỗi hủy subscription trên trình duyệt
    }
  }
}

/**
 * Tự động đồng bộ lại subscription khi user mở app hoặc đăng nhập lại (nếu đã cấp quyền).
 */
export async function syncExistingSubscriptionIfGranted() {
  if (!isWebPushSupported()) return
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  try {
    await registerServiceWorker()
    const sub = await getExistingPushSubscription()
    if (!sub) return
    const subJson = sub.toJSON()
    if (subJson?.endpoint && subJson?.keys?.p256dh && subJson?.keys?.auth) {
      await api.post('/notifications/push/subscribe/', {
        endpoint: subJson.endpoint,
        keys: subJson.keys,
        device_label: detectDeviceLabel(),
      })
    }
  } catch {
    // Bỏ qua nếu đồng bộ ngầm thất bại
  }
}

/**
 * Cập nhật số badge đỏ trên biểu tượng ứng dụng ngoài màn hình chính (iOS 16.4+ / Android / Desktop PWA).
 */
export function syncAppBadge(count) {
  if (typeof navigator === 'undefined') return
  const num = Math.max(0, Number(count) || 0)
  try {
    if (num > 0 && 'setAppBadge' in navigator) {
      navigator.setAppBadge(num).catch(() => {})
    } else if (num === 0 && 'clearAppBadge' in navigator) {
      navigator.clearAppBadge().catch(() => {})
    } else if (num === 0 && 'setAppBadge' in navigator) {
      navigator.setAppBadge(0).catch(() => {})
    }
  } catch {
    // Bỏ qua trên các trình duyệt không hỗ trợ Badging API
  }
}
