// S-01: allowlista środowisk dla testowego endpointu OTP.
// Czysty CommonJS: ten sam plik ładuje JSVM PocketBase
// (require(__hooks + "/lib/otp-test-endpoint.js")) i testy Node.
// Endpoint wymaga JEDNOCZEŚNIE APP_ENV z allowlisty ORAZ jawnej flagi
// OTP_TEST_ENDPOINT_ENABLED=true. Brak APP_ENV traktujemy jak produkcję.
'use strict'

var OTP_TEST_ENDPOINT_ENVS = ['development', 'local', 'test']

function isFlagEnabled(flag) {
  var normalized = flag === null || flag === undefined ? '' : String(flag).trim().toLowerCase()
  return normalized === 'true'
}

function isOtpTestEndpointEnabled(env, flag) {
  var normalized = env === null || env === undefined ? '' : String(env).trim().toLowerCase()
  return OTP_TEST_ENDPOINT_ENVS.indexOf(normalized) >= 0 && isFlagEnabled(flag)
}

module.exports = {
  OTP_TEST_ENDPOINT_ENVS: OTP_TEST_ENDPOINT_ENVS,
  isOtpTestEndpointEnabled: isOtpTestEndpointEnabled,
}
