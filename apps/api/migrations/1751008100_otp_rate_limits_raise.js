// ADR-0056: hojne limity OTP per IP z oknem 60 s (blokada maks. 1 minuta).
// Zmiana progów wyłącznie nową migracją + nowym ADR, nie panelem (ADR-0002 pkt 3).
// Hook settings.pb.js utrwala te same wartości przy starcie.
migrate(
  (app) => {
    const settings = app.settings()
    const rules = (settings.rateLimits && settings.rateLimits.rules) || []
    const kept = []
    for (const rule of rules) {
      const label = String(rule.label || '')
      if (label === '*:requestOTP' || label === '*:authWithOTP') continue
      kept.push({
        label: label,
        audience: rule.audience || '',
        duration: Number(rule.duration) || 0,
        maxRequests: Number(rule.maxRequests) || 0,
      })
    }
    kept.push({ label: '*:requestOTP', audience: '', duration: 60, maxRequests: 100 })
    kept.push({ label: '*:authWithOTP', audience: '', duration: 60, maxRequests: 200 })
    settings.rateLimits = {
      enabled: true,
      rules: kept,
      excludedIPs: (settings.rateLimits && settings.rateLimits.excludedIPs) || [],
    }
    app.save(settings)
  },
  (app) => {
    const settings = app.settings()
    const rules = (settings.rateLimits && settings.rateLimits.rules) || []
    const kept = []
    for (const rule of rules) {
      const label = String(rule.label || '')
      if (label === '*:requestOTP' || label === '*:authWithOTP') continue
      kept.push({
        label: label,
        audience: rule.audience || '',
        duration: Number(rule.duration) || 0,
        maxRequests: Number(rule.maxRequests) || 0,
      })
    }
    kept.push({ label: '*:requestOTP', audience: '', duration: 3600, maxRequests: 20 })
    kept.push({ label: '*:authWithOTP', audience: '', duration: 3600, maxRequests: 30 })
    settings.rateLimits = {
      enabled: true,
      rules: kept,
      excludedIPs: (settings.rateLimits && settings.rateLimits.excludedIPs) || [],
    }
    app.save(settings)
  },
)
