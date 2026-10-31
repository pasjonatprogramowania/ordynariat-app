// #185: allowlista środowisk dla testowego endpointu OTP.
// Czysty CommonJS: ten sam plik ładuje JSVM PocketBase
// (require(__hooks + "/lib/otp-test-endpoint.js")) i testy Node.
// Brak APP_ENV traktujemy jak produkcję — endpoint nie powstaje.
'use strict'

var OTP_TEST_ENDPOINT_ENVS = ['development', 'local', 'test']

function isOtpTestEndpointEnabled(env) {
  var normalized = env === null || env === undefined ? '' : String(env).trim().toLowerCase()
  return OTP_TEST_ENDPOINT_ENVS.indexOf(normalized) >= 0
}

module.exports = {
  OTP_TEST_ENDPOINT_ENVS: OTP_TEST_ENDPOINT_ENVS,
  isOtpTestEndpointEnabled: isOtpTestEndpointEnabled,
}
