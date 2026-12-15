// S-12 (#290): worker wysyła POST tylko pod HTTPS znanej usługi push. API odrzuca inne adresy
// przy zapisie (apps/api/hooks/lib/pushEndpoint.js); tu chronimy subskrypcje sprzed tej walidacji.
// Kopia listy zamiast wspólnego modułu: worker ma osobny obraz. Zgodność pilnuje test.

export const PUSH_SERVICE_DOMAINS = [
  'fcm.googleapis.com',
  'android.googleapis.com',
  'push.services.mozilla.com',
  'notify.windows.com',
  'push.apple.com',
]

export function isAllowedPushEndpoint(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 1024) return false
  const match = /^https:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?::(\d+))?(\/[^\s\\]*)?$/i.exec(value)
  if (!match) return false
  if (match[2] !== undefined && match[2] !== '443') return false
  const host = match[1].toLowerCase()
  return PUSH_SERVICE_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`))
}

/**
 * Opakowuje nadawcę web-push: adres spoza usług push kończy się błędem 410,
 * więc worker usuwa subskrypcję jak wygasłą i nie wysyła żądania.
 */
export function guardSender(sender) {
  return {
    sendNotification(subscription, payload, options) {
      if (!isAllowedPushEndpoint(subscription?.endpoint)) {
        const err = new Error('push-worker: adres subskrypcji spoza usług push')
        err.statusCode = 410
        return Promise.reject(err)
      }
      return sender.sendNotification(subscription, payload, options)
    },
  }
}
