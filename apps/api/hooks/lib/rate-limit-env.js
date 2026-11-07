// S-12: bramka APP_ENV dla PB_RATE_LIMITS_DISABLED.
// Czysty CommonJS: ten sam plik ładuje JSVM PocketBase
// (require(__hooks + "/lib/rate-limit-env.js")) i testy Node.
// Wyłączenie limitera IP wymaga JEDNOCZEŚNIE APP_ENV z allowlisty ORAZ
// jawnej flagi PB_RATE_LIMITS_DISABLED=1. Brak APP_ENV traktujemy jak
// produkcję — flaga jest wtedy ignorowana.
'use strict'

var RATE_LIMIT_BYPASS_ENVS = ['development', 'local', 'test']

function isRateLimitBypassAllowed(env, flag) {
  var normalized = env === null || env === undefined ? '' : String(env).trim().toLowerCase()
  var normalizedFlag = flag === null || flag === undefined ? '' : String(flag).trim()
  return RATE_LIMIT_BYPASS_ENVS.indexOf(normalized) >= 0 && normalizedFlag === '1'
}

module.exports = {
  RATE_LIMIT_BYPASS_ENVS: RATE_LIMIT_BYPASS_ENVS,
  isRateLimitBypassAllowed: isRateLimitBypassAllowed,
}
