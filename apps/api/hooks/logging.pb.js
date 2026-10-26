// R-05: kontrakt logowania - bez danych osobowych i bez kodów OTP.
//
// Ten plik celowo NIE rejestruje własnego handlera OTP: drugi handler
// `onRecordRequestOTPRequest` w osobnym pliku zmienia kontekst JSVM i psuje
// współdzielenie globalnego mailboxa testowego między callbackami
// (`onMailerRecordOTPSend` nie widzi stanu z handlera rejestracji).
// Logowanie zdarzeń OTP jest w `onRecordRequestOTPRequest.pb.js`, a logger
// produkcyjny (redact/maskEmail) w `packages/shared/src/logging/`.
// Bramka: `scripts/check-logs.mjs` + test `logs-no-otp`.
console.log('HOOKLOAD logging.pb.js (kontrakt bez własnego handlera OTP)')
